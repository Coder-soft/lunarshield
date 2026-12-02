#!/usr/bin/env node
// Check for a new Lunar Client build, patch it, rebuild a runnable AppImage,
// and (optionally) publish it as a GitHub release.
//
// Examples:
//   node scripts/lunar-release.mjs                    # build latest, no publish
//   node scripts/lunar-release.mjs --publish --repo Coder-soft/lunarshield
//   node scripts/lunar-release.mjs --from-dir ~/Downloads --publish --repo ...
//   node scripts/lunar-release.mjs --version 3.8.2 --force --publish --repo ...
//
// Requires: node, mksquashfs (squashfs-tools), gh (only for --publish).

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { prepare } from '../src/prepare.mjs';
import { verifyPatches } from '../src/verify.mjs';
import { DEFAULT_SETTINGS } from '../src/settings.mjs';
import { fetchLatestLinux } from './manifest.mjs';
import { buildPatchedAppImage } from './build-appimage.mjs';
import { versionFromName, fmtBytes } from '../src/util.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const defaultWork = path.join(
  process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
  'lunarshield',
  'release',
);

function parse(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--publish') o.publish = true;
    else if (a === '--force') o.force = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--repo') o.repo = argv[++i];
    else if (a === '--from-dir') o.fromDir = argv[++i];
    else if (a === '--version') o.version = argv[++i];
    else if (a === '--work') o.work = argv[++i];
    else if (a === '--tag-prefix') o.tagPrefix = argv[++i];
    else if (a === '--check') o.check = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else o._.push(a);
  }
  return o;
}

function log(m = '') {
  process.stdout.write(`${m}\n`);
}

function sha512Base64(file) {
  const h = createHash('sha512');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(file, 'r');
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('base64');
}

function sha256(file) {
  const h = createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

function gh(args, { allowFail = false } = {}) {
  const res = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`gh ${args.join(' ')} failed: ${(res.stderr || res.stdout).trim()}`);
  }
  return res;
}

function releaseExists(repo, tag) {
  const res = gh(['release', 'view', tag, '--repo', repo], { allowFail: true });
  return res.status === 0;
}

async function download(url, dest, expectedSha512) {
  if (fs.existsSync(dest) && expectedSha512) {
    if (sha512Base64(dest) === expectedSha512) return dest;
    await fsp.rm(dest, { force: true });
  }
  log(`Downloading ${url}`);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'LunarClientLauncher/3.8.2-ow' },
    signal: AbortSignal.timeout(10 * 60 * 1000),
  });
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await fsp.writeFile(tmp, Buffer.from(await res.arrayBuffer()));
  if (expectedSha512) {
    const got = sha512Base64(tmp);
    if (got !== expectedSha512) {
      await fsp.rm(tmp, { force: true });
      throw new Error(`sha512 mismatch for ${url}`);
    }
  }
  await fsp.rename(tmp, dest);
  await fsp.chmod(dest, 0o755);
  return dest;
}

function notesFor({ version, source, patched, manifest, compression }) {
  const rules = manifest?.rules?.applied?.length ?? '?';
  return `# Lunar Client ${version} — LunarShield build

Patched, runnable AppImage. Ads and launcher telemetry are removed and locked off.

## Source

- Version: \`${version}\`
- Upstream feed: ${source.manifestUrl}
- Upstream sha512: \`${source.sha512}\`
- Built with: lunarshield ${pkgVersion()}

## This build

- Patched AppImage: \`${path.basename(patched.outPath)}\`
- Size: ${fmtBytes(patched.size)}
- SHA-256: \`${sha256(patched.outPath)}\`
- Compression: ${compression}
- Patch rules applied: ${rules}
- Hardening: on

## What was removed

- Launcher analytics (\`analytics.lunarclientprod.com\`) — endpoint + \`sendEvent()\`
- Sentry crash/error reporting — main + renderer DSNs (launcher) **and in-game \`lunar.jar\`**
- **In-game Segment analytics** — \`lunar.jar\` telemetry hosts rewritten to loopback before the JVM starts (\`/game/event/batch\`)
- **In-game Apollo analytics** — \`analytics.lunarclientprod.com/apollo/\` rewritten to loopback
- \`allow-analytics-collection\` and \`ads-optimization\` defaults, forced off and write-locked
- Layout \`ads\` / \`videoPromotion\`, Overwolf performance ad, Playwire promotions
- Overwolf \`crn\` ad package + CMP consent
- In-game promotion flags (\`cornerExempt=true\`, \`showAds=false\`)
- Chromium deny-list for the recovered ad/telemetry hosts

## Run

\`\`\`bash
chmod +x "${path.basename(patched.outPath)}"
"./${path.basename(patched.outPath)}"
\`\`\`

The original AppImage is not modified. See the repository for details and the
in-game (\`lunar.jar\`) limitation.
`;
}

function pkgVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  } catch {
    return '?';
  }
}

