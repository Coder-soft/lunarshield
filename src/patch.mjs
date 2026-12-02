import fsp from 'node:fs/promises';
import path from 'node:path';
import { RULES, PACKAGE_JSON_PATCH, BLOCKED_PATTERNS, MAIN } from './rules.mjs';
import { SHIM_MARKER, buildShim } from './inject.mjs';
import { loadSettings, normalize, ruleEnabled } from './settings.mjs';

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

/**
 * Try to resolve one candidate (literal or regex) against its files.
 * Returns { ok, detail, targets }.
 */
async function resolveCandidate(cand, read) {
  const files = cand.files;
  const kind = cand.kind ?? 'literal';
  const matchMode = cand.match ?? 'any';
  const want = cand.count ?? 1;

  const hits = [];
  for (const f of files) {
    let src;
    try {
      src = await read(f);
    } catch {
      continue;
    }
    const n =
      kind === 'regex' ? countRegex(src, cand.find, cand.flags) : countLiteral(src, cand.find);
    if (n > 0) hits.push({ file: f, n });
  }

  if (matchMode === 'all') {
    if (hits.length !== files.length) {
      return { ok: false, detail: `anchor missing from ${files.length - hits.length} of ${files.length} file(s)` };
    }
  } else if (hits.length === 0) {
    return { ok: false, detail: 'anchor not found' };
  }

  for (const h of hits) {
    if (h.n !== want) {
      return { ok: false, detail: `${h.file}: expected ${want} occurrence(s), found ${h.n}` };
    }
  }

  return {
    ok: true,
    targets: hits.map((h) => ({
      file: h.file,
      kind,
      find: cand.find,
      replace: cand.replace,
      flags: cand.flags ?? 'g',
    })),
  };
}

async function resolveRule(rule, read) {
  const candidates = rule.alternatives ?? [
    {
      files: rule.files ?? [rule.file],
      match: rule.match,
      kind: rule.kind,
      count: rule.count,
      flags: rule.flags,
      find: rule.find,
      replace: rule.replace,
    },
  ];
  const details = [];
  for (const cand of candidates) {
    const full = {
      ...cand,
      files: cand.files ?? rule.files ?? [rule.file],
      kind: cand.kind ?? rule.kind ?? 'literal',
      match: cand.match ?? rule.match ?? 'any',
      count: cand.count ?? rule.count ?? 1,
      flags: cand.flags ?? rule.flags ?? 'g',
    };
    const res = await resolveCandidate(full, read);
    if (res.ok) {
      if (rule.verifyText) res.targets.forEach((t) => (t.verifyText = rule.verifyText));
      return { ok: true, targets: res.targets };
    }
    details.push(res.detail);
  }
  return { ok: false, detail: details.join(' | ') };
}

async function buildReader(appDir) {
  const cache = new Map();
  return {
    read: async (f) => {
      if (cache.has(f)) return cache.get(f);
      const s = await fsp.readFile(path.join(appDir, f), 'utf8');
      cache.set(f, s);
      return s;
    },
    write: async (f, s) => {
      await fsp.writeFile(path.join(appDir, f), s, 'utf8');
      cache.set(f, s);
    },
  };
}

async function resolveAll(appDir, settings) {
  const { read } = await buildReader(appDir);
  const resolved = [];
  const failures = [];
  const skipped = [];
  for (const rule of RULES) {
    if (!ruleEnabled(rule, settings)) {
      skipped.push({ id: rule.id, detail: 'disabled in settings' });
      continue;
    }
    const res = await resolveRule(rule, read);
    if (res.ok) resolved.push({ rule, targets: res.targets });
    else (rule.required ? failures : skipped).push({ id: rule.id, detail: res.detail });
  }
  return { resolved, failures, skipped };
}

/** Validate every enabled rule against the extracted tree without writing anything. */
export async function checkRules(appDir, settings = loadSettings()) {
  const { failures, skipped } = await resolveAll(appDir, normalize(settings));
  return { failures, skipped };
}

/**
 * Apply all enabled rules to an extracted app directory. Throws before writing
 * anything if a required anchor is missing.
 */
