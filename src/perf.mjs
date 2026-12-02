import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lunarDataDir } from './privacy.mjs';

/**
 * Performance profile.
 *
 * Lunar's in-game renderer is configured entirely through plain text/JSON
 * files, so we do not have to rewrite bytecode defaults:
 *
 *   <gameDir>/options.txt                       vanilla video settings
 *   ~/.lunarclient/settings/game/<profile>/performance.json
 *                                               Lunar "Performance" tab
 *   ~/.lunarclient/settings/game/<profile>/general.json
 *                                               Lunar cosmetic / general tab
 *   ~/.lunarclient/settings/launcher.json       JVM (GC) + memory
 *
 * Every key below was recovered from `lunar.jar` (javap on the settings
 * classes) and from the launcher's `app.asar`. The names are the exact
 * serialized keys, and enum values use the lowercase `id()` form.
 */

export const PERF_PRESETS = ['off', 'balanced', 'max'];

export const PERF_LABELS = {
  off: 'Off — leave Lunar defaults alone',
  balanced: 'Balanced — big FPS win, still looks normal',
  max: 'Max FPS — lowest draw distance and effects',
};

/**
 * Vanilla options.txt. Values are the literal text written after `key:`.
 * `particles` is 0=all, 1=decreased, 2=minimal in Minecraft.
 */
const OPTIONS = {
  balanced: {
    renderDistance: '10',
    simulationDistance: '6',
    graphicsPreset: '"fast"',
    entityShadows: 'false',
    ao: 'true',
    mipmapLevels: '2',
    enableVsync: 'false',
    renderClouds: '"fast"',
    cloudRange: '32',
    maxFps: '120',
    particles: '1',
    entityDistanceScaling: '0.75',
    biomeBlendRadius: '1',
    prioritizeChunkUpdates: '1',
  },
  max: {
    renderDistance: '6',
    simulationDistance: '4',
    graphicsPreset: '"fast"',
    entityShadows: 'false',
    ao: 'false',
    mipmapLevels: '0',
    enableVsync: 'false',
    renderClouds: '"false"',
    cloudRange: '0',
    maxFps: '144',
    particles: '2',
    entityDistanceScaling: '0.5',
    biomeBlendRadius: '0',
    prioritizeChunkUpdates: '0',
  },
};

/** Lunar "Performance" tab (performance.json). */
const LUNAR_PERF = {
  balanced: {
    renderRegions: true,
    fastEntityState: true,
    turboBoost: true,
    turboEntityMode: true,
    turboEntityRate: 2,
    turboBlockEntityMode: true,
    turboBlockEntityRate: 2,
    lazyChunkLoading: 'high',
    hudCaching: true,
    entities: 32,
    tileEntities: 32,
    shouldLimitUnfocusedFps: true,
    limitFps: 60,
    menuFpsLimit: 60,
    noErrorContext: true,
    fasterPackLoading: true,
    fixF3AllocationTracker: true,
    terrainAtlasMinLod: 4.0,
  },
  max: {
    renderRegions: true,
    fastEntityState: true,
    turboBoost: true,
    turboEntityMode: true,
    turboEntityRate: 2,
    turboBlockEntityMode: true,
    turboBlockEntityRate: 2,
    lazyChunkLoading: 'highest',
    hudCaching: true,
    entities: 16,
    tileEntities: 16,
    shouldLimitUnfocusedFps: true,
    limitFps: 120,
    menuFpsLimit: 60,
    noErrorContext: true,
    fasterPackLoading: true,
    fixF3AllocationTracker: true,
    terrainAtlasMinLod: 4.0,
  },
};

/**
 * Lunar modules (`mods.json`) that cost frame time and are enabled by default.
 * `3D_SKINS` renders a voxel model for every player in view (the settings
 * class defaults `showOthers` to true); `MOTION_BLUR` is a full-screen pass.
 */
const LUNAR_MODS = {
  balanced: {
    '3D_SKINS.enabled': false,
  },
  max: {
    '3D_SKINS.enabled': false,
    'MOTION_BLUR.enabled': false,
  },
};

/**
 * Cosmetic rendering (general.json). All of these default to EVERYONE / true
 * in `com.moonsworth.lunar.client.u.h.g.c`, which means every player in view
 * gets cloth cloaks, emotes, sprays and extra particle passes.
 * The enum id for "self only" is the lowercase `self_only`.
 */
const COSMETIC = {
  cosmeticRenderMode: 'self_only',
  emoteRenderMode: 'self_only',
  sprayRenderMode: 'self_only',
  renderClothCloaks: false,
  renderEmotes: false,
  renderEmoteParticles: false,
  renderSprays: false,
  renderCosmeticParticles: false,
  hideLockedCosmetics: true,
};

