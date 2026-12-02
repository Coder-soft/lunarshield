# LunarShield

Audit the **Lunar Client** Linux launcher, then strip its ads and telemetry —
on by default, with no UI switch that can turn them back on.

LunarShield is a small, dependency-free Node CLI that:

1. **Inspects** a Lunar Client AppImage and tells you exactly what it phones
   home to and what data it sends.
2. **Patches** the launcher's Electron bundle in a private copy.
3. **Launches** the patched client for you.

The original AppImage is never modified.

```
$ lunarshield inspect
$ lunarshield run
```

---

## What it removes

| Surface | Default | After LunarShield |
| --- | --- | --- |
| Launcher analytics (`analytics.lunarclientprod.com/launcher/event/batch`) | **on** | endpoint rewritten to loopback + `sendEvent()` hard-disabled |
| **In-game Segment analytics** (`lunar.jar` → `analytics.lunarclientprod.com/game/event/batch`) | **on** | `lunar.jar` telemetry hosts rewritten to loopback on every launch |
| **In-game Apollo analytics** (`/apollo/` on the analytics host) | **on** | host rewritten to loopback |
| **In-game Sentry** (`lunar.jar`, two DSNs) | **on** | DSN host rewritten to loopback |
| `settings.allowAnalyticsCollection` | `true` | forced `false`, writes coerced, toggle inert |
| Sentry crash/error reporting (main + renderer) | **on** (1% traces) | DSNs point at `127.0.0.1:9` |
| `settings.adsOptimization` ("optimized ads") | `true` | forced `false`, writes coerced |
| Home / layout `ads` + `videoPromotion` | server-driven | removed from metadata before the UI sees it |
| Overwolf performance ad (`renderOverwolfPerformanceAd`) | server-driven | pinned to `false` |
| Overwolf **CRN** ad package | loaded | removed from `package.json` + embedded config |
| Overwolf ad-consent (CMP) frame | shown | blocked at the network layer |
| Playwire "watch an ad for cosmetics" prompt | shown | no creatives reach the UI; `showAds=false` |
| In-game promotion flag (`LoginResponse.showAds` / `cornerExempt`) | server-driven | pinned to `false` / `true` |
| **Privacy settings** (last seen, country flag, radio, socials, screenshot upload, gifts, wrapped, cosmetic ownership, friend requests) | friends/everyone | forced to the most private value and write-locked |
| **Launcher chrome** | always visible | per-item sidebar hiding, top-bar hiding, launchpad-news hiding |

A Chromium-level deny-list is also installed for the recovered ad/analytics
hosts, so a future build that reintroduces a call site still cannot send data.

---

## Quick start

Requires Node.js 18.17+ and a Lunar Client AppImage
(`Lunar Client-X.Y.Z-ow.AppImage`).

```bash
git clone <this repo> lunarshield
cd lunarshield

# 1. See what the launcher is doing (no changes)
node bin/lunarshield.mjs inspect \
  --appimage ~/Downloads/"Lunar Client-3.8.2-ow.AppImage"

# 2. Patch + launch
node bin/lunarshield.mjs run \
  --appimage ~/Downloads/"Lunar Client-3.8.2-ow.AppImage"

# or patch only:
node bin/lunarshield.mjs patch
```

Install globally if you like:

```bash
npm install -g .
lunarshield run
```

### Commands

```
lunarshield inspect [--appimage PATH]      Static audit + patch readiness
lunarshield patch   [--appimage PATH] [--force]
lunarshield run     [--appimage PATH] [--force] [-- ARGS...]
lunarshield verify  [--appimage PATH] [--dir PATH]
lunarshield perf    [off|balanced|max]      In-game FPS profile (see docs/FPS.md)
lunarshield rules                          List every patch rule
lunarshield doctor                         Environment / discovery check
```

The patched tree lives in `~/.local/share/lunarshield/versions/<hash>/`.
Each AppImage hash gets its own tree, so updating the launcher is just a new
directory; old ones can be deleted safely.

---

## Verified builds

| Launcher | app.asar sha256 (prefix) | inspect | patch | boot |
| --- | --- | --- | --- | --- |
| 3.8.2-ow | `316af83e5c3a0203` | 15/15 anchors | 26/26 checks | yes |
| 3.7.32-ow | `a60c72a7bfb41352` | 15/15 anchors | 26/26 checks | yes |
| 3.7.12-ow | `50a29f4946bc3c5a` | 15/15 anchors | 26/26 checks | yes |

