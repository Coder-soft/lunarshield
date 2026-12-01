import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  cacheHome,
  sha256File,
  resolveAppImage,
  versionFromName,
  extractAppImage,
  readDesktopVersion,
  fmtBytes,
  log,
} from './util.mjs';
import { extractAsar } from './asar.mjs';
import { checkRules } from './patch.mjs';
import { RULES } from './rules.mjs';

const TRACKING_HOSTS = {
  'analytics.lunarclientprod.com': 'Launcher telemetry batch endpoint (/launcher/event/batch)',
  'analytics.lunarclientdev.com': 'Dev telemetry endpoint',
  'o923049.ingest.sentry.io': 'Sentry crash/error reporting (main + renderer)',
  'o923049.ingest.us.sentry.io': 'Sentry crash/error reporting (US ingest)',
  'content.overwolf.com': 'Overwolf ad consent / CMP',
  'api.styngr.com': 'Styngr radio service (account-linked)',
};

const URL_RE = /https?:\/\/[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%|-]+/g;

function scanHosts(dir) {
  const hosts = new Map();
  const roots = [
    path.join(dir, 'dist-electron', 'electron'),
    path.join(dir, 'dist', 'assets'),
  ];
  for (const root of roots) {
    let names;
    try {
      names = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.js')) continue;
      const text = fs.readFileSync(path.join(root, name), 'utf8');
      for (const m of text.matchAll(URL_RE)) {
        let url;
        try {
          url = new URL(m[0]);
        } catch {
          continue;
        }
        const key = url.host;
        if (!key || key === 'example.com') continue;
        hosts.set(key, (hosts.get(key) ?? 0) + 1);
      }
    }
  }
  return hosts;
}

const CONSTRUCTED_MARKERS = [
  ['launcher/event/batch', 'Launcher telemetry batch (analytics.lunarclientprod.com)'],
  ['/metadata/layout', 'Ad + promotion metadata (api.lunarclientprod.com/launcher)'],
  ['/metadata/misc', 'Launcher misc metadata incl. feature flags'],
  ['multiver-releases.lunarclientprod.com', 'Game artifact downloads'],
  ['launcher-releases.lunarclientprod.com', 'Launcher updater feed'],
  ['textures.lunarclientcdn.com', 'Cosmetics textures CDN'],
  ['gamedatafiles.lunarclientcdn.com', 'Game data files CDN'],
  ['thirdpartycache.lunarclientprod.com', 'Third-party mod cache'],
  ['launcher/launch', 'Launch API (authenticated)'],
];

function scanConstructed(dir) {
  const texts = [];
  for (const sub of ['dist-electron/electron', 'dist/assets']) {
    const root = path.join(dir, sub);
    let names;
    try {
      names = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.endsWith('.js')) texts.push(fs.readFileSync(path.join(root, name), 'utf8'));
    }
  }
  const blob = texts.join('\n');
  return CONSTRUCTED_MARKERS.filter(([m]) => blob.includes(m)).map(([marker, description]) => ({
    marker,
    description,
  }));
}

export async function inspect(options = {}) {
  const ai = resolveAppImage(options.appimage);
  const key = sha256File(ai.path).slice(0, 16);
  const base = path.join(cacheHome(), 'inspect', key);
  const root = path.join(base, 'squashfs-root');
  const asarPath = path.join(root, 'resources', 'app.asar');
  const appDir = path.join(base, 'app');

  if (!fs.existsSync(root)) {
    await extractAppImage(ai.path, root);
  }
  const version = readDesktopVersion(root) ?? versionFromName(ai.path) ?? 'unknown';

  if (!fs.existsSync(appDir)) {
    await extractAsar(asarPath, appDir, {
      unpackedRoot: path.join(root, 'resources', 'app.asar.unpacked'),
    });
  }
  const asarSha = sha256File(asarPath);

  log('');
  log('Lunar Client — static inspection');
  log('--------------------------------');
  log(`AppImage       : ${ai.path}`);
  log(`Launcher       : ${version}`);
  log(`AppImage size  : ${fmtBytes(fs.statSync(ai.path).size)}`);
  log(`app.asar sha256: ${asarSha}`);
  log('');

  const hosts = scanHosts(appDir);
  const tracking = [...hosts.entries()].filter(([h]) => h in TRACKING_HOSTS).sort((a, b) => b[1] - a[1]);

  log('Known telemetry / ad endpoints found in the bundle:');
  if (tracking.length === 0) log('  (none matched)');
  for (const [h, n] of tracking) {
    log(`  - ${h.padEnd(34)} x${String(n).padEnd(3)} ${TRACKING_HOSTS[h]}`);
  }
  const constructed = scanConstructed(appDir);
  if (constructed.length) {
    log('Constructed at runtime (not a literal URL):');
    for (const c of constructed) log(`  - ${c.marker.padEnd(28)} ${c.description}`);
  }
  log('');

  const { failures, skipped } = await checkRules(appDir);
  const required = RULES.filter((r) => r.required).length + 1; // + package.json rule
  const missing = failures;
  log(`Patch readiness: ${required - missing.length}/${required} required anchors found`);
  for (const f of missing) log(`  MISSING  ${f.id}: ${f.detail}`);
  for (const s of skipped) log(`  optional ${s.id}: ${s.detail}`);
  log('');

  log('What the launcher sends by default (recovered from the bundle):');
  log('  - analytics: installation_id, optional player_uuid, session_id,');
  log('    assetserver_session_id, cpu_architecture, operating_system,');
  log('    operating_system_release, launcher_version, updater_stream, online;');
  log('    plus ~40 event types (launch, auth, route, server, sidebar, mod,');
  log('    settings, content, profile import/export, ad view, promotion).');
  log('  - Sentry: crash + error reports, breadcrumbs and stack traces.');
  log('  - Overwolf: ad CMP/consent + CRN ad package; email hashes for ad capping.');
  log('');

  if (missing.length === 0) {
    log('Verdict: this build is patchable by lunar shield.');
  } else {
    log('Verdict: NOT fully patchable — anchors drifted. Update src/rules.mjs.');
  }
  log('');
  return { version, asarSha, hosts: [...hosts.entries()], failures };
}
