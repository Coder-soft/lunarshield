import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  dataHome,
  sha256File,
  versionFromName,
  extractAppImage,
  readDesktopVersion,
  resourcesForTarget,
  resolveTarget,
} from './util.mjs';
import { extractAsar } from './asar.mjs';
import { applyPatches } from './patch.mjs';
import { verifyPatches } from './verify.mjs';
import { loadSettings, normalize } from './settings.mjs';
import { lockPrivacySettings } from './privacy.mjs';
import { applyPerformanceProfile } from './perf.mjs';
import { applyVanillaMainMenu } from './menu.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JAR_RUNTIME_FILES = ['patch.cjs', 'install.cjs'];

/** Copy the lunar.jar runtime patcher into <resources>/lunarshield. */
async function installJarRuntime(resources) {
  const dest = path.join(resources, 'lunarshield');
  await fsp.mkdir(dest, { recursive: true });
  for (const f of JAR_RUNTIME_FILES) {
    await fsp.copyFile(path.join(HERE, 'jar', f), path.join(dest, f));
  }
}

/**
 * Brand the AppImage's embedded desktop entry so Gearlever (and the launcher's
 * own menu entry) show "Lunar Client (LunarShield)" instead of "Lunar Client".
 */
async function brandDesktop(root) {
  const desktopPath = path.join(root, 'lunarclient.desktop');
  let text;
  try {
    text = await fsp.readFile(desktopPath, 'utf8');
  } catch {
    return;
  }
  text = text
    .replace(/^Name=.*$/m, 'Name=Lunar Client (LunarShield)')
    .replace(/^Comment=.*$/m, 'Comment=Patched Lunar Client (ads and telemetry removed)')
    .replace(/^Icon=.*$/m, 'Icon=lunarshield');
  if (/^X-AppImage-Name=/m.test(text)) {
    text = text.replace(/^X-AppImage-Name=.*$/m, 'X-AppImage-Name=Lunar Client (LunarShield)');
  } else {
    text = `${text.trimEnd()}\nX-AppImage-Name=Lunar Client (LunarShield)\n`;
  }
  await fsp.writeFile(desktopPath, text);
  try {
    await fsp.copyFile(path.join(root, 'lunarclient.png'), path.join(root, 'lunarshield.png'));
  } catch {
    /* icon is optional */
  }
}

function readAppVersion(resources) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(resources, 'app', 'package.json'), 'utf8'));
    return pkg.version ?? null;
  } catch {
    return null;
  }
}

async function applyWithSettings({ appDir, resources, root, srcAsar, liveAsar, origAsar, unpacked, version, settings }) {
  const asarSha = sha256File(fs.existsSync(origAsar) ? origAsar : liveAsar);
  const source = fs.existsSync(origAsar) ? origAsar : liveAsar;
  if (!fs.existsSync(source)) throw new Error(`app.asar not found in ${resources}`);
  await extractAsar(source, appDir, {
    unpackedRoot: fs.existsSync(unpacked) ? unpacked : undefined,
  });
  if (fs.existsSync(liveAsar)) await fsp.rename(liveAsar, origAsar);
  await applyPatches(appDir, { version, asarSha256: asarSha, settings });
  const v = await verifyPatches(appDir);
  if (!v.ok) {
    throw new Error(
      'post-patch verification failed:\n' +
        v.checks
          .filter((c) => !c.ok)
          .map((c) => `  - ${c.id}: ${c.detail}`)
          .join('\n'),
    );
  }
  return asarSha;
}

