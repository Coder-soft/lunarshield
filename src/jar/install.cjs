'use strict';
// Runtime hook installed into the patched Electron main process.
//
// The Lunar launcher downloads lunar.jar into a per-launch cache and then
// spawns the JVM with `-cp <cache>/lunar.jar:...`. We hook child_process.spawn
// and rewrite that jar the moment before the JVM starts. Because this runs
// after the launcher's own hash check, it survives artifact re-downloads: on
// the next launch the launcher fetches a clean jar, then we patch it again.
//
// A sidecar records the patched file's size/mtime so an already-patched jar is
// not rewritten on every launch.

const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { patchLunarJar } = require('./patch.cjs');

const SIDECAR = (jar) => `${jar}.lunarshield.json`;

function log(msg) {
  try {
    process.stderr.write(`[LunarShield] ${msg}\n`);
  } catch {
    /* ignore */
  }
}

function findLunarJar(args) {
  if (!Array.isArray(args)) return null;
  let cpArg = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (typeof a !== 'string') continue;
    if (a === '-cp' || a === '-classpath') {
      cpArg = args[i + 1];
      break;
    }
    if (a.startsWith('-cp=') || a.startsWith('-classpath=')) {
      cpArg = a.slice(a.indexOf('=') + 1);
      break;
    }
  }
  if (typeof cpArg !== 'string') return null;
  const sep = process.platform === 'win32' ? ';' : ':';
  return cpArg.split(sep).find((e) => e && path.basename(e) === 'lunar.jar') ?? null;
}

function needsPatch(jar) {
  try {
    const st = fs.statSync(jar);
    const sidecar = SIDECAR(jar);
    if (!fs.existsSync(sidecar)) return true;
    const m = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
    return m.size !== st.size || m.mtimeMs !== st.mtimeMs;
  } catch {
    return true;
  }
}

function patchIfNeeded(jar) {
  if (!jar || !fs.existsSync(jar) || !needsPatch(jar)) return;
  try {
    const res = patchLunarJar(jar);
    const st = fs.statSync(jar);
    try {
      fs.writeFileSync(
        SIDECAR(jar),
        JSON.stringify(
          {
            size: st.size,
            mtimeMs: st.mtimeMs,
            patchedAt: new Date().toISOString(),
            classes: res.classes,
            replacements: res.replacements,
          },
          null,
          2,
        ),
      );
    } catch {
      /* sidecar is an optimisation */
    }
    if (res.changed) {
      log(`patched lunar.jar: ${res.classes} class(es), ${res.replacements} host constant(s)`);
    } else {
      log('lunar.jar had no known telemetry hosts (already clean or build changed)');
    }
  } catch (e) {
    log(`failed to patch lunar.jar: ${e.message}`);
  }
}

let installed = false;

function install() {
  if (installed) return;
  installed = true;
  log('jar patcher active (lunar.jar telemetry will be rewritten before JVM start)');

  const origSpawn = cp.spawn;
  cp.spawn = function patchedSpawn(command, args, options) {
    try {
      patchIfNeeded(findLunarJar(args));
    } catch {
      /* never block the launch */
    }
    return origSpawn.call(this, command, args, options);
  };

  const origSpawnSync = cp.spawnSync;
  cp.spawnSync = function patchedSpawnSync(command, args, options) {
    try {
      patchIfNeeded(findLunarJar(args));
    } catch {
      /* never block the launch */
    }
    return origSpawnSync.call(this, command, args, options);
  };

  const origExecFile = cp.execFile;
  cp.execFile = function patchedExecFile(file, args, options, callback) {
    try {
      if (Array.isArray(args)) patchIfNeeded(findLunarJar(args));
    } catch {
      /* never block */
    }
    return origExecFile.call(this, file, args, options, callback);
  };
}

module.exports = { install, findLunarJar, patchIfNeeded };
