import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { RULES, PACKAGE_JSON_PATCH, MAIN } from './rules.mjs';
import { SHIM_MARKER, HARDEN_MARKER, JAR_MARKER } from './inject.mjs';
import { normalize, ruleEnabled } from './settings.mjs';

function countLiteral(haystack, needle) {
  let n = 0;
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    n += 1;
    i = haystack.indexOf(needle, i + needle.length);
  }
  return n;
}

function countRegex(haystack, source, flags = 'g') {
  const re = new RegExp(source, flags.includes('g') ? flags : `${flags}g`);
  const m = haystack.match(re);
  return m ? m.length : 0;
}

/** Verify a patched app directory. Returns { ok, checks, manifest }. */
export async function verifyPatches(appDir) {
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok, detail });

  let manifest = null;
  try {
    manifest = JSON.parse(await fsp.readFile(path.join(appDir, '.lunarshield.json'), 'utf8'));
    add('manifest', true, `patched ${manifest.patchedAt} (launcher ${manifest.version})`);
  } catch {
    add('manifest', false, 'missing .lunarshield.json — tree was never patched by lunarshield');
    return { ok: false, checks, manifest: null };
  }

  const cache = new Map();
  const read = async (f) => {
    if (cache.has(f)) return cache.get(f);
    const s = await fsp.readFile(path.join(appDir, f), 'utf8');
    cache.set(f, s);
    return s;
  };

  // Every required rule that is enabled must have been applied by this patcher.
  const settings = normalize(manifest.settings ?? {});
  const appliedIds = new Set((manifest.rules?.applied ?? []).map((r) => r.id));
  for (const rule of RULES) {
    if (!ruleEnabled(rule, settings)) continue;
    if (rule.required && !appliedIds.has(rule.id)) {
      add(`${rule.id}:applied`, false, 'required rule was not applied');
    }
  }
  if (settings.blockLauncherAds) {
    if (!appliedIds.has(PACKAGE_JSON_PATCH.id)) {
      add(`${PACKAGE_JSON_PATCH.id}:applied`, false, 'package.json rule was not applied');
    } else {
      add(`${PACKAGE_JSON_PATCH.id}:applied`, true, 'ok');
    }
  }

  const targets = Array.isArray(manifest.targets) ? manifest.targets : [];
  if (targets.length === 0) {
    add('manifest.targets', false, 'manifest has no target list (old patch); re-patch with --force');
  }

  for (const t of targets) {
    let src;
    try {
      src = await read(t.file);
    } catch {
      add(`${t.id}:${t.file}`, false, 'file missing');
      continue;
    }

    if (t.find === SHIM_MARKER && t.replace === SHIM_MARKER) {
      add(`${t.id}:${t.file}`, src.includes(SHIM_MARKER), 'shim marker');
      continue;
    }

    if (t.verifyText) {
      const present = src.includes(t.verifyText);
      add(`${t.id}:${t.file}`, present, present ? 'ok' : `missing verification marker`);
      continue;
    }

    if (t.kind === 'regex') {
      const remaining = countRegex(src, t.find, t.flags);
      add(`${t.id}:${t.file}`, remaining === 0, `regex matches remaining=${remaining}`);
      continue;
    }

    const hasReplace = countLiteral(src, t.replace) > 0;
    const findStillThere = countLiteral(src, t.find) > 0;
    const findShouldBeGone = !t.replace.includes(t.find);
    const ok = hasReplace && (!findShouldBeGone || !findStillThere);
    add(
      `${t.id}:${t.file}`,
      ok,
      ok ? 'ok' : `replacement present=${hasReplace} anchor remaining=${findStillThere}`,
    );
  }

  try {
    const main = await read(MAIN);
    if (settings.networkBlock) {
      add('net.shim', main.includes(SHIM_MARKER), main.includes(SHIM_MARKER) ? 'ok' : 'shim marker missing');
    }
    if (settings.blockInGameTelemetry) {
      add('jar.shim', main.includes(JAR_MARKER), main.includes(JAR_MARKER) ? 'ok' : 'jar hook missing');
    }
    if (settings.hardening) {
      add('harden.shim', main.includes(HARDEN_MARKER), main.includes(HARDEN_MARKER) ? 'ok' : 'hardening block missing');
    }
  } catch {
    add('net.shim', false, 'main bundle missing');
  }

  if (settings.blockInGameTelemetry) {
    try {
      const runtime = path.join(path.dirname(appDir), 'lunarshield');
      const present = ['patch.cjs', 'install.cjs'].every((f) => fs.existsSync(path.join(runtime, f)));
      add('jar.runtime', present, present ? 'ok' : 'resources/lunarshield/patch.cjs missing');
    } catch {
      add('jar.runtime', false, 'could not check runtime files');
    }
  }

  try {
    const root = path.dirname(path.dirname(appDir));
    const text = fs.readFileSync(path.join(root, 'lunarclient.desktop'), 'utf8');
    const branded = /^Name=Lunar Client \(LunarShield\)$/m.test(text);
    add('desktop.branding', branded, branded ? 'ok' : 'desktop Name is not LunarShield');
  } catch {
    add('desktop.branding', false, 'lunarclient.desktop missing');
  }

  try {
    const pkg = JSON.parse(await fsp.readFile(path.join(appDir, 'package.json'), 'utf8'));
    const ow = pkg.overwolf ?? {};
    const crnGone = !Array.isArray(ow.packages) || !ow.packages.includes('crn');
    const cmpGone = !('adsSetting' in ow);
    add('package.json.overwolf', crnGone && cmpGone, `crn removed=${crnGone} adsSetting removed=${cmpGone}`);
  } catch (e) {
    add('package.json.overwolf', false, `unreadable: ${e.message}`);
  }

  return { ok: checks.every((c) => c.ok), checks, manifest };
}