The patcher **fails closed**: if a required anchor is missing, it refuses to
patch rather than producing a launcher that only *looks* clean. See
[CONTRIBUTING.md](CONTRIBUTING.md) for adding a new version.

---

## Performance profile

`lunarshield perf balanced|max` tunes the parts of Lunar that actually cost
FPS: render distance, simulation distance, graphics preset, entity shadows,
mipmaps, vsync, clouds, particles, Lunar's cosmetic rendering modes (all
default to *everyone*), the `lazyChunkLoading` / entity limits from the
Performance tab, and the JVM collector (`ZGC` + `-XX:+AlwaysPreTouch` → `G1`).

`lunarshield perf off` restores the values that were there before. The GUI has
the same three choices under **Performance**, and the profile is re-applied on
every patch/launch because Lunar rewrites `options.txt` on exit.

See [docs/FPS.md](docs/FPS.md) for the measured defaults and the exact keys.

### In-game main menu

The centre menu is Lunar's own (`mainMenuStyle: LUNAR`), with the background
theme pinned to `vanilla` (`main_menu_theme_manager.json`) so seasonal art
cannot replace the vanilla panorama. **Interface → Vanilla in-game main menu**
switches to `vanillaStyle` instead.

The in-game overlay is a WebOSR React app unpacked at
`~/.lunarclient/ui/<hash>/index.html`. At JVM spawn LunarShield injects
`lunarshield-ingame.js` into that page, after the launcher's own hash check.
It removes the Gift Gauntlet panel, the gift counter, gift/promotion labels, and
`store.lunarclient.com` promo cards, and keeps watching the DOM for re-renders.
Toggle: **Interface → Hide in-game gift/promo overlays**.

---

## Hardening (Electron)

On top of the ad/telemetry removal, the injected shim hardens the launcher:

- **Permissions** — every permission request and check is denied.
- **Screen capture** — `setDisplayMediaRequestHandler` returns no source.
- **Popups** — only `http(s)`/`mailto` window opens are allowed; `javascript:`,
  `data:` and `file:` are denied.
- **Navigation** — navigation is confined to Lunar, Overwolf, and auth hosts;
  anything else is opened in the system browser instead of in-app.
- **Webviews** — any attached `<webview>` has its `preload` removed and
  `nodeIntegration`/`contextIsolation` forced safe.
- **External opens** — `shell.openExternal` is wrapped to the same scheme
  allowlist.
- **Optional sandbox** — `--sandbox` calls `app.enableSandbox()`.
- **Optional devtools lock** — `--no-devtools` closes devtools windows.

```bash
lunarshield patch --sandbox --no-devtools   # stronger, opt-in
lunarshield patch --no-harden               # network block only
```

These are recorded in the patch manifest and checked by `lunarshield verify`.

## GUI (GPUI)

A native settings window lives in `gui/` (Rust + GPUI).

```bash
cd gui && cargo build --release && cd ..
lunarshield gui
```

It exposes every patch toggle and writes the shared settings file
`~/.config/lunarshield/settings.json`, which `patch`, `run`, `verify` and
`autopatch` all read. **Apply patches** re-patches the detected AppImage with
those settings; **Auto-patch launcher** adds a menu entry that runs
`lunarshield run`, so each future Lunar update is re-patched at launch with the
same settings.

Two menu entries can coexist:

- the **Gearlever** entry — a prebuilt release patched with the defaults;
- the **Auto** entry — re-patches the newest AppImage with your saved settings
  every launch.

See [gui/README.md](gui/README.md).

## Windows and macOS

The same patcher works on the installed launcher, not just the Linux AppImage:

```bash
# Windows (installed launcher)
lunarshield patch --target "%LOCALAPPDATA%\Programs\lunarclient"

# macOS
lunarshield patch --target "/Applications/Lunar Client.app"
```

It extracts `resources/app.asar` to `resources/app`, renames the original to
`app.asar.lunarshield-orig`, then writes the same shim. On macOS it re-signs
the bundle ad-hoc (`codesign --force --deep --sign -`) and clears the
quarantine flag. `lunarshield run --target …` launches it
(`open -a` on macOS).

