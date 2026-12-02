import fs from 'node:fs';
import path from 'node:path';
import { lunarProfileDirs, stateDir } from './perf.mjs';
import { lunarDataDir } from './privacy.mjs';

/**
 * The in-game main menu.
 *
 * Lunar ships two styles, from `com.moonsworth.lunar.client.u.h.g.c$c`:
 *   LUNAR       (id `lunarStyle`)   — the default, Lunar's own main menu
 *   VANILLA     (id `vanillaStyle`) — the vanilla main menu with Lunar
 *                                     elements overlaid
 *
 * The setting is `mainMenuStyle` in the per-profile `general.json`, so no
 * bytecode patch is needed. `main_menu_theme_manager.json` (the background
 * art theme) is stored separately and already defaults to `vanilla`.
 */

const VALUE = 'vanillaStyle';
const KEY = 'mainMenuStyle';

function stateFile() {
  return path.join(stateDir(), 'menu-orig.json');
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

function loadState() {
  const s = readJson(stateFile(), null);
  if (s && typeof s === 'object' && s.files && typeof s.files === 'object') return s;
  return { files: {} };
}

/** Patch/restore top-level keys of a small JSON file. */
function patchFlat(file, values, state, result, enabled) {
  if (!fs.existsSync(file)) return;
  let json;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    result.errors.push(`${file}: ${e.message}`);
    return;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return;
  const bucket = (state.files[file] ??= {});
  let touched = false;
  for (const [key, want] of Object.entries(values)) {
    const has = Object.prototype.hasOwnProperty.call(json, key);
    const before = has ? json[key] : undefined;
    if (enabled) {
      if (before === want) continue;
      if (!Object.prototype.hasOwnProperty.call(bucket, key)) bucket[key] = has ? before : null;
      json[key] = want;
      touched = true;
      result.changes.push({ file, from: before ?? '(unset)', to: want });
    } else if (Object.prototype.hasOwnProperty.call(bucket, key)) {
      const old = bucket[key];
      if (old === null) delete json[key];
      else json[key] = old;
      delete bucket[key];
      touched = true;
      result.changes.push({ file, from: before ?? '(unset)', to: old ?? '(unset)' });
    }
  }
  if (touched) writeJson(file, json);
  if (Object.keys(bucket).length === 0) delete state.files[file];
}

/**
 * Force (or restore) the vanilla main-menu style for every profile.
 * Returns the list of files that changed.
 */
export function applyVanillaMainMenu(enabled) {
  const result = { enabled, changes: [], errors: [] };
  const state = loadState();
  const dirs = lunarProfileDirs();
  if (dirs.length === 0) result.errors.push('no Lunar profile settings directories found');

  // The background theme (and the seasonal "automatic" theme) live in a
  // separate file shared by all profiles. The theme is always pinned to
  // vanilla; only the menu *style* follows the toggle.
  const themeFile = path.join(lunarDataDir(), 'settings', 'game', 'main_menu_theme_manager.json');
  patchFlat(themeFile, { selected: 'vanilla', automatic: 'vanilla' }, state, result, true);

  for (const dir of dirs) {
    const file = path.join(dir, 'general.json');
    if (!fs.existsSync(file)) continue;
    let json;
    try {
      json = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      result.errors.push(`${file}: ${e.message}`);
      continue;
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) continue;
    const bucket = (state.files[file] ??= {});
    const has = Object.prototype.hasOwnProperty.call(json, KEY);
    const before = has ? json[KEY] : undefined;

    if (enabled) {
      if (before === VALUE) continue;
      if (!Object.prototype.hasOwnProperty.call(bucket, KEY)) bucket[KEY] = has ? before : null;
      json[KEY] = VALUE;
      writeJson(file, json);
      result.changes.push({ file, from: before ?? '(default lunarStyle)', to: VALUE });
    } else {
      if (!Object.prototype.hasOwnProperty.call(bucket, KEY)) continue;
      const want = bucket[KEY];
      if (want === null) delete json[KEY];
      else json[KEY] = want;
      delete bucket[KEY];
      if (Object.keys(bucket).length === 0) delete state.files[file];
      writeJson(file, json);
      result.changes.push({ file, from: before ?? '(unset)', to: want ?? '(default lunarStyle)' });
    }
  }

  try {
    writeJson(stateFile(), state);
  } catch {
    /* best effort */
  }
  return result;
}
