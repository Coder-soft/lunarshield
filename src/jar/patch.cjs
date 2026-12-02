'use strict';
// Patch Lunar's in-game telemetry in lunar.jar.
//
// lunar.jar ships a shaded Segment analytics SDK whose base URL is
//   https://analytics.lunarclientprod.com   (and the dev twin)
// and Apollo's ANALYTICS service base
//   analytics.lunarclientprod.com/apollo/
//
// We rewrite those UTF-8 constant-pool entries to loopback. Nothing else in the
// jar is touched. The jar is not signed, so there are no signature files to
// strip (we still drop them defensively if a future build signs it).

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const REPLACEMENTS = [
  // Segment analytics (shaded) + Apollo analytics
  ['analytics.lunarclientprod.com', '127.0.0.1:9'],
  ['analytics.lunarclientdev.com', '127.0.0.1:9'],
  // In-game Sentry error reporting (two DSNs share this host)
  ['o923049.ingest.sentry.io', '127.0.0.1:9'],
  ['ingest.sentry.io', '127.0.0.1:9'],
];

const SIGNATURE_RE = /^META-INF\/[^/]+\.(SF|DSA|RSA|EC)$/i;

// ---------------------------------------------------------------------------
// CRC32
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// Minimal ZIP reader (deflate/store, no zip64)
// ---------------------------------------------------------------------------
function findEOCD(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  throw new Error('not a zip (EOCD not found)');
}

function readZip(buf) {
  const eocd = findEOCD(buf);
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buf.length) throw new Error('corrupt central directory');

  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const modTime = buf.readUInt16LE(p + 12);
    const modDate = buf.readUInt16LE(p + 14);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);

    if (flags & 0x1) throw new Error(`encrypted zip entry: ${name}`);
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`bad local header: ${name}`);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + csize);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`unsupported compression ${method} for ${name}`);

    entries.push({ name, method, modTime, modDate, crc, usize, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Minimal ZIP writer
// ---------------------------------------------------------------------------
function writeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const data = e.data;
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const useStore = compressed.length >= data.length;
    const body = useStore ? data : compressed;
    const method = useStore ? 0 : 8;
    const crc = crc32(data);
    const modTime = e.modTime || 0;
    const modDate = e.modDate || 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(modTime, 10);
    local.writeUInt16LE(modDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(modTime, 12);
    central.writeUInt16LE(modDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    locals.push(local, body);
    centrals.push(central);
    offset += local.length + body.length;
  }

  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, cd, eocd]);
}

// ---------------------------------------------------------------------------
// Class constant-pool rewrite
// ---------------------------------------------------------------------------
function replaceInBuffer(buf) {
  let out = buf;
  let changed = false;
  for (const [from, to] of REPLACEMENTS) {
    const f = Buffer.from(from, 'ascii');
    const t = Buffer.from(to, 'ascii');
    let i = 0;
    let last = 0;
    const parts = [];
    while ((i = out.indexOf(f, i)) !== -1) {
      parts.push(out.subarray(last, i), t);
      i += f.length;
      last = i;
      changed = true;
    }
    if (parts.length) {
      parts.push(out.subarray(last));
      out = Buffer.concat(parts);
    }
  }
  return { buf: out, changed };
}

/**
 * Rewrite telemetry hosts inside one .class constant pool.
 * @returns {{buf:Buffer, changed:boolean, replacements:number}}
 */
function patchClassBuffer(input) {
  if (input.length < 10 || input.readUInt32BE(0) !== 0xcafebabe) {
    return { buf: input, changed: false, replacements: 0 };
  }
  const cpCount = input.readUInt16BE(8);
  const chunks = [input.subarray(0, 10)];
  let pos = 10;
  let changed = false;
  let replacements = 0;

  for (let i = 1; i < cpCount; i += 1) {
    const tag = input[pos];
    if (tag === undefined) throw new Error('truncated constant pool');
    if (tag === 1) {
      const len = input.readUInt16BE(pos + 1);
      const bytes = input.subarray(pos + 3, pos + 3 + len);
      const res = replaceInBuffer(bytes);
      const out = res.buf;
      const head = Buffer.alloc(3);
      head[0] = 1;
      head.writeUInt16BE(out.length, 1);
      chunks.push(head, out);
      if (res.changed) {
        changed = true;
        replacements += countSubs(bytes);
      }
      pos += 3 + len;
      continue;
    }
    let size;
    switch (tag) {
      case 3: case 4: size = 4; break;
      case 5: case 6: size = 8; i += 1; break;
      case 7: case 8: case 16: case 19: case 20: size = 2; break;
      case 9: case 10: case 11: case 12: case 17: case 18: size = 4; break;
      case 15: size = 3; break;
      default: throw new Error(`bad constant pool tag ${tag}`);
    }
    chunks.push(input.subarray(pos, pos + 1 + size));
    pos += 1 + size;
  }
  chunks.push(input.subarray(pos));
  return { buf: Buffer.concat(chunks), changed, replacements };
}

function countSubs(bytes) {
  let n = 0;
  for (const [from] of REPLACEMENTS) {
    let i = 0;
    while ((i = bytes.indexOf(Buffer.from(from, 'ascii'), i)) !== -1) {
      n += 1;
      i += from.length;
    }
  }
  return n;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
function patchLunarJar(jarPath, options = {}) {
  const input = fs.readFileSync(jarPath);
  const entries = readZip(input);
  let classes = 0;
  let replacements = 0;
  let removedSignatures = 0;
  const out = [];

  for (const e of entries) {
    if (SIGNATURE_RE.test(e.name)) {
      removedSignatures += 1;
      continue;
    }
    if (e.name.endsWith('.class')) {
      const r = patchClassBuffer(e.data);
      if (r.changed) {
        classes += 1;
        replacements += r.replacements;
        out.push({ ...e, data: r.buf });
        continue;
      }
    }
    out.push(e);
  }

  if (classes === 0) {
    return { jarPath, changed: false, classes: 0, replacements: 0, removedSignatures, bytes: input.length };
  }

  const rebuilt = writeZip(out);
  if (!options.dryRun) {
    const tmp = `${jarPath}.lunarshield-${process.pid}.tmp`;
    fs.writeFileSync(tmp, rebuilt);
    fs.renameSync(tmp, jarPath);
  }
  return {
    jarPath,
    changed: true,
    classes,
    replacements,
    removedSignatures,
    bytes: rebuilt.length,
  };
}

module.exports = { patchLunarJar, patchClassBuffer, readZip, writeZip, REPLACEMENTS };