export async function applyPatches(appDir, meta = {}) {
  const settings = normalize(meta.settings ?? loadSettings());
  const { resolved, failures, skipped } = await resolveAll(appDir, settings);
  if (failures.length) {
    const err = new Error(
      `refusing to patch: ${failures.length} required anchor(s) not found\n` +
        failures.map((f) => `  - ${f.id}: ${f.detail}`).join('\n'),
    );
    err.code = 'ANCHOR_MISMATCH';
    err.failures = failures;
    throw err;
  }

  const { read, write } = await buildReader(appDir);
  const report = { applied: [], skipped: [...skipped], failed: [] };
  const manifestTargets = [];

  for (const { rule, targets } of resolved) {
    for (const t of targets) {
      let src = await read(t.file);
      if (t.kind === 'regex') {
        src = src.replace(new RegExp(t.find, t.flags), t.replace);
      } else {
        src = src.split(t.find).join(t.replace);
      }
      await write(t.file, src);
      manifestTargets.push({ id: rule.id, ...t });
    }
    report.applied.push({
      id: rule.id,
      group: rule.group,
      title: rule.title,
      files: [...new Set(targets.map((t) => t.file))],
    });
  }

  // Injected Electron shim (network block, hardening, jar patch).
  let main = await read(MAIN);
  if (!main.includes(SHIM_MARKER)) {
    await write(
      MAIN,
      buildShim(settings.networkBlock ? BLOCKED_PATTERNS : [], {
        hardening: settings.hardening,
        sandbox: settings.sandbox,
        noDevtools: settings.noDevtools,
        networkBlock: settings.networkBlock,
        jarPatch: settings.blockInGameTelemetry,
        ingame: {
          hidePromos: settings.hideIngamePromos,
        },
        ui: {
          hideSidebarLabels: settings.hideSidebarItems,
          hideTopbarSearch: settings.hideTopbarSearch,
          hideTopbarCoins: settings.hideTopbarCoins,
          hideTopbarInstances: settings.hideTopbarInstances,
          hideLaunchpadNews: settings.hideLaunchpadNews,
          hideGiftCount: settings.hideGiftCount,
          hideLaunchBackground: settings.hideLaunchBackground,
          hideLauncherPromos: settings.hideLauncherPromos,
          lockPrivacy: settings.lockPrivacy,
        },
      }) + main,
    );
    report.applied.push({
      id: 'net.shim',
      group: 'network',
      title: 'Inject Electron shim (network/hardening/jar)',
      files: [MAIN],
    });
    manifestTargets.push({ id: 'net.shim', file: MAIN, kind: 'literal', find: SHIM_MARKER, replace: SHIM_MARKER });
  } else {
    report.skipped.push({ id: 'net.shim', detail: 'already present' });
  }

  // package.json (Overwolf CRN ad package / CMP config).
  if (settings.blockLauncherAds) {
    const pkgPath = path.join(appDir, 'package.json');
    const pkg = JSON.parse(await fsp.readFile(pkgPath, 'utf8'));
    const result = PACKAGE_JSON_PATCH.apply(pkg);
    if (result.changed) {
      await fsp.writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
      report.applied.push({
        id: PACKAGE_JSON_PATCH.id,
        group: 'ads',
        title: PACKAGE_JSON_PATCH.title,
        files: ['package.json'],
      });
    } else {
      report.skipped.push({ id: PACKAGE_JSON_PATCH.id, detail: result.detail });
    }
  } else {
    report.skipped.push({ id: PACKAGE_JSON_PATCH.id, detail: 'disabled in settings' });
  }

  const manifest = {
    tool: 'lunarshield',
    schema: 2,
    version: meta.version ?? null,
    asarSha256: meta.asarSha256 ?? null,
    patchedAt: new Date().toISOString(),
    settings,
    hardening: {
      hardening: settings.hardening,
      sandbox: settings.sandbox,
      noDevtools: settings.noDevtools,
    },
    rules: report,
    targets: manifestTargets,
  };
  await fsp.writeFile(path.join(appDir, '.lunarshield.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return report;
}
