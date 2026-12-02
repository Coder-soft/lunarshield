import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, normalize, ruleEnabled } from '../src/settings.mjs';
import { buildShim, JAR_MARKER, HARDEN_MARKER } from '../src/inject.mjs';

test('normalize keeps booleans and ignores junk', () => {
  const s = normalize({ blockLauncherAds: false, sandbox: true, nope: 1, hardening: 'yes' });
  assert.equal(s.blockLauncherAds, false);
  assert.equal(s.sandbox, true);
  assert.equal(s.hardening, true); // non-boolean ignored -> default
  assert.equal('nope' in s, false);
});

test('ruleEnabled maps groups to toggles', () => {
  const settings = { ...DEFAULT_SETTINGS, blockLauncherAds: false };
  assert.equal(ruleEnabled({ id: 'ads.strip-layout-metadata', group: 'ads' }, settings), false);
  assert.equal(ruleEnabled({ id: 'telemetry.disable-sendEvent', group: 'telemetry' }, settings), true);
  assert.equal(ruleEnabled({ id: 'net.shim' }, { ...DEFAULT_SETTINGS, networkBlock: false }), false);
  assert.equal(
    ruleEnabled({ id: 'telemetry.sentry-dsn-main', group: 'telemetry' }, { ...DEFAULT_SETTINGS, blockLauncherSentry: false }),
    false,
  );
});

test('shim omits disabled features', () => {
  const full = buildShim(['x.example'], {});
  assert.ok(full.includes(JAR_MARKER));
  assert.ok(full.includes(HARDEN_MARKER));
  assert.ok(full.includes('webRequest.onBeforeRequest'));

  const off = buildShim([], {
    jarPatch: false,
    hardening: false,
    networkBlock: false,
  });
  assert.ok(!off.includes(JAR_MARKER));
  assert.ok(!off.includes(HARDEN_MARKER));
  assert.ok(!off.includes('webRequest.onBeforeRequest'));
  assert.ok(off.includes('setPermissionRequestHandler'));
});
