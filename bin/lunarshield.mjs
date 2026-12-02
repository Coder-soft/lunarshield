#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { RULES, PACKAGE_JSON_PATCH, BLOCKED_PATTERNS } from '../src/rules.mjs';
import { prepare } from '../src/prepare.mjs';
import { inspect } from '../src/inspect.mjs';
import { verifyPatches } from '../src/verify.mjs';
import { installDesktop, DEFAULT_REPO } from '../src/desktop.mjs';
import {
  DEFAULT_SETTINGS,
  PERF_PROFILES,
  SETTING_LABELS,
  loadSettings,
  saveSettings,
  settingsPath,
  normalize,
} from '../src/settings.mjs';
import { applyPerformanceProfile, PERF_LABELS, gameDir, lunarProfileDirs } from '../src/perf.mjs';
import {
  dataHome,
  cacheHome,
  resolveAppImage,
  findAppImages,
  findTargets,
  resolveTarget,
  resourcesForTarget,
  launchForTarget,
  versionFromName,
  readDesktopVersion,
  sha256File,
  fmtBytes,
  log,
  warn,
} from '../src/util.mjs';

const REPO_DIR = path.resolve(new URL('..', import.meta.url).pathname);

const HELP = `lunarshield — audit + de-ad/de-track + harden the Lunar Client Linux client

Usage:
  lunarshield inspect [--appimage PATH]         Static audit: endpoints, data, anchors
  lunarshield patch   [--appimage PATH] [--force]
                                                Extract + patch into a private tree
  lunarshield run     [--appimage PATH] [--force] [-- ARGS...]
                                                Patch if needed, then launch
  lunarshield verify  [--appimage PATH] [--dir PATH]
                                                Check that a tree is fully patched
  lunarshield status  [--json] [--appimage PATH]
                                                Detected version + patch state + settings
  lunarshield settings [get|set KEY=BOOL ...|reset]
                                                Read/write the saved patch settings
  lunarshield perf    [off|balanced|max] [--dry-run]
                                                Apply (or undo) the FPS profile to options.txt,
                                                Lunar performance/cosmetic settings and the JVM GC
  lunarshield autopatch [--force] [--desktop] [--appimage PATH]
                                                Patch every detected AppImage with saved settings
  lunarshield rules                             List every patch rule
  lunarshield doctor                            Environment + discovery check
  lunarshield gui                               Open the settings GUI (if built)
  lunarshield install-desktop [--appimage PATH] [--repo OWNER/NAME] [--force] [--manual]
                                                Put the patched client in the app menu (Gearlever if present)

Options:
  --appimage PATH   Explicit Lunar Client-*.AppImage (otherwise auto-detected)
  --target PATH     Explicit installed app dir / .app bundle (Windows/macOS/Linux)
  --force           Re-extract and re-patch (after a launcher update)
  --dir PATH        (verify) check this extracted app/ directory directly
  --json            (status) machine-readable output
  --desktop         (autopatch) also install the auto-patching menu launcher
  --no-ads          Do not block launcher ads
  --no-analytics    Do not block launcher analytics
  --no-sentry       Do not block launcher Sentry
  --no-ingame       Do not patch in-game lunar.jar telemetry
  --no-network      Do not install the network deny-list
  --no-harden       Disable the extra Electron hardening layer
  --sandbox         Force Electron renderer sandbox (app.enableSandbox)
  --no-devtools     Close devtools windows in the patched app
  --keep-desktop-entry  Let the launcher write its own menu entry
  -h, --help        Show this help
  -V, --version     Print version

Settings are saved to ${settingsPath()} and are reused on every patch.
The original AppImage is never modified.
`;

function parseArgs(argv) {
  const opts = { _: [], passthrough: [] };
  let i = 0;
  for (; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--') {
      opts.passthrough = argv.slice(i + 1);
      break;
    }
    if (a === '--appimage') opts.appimage = argv[++i];
    else if (a === '--target') opts.target = argv[++i];
    else if (a === '--dir') opts.dir = argv[++i];
    else if (a === '--repo') opts.repo = argv[++i];
    else if (a === '--force') opts.force = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--desktop') opts.desktop = true;
    else if (a === '--manual') opts.manual = true;
    else if (a === '--no-harden') opts.noHarden = true;
    else if (a === '--sandbox') opts.sandbox = true;
    else if (a === '--no-devtools') opts.noDevtools = true;
    else if (a === '--no-ads') opts.noAds = true;
    else if (a === '--no-analytics') opts.noAnalytics = true;
    else if (a === '--no-sentry') opts.noSentry = true;
    else if (a === '--no-ingame') opts.noIngame = true;
    else if (a === '--no-network') opts.noNetwork = true;
    else if (a === '--keep-desktop-entry') opts.keepDesktopEntry = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-V' || a === '--version') opts.version = true;
    else opts._.push(a);
  }
  return opts;
}

