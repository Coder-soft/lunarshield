import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUpdateManifest } from '../scripts/manifest.mjs';

const SAMPLE = `version: 3.8.2-ow
files:
  - url: Lunar Client-3.8.2-ow.AppImage
    sha512: C3sYwSo0sij9p2WZnDB9JoH3ZmCTH1IJKasjtHXNfeDYjWyCKWIsq1oppRJ/0OJE9eOMyVAM7r0WJ8amncdR8Q==
    size: 134153110
    blockMapSize: 141722
path: Lunar Client-3.8.2-ow.AppImage
sha512: C3sYwSo0sij9p2WZnDB9JoH3ZmCTH1IJKasjtHXNfeDYjWyCKWIsq1oppRJ/0OJE9eOMyVAM7r0WJ8amncdR8Q==
releaseDate: '2026-11-25T23:32:17.618Z'
`;

test('parses the Linux electron-updater manifest', () => {
  const m = parseUpdateManifest(SAMPLE);
  assert.equal(m.version, '3.8.2-ow');
  assert.equal(m.url, 'Lunar Client-3.8.2-ow.AppImage');
  assert.equal(m.size, 134153110);
  assert.match(m.sha512, /^[A-Za-z0-9+/]+=*$/);
  assert.equal(m.releaseDate, '2026-11-25T23:32:17.618Z');
});

test('rejects a manifest without version/url', () => {
  assert.throws(() => parseUpdateManifest('files: []'), /could not parse/);
});
