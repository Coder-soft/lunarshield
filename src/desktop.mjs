import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { dataHome } from './util.mjs';

export const DEFAULT_REPO = 'Coder-soft/lunarshield';

export async function latestRelease(repo = DEFAULT_REPO) {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { 'User-Agent': 'lunarshield', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`GitHub API returned HTTP ${res.status}`);
    const json = await res.json();
    const asset = (json.assets ?? []).find((a) => a.name.endsWith('.AppImage'));
    if (!asset) throw new Error('latest release has no AppImage asset');
    return { tag: json.tag_name, name: asset.name, url: asset.browser_download_url, size: asset.size, repo };
  } catch (e) {
    // Fall back to an authenticated `gh` (avoids anonymous rate limits).
    const r = spawnSync('gh', ['release', 'view', '--repo', repo, '--json', 'tagName,assets'], {
      encoding: 'utf8',
    });
    if (r.status !== 0) throw e;
    const json = JSON.parse(r.stdout);
    const asset = (json.assets ?? []).find((a) => a.name.endsWith('.AppImage'));
    if (!asset) throw e;
    return { tag: json.tagName, name: asset.name, url: asset.url, size: asset.size, repo };
  }
}

async function download(release, dest) {
  try {
    const res = await fetch(release.url, {
      headers: { 'User-Agent': 'lunarshield' },
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tmp = `${dest}.part`;
    await fsp.writeFile(tmp, Buffer.from(await res.arrayBuffer()));
    await fsp.rename(tmp, dest);
    return;
  } catch (e) {
    const dir = path.dirname(dest);
    const r = spawnSync(
      'gh',
      [
        'release',
        'download',
        release.tag,
        '--repo',
        release.repo,
        '--pattern',
        release.name,
        '--dir',
        dir,
        '--clobber',
      ],
      { encoding: 'utf8' },
    );
    if (r.status !== 0) throw new Error(`download failed: ${e.message}; gh: ${(r.stderr || '').trim()}`);
    const downloaded = path.join(dir, release.name);
    if (path.resolve(downloaded) !== path.resolve(dest)) await fsp.rename(downloaded, dest);
  }
}

function extractIcon(appImage, out) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-icon-'));
  try {
    spawnSync(appImage, ['--appimage-extract', 'lunarclient.png'], { cwd: tmp, stdio: 'ignore' });
    let src = path.join(tmp, 'squashfs-root', 'lunarclient.png');
    if (!fs.existsSync(src)) {
      // Some AppImage runtimes ignore the pattern; fall back to a full extract.
      spawnSync(appImage, ['--appimage-extract'], { cwd: tmp, stdio: 'ignore' });
      src = path.join(tmp, 'squashfs-root', 'lunarclient.png');
    }
    if (fs.existsSync(src)) fs.copyFileSync(src, out);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function gearleverAvailable() {
  const r = spawnSync('flatpak', ['info', 'it.mijorus.gearlever'], { stdio: 'ignore' });
  return r.status === 0;
}

function gearleverInstalled() {
  const r = spawnSync(
    'flatpak',
    ['run', 'it.mijorus.gearlever', '--list-installed', '--json'],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) return [];
  try {
    return JSON.parse(r.stdout).installed ?? [];
  } catch {
    return [];
  }
}

function removeOldGearleverEntries() {
  const old = gearleverInstalled().filter((a) =>
    String(a.name ?? '').startsWith('Lunar Client (LunarShield)'),
  );
  for (const a of old) {
    spawnSync('flatpak', ['run', 'it.mijorus.gearlever', '--remove', a.path, '--yes'], {
      stdio: 'ignore',
    });
  }
}

/**
 * Install a patched Lunar Client into the user's application menu.
 * Defaults to the latest GitHub release. Pass `appImage` to use a local,
 * already-patched AppImage instead. If Gearlever is installed it is used to
 * integrate the AppImage; otherwise a desktop entry is written directly.
 */
export async function installDesktop({ repo = DEFAULT_REPO, appImage, force = false, manual = false } = {}) {
  const appDir = path.join(dataHome(), 'app');
  await fsp.mkdir(appDir, { recursive: true });
  const dest = path.join(appDir, 'LunarClient-patched.AppImage');

  let release = null;
  if (appImage) {
    await fsp.copyFile(path.resolve(appImage), dest);
  } else {
    release = await latestRelease(repo);
    if (force || !fs.existsSync(dest)) {
      await download(release, dest);
    }
  }
  await fsp.chmod(dest, 0o755);

  if (!manual && gearleverAvailable()) {
    // Replace any previous LunarShield build so versions don't pile up.
    removeOldGearleverEntries();
    const r = spawnSync(
      'flatpak',
      ['run', 'it.mijorus.gearlever', '--integrate', dest, '--yes'],
      { stdio: 'inherit' },
    );
    if (r.status === 0) {
      // Gearlever now owns the menu entry; drop any duplicates we wrote before.
      for (const name of ['lunarshield.desktop', 'lunarclient.desktop']) {
        try {
          fs.rmSync(path.join(os.homedir(), '.local', 'share', 'applications', name), { force: true });
        } catch {
          /* ignore */
        }
      }
      spawnSync('update-desktop-database', [path.join(os.homedir(), '.local', 'share', 'applications')], {
        stdio: 'ignore',
      });
      return { dest, entry: null, icon: null, release, gearlever: true };
    }
    // fall through to a manual desktop entry if Gearlever failed
  }

  const iconDir = path.join(os.homedir(), '.local', 'share', 'icons', 'hicolor', '1024x1024', 'apps');
  await fsp.mkdir(iconDir, { recursive: true });
  const icon = path.join(iconDir, 'lunarshield.png');
  try {
    extractIcon(dest, icon);
  } catch {
    /* icon is optional */
  }

  const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
  await fsp.mkdir(appsDir, { recursive: true });
  const entry = path.join(appsDir, 'lunarshield.desktop');
  const desktop = `[Desktop Entry]
Type=Application
Version=1.0
Name=Lunar Client (LunarShield)
GenericName=Minecraft Client
Comment=Patched Lunar Client — ads and telemetry removed
Exec="${dest}" %U
TryExec=${dest}
Icon=lunarshield
Terminal=false
Categories=Game;
StartupWMClass=lunarclient
`;
  await fsp.writeFile(entry, desktop);
  spawnSync('update-desktop-database', [appsDir], { stdio: 'ignore' });

  return { dest, entry, icon: fs.existsSync(icon) ? icon : null, release };
}
