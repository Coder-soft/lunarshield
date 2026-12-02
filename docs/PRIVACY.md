# Privacy inventory

Everything below is what the **launcher** (the Electron app, not `lunar.jar`)
sends or stores by default on Linux, recovered from the 3.8.2-ow bundle.

## Sent off the machine

| Destination | What | Toggle in UI? |
| --- | --- | --- |
| `analytics.lunarclientprod.com/launcher/event/batch` | `installation_id`, optional `player_uuid`, `session_id`, `assetserver_session_id`, CPU arch, OS, OS release, launcher version, updater stream, `online`, plus ~40 event types (launch, auth, route, server, mod, settings, content, profile import/export, ad/promotion, …) | Analytics toggle (on by default) |
| `analytics.lunarclientprod.com/game/event/batch` (**in-game `lunar.jar`**) | Segment events from the game (shaded SDK) | **none** |
| `analytics.lunarclientprod.com/apollo/` (**in-game**) | Apollo analytics events | **none** |
| `o923049.ingest.sentry.io` (**in-game `lunar.jar`**) | Sentry error reports from the game | **none** |
| `o923049.ingest.sentry.io` + `.us` | crash/error reports from the launcher; 5% sample, 1% traces | **none** |
| `content.overwolf.com/monsdk/...` | Overwolf ad-consent (CMP) page and ad personalisation | "Do Not Sell or Share my Personal Information" (buried) |
| Overwolf ad SDK | ad impressions (`owadview.event`, `owcrn.event`), email hashes for ad capping (`owaeh`) | Optimized Ads toggle (personalisation only) |
| `api.lunarclientprod.com/launcher/launch` | launch request incl. `installation_id`, `overwolf_muid`, OS, arch, launcher version | needed to launch |
| `api.styngr.com` | radio service, account-linked | Radio is opt-in; no separate privacy toggle |

## Stored locally

- `~/.lunarclient/settings/launcher.json` — all settings, including
  `allowAnalyticsCollection`, `adsOptimization`, `computerStartup`.
- `~/.lunarclient/launcher-cache/installation-id` — stable installation id.
- `~/.lunarclient/launcher-cache/offline-analytics.cache` — failed telemetry
  batches, encrypted with Electron `safeStorage`, retried later.
- `~/.lunarclient/db/profiles.db` — profiles, accounts, instances.
- `~/.lunarclient/logs/launcher/*.log` — launcher logs (may include server
  addresses and account names).
- `~/.config/autostart/lunarclient.desktop` — created when `computerStartup`
  is enabled (`DOCKED`), **not** by default.

## What LunarShield changes

- Analytics endpoint → `http://127.0.0.1:9/0`; `sendEvent()` → `return;`.
- Both Sentry DSNs → `http://127.0.0.1:9/0`.
- **In-game `lunar.jar`**: analytics + Apollo analytics + Sentry host constants
  rewritten to `127.0.0.1:9` right before the JVM starts (survives re-download).
- `allowAnalyticsCollection` / `adsOptimization` defaults → `false`, writes
  coerced to `false`.
- **Privacy**: `lastSeenVisibility=2`, `countryFlagVisibility=3`,
  `allowFriendRequests=false`, `defaultScreenshotUploadPrivacy=3`,
  `incomingGiftPrivacy=3`, `wrappedLeaderboardVisibility=2`,
  `cosmeticOwnershipVisibility=2`, `radio.playingVisibility=2` — written to
  `~/.lunarclient/settings/launcher.json` and coerced on every write.
- **Launcher chrome**: optional banner ("ads, telemetry and privacy settings are
  disabled"), sidebar-button hiding, and top-bar search/coins/instance hiding.
- Layout metadata `ads` / `videoPromotion` dropped before redux.
- `renderOverwolfPerformanceAd` → `false`.
- Overwolf `crn` package + CMP config removed.
- Promotion `LoginResponse` → `cornerExempt=true`, `showAds=false`.
- Chromium deny-list for the hosts above.

Nothing is added that sends data anywhere. The shim only cancels requests.
