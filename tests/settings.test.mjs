import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS, normalize, ruleEnabled } from '../src/settings.mjs';
import { buildShim, JAR_MARKER, HARDEN_MARKER } from '../src/inject.mjs';
import { lockPrivacySettings } from '../src/privacy.mjs';
import { resolveTarget, resourcesForTarget } from '../src/util.mjs';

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

test('shim injects the banner and privacy lock when enabled', () => {
  const on = buildShim([], {
    ui: { showBanner: true, lockPrivacy: true, hideSidebarLabels: ['Launchpad'], hideLaunchpadNews: true, showVersionsOnLaunchpad: true },
  });
  assert.ok(on.includes('lunarshield-banner'));
  assert.ok(on.includes('Disabled by LunarShield'));
  assert.ok(on.includes('Launchpad'));
  assert.ok(on.includes('Latest News'));
  assert.ok(on.includes('Your Versions & Profiles'));

  const off = buildShim([], {
    ui: { showBanner: false, lockPrivacy: false, hideSidebarLabels: [] },
  });
  assert.ok(!off.includes('lunarshield-banner'));
  assert.ok(!off.includes('Disabled by LunarShield'));
});

test('normalize filters sidebar items to known labels', () => {
  const s = normalize({ hideSidebarItems: ['Servers', 'Nope', 'Servers'] });
  assert.deepEqual(s.hideSidebarItems, ['Servers']);
});

test('hide launchpad news forces versions section off', () => {
  const s = normalize({ hideLaunchpadNews: true, showVersionsOnLaunchpad: true });
  assert.equal(s.showVersionsOnLaunchpad, false);
  const on = normalize({ hideLaunchpadNews: false, showVersionsOnLaunchpad: true });
  assert.equal(on.showVersionsOnLaunchpad, true);
});

test('privacy lock rewrites the launcher settings file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-priv-'));
  fs.mkdirSync(path.join(dir, 'settings'), { recursive: true });
  const file = path.join(dir, 'settings', 'launcher.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ settings: { lastSeenVisibility: 1, radio: { playingVisibility: 1 } } }),
  );
  const old = process.env.LUNAR_CLIENT_DIRECTORY;
  process.env.LUNAR_CLIENT_DIRECTORY = dir;
  try {
    const r = lockPrivacySettings();
    assert.equal(r.updated, true);
    const s = JSON.parse(fs.readFileSync(file, 'utf8')).settings;
    assert.equal(s.lastSeenVisibility, 2);
    assert.equal(s.countryFlagVisibility, 3);
    assert.equal(s.allowFriendRequests, false);
    assert.equal(s.defaultScreenshotUploadPrivacy, 3);
    assert.equal(s.incomingGiftPrivacy, 3);
    assert.equal(s.wrappedLeaderboardVisibility, 2);
    assert.equal(s.cosmeticOwnershipVisibility, 2);
    assert.equal(s.radio.playingVisibility, 2);
  } finally {
    if (old === undefined) delete process.env.LUNAR_CLIENT_DIRECTORY;
    else process.env.LUNAR_CLIENT_DIRECTORY = old;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveTarget treats an app directory as an installed target', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-target-'));
  fs.mkdirSync(path.join(dir, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'resources', 'app.asar'), 'x');
  try {
    const t = resolveTarget({ target: dir });
    assert.equal(t.kind, 'app');
    assert.equal(resourcesForTarget(t), path.join(dir, 'resources'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