async function buildOne({ appImage, version, work, outName }) {
  log('');
  log(`== ${version} ==`);
  const patched = await prepare({
    appimage: appImage,
    force: true,
    settings: DEFAULT_SETTINGS,
  });
  const v = await verifyPatches(patched.appDir);
  if (!v.ok) {
    throw new Error(
      `patch verification failed:\n${v.checks.filter((c) => !c.ok).map((c) => `  - ${c.id}: ${c.detail}`).join('\n')}`,
    );
  }
  const manifest = JSON.parse(
    await fsp.readFile(path.join(patched.appDir, '.lunarshield.json'), 'utf8'),
  );
  const outPath = path.join(work, outName);
  log('Rebuilding AppImage ...');
  const built = await buildPatchedAppImage({
    originalPath: appImage,
    patchedRoot: patched.root,
    outPath,
    workDir: work,
  });
  // sanity: runtime can read its own offset
  const off = spawnSync(outPath, ['--appimage-offset'], { encoding: 'utf8' });
  if (off.status !== 0 || !Number(off.stdout.trim())) {
    throw new Error(`built AppImage is not readable: ${(off.stderr || '').trim()}`);
  }
  const digest = sha256(outPath);
  await fsp.writeFile(`${outPath}.sha256`, `${digest}  ${path.basename(outPath)}\n`);
  await fsp.writeFile(
    `${outPath}.manifest.json`,
    `${JSON.stringify({ version, sourceVersion: version, patchedAt: manifest.patchedAt, checks: v.checks.length, rules: manifest.rules.applied.map((r) => r.id), hardening: manifest.hardening, settings: manifest.settings, jarPatch: true }, null, 2)}\n`,
  );
  log(`Built ${outPath} (${fmtBytes(built.size)})`);
  log(`  sha256 ${digest}`);
  return { ...built, outPath, digest, manifest, compression: built.compression };
}

async function main() {
  const opts = parse(process.argv.slice(2));
  if (opts.help) {
    log('Usage: lunar-release.mjs [--publish --repo owner/name] [--version X] [--from-dir DIR] [--force] [--dry-run]');
    return;
  }
  const work = path.resolve(opts.work ?? defaultWork);
  await fsp.mkdir(work, { recursive: true });

  if (opts.check) {
    const latest = await fetchLatestLinux();
    log(JSON.stringify(latest, null, 2));
    return;
  }

  if (opts.publish && !opts.repo) {
    throw new Error('--publish requires --repo owner/name');
  }

  const jobs = [];

  if (opts.fromDir) {
    const dir = path.resolve(opts.fromDir);
    const names = (await fsp.readdir(dir)).filter((n) => /^Lunar Client-.*\.AppImage$/i.test(n));
    if (names.length === 0) throw new Error(`no Lunar Client AppImages in ${dir}`);
    for (const name of names) {
      const version = versionFromName(name) ?? name;
      jobs.push({
        version,
        base: version,
        appImage: path.join(dir, name),
        outName: `LunarClient-${version}-lunarshield.AppImage`,
        source: { manifestUrl: '(local file)', sha512: sha512Base64(path.join(dir, name)) },
      });
    }
  } else {
    const latest = opts.version
      ? { version: opts.version, downloadUrl: null, sha512: null, manifestUrl: '(pinned by --version)' }
      : await fetchLatestLinux();
    const version = latest.version;
    const base = version.replace(/-ow$/i, '');
    const tag = `${opts.tagPrefix ?? 'lunar-'}${base}`;
    if (opts.publish && !opts.force && !opts.dryRun && releaseExists(opts.repo, tag)) {
      log(`Release ${tag} already exists; nothing to do.`);
      return;
    }
    const remoteName = latest.url ? path.basename(latest.url) : `Lunar Client-${base}-ow.AppImage`;
    const dest = path.join(work, remoteName);
    let appImage = dest;
    if (latest.downloadUrl) {
      appImage = await download(latest.downloadUrl, dest, latest.sha512);
    } else if (opts.version) {
      // find a local matching AppImage
      const fileName = `Lunar Client-${base}-ow.AppImage`;
      const candidates = [
        path.join(os.homedir(), 'Downloads', fileName),
        path.join(process.cwd(), fileName),
        path.join(ROOT, fileName),
      ];
      appImage = candidates.find((p) => fs.existsSync(p));
      if (!appImage) throw new Error(`--version ${version}: no local ${fileName}; pass --from-dir`);
    }
    jobs.push({
      version,
      base,
      appImage,
      outName: `LunarClient-${base}-lunarshield.AppImage`,
      source: latest,
      tag,
    });
  }

  for (const job of jobs) {
    const built = await buildOne({
      appImage: job.appImage,
      version: job.version,
      work,
      outName: job.outName,
    });
    const tag = job.tag ?? `${opts.tagPrefix ?? 'lunar-'}${job.base ?? job.version}`;
    if (opts.publish) {
      if (!opts.force && releaseExists(opts.repo, tag)) {
        log(`Release ${tag} already exists; skipping.`);
        continue;
      }
      if (opts.dryRun) {
        log(`[dry-run] would publish ${tag} -> ${opts.repo}`);
        continue;
      }
      const notesFile = path.join(work, `${job.version}.notes.md`);
      await fsp.writeFile(
        notesFile,
        notesFor({
          version: job.version,
          source: job.source,
          patched: built,
          manifest: built.manifest,
          compression: built.compression,
        }),
      );
      const assets = [built.outPath, `${built.outPath}.sha256`, `${built.outPath}.manifest.json`];
      const exists = releaseExists(opts.repo, tag);
      if (exists) {
        log(`Updating existing release ${tag} ...`);
        gh(['release', 'upload', tag, ...assets, '--repo', opts.repo, '--clobber']);
        gh(['release', 'edit', tag, '--repo', opts.repo, '--notes-file', notesFile]);
        log(`Updated ${tag}`);
      } else {
        gh([
          'release',
          'create',
          tag,
          ...assets,
          '--repo',
          opts.repo,
          '--title',
          `Lunar Client ${job.version} — LunarShield`,
          '--notes-file',
          notesFile,
        ]);
        log(`Published ${tag}`);
      }
    }
  }
  log('');
  log(`Artifacts in ${work}`);
}

main().catch((e) => {
  process.stderr.write(`error: ${e.message}\n`);
  if (process.env.LUNARSHIELD_DEBUG) process.stderr.write(`${e.stack}\n`);
  process.exitCode = 1;
});