export function stateDir() {
  if (process.env.XDG_STATE_HOME) return path.join(process.env.XDG_STATE_HOME, 'lunarshield');
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'lunarshield');
  }
  return path.join(os.homedir(), '.local', 'state', 'lunarshield');
}

export function stateFile() {
  return path.join(stateDir(), 'perf-orig.json');
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** The game directory the launcher will actually use. */
export function gameDir() {
  if (process.env.LUNARSHIELD_GAME_DIR) return path.resolve(process.env.LUNARSHIELD_GAME_DIR);
  const launcher = readJson(path.join(lunarDataDir(), 'settings', 'launcher.json'), null);
  const configured = launcher?.settings?.gameDirectory;
  if (typeof configured === 'string' && configured.trim()) return path.resolve(configured);
  return path.join(os.homedir(), '.minecraft');
}

/** All per-profile Lunar settings directories (`settings/game/<name>`). */
export function lunarProfileDirs() {
  const base = path.join(lunarDataDir(), 'settings', 'game');
  try {
    return fs
      .readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(base, e.name));
  } catch {
    return [];
  }
}

function loadState() {
  const s = readJson(stateFile(), null);
  if (s && typeof s === 'object' && s.files && typeof s.files === 'object') return s;
  return { files: {} };
}

function saveState(state) {
  try {
    writeJson(stateFile(), state);
  } catch {
    /* state is best effort */
  }
}

/**
 * Remember the value a key had before we touched it, so `off` can undo us
 * without clobbering settings the user changed afterwards.
 */
function remember(state, file, key, value) {
  const bucket = (state.files[file] ??= {});
  if (Object.prototype.hasOwnProperty.call(bucket, key)) return;
  bucket[key] = value === undefined ? null : value;
}

/** Rewrite `key: value` lines in a Minecraft options file, preserving order. */
export function patchOptionsText(text, values, state, file) {
  const lines = text.split(/\r?\n/);
  const seen = new Set();
  const changes = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^([A-Za-z0-9_]+):(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1];
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    seen.add(key);
    const want = values[key];
    if (m[2] === want) continue;
    remember(state, file, key, m[2]);
    lines[i] = `${key}:${want}`;
    changes.push({ key, from: m[2], to: want });
  }
  for (const [key, want] of Object.entries(values)) {
    if (seen.has(key)) continue;
    remember(state, file, key, undefined);
    lines.push(`${key}:${want}`);
    changes.push({ key, from: undefined, to: want });
  }
  return { text: lines.join('\n'), changes };
}

export function restoreOptionsText(text, saved, file) {
  const lines = text.split(/\r?\n/);
  const changes = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^([A-Za-z0-9_]+):(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1];
    if (!Object.prototype.hasOwnProperty.call(saved, key)) continue;
    const want = saved[key];
    if (want === null || want === undefined) {
      lines.splice(i, 1);
      i -= 1;
      changes.push({ key, from: m[2], to: null });
    } else if (m[2] !== want) {
      lines[i] = `${key}:${want}`;
      changes.push({ key, from: m[2], to: want });
    }
    delete saved[key];
  }
  return { text: lines.join('\n'), changes };
}

function getPath(obj, parts) {
  let cur = obj;
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, p)) {
      return undefined;
    }
    cur = cur[p];
  }
  return cur;
}

function setPath(obj, parts, value) {
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const p = parts[i];
    if (cur[p] === null || typeof cur[p] !== 'object' || Array.isArray(cur[p])) cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

function deletePath(obj, parts) {
  const parent = parts.length === 1 ? obj : getPath(obj, parts.slice(0, -1));
  if (parent && typeof parent === 'object') delete parent[parts[parts.length - 1]];
}

function pruneEmpty(obj, parts) {
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const parent = i === 0 ? obj : getPath(obj, parts.slice(0, i));
    if (!parent || typeof parent !== 'object') return;
    const key = parts[i];
    const val = parent[key];
    if (val && typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0) {
      delete parent[key];
    } else {
      return;
    }
  }
}

function patchJsonFile(file, values, state, changes) {
  const before = readJson(file, {});
  if (!before || typeof before !== 'object' || Array.isArray(before)) return;
  const next = structuredClone(before);
  let touched = false;
  for (const [dotted, want] of Object.entries(values)) {
    const parts = dotted.split('.');
    const from = getPath(before, parts);
    if (JSON.stringify(from) === JSON.stringify(want)) continue;
    remember(state, file, dotted, from);
    setPath(next, parts, want);
    changes.push({ file, key: dotted, from, to: want });
    touched = true;
  }
  if (touched) writeJson(file, next);
}