`install-desktop`/Gearlever integration is Linux-only; on Windows/macOS the
launcher already has its own shortcut.

## How the lock works

Four independent layers, so there is no single switch to flip back on:

1. **Defaults** — `allow-analytics-collection` and `ads-optimization` are
   baked to `false` in the settings defaults (main + renderer bundles).
2. **Write coercion** — the settings class's `transformSet()` returns `false`
   for both keys, so `window.lunar.settings.set()` cannot persist `true`.
3. **Data-flow removal** — `sendEvent()` is a no-op, the analytics URL is
   replaced with loopback, ad metadata is stripped before reaching the redux
   store, and the Overwolf ad package is not loaded.
4. **Network deny-list** — the Electron session cancels requests to the
   analytics, Sentry, Overwolf CMP and Playwire hosts.

---

## How the launcher works (short version)

Lunar Client on Linux is an **Electron + Overwolf (`-ow`)** application:

- `AppRun` execs the Electron binary, which loads `resources/app.asar`.
- The **main process** (`dist-electron/electron/main.js`) owns settings
  (`~/.lunarclient/settings/launcher.json`), launches the JVM, and talks to
  `api.lunarclientprod.com`.
- The **renderer** (`dist/assets/*.js`) is the UI.
- The **game itself** is not shipped: the launcher downloads a JVM and a
  `lunar.jar` (~70 MB, heavily obfuscated) from
  `multiver-releases.lunarclientprod.com`, then boots it through Lunar's own
  "Ichor" mod framework.

Full evidence — endpoints, the analytics schema, the ad modules, and the
verbatim strings — is in
[docs/REVERSE-ENGINEERING.md](docs/REVERSE-ENGINEERING.md).
Privacy inventory: [docs/PRIVACY.md](docs/PRIVACY.md).
Safety assessment: [docs/SAFETY.md](docs/SAFETY.md).

---

## Important limitations

- **In-game code is patched, not audited in full.** `lunar.jar` (67 MB, ~20k
  obfuscated classes) gets its telemetry host constants rewritten before the
  JVM starts. That stops Segment/Apollo analytics and Sentry, but the rest of
  the obfuscated game code is not reviewed.
- **Updates.** Lunar's built-in updater may download a fresh AppImage. When
  that happens, run `lunarshield run` again; the new build is patched into its
  own tree. The `lunar.jar` patch is re-applied automatically on every launch.
- **Terms of Service.** Modifying a game client can violate its ToS. This tool
  is for your own machine, for privacy; use it with that in mind.
- **Not a security audit of the game.** See [docs/SAFETY.md](docs/SAFETY.md)
  for what can and cannot be concluded from a static launcher analysis.

---

## License

MIT. See [LICENSE](LICENSE).

---

## Releases

Prebuilt, patched AppImages are published automatically at
**<https://github.com/Coder-soft/lunarshield/releases>** (one release per
Lunar Client version, with a `.sha256` and a `.manifest.json`).

### Add it to your application menu

```bash
lunarshield install-desktop
```

If **Gearlever** is installed, this integrates the latest patched AppImage
through it (`gearlever --integrate`), which is how the entry appears in
Gearlever's own list. Otherwise it writes a plain desktop entry itself
(`--manual` forces that).

The AppImage is branded as **Lunar Client (LunarShield)** and its embedded
desktop entry is rewritten during patching, so the menu/Gearlever name is
correct. The launcher is also patched to stop writing its own duplicate
"Lunar Client" entry.

Re-run with `--force` after a new release to replace the old Gearlever copy.

## Automated releases (e3)

`scripts/lunar-release.mjs` checks Lunar's updater feed, downloads and verifies
a new AppImage, patches it, rebuilds a runnable AppImage, and publishes a
GitHub release. It runs on **e3** **every 6 hours** (00:00, 06:00, 12:00,
18:00 PKT) via `lunarshield-update.timer`. The box is off 03:00–05:00, and
`Persistent=true` catches the missed 00:00/06:00 boundary.

```bash
node scripts/lunar-release.mjs --check                 # what is latest?
node scripts/lunar-release.mjs                         # build, no publish
node scripts/lunar-release.mjs --publish --repo owner/name
```

See [docs/AUTOMATION.md](docs/AUTOMATION.md) for setup and the timer.
