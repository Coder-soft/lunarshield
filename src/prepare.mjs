import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  dataHome,
  sha256File,
  resolveAppImage,
  versionFromName,
  extractAppImage,
  readDesktopVersion,
  fmtBytes,
} from './util.mjs';
import { extractAsar } from './asar.mjs';
import { applyPatches } from './patch.mjs';
import { verifyPatches } from './verify.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JAR_RUNTIME_FILES = ['patch.cjs', 'install.cjs'];

/** Copy the lunar.jar runtime patcher next to the Electron resources. */
async function installJarRuntime(root) {
  const dest = path.join(root, 'resources', 'lunarshield');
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

/**
 * Ensure a patched, runnable Lunar Client tree exists for an AppImage.
 * The runnable tree lives under the user's data dir, keyed by AppImage hash,
 * so each new launcher build gets its own directory and nothing is mutated
 * in place.
 */
export async function prepare(options = {}) {
  const ai = resolveAppImage(options.appimage);
  const aiSha = sha256File(ai.path);
  const key = aiSha.slice(0, 16);
  const versionDir = path.join(dataHome(), 'versions', key);
  const root = path.join(versionDir, 'squashfs-root');
  const resources = path.join(root, 'resources');
  const liveAsar = path.join(resources, 'app.asar');
  const origAsar = path.join(resources, 'app.asar.lunarshield-orig');
  const unpacked = path.join(resources, 'app.asar.unpacked');
  const appDir = path.join(resources, 'app');

  if (!fs.existsSync(root)) {
    await extractAppImage(ai.path, root);
  }
  const version = readDesktopVersion(root) ?? versionFromName(ai.path) ?? 'unknown';
  await installJarRuntime(root);
  await brandDesktop(root);

  let needPatch =
    options.force ||
    !fs.existsSync(appDir) ||
    !fs.existsSync(path.join(appDir, '.lunarshield.json'));

  if (!needPatch) {
    const v = await verifyPatches(appDir);
    needPatch = !v.ok;
    if (!needPatch && options.hardening) {
      const have = v.manifest?.hardening ?? {};
      const want = options.hardening;
      if (
        (have.hardening !== false) !== (want.hardening !== false) ||
        Boolean(have.sandbox) !== Boolean(want.sandbox) ||
        Boolean(have.noDevtools) !== Boolean(want.noDevtools)
      ) {
        needPatch = true;
      }
    }
  }

  if (needPatch) {
    const src = fs.existsSync(origAsar) ? origAsar : liveAsar;
    if (!fs.existsSync(src)) {
      throw new Error(`app.asar not found in ${resources}`);
    }
    const asarSha = sha256File(src);
    await extractAsar(src, appDir, {
      unpackedRoot: fs.existsSync(unpacked) ? unpacked : undefined,
    });
    if (fs.existsSync(liveAsar)) await fsp.rename(liveAsar, origAsar);

    await applyPatches(appDir, {
      version,
      asarSha256: asarSha,
      hardening: options.hardening,
    });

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
  }

  const asarSha = fs.existsSync(origAsar) ? sha256File(origAsar) : sha256File(liveAsar);
  return { appImage: ai.path, version, root, appDir, asarSha, resources };
}
