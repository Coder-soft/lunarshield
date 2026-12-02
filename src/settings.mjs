import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Persisted patch settings. `true` means "apply the protection".
 * The GUI and the CLI read/write the same file.
 */
export const SIDEBAR_ITEMS = [
  'Launchpad',
  'Servers',
  'Versions',
  'Explore',
  'Settings',
  'Lunar Client News',
  'Lunar Client Store',
  'Satellite',
];

export const DEFAULT_SETTINGS = {
  blockLauncherAds: true,
  blockLauncherAnalytics: true,
  blockLauncherSentry: true,
  blockInGameTelemetry: true,
  hardening: true,
  sandbox: false,
  noDevtools: false,
  networkBlock: true,
  disableLauncherDesktopEntry: true,
  lockPrivacy: true,
  hideSidebarItems: [],
  hideTopbarSearch: false,
  hideTopbarCoins: false,
  hideTopbarInstances: false,
  hideLaunchpadNews: false,
  showVersionsOnLaunchpad: false,
  showBanner: true,
};

export const SETTING_LABELS = {
  blockLauncherAds: 'Block launcher ads',
  blockLauncherAnalytics: 'Block launcher analytics',
  blockLauncherSentry: 'Block launcher Sentry',
  blockInGameTelemetry: 'Block in-game telemetry (lunar.jar)',
  hardening: 'Electron hardening',
  sandbox: 'Renderer sandbox',
  noDevtools: 'Disable devtools',
  networkBlock: 'Network deny-list',
  disableLauncherDesktopEntry: "Don't add the launcher's own menu entry",
  lockPrivacy: 'Lock privacy settings',
  hideSidebarItems: 'Hide sidebar items',
  hideTopbarSearch: 'Hide top bar search',
  hideTopbarCoins: 'Hide top bar coins',
  hideTopbarInstances: 'Hide running-instance pill',
  hideLaunchpadNews: 'Hide launchpad news',
  showVersionsOnLaunchpad: 'Show versions & profiles on Launchpad',
  showBanner: 'Show LunarShield banner',
};

export function configDir() {
  if (process.env.XDG_CONFIG_HOME) return path.join(process.env.XDG_CONFIG_HOME, 'lunarshield');
  return path.join(os.homedir(), '.config', 'lunarshield');
}

export function settingsPath() {
  return path.join(configDir(), 'settings.json');
}

export function normalize(input) {
  const out = { ...DEFAULT_SETTINGS, hideSidebarItems: [] };
  if (input && typeof input === 'object') {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (key === 'hideSidebarItems') {
        if (Array.isArray(input[key])) {
          out.hideSidebarItems = [...new Set(input[key].filter((x) => SIDEBAR_ITEMS.includes(x)))];
        }
      } else if (typeof input[key] === 'boolean') {
        out[key] = input[key];
      }
    }
    // Migrate the old all-or-nothing flag.
    if (input.hideSidebarButtons === true && out.hideSidebarItems.length === 0) {
      out.hideSidebarItems = [...SIDEBAR_ITEMS];
    }
  }
  // Versions/profiles are shown "just like the news", so they require news on.
  if (out.hideLaunchpadNews) out.showVersionsOnLaunchpad = false;
  return out;
}

export function loadSettings() {
  try {
    return normalize(JSON.parse(fs.readFileSync(settingsPath(), 'utf8')));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch = {}) {
  const next = normalize({ ...loadSettings(), ...patch });
  fs.mkdirSync(configDir(), { recursive: true });
  fs.writeFileSync(settingsPath(), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** Rules that are toggled by a given setting. */
export function ruleEnabled(rule, settings) {
  const s = normalize(settings);
  if (rule.id === 'net.shim') return s.networkBlock;
  if (rule.id === 'launcher.disable-desktop-entry') return s.disableLauncherDesktopEntry;
  if (rule.id === 'ads.overwolf-package-json') return s.blockLauncherAds;
  if (rule.group === 'ads') return s.blockLauncherAds;
  if (rule.group === 'privacy') return s.lockPrivacy;
  if (rule.group === 'telemetry') {
    return rule.id.includes('sentry') ? s.blockLauncherSentry : s.blockLauncherAnalytics;
  }
  return true;
}