function restoreJsonFile(file, saved, changes) {
  const before = readJson(file, null);
  if (!before || typeof before !== 'object' || Array.isArray(before)) return;
  const next = structuredClone(before);
  let touched = false;
  for (const [dotted, want] of Object.entries(saved)) {
    const parts = dotted.split('.');
    const from = getPath(next, parts);
    if (want === null || want === undefined) {
      if (from !== undefined) {
        deletePath(next, parts);
        pruneEmpty(next, parts);
        changes.push({ file, key: dotted, from, to: null });
        touched = true;
      }
    } else if (JSON.stringify(from) !== JSON.stringify(want)) {
      setPath(next, parts, want);
      changes.push({ file, key: dotted, from, to: want });
      touched = true;
    }
    delete saved[dotted];
  }
  if (touched) writeJson(file, next);
}

/**
 * Apply (or undo) a performance profile.
 *
 * @param {'off'|'balanced'|'max'} profile
 * @returns {{profile: string, changes: Array, files: string[], errors: string[], applied: boolean}}
 */
export function applyPerformanceProfile(profile, opts = {}) {
  if (!PERF_PRESETS.includes(profile)) profile = 'off';
  const result = { profile, changes: [], files: [], errors: [], applied: profile !== 'off' };
  const state = loadState();
  const game = opts.gameDir ?? gameDir();
  const optionsFile = path.join(game, 'options.txt');

  if (profile === 'off') {
    // Restore everything we changed earlier.
    try {
      if (fs.existsSync(optionsFile)) {
        const saved = state.files[optionsFile];
        if (saved && Object.keys(saved).length) {
          const { text, changes } = restoreOptionsText(
            fs.readFileSync(optionsFile, 'utf8'),
            saved,
            optionsFile,
          );
          if (changes.length) {
            fs.writeFileSync(optionsFile, text);
            result.changes.push(...changes.map((c) => ({ ...c, file: optionsFile })));
            result.files.push(optionsFile);
          }
          if (Object.keys(saved).length === 0) delete state.files[optionsFile];
        }
      }
    } catch (e) {
      result.errors.push(`${optionsFile}: ${e.message}`);
    }
    for (const [file, saved] of Object.entries(state.files)) {
      if (file === optionsFile) continue;
      if (!fs.existsSync(file)) {
        delete state.files[file];
        continue;
      }
      try {
        const changes = [];
        restoreJsonFile(file, saved, changes);
        if (changes.length) {
          result.changes.push(...changes);
          result.files.push(file);
        }
        if (Object.keys(saved).length === 0) delete state.files[file];
      } catch (e) {
        result.errors.push(`${file}: ${e.message}`);
      }
    }
    saveState(state);
    return result;
  }

  const values = OPTIONS[profile];
  try {
    if (fs.existsSync(optionsFile)) {
      const { text, changes } = patchOptionsText(
        fs.readFileSync(optionsFile, 'utf8'),
        values,
        state,
        optionsFile,
      );
      if (changes.length) {
        fs.writeFileSync(optionsFile, text);
        result.changes.push(...changes.map((c) => ({ ...c, file: optionsFile })));
        result.files.push(optionsFile);
      }
    } else {
      result.errors.push(`${optionsFile}: not found (start the game once)`);
    }
  } catch (e) {
    result.errors.push(`${optionsFile}: ${e.message}`);
  }

  const profiles = lunarProfileDirs();
  if (profiles.length === 0) result.errors.push('no Lunar profile settings directories found');
  for (const dir of profiles) {
    try {
      patchJsonFile(path.join(dir, 'performance.json'), LUNAR_PERF[profile], state, result.changes);
      patchJsonFile(path.join(dir, 'general.json'), COSMETIC, state, result.changes);
      patchJsonFile(path.join(dir, 'mods.json'), LUNAR_MODS[profile], state, result.changes);
      result.files.push(dir);
    } catch (e) {
      result.errors.push(`${dir}: ${e.message}`);
    }
  }

  // JVM: G1 instead of ZGC. Lunar drops -XX:+AlwaysPreTouch when G1 is chosen,
  // which stops the JVM pre-zeroing the whole 3 GB heap at every launch.
  try {
    const launcherFile = path.join(lunarDataDir(), 'settings', 'launcher.json');
    if (fs.existsSync(launcherFile)) {
      patchJsonFile(launcherFile, { 'settings.garbageCollector': 'G1' }, state, result.changes);
      result.files.push(launcherFile);
    }
  } catch (e) {
    result.errors.push(`launcher.json: ${e.message}`);
  }

  saveState(state);
  return result;
}
