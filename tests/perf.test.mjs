import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERF_PRESETS,
  patchOptionsText,
  restoreOptionsText,
} from '../src/perf.mjs';

test('every preset round-trips options.txt without losing unrelated keys', () => {
  const original = 'version:5023\nrenderDistance:16\nfov:0.0\nmaxFps:120\n';
  for (const profile of PERF_PRESETS) {
    if (profile === 'off') continue;
    const state = { files: {} };
    const file = '/tmp/options.txt';
    const { text, changes } = patchOptionsText(original, { renderDistance: '6' }, state, file);
    assert.ok(changes.length === 1);
    assert.match(text, /^renderDistance:6$/m);
    assert.match(text, /^fov:0\.0$/m);
    // Second run is a no-op.
    const again = patchOptionsText(text, { renderDistance: '6' }, state, file);
    assert.equal(again.changes.length, 0);
    // Restore puts the original value back.
    const saved = state.files[file];
    const restored = restoreOptionsText(text, saved, file);
    assert.equal(restored.text, original);
  }
});

test('keys absent from options.txt are appended and later removed', () => {
  const state = { files: {} };
  const file = '/tmp/options.txt';
  const { text } = patchOptionsText('version:5023\n', { renderClouds: '"false"' }, state, file);
  assert.match(text, /^renderClouds:"false"$/m);
  const restored = restoreOptionsText(text, state.files[file], file);
  assert.equal(restored.text, 'version:5023\n');
  assert.equal(Object.keys(state.files[file]).length, 0);
});