async function prepareAppImage(ai, options, settings) {
  const aiSha = sha256File(ai.path);
  const key = aiSha.slice(0, 16);
  const versionDir = path.join(dataHome(), 'versions', key);
  const root = path.join(versionDir, 'squashfs-root');
  const resources = path.join(root, 'resources');
  const liveAsar = path.join(resources, 'app.asar');
  const origAsar = path.join(resources, 'app.asar.lunarshield-orig');
  const unpacked = path.join(resources, 'app.asar.unpacked');
  const appDir = path.join(resources, 'app');

  if (!fs.existsSync(root)) await extractAppImage(ai.path, root);
  const version = readDesktopVersion(root) ?? versionFromName(ai.path) ?? 'unknown';
  await installJarRuntime(resources);
  await brandDesktop(root);
  const privacy = settings.lockPrivacy ? lockPrivacySettings() : { updated: false, reason: 'disabled' };

  let needPatch =
    options.force || !fs.existsSync(appDir) || !fs.existsSync(path.join(appDir, '.lunarshield.json'));
  if (!needPatch) {
    const v = await verifyPatches(appDir);
    needPatch = !v.ok || JSON.stringify(normalize(v.manifest?.settings)) !== JSON.stringify(settings);
  }

  let asarSha;
  if (needPatch) {
    asarSha = await applyWithSettings({
      appDir,
      resources,
      root,
      srcAsar: fs.existsSync(origAsar) ? origAsar : liveAsar,
      liveAsar,
      origAsar,
      unpacked,
      version,
      settings,
    });
  } else {
    asarSha = sha256File(fs.existsSync(origAsar) ? origAsar : liveAsar);
  }

  return { kind: 'appimage', appImage: ai.path, version, root, appDir, asarSha, resources, privacy };
}

async function prepareAppDir(target, options, settings) {
  const resources = resourcesForTarget(target);
  const root = target.path;
  const appDir = path.join(resources, 'app');
  const liveAsar = path.join(resources, 'app.asar');
  const origAsar = path.join(resources, 'app.asar.lunarshield-orig');
  const unpacked = path.join(resources, 'app.asar.unpacked');

  if (!fs.existsSync(liveAsar) && !fs.existsSync(origAsar) && !fs.existsSync(appDir)) {
    throw new Error(`no app.asar / app directory under ${resources}`);
  }
  await installJarRuntime(resources);
  const privacy = settings.lockPrivacy ? lockPrivacySettings() : { updated: false, reason: 'disabled' };
  const version = readAppVersion(resources) ?? target.version ?? 'unknown';

  let needPatch =
    options.force || !fs.existsSync(appDir) || !fs.existsSync(path.join(appDir, '.lunarshield.json'));
  if (!needPatch) {
    const v = await verifyPatches(appDir);
    needPatch = !v.ok || JSON.stringify(normalize(v.manifest?.settings)) !== JSON.stringify(settings);
  }

  let asarSha;
  if (needPatch) {
    asarSha = await applyWithSettings({
      appDir,
      resources,
      root,
      srcAsar: fs.existsSync(origAsar) ? origAsar : liveAsar,
      liveAsar,
      origAsar,
      unpacked,
      version,
      settings,
    });
    if (process.platform === 'darwin') {
      // Modifying the bundle invalidates its signature; ad-hoc sign it again.
      spawnSync('codesign', ['--force', '--deep', '--sign', '-', target.path], { stdio: 'ignore' });
      spawnSync('xattr', ['-dr', 'com.apple.quarantine', target.path], { stdio: 'ignore' });
    }
  } else {
    asarSha = sha256File(fs.existsSync(origAsar) ? origAsar : liveAsar);
  }

  return { kind: 'app', appImage: target.path, version, root, appDir, asarSha, resources, privacy };
}

/**
 * Ensure a patched, runnable Lunar Client tree exists for a target.
 * Linux uses the per-AppImage extracted tree; Windows/macOS patch the
 * installed `resources/app.asar` in place (renamed to `.lunarshield-orig`).
 */
export async function prepare(options = {}) {
  const settings = normalize(options.settings ?? loadSettings());
  const target = resolveTarget(options);
  const result =
    target.kind === 'appimage'
      ? await prepareAppImage(target, options, settings)
      : await prepareAppDir(target, options, settings);
  // Video/cosmetic/JVM tuning is file-based, so it runs on every prepare
  // (idempotent) and covers launcher updates too.
  try {
    result.perf = applyPerformanceProfile(settings.perfProfile);
  } catch (e) {
    result.perf = { profile: settings.perfProfile, applied: false, changes: [], errors: [e.message] };
  }
  try {
    result.menu = applyVanillaMainMenu(settings.vanillaMainMenu);
  } catch (e) {
    result.menu = { enabled: settings.vanillaMainMenu, changes: [], errors: [e.message] };
  }
  return result;
}
