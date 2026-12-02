import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const TOOL = 'lunarshield';

export function dataHome() {
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg) return path.join(xdg, TOOL);
  return path.join(os.homedir(), '.local', 'share', TOOL);
}

export function cacheHome() {
  const xdg = process.env.XDG_CACHE_HOME;
  if (xdg) return path.join(xdg, TOOL);
  return path.join(os.homedir(), '.cache', TOOL);
}

export function sha256File(file) {
  const h = createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      h.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

const VERSION_RE = /Lunar Client-(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)-(?:ow|linux)[^/]*\.AppImage$/i;

export function versionFromName(file) {
  const m = path.basename(file).match(VERSION_RE);
  return m ? m[1] : null;
}

/** Look in the usual places for a Lunar Client AppImage. Newest mtime wins. */
export function findAppImages() {
  const home = os.homedir();
  const dirs = [
    process.cwd(),
    path.join(home, 'Downloads'),
    path.join(home, 'Applications'),
    path.join(home, 'AppImages'),
    path.join(home, 'Desktop'),
    path.join(home, '.local', 'bin'),
    '/opt',
  ];
  const found = [];
  const seen = new Set();
  for (const dir of dirs) {
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^Lunar Client-.*\.AppImage$/i.test(name)) continue;
      const full = path.join(dir, name);
      if (seen.has(full)) continue;
      try {
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        seen.add(full);
        found.push({ path: full, mtime: st.mtimeMs, size: st.size, version: versionFromName(full) });
      } catch {
        /* ignore */
      }
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime);
}

export function resolveAppImage(explicit) {
  if (explicit) {
    const p = path.resolve(explicit);
    if (!fs.existsSync(p)) throw new Error(`AppImage not found: ${p}`);
    return { path: p, version: versionFromName(p), size: fs.statSync(p).size };
  }
  const all = findAppImages();
  if (all.length === 0) {
    throw new Error(
      'No Lunar Client AppImage found. Pass --appimage /path/to/"Lunar Client-X.Y.Z-ow.AppImage".',
    );
  }
  return all[0];
}

/** Extract the AppImage using its own built-in runtime (no FUSE, no tools). */
export async function extractAppImage(appImagePath, destDir, version) {
  await fsp.mkdir(path.dirname(destDir), { recursive: true });
  await fsp.mkdir(cacheHome(), { recursive: true });
  const tmp = await fsp.mkdtemp(path.join(cacheHome(), 'extract-'));
  try {
    const copy = path.join(tmp, 'lunar.AppImage');
    await fsp.copyFile(appImagePath, copy);
    await fsp.chmod(copy, 0o755);
    const res = spawnSync(copy, ['--appimage-extract'], {
      cwd: tmp,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (res.status !== 0) {
      throw new Error(`AppImage extraction failed (exit ${res.status}): ${res.stderr || res.stdout}`);
    }
    const root = path.join(tmp, 'squashfs-root');
    if (!fs.existsSync(root)) throw new Error('AppImage extraction produced no squashfs-root');
    await fsp.rm(destDir, { recursive: true, force: true });
    await fsp.rename(root, destDir);
    return destDir;
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

export function readDesktopVersion(appDir) {
  try {
    const text = fs.readFileSync(path.join(appDir, 'lunarclient.desktop'), 'utf8');
    const m = text.match(/^X-AppImage-Version=(.+)$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

/** Installed app directories: Windows installer and macOS .app bundles. */
export function findTargets() {
  const out = [];
  const push = (kind, p) => {
    try {
      const st = fs.statSync(p);
      out.push({ kind, path: p, version: versionFromName(p), mtime: st.mtimeMs });
    } catch {
      /* ignore */
    }
  };

  if (process.platform === 'linux') {
    for (const a of findAppImages()) out.push({ kind: 'appimage', path: a.path, version: a.version, mtime: a.mtime });
  } else if (process.platform === 'darwin') {
    const home = os.homedir();
    for (const p of [
      '/Applications/Lunar Client.app',
      path.join(home, 'Applications', 'Lunar Client.app'),
    ]) {
      push('app', p);
    }
  } else if (process.platform === 'win32') {
    const bases = [
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'lunarclient'),
      process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Lunar Client'),
      process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Lunar Client'),
    ];
    for (const b of bases) {
      if (b && fs.existsSync(path.join(b, 'resources', 'app.asar'))) push('app', b);
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export function resourcesForTarget(target) {
  if (target.kind === 'app' && process.platform === 'darwin') {
    return path.join(target.path, 'Contents', 'Resources');
  }
  return path.join(target.path, 'resources');
}

export function launchForTarget(target) {
  if (target.kind === 'app' && process.platform === 'darwin') {
    return { cmd: 'open', args: [target.path] };
  }
  if (target.kind === 'app' && process.platform === 'win32') {
    const exe = path.join(target.path, 'lunarclient.exe');
    return { cmd: fs.existsSync(exe) ? exe : path.join(target.path, 'Lunar Client.exe'), args: [] };
  }
  const appRun = path.join(target.path, 'AppRun');
  if (fs.existsSync(appRun)) return { cmd: appRun, args: [] };
  return { cmd: path.join(target.path, 'lunarclient'), args: [] };
}

export function resolveTarget({ appimage, target } = {}) {
  if (appimage) {
    const p = path.resolve(appimage);
    if (!fs.existsSync(p)) throw new Error(`target not found: ${p}`);
    const kind = p.toLowerCase().endsWith('.appimage') ? 'appimage' : 'app';
    return { kind, path: p, version: versionFromName(p) };
  }
  if (target) {
    const p = path.resolve(target);
    if (!fs.existsSync(p)) throw new Error(`target not found: ${p}`);
    const kind = fs.statSync(p).isDirectory() ? 'app' : 'appimage';
    return { kind, path: p, version: versionFromName(p) };
  }
  const all = findTargets();
  if (all.length === 0) {
    throw new Error(
      'No Lunar Client install found. Pass --appimage /path/to/AppImage or --target /path/to/install.',
    );
  }
  return all[0];
}

export function which(cmd) {
  const res = spawnSync('sh', ['-lc', `command -v ${cmd}`], { encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : null;
}

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '?';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function log(msg = '') {
  process.stdout.write(`${msg}\n`);
}

export function warn(msg = '') {
  process.stderr.write(`${msg}\n`);
}
