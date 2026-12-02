import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { patchClassBuffer, readZip, writeZip } = require('../src/jar/patch.cjs');

function makeClassWithString(text) {
  const body = Buffer.from(text, 'ascii');
  const head = Buffer.alloc(10);
  head.writeUInt32BE(0xcafebabe, 0);
  head.writeUInt16BE(0, 4);
  head.writeUInt16BE(52, 6);
  head.writeUInt16BE(2, 8); // two constant-pool slots
  const entry = Buffer.alloc(3);
  entry[0] = 1; // Utf8
  entry.writeUInt16BE(body.length, 1);
  const rest = Buffer.from([0x00, 0x21, 0x00, 0x00]); // dummy tail
  return Buffer.concat([head, entry, body, rest]);
}

test('rewrites the analytics host inside a class constant pool', () => {
  const input = makeClassWithString('https://analytics.lunarclientprod.com');
  const r = patchClassBuffer(input);
  assert.equal(r.changed, true);
  assert.equal(r.replacements, 1);
  assert.ok(!r.buf.includes(Buffer.from('analytics.lunarclientprod.com')));
  assert.ok(r.buf.includes(Buffer.from('https://127.0.0.1:9')));
});

test('rewrites the in-game Sentry host', () => {
  const input = makeClassWithString('https://key@o923049.ingest.sentry.io/6029559');
  const r = patchClassBuffer(input);
  assert.equal(r.changed, true);
  assert.ok(!r.buf.includes(Buffer.from('sentry.io')));
  assert.ok(r.buf.includes(Buffer.from('127.0.0.1:9')));
});

test('leaves unrelated classes untouched', () => {
  const input = makeClassWithString('https://api.lunarclientprod.com/apollo/');
  const r = patchClassBuffer(input);
  assert.equal(r.changed, false);
  assert.deepEqual(r.buf, input);
});

test('zip write/read round-trips entries', () => {
  const entries = [
    { name: 'a.txt', data: Buffer.from('hello world'), method: 8 },
    { name: 'dir/b.bin', data: Buffer.from([0, 1, 2, 3, 4]), method: 8 },
  ];
  const zip = writeZip(entries);
  const back = readZip(zip);
  assert.equal(back.length, 2);
  assert.equal(back[0].name, 'a.txt');
  assert.equal(back[0].data.toString(), 'hello world');
  assert.deepEqual([...back[1].data], [0, 1, 2, 3, 4]);
});
