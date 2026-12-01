// Minimal, dependency-free ASAR reader/extractor.
//
// An ASAR file is:
//   uint32le  = 4
//   uint32le  = header region size (bytes 8 .. 8+headerSize)
//   within that region:
//     uint32le = pickle payload size (4 + padded JSON length)
//     uint32le = exact JSON byte length
//     bytes    = JSON header
//     padding  = to a 4-byte boundary
//   then the file payload region starts at 8 + headerSize.
//
// Header entries are either a directory ({ files: {...} }) or a file
// ({ size, offset, executable?, unpacked?, link? }).

import fsp from 'node:fs/promises';
import path from 'node:path';

export function readAsarHeader(buf) {
  if (buf.length < 16) throw new Error('not an ASAR file (too small)');
  const magic = buf.readUInt32LE(0);
  if (magic !== 4) throw new Error(`unexpected ASAR magic ${magic}`);
  const headerSize = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  if (jsonLen <= 0 || 16 + jsonLen > buf.length) {
    throw new Error('ASAR header length is out of range');
  }
  const header = JSON.parse(buf.toString('utf8', 16, 16 + jsonLen));
  return { header, base: 8 + headerSize };
}

/**
 * Extract an app.asar into a plain directory. Handles unpacked members,
 * executable bits and symlinks. Returns the parsed header.
 */
export async function extractAsar(asarPath, outDir, options = {}) {
  const buf = await fsp.readFile(asarPath);
  const { header, base } = readAsarHeader(buf);
  const unpackedRoot = options.unpackedRoot ?? `${asarPath}.unpacked`;

  await fsp.rm(outDir, { recursive: true, force: true });
  await fsp.mkdir(outDir, { recursive: true });

  async function walk(node, rel) {
    if (node.files) {
      await fsp.mkdir(path.join(outDir, rel), { recursive: true });
      for (const [name, child] of Object.entries(node.files)) {
        await walk(child, path.join(rel, name));
      }
      return;
    }

    const dest = path.join(outDir, rel);
    await fsp.mkdir(path.dirname(dest), { recursive: true });

    if (node.link) {
      await fsp.symlink(node.link, dest);
      return;
    }

    let data;
    if (node.unpacked) {
      data = await fsp.readFile(path.join(unpackedRoot, rel));
    } else {
      const size = node.size ?? 0;
      const offset = Number(node.offset ?? 0);
      data = buf.subarray(base + offset, base + offset + size);
    }
    await fsp.writeFile(dest, data);

    if (node.executable) await fsp.chmod(dest, 0o755);
  }

  for (const [name, child] of Object.entries(header.files)) {
    await walk(child, name);
  }
  return header;
}