/** Load saved settings and apply one-shot CLI overrides. */
function settingsFromArgs(opts) {
  const s = loadSettings();
  if (opts.noAds) s.blockLauncherAds = false;
  if (opts.noAnalytics) s.blockLauncherAnalytics = false;
  if (opts.noSentry) s.blockLauncherSentry = false;
  if (opts.noIngame) s.blockInGameTelemetry = false;
  if (opts.noNetwork) s.networkBlock = false;
  if (opts.noHarden) s.hardening = false;
  if (opts.sandbox) s.sandbox = true;
  if (opts.noDevtools) s.noDevtools = true;
  if (opts.keepDesktopEntry) s.disableLauncherDesktopEntry = false;
  return normalize(s);
}

function parseBool(v) {
  const x = String(v).toLowerCase();
  if (['1', 'true', 'on', 'yes', 'y'].includes(x)) return true;
  if (['0', 'false', 'off', 'no', 'n'].includes(x)) return false;
  throw new Error(`not a boolean: ${v}`);
}

function printRules() {
  log('');
  log('Patch rules');
  log('-----------');
  let n = 0;
  for (const r of RULES) {
    n += 1;
    const tag = r.required ? 'required' : 'optional';
    log(`${String(n).padStart(2)}. [${tag}] (${r.group}) ${r.title}`);
    log(`    id: ${r.id}`);
  }
  n += 1;
  log(`${String(n).padStart(2)}. [ads] ${PACKAGE_JSON_PATCH.title}`);
  log(`    id: ${PACKAGE_JSON_PATCH.id}`);
  log('');
  log('Network deny-list installed by the shim:');
  for (const p of BLOCKED_PATTERNS) log(`  - ${p}`);
  log('');
}

async function cmdInspect(opts) {
  await inspect(opts);
}

async function cmdPatch(opts) {
  const settings = settingsFromArgs(opts);
  const p = await prepare({ ...opts, settings });
  const v = await verifyPatches(p.appDir);
  log('');
  log(`Launcher ${p.version} patched`);
  log(`  tree    : ${p.root}`);
  log(`  app dir : ${p.appDir}`);
  log(`  asar    : ${p.asarSha}`);
  log(`  checks  : ${v.checks.filter((c) => c.ok).length}/${v.checks.length} passed`);
  log(`  settings: ${describeSettings(settings)}`);
  if (p.perf) {
    log(
      `  perf    : ${p.perf.profile}${p.perf.changes.length ? ` (${p.perf.changes.length} value(s) updated)` : ' (already applied)'}`,
    );
    for (const e of p.perf.errors ?? []) warn(`    ${e}`);
  }
  if (p.menu) {
    log(
      `  menu    : ${p.menu.enabled ? 'vanilla' : 'Lunar'}${p.menu.changes.length ? ` (${p.menu.changes.length} profile(s) updated)` : ' (already applied)'}`,
    );
    for (const e of p.menu.errors ?? []) warn(`    ${e}`);
  }
  log('');
  log(`Launch it with:  lunarshield run --appimage "${p.appImage}"`);
  log('');
}

function describeSettings(s) {
  const on = Object.entries(SETTING_LABELS)
    .filter(([k]) => k !== 'perfProfile' && s[k])
    .map(([, label]) => label);
  if (s.perfProfile && s.perfProfile !== 'off') on.push(`performance:${s.perfProfile}`);
  return on.length ? on.join(', ') : 'none';
}

async function cmdVerify(opts) {
  if (opts.dir) {
    const dir = path.resolve(opts.dir);
    const v = await verifyPatches(dir);
    log(`Verifying ${dir}`);
    for (const c of v.checks) log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.id}${c.ok ? '' : ` — ${c.detail}`}`);
    log('');
    if (!v.ok) {
      warn('Tree is not fully patched.');
      process.exitCode = 1;
    } else {
      log('Tree is fully patched.');
    }
    return;
  }
  const settings = settingsFromArgs(opts);
  const p = await prepare({ ...opts, settings });
  const v = await verifyPatches(p.appDir);
  for (const c of v.checks) log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.id}${c.ok ? '' : ` — ${c.detail}`}`);
  log('');
  if (!v.ok) {
    warn('Tree is not fully patched.');
    process.exitCode = 1;
  } else {
    log(`Launcher ${p.version}: fully patched.`);
  }
}

