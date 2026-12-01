// Lunar Client update discovery.
//
// The launcher asks its own API for the updater feed, so we do the same:
//   GET https://api.lunarclientprod.com/launcher/metadata/misc?<base data>
//   -> { updater: { channel, feedUrl } }
//   GET <feedUrl>/<channel>-linux.yml
//   -> { version, files:[{url,sha512,size}], releaseDate }
//
// The channel is `latest-ow` for the Overwolf/Linux build.

import { randomUUID } from 'node:crypto';

const API = 'https://api.lunarclientprod.com/launcher';
const UA = 'LunarClientLauncher/3.8.2-ow';

export async function fetchUpdaterInfo({ launcherVersion = '3.8.2-ow', timeoutMs = 30000 } = {}) {
  const qs = new URLSearchParams({
    installation_id: randomUUID(),
    os: 'linux',
    os_release: '6.1',
    arch: 'x64',
    launcher_version: launcherVersion,
  });
  const res = await fetch(`${API}/metadata/misc?${qs}`, {
    headers: {
      'User-Agent': UA,
      'X-Installation-Id': qs.get('installation_id'),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`metadata/misc failed: HTTP ${res.status}`);
  const json = await res.json();
  const updater = json?.updater;
  if (!updater?.feedUrl || !updater?.channel) {
    throw new Error('metadata/misc did not return an updater feed');
  }
  return { feedUrl: updater.feedUrl.replace(/\/$/, ''), channel: updater.channel };
}

function field(text, name) {
  const m = text.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'));
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : null;
}

function firstFileUrl(text) {
  const m = text.match(/^\s*-\s*url:\s*(.+)$/m);
  return m ? m[1].trim() : null;
}

export function parseUpdateManifest(text) {
  const version = field(text, 'version');
  const url = firstFileUrl(text) ?? field(text, 'path');
  const sha512 = field(text, 'sha512');
  const sizeMatch = text.match(/^\s*size:\s*(\d+)\s*$/m);
  const size = sizeMatch ? Number(sizeMatch[1]) : null;
  const releaseDate = field(text, 'releaseDate');
  if (!version || !url) throw new Error('could not parse update manifest (version/url)');
  return { version, url, sha512, size: Number.isFinite(size) ? size : null, releaseDate };
}

export async function fetchLatestLinux({ launcherVersion, timeoutMs = 30000 } = {}) {
  const { feedUrl, channel } = await fetchUpdaterInfo({ launcherVersion, timeoutMs });
  const manifestUrl = `${feedUrl}/${channel}-linux.yml`;
  const res = await fetch(manifestUrl, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`update manifest failed: HTTP ${res.status} (${manifestUrl})`);
  const text = await res.text();
  const manifest = parseUpdateManifest(text);
  return {
    ...manifest,
    feedUrl,
    channel,
    manifestUrl,
    downloadUrl: `${feedUrl}/${encodeURIComponent(manifest.url)}`,
  };
}
