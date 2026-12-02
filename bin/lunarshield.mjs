#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { RULES, PACKAGE_JSON_PATCH, BLOCKED_PATTERNS } from '../src/rules.mjs';
import { prepare } from '../src/prepare.mjs';
import { inspect } from '../src/inspect.mjs';
import { verifyPatches } from '../src/verify.mjs';
import { installDesktop, DEFAULT_REPO } from '../src/desktop.mjs';
import {
  dataHome,
  cacheHome,
  resolveAppImage,
  findAppImages,
  versionFromName,
  fmtBytes,
  log,
  warn,
} from '../src/util.mjs';

const HELP = `lunarshield — audit + de-ad/de-track the Lunar Client Linux launcher

Usage:
  lunarshield inspect [--appimage PATH]         Static audit: endpoints, data, anchors
  lunarshield patch   [--appimage PATH] [--force]
                                                Extract + patch into a private tree
  lunarshield run     [--appimage PATH] [--force] [-- ARGS...]
                                                Patch if needed, then launch
  lunarshield verify  [--appimage PATH] [--dir PATH]
                                                Check that a tree is fully patched
  lunarshield rules                             List every patch rule
  lunarshield doctor                            Environment + discovery check
  lunarshield install-desktop [--appimage PATH] [--repo OWNER/NAME] [--force] [--manual]
                                                Put the patched client in the app menu (Gearlever if present)

Options:
  --appimage PATH   Explicit Lunar Client-*.AppImage (otherwise auto-detected)
  --force           Re-extract and re-patch (after a launcher update)
  --dir PATH        (verify) check this extracted app/ directory directly
  --no-harden       Disable the extra Electron hardening layer
  --sandbox         Force Electron renderer sandbox (app.enableSandbox)
  --no-devtools     Close devtools windows in the patched app
  -h, --help        Show this help
  -V, --version     Print version

The patched tree lives under ${dataHome()}.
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
    else if (a === '--dir') opts.dir = argv[++i];
    else if (a === '--repo') opts.repo = argv[++i];
    else if (a === '--force') opts.force = true;
    else if (a === '--no-harden') opts.noHarden = true;
    else if (a === '--sandbox') opts.sandbox = true;
    else if (a === '--no-devtools') opts.noDevtools = true;
    else if (a === '--manual') opts.manual = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-V' || a === '--version') opts.version = true;
    else opts._.push(a);
  }
  return opts;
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
  log(`${String(n).padStart(2)}. [required] (ads) ${PACKAGE_JSON_PATCH.title}`);
  log(`    id: ${PACKAGE_JSON_PATCH.id}`);
  log('');
  log('Network deny-list installed by the shim:');
  for (const p of BLOCKED_PATTERNS) log(`  - ${p}`);
  log('');
}

async function cmdInspect(opts) {
  await inspect(opts);
}

function hardeningOptions(opts) {
  return {
    hardening: !opts.noHarden,
    sandbox: Boolean(opts.sandbox),
    noDevtools: Boolean(opts.noDevtools),
  };
}

async function cmdPatch(opts) {
  const p = await prepare({ ...opts, hardening: hardeningOptions(opts) });
  const v = await verifyPatches(p.appDir);
  log('');
  log(`Launcher ${p.version} patched`);
  log(`  tree    : ${p.root}`);
  log(`  app dir : ${p.appDir}`);
  log(`  asar    : ${p.asarSha}`);
  log(`  checks  : ${v.checks.filter((c) => c.ok).length}/${v.checks.length} passed`);
  log(`  harden  : ${!opts.noHarden ? 'on' : 'off'}${opts.sandbox ? ' + sandbox' : ''}${opts.noDevtools ? ' + no-devtools' : ''}`);
  log('');
  log(`Launch it with:  lunarshield run --appimage "${p.appImage}"`);
  log('');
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
  const p = await prepare({ ...opts, hardening: hardeningOptions(opts) });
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
  const p = await prepare({ ...opts, hardening: hardeningOptions(opts) });
  const appRun = path.join(p.root, 'AppRun');
  if (!fs.existsSync(appRun)) throw new Error(`AppRun missing in ${p.root}`);
  log(`Starting Lunar Client ${p.version} (patched)`);
  log(`  ${p.root}`);
  log('');
  const child = spawn(appRun, opts.passthrough, {
    cwd: p.root,
    stdio: 'inherit',
    env: {
      ...process.env,
      APPDIR: p.root,
      APPIMAGE: appRun,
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

async function cmdDoctor() {
  log('');
  log('lunarshield doctor');
  log('------------------');
  log(`node           : ${process.version}`);
  log(`data dir       : ${dataHome()}`);
  log(`cache dir      : ${cacheHome()}`);
  const list = findAppImages();
  if (list.length === 0) {
    log('appimages      : none found');
  } else {
    log('appimages      :');
    for (const a of list) {
      log(`  - ${a.path}`);
      log(`    version=${versionFromName(a.path) ?? '?'} size=${fmtBytes(a.size)}`);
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
  log('  - Updates create a new hash-keyed tree; re-run `lunarshield run`.');
  log('  - In-game (lunar.jar) telemetry is out of scope for this tool.');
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
    case 'rules':
      printRules();
      break;
    case 'doctor':
      await cmdDoctor();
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