async function cmdRun(opts) {
  const settings = settingsFromArgs(opts);
  const p = await prepare({ ...opts, settings });
  const launch =
    p.kind === 'appimage'
      ? { cmd: path.join(p.root, 'AppRun'), args: [] }
      : launchForTarget({ kind: p.kind, path: p.root });
  if (launch.cmd !== 'open' && !fs.existsSync(launch.cmd)) {
    throw new Error(`launcher executable missing: ${launch.cmd}`);
  }
  const spawnArgs =
    process.platform === 'darwin' && p.kind === 'app'
      ? ['-a', p.root, ...(opts.passthrough.length ? ['--args', ...opts.passthrough] : [])]
      : [...launch.args, ...opts.passthrough];

  // Electron picks the Wayland backend when the session says "wayland", even
  // if WAYLAND_DISPLAY is missing/stale (no socket). That aborts with
  // "The platform failed to initialize. Exiting." Force X11 when Wayland
  // cannot actually be reached and an X display exists.
  if (
    process.platform === 'linux' &&
    !spawnArgs.some((a) => a.startsWith('--ozone-platform')) &&
    process.env.DISPLAY
  ) {
    const wl = process.env.WAYLAND_DISPLAY;
    const runtime = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? ''}`;
    let waylandOk = false;
    if (wl) {
      const candidates = path.isAbsolute(wl) ? [wl] : [path.join(runtime, wl), path.join('/tmp', wl)];
      waylandOk = candidates.some((c) => {
        try {
          return fs.existsSync(c);
        } catch {
          return false;
        }
      });
    }
    if (!waylandOk) {
      spawnArgs.push('--ozone-platform=x11');
      log('  display : Wayland socket unavailable, using X11');
    }
  }
  log(`Starting Lunar Client ${p.version} (patched)`);
  log(`  ${p.root}`);
  log('');
  const child = spawn(launch.cmd, spawnArgs, {
    cwd: p.root,
    stdio: 'inherit',
    env: {
      ...process.env,
      APPDIR: p.kind === 'appimage' ? p.root : process.env.APPDIR,
      APPIMAGE: p.kind === 'appimage' ? launch.cmd : process.env.APPIMAGE,
      LUNARSHIELD: '1',
    },
  });
  const code = await new Promise((resolve) => {
    child.on('exit', (c, s) => resolve(c ?? (s ? 1 : 0)));
    child.on('error', (e) => {
      warn(`failed to start: ${e.message}`);
      resolve(1);
    });
  });
  process.exitCode = code;
}

async function collectStatus(opts) {
  const target = resolveTarget({ appimage: opts.appimage, target: opts.target });
  let root;
  let appDir;
  if (target.kind === 'appimage') {
    const key = sha256File(target.path).slice(0, 16);
    root = path.join(dataHome(), 'versions', key, 'squashfs-root');
    appDir = path.join(root, 'resources', 'app');
  } else {
    root = target.path;
    appDir = path.join(resourcesForTarget(target), 'app');
  }
  const patched = fs.existsSync(path.join(appDir, '.lunarshield.json'));
  let verify = null;
  let version = target.version ?? null;
  if (patched) {
    try {
      const v = await verifyPatches(appDir);
      verify = { ok: v.ok, total: v.checks.length, failed: v.checks.filter((c) => !c.ok).map((c) => c.id) };
    } catch (e) {
      verify = { ok: false, total: 0, failed: [e.message] };
    }
    try {
      version = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8')).version ?? version;
    } catch {
      /* keep target version */
    }
  }
  if (target.kind === 'appimage') version = version ?? readDesktopVersion(root);
  return {
    kind: target.kind,
    path: target.path,
    version,
    key: target.kind === 'appimage' ? sha256File(target.path).slice(0, 16) : null,
    root,
    patched,
    verify,
  };
}

async function cmdStatus(opts) {
  const settings = loadSettings();
  let selected = null;
  let error = null;
  try {
    selected = await collectStatus(opts);
  } catch (e) {
    error = e.message;
  }
  const payload = {
    node: process.version,
    repo: REPO_DIR,
    settingsPath: settingsPath(),
    settings,
    appImages: findTargets().map((t) => ({ kind: t.kind, path: t.path, version: t.version })),
    selected,
    error,
  };
  if (opts.json) {
    log(JSON.stringify(payload, null, 2));
    return;
  }
  log('');
  log('LunarShield status');
  log('------------------');
  log(`settings : ${settingsPath()}`);
  for (const [k, label] of Object.entries(SETTING_LABELS)) {
    if (k === 'perfProfile') {
      log(`  [${String(settings.perfProfile).padEnd(8)}] ${label}`);
    } else {
      log(`  ${settings[k] ? '[on ]' : '[off]'} ${label}`);
    }
  }
  log('');
  if (error) log(`launcher : ${error}`);
  else {
    log(`launcher : ${selected.path}`);
    log(`version  : ${selected.version ?? '?'}`);
    log(`patched  : ${selected.patched ? 'yes' : 'no'}`);
    if (selected.verify) {
      log(`verify   : ${selected.verify.ok ? 'ok' : 'FAILED'} (${selected.verify.total} checks)`);
    }
  }
  log('');
}

async function cmdSettings(opts) {
  const sub = opts._[1] ?? 'get';
  if (sub === 'set') {
    const patch = {};
    for (const pair of opts._.slice(2)) {
      const eq = pair.indexOf('=');
      if (eq === -1) throw new Error(`expected KEY=VALUE, got "${pair}"`);
      const key = pair.slice(0, eq);
      if (!(key in DEFAULT_SETTINGS)) throw new Error(`unknown setting: ${key}`);
      const raw = pair.slice(eq + 1);
      if (key === 'hideSidebarItems') {
        patch[key] = raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      } else if (key === 'perfProfile') {
        if (!PERF_PROFILES.includes(raw)) {
          throw new Error(`perfProfile must be one of: ${PERF_PROFILES.join(', ')}`);
        }
        patch[key] = raw;
      } else {
        patch[key] = parseBool(raw);
      }
    }
    const s = saveSettings(patch);
    log(JSON.stringify(s, null, 2));
    return;
  }
  if (sub === 'reset') {
    const s = saveSettings(DEFAULT_SETTINGS);
    log(JSON.stringify(s, null, 2));
    return;
  }
  log(JSON.stringify(loadSettings(), null, 2));
}

async function cmdPerf(opts) {
  const requested = opts._[1] ?? loadSettings().perfProfile;
  if (!PERF_PROFILES.includes(requested)) {
    throw new Error(`unknown profile "${requested}" (expected ${PERF_PROFILES.join(', ')})`);
  }
  if (opts.dryRun) {
    log(`Would apply performance profile "${requested}" (${PERF_LABELS[requested] ?? ''})`);
    log(`  game dir : ${gameDir()}`);
    log(`  profiles : ${lunarProfileDirs().length || 0}`);
    return;
  }
  const saved = saveSettings({ perfProfile: requested });
  const report = applyPerformanceProfile(saved.perfProfile);
  log('');
  log(`Performance profile: ${report.profile}`);
  if (report.changes.length === 0) log('  already applied — nothing to change');
  for (const c of report.changes) {
    log(`  ${path.basename(c.file)}  ${c.key}: ${c.from ?? '(unset)'} -> ${c.to ?? '(unset)'}`);
  }
  for (const e of report.errors) warn(`  ${e}`);
  log('');
}

function writeAutoLauncher() {
  const nodePath = process.env.LUNARSHIELD_NODE ?? process.execPath;
  const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
  fs.mkdirSync(appsDir, { recursive: true });
  const entry = path.join(appsDir, 'lunarshield-auto.desktop');
  const exec = `"${nodePath}" "${path.join(REPO_DIR, 'bin', 'lunarshield.mjs')}" run`;
  const desktop = `[Desktop Entry]
Type=Application
Version=1.0
Name=Lunar Client (LunarShield Auto)
GenericName=Minecraft Client
Comment=Patched Lunar Client — re-applies your saved LunarShield settings on every launch
Exec=${exec} %U
Terminal=false
Categories=Game;
StartupWMClass=lunarclient
`;
  fs.writeFileSync(entry, desktop);
  spawnSync('update-desktop-database', [appsDir], { stdio: 'ignore' });
  return entry;
}

async function cmdAutopatch(opts) {
  const settings = settingsFromArgs(opts);
  const list = findTargets();
  if (list.length === 0) throw new Error('no Lunar Client install found');
  log('');
  log('Auto-patching detected installs with saved settings:');
  for (const t of list) {
    const p = await prepare({ target: t.path, settings, force: opts.force });
    const v = await verifyPatches(p.appDir);
    log(`  ${p.version ?? t.version ?? '?'}: ${v.ok ? 'patched' : 'FAILED'} (${t.path})`);
  }
  if (opts.desktop) {
    const entry = writeAutoLauncher();
    log(`  auto launcher: ${entry}`);
  }
  log('');
}

async function cmdInstallDesktop(opts) {
  const r = await installDesktop({
    repo: opts.repo ?? DEFAULT_REPO,
    appImage: opts.appimage,
    force: opts.force,
    manual: opts.manual,
  });
  log('');
  if (r.gearlever) {
    log('Integrated through Gearlever.');
    log(`  binary : ${r.dest}`);
    if (r.release) log(`  release: ${r.release.tag} (${r.release.name})`);
    log('');
    log('Search for "Lunar Client (LunarShield)" in your launcher or Gearlever.');
  } else {
    log('Added to the application menu:');
    log(`  entry : ${r.entry}`);
    log(`  binary: ${r.dest}`);
    if (r.icon) log(`  icon  : ${r.icon}`);
    if (r.release) log(`  release: ${r.release.tag} (${r.release.name})`);
    log('');
    log('Search for "Lunar Client (LunarShield)" in your launcher.');
  }
  log('Re-run with --force after a new release to refresh it.');
  log('');
}

async function cmdGui() {
  const bin = path.join(REPO_DIR, 'gui', 'target', 'release', 'lunarshield-gui');
  if (!fs.existsSync(bin)) {
    warn(`GUI is not built yet. Run: cd "${path.join(REPO_DIR, 'gui')}" && cargo build --release`);
    process.exitCode = 1;
    return;
  }
  const child = spawn(bin, [], {
    stdio: 'inherit',
    env: { ...process.env, LUNARSHIELD_DIR: REPO_DIR },
  });
  const code = await new Promise((resolve) => child.on('exit', (c) => resolve(c ?? 0)));
  process.exitCode = code;
}

async function cmdDoctor() {
  log('');
  log('lunarshield doctor');
  log('------------------');
  log(`node           : ${process.version}`);
  log(`repo           : ${REPO_DIR}`);
  log(`data dir       : ${dataHome()}`);
  log(`cache dir      : ${cacheHome()}`);
  log(`settings       : ${settingsPath()}`);
  const list = findTargets();
  if (list.length === 0) {
    log('targets        : none found');
  } else {
    log('targets        :');
    for (const t of list) {
      log(`  - [${t.kind}] ${t.path}`);
      log(`    version=${t.version ?? '?'}`);
    }
  }
  try {
    await fs.promises.mkdir(dataHome(), { recursive: true });
    log('data dir writable: yes');
  } catch (e) {
    log(`data dir writable: NO (${e.message})`);
  }
  log('');
  log('Notes:');
  log('  - The original AppImage is never modified.');
  log('  - Updates create a new hash-keyed tree; `run` re-patches on launch.');
  log('  - `autopatch` applies saved settings to every detected version.');
  log('');
}

async function main() {
  const argv = process.argv.slice(2);
  const opts = parseArgs(argv);
  if (opts.help || argv.length === 0) {
    log(HELP.trimEnd());
    return;
  }
  if (opts.version) {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    log(pkg.version);
    return;
  }
  const cmd = opts._[0];
  switch (cmd) {
    case 'inspect':
      await cmdInspect(opts);
      break;
    case 'patch':
      await cmdPatch(opts);
      break;
    case 'run':
      await cmdRun(opts);
      break;
    case 'verify':
      await cmdVerify(opts);
      break;
    case 'status':
      await cmdStatus(opts);
      break;
    case 'settings':
      await cmdSettings(opts);
      break;
    case 'perf':
      await cmdPerf(opts);
      break;
    case 'autopatch':
      await cmdAutopatch(opts);
      break;
    case 'rules':
      printRules();
      break;
    case 'doctor':
      await cmdDoctor();
      break;
    case 'gui':
      await cmdGui();
      break;
    case 'install-desktop':
      await cmdInstallDesktop(opts);
      break;
    default:
      warn(`unknown command: ${cmd}`);
      log(HELP.trimEnd());
      process.exitCode = 2;
  }
}

main().catch((err) => {
  warn(`error: ${err.message}`);
  if (process.env.LUNARSHIELD_DEBUG) warn(err.stack);
  process.exitCode = 1;
});

// Ignore EPIPE when output is piped into `head`, etc.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
