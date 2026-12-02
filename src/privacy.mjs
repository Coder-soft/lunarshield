import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Most-private values, recovered from the launcher protobuf enums:
//   LAST_SEEN_VISIBILITY_NOONE=2, COUNTRY_FLAG_VISIBILITY_NOONE=3,
//   RADIO_PLAYING_VISIBILITY_NOONE=2, SOCIALS_VISIBILITY_NOONE=2,
//   INCOMING_GIFT_PRIVACY_NOONE=3, WRAPPED_LEADERBOARD_VISIBILITY_NOONE=2,
//   COSMETIC_OWNERSHIP_VISIBILITY_NOONE=2, SCREENSHOT_PRIVACY_PRIVATE=3

export function lunarDataDir() {
  if (process.env.LUNAR_CLIENT_DIRECTORY) return path.resolve(process.env.LUNAR_CLIENT_DIRECTORY);
  return path.join(os.homedir(), '.lunarclient');
}

/**
 * Rewrite the persisted launcher settings to the most private values.
 * Runs at patch time; the launcher reads the file on its next start.
 */
export function lockPrivacySettings() {
  const file = path.join(lunarDataDir(), 'settings', 'launcher.json');
  let json;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { updated: false, file, reason: 'no launcher.json' };
  }
  if (!json || typeof json !== 'object') return { updated: false, file, reason: 'invalid json' };

  const s = (json.settings ??= {});
  const before = JSON.stringify({
    lastSeenVisibility: s.lastSeenVisibility,
    countryFlagVisibility: s.countryFlagVisibility,
    allowFriendRequests: s.allowFriendRequests,
    defaultScreenshotUploadPrivacy: s.defaultScreenshotUploadPrivacy,
    incomingGiftPrivacy: s.incomingGiftPrivacy,
    wrappedLeaderboardVisibility: s.wrappedLeaderboardVisibility,
    cosmeticOwnershipVisibility: s.cosmeticOwnershipVisibility,
    radio: s.radio?.playingVisibility,
  });

  s.lastSeenVisibility = 2;
  s.countryFlagVisibility = 3;
  s.allowFriendRequests = false;
  s.defaultScreenshotUploadPrivacy = 3;
  s.incomingGiftPrivacy = 3;
  s.wrappedLeaderboardVisibility = 2;
  s.cosmeticOwnershipVisibility = 2;
  s.radio = { ...(s.radio ?? {}), playingVisibility: 2 };

  const after = JSON.stringify({
    lastSeenVisibility: s.lastSeenVisibility,
    countryFlagVisibility: s.countryFlagVisibility,
    allowFriendRequests: s.allowFriendRequests,
    defaultScreenshotUploadPrivacy: s.defaultScreenshotUploadPrivacy,
    incomingGiftPrivacy: s.incomingGiftPrivacy,
    wrappedLeaderboardVisibility: s.wrappedLeaderboardVisibility,
    cosmeticOwnershipVisibility: s.cosmeticOwnershipVisibility,
    radio: s.radio?.playingVisibility,
  });
  if (before === after) return { updated: false, file, reason: 'already private' };

  try {
    fs.writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
    return { updated: true, file };
  } catch (e) {
    return { updated: false, file, reason: e.message };
  }
}
