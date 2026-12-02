# Safety assessment

This is a static, read-only review of the **launcher**, plus one controlled
boot. It is not a full security audit of the downloaded game (`lunar.jar`) and
it does not come with a warrant of "safe".

## What the launcher is

A commercial Electron application distributed as an Overwolf-flavoured AppImage
(`-ow`). It has full Node.js in the main process, which is normal for Electron
launchers. It can read and write anything your user account can.

## Notable native / privileged pieces

- `native-is-elevated` — can *check* whether it is elevated. It does not
  request elevation.
- `better-sqlite3` — local profile database.
- `node-7z` / `7zip-bin`, `@lunarclient/bsdiff-node` — archive and patch
  handling for modpacks.
- `minecraft-server-util`, `ws`, `socket.io-client` — server pings and IPC.

The launcher's IPC surface (REA: 436 operations, 402 literal channels, 7
context-bridge APIs) is large but consistent with a feature-rich launcher.

## Network

The launcher talks only to Lunar-owned hosts, Overwolf, and the normal
Mojang/Microsoft auth endpoints. Verified hosts include:

```
api.lunarclientprod.com          launcher API (auth, metadata, launch)
launcher-releases...             updater feed
multiver-releases...             JVM + game artifacts, sha1-addressed
textures/skinviewer/gamedatafiles.lunarclientcdn.com   assets
analytics.lunarclientprod.com    telemetry
content.overwolf.com             Overwolf ad CMP
o923049.ingest.sentry.io         error reports
api.styngr.com                   radio
skins.mcstats.com / serverpinger.mcstats.com   server pings
login.live.com / *.xboxlive.com / *.minecraftservices.com   auth
```

No installer, no `sudo`, no shell-out to arbitrary user input, no obfuscated
downloader beyond the game artifacts themselves.

## What cannot be concluded

- **`lunar.jar` is obfuscated and downloaded per version.** It runs inside the
  JVM with the same user privileges and can talk to the network. LunarShield
  rewrites its Segment/Apollo analytics and Sentry host constants to loopback
  immediately before the JVM starts, but the remaining obfuscated game code is
  not audited.
- **Overwolf's `crn`/`overlay` packages** ship inside the Electron binary. They
  are closed-source SDKs; LunarShield prevents the ad package from loading and
  blocks the CMP endpoint, but does not reverse the SDK itself.
- **Auto-update** replaces the AppImage out from under a patched tree. Always
  re-patch after an update.

## Trust properties of LunarShield

- The original AppImage is never modified. All work happens in a private copy
  under `~/.local/share/lunarshield/`.
- No code is downloaded or executed by the patcher. It works on local bytes.
- The ASAR is extracted with a small, dependency-free reader; no `npm install`
  and no `npx` at runtime.
- The patcher **fails closed**: a required anchor that no longer matches aborts
  the run. You will never get a "patched" tree whose analytics were actually
  left on.
- `verify` re-reads the patched tree and checks every rule independently.
- The `lunar.jar` rewrite is deterministic: it only changes the telemetry/Sentry
  host constants in the class constant pool and rebuilds a valid zip. It runs
  after the launcher's hash check, just before `java` is spawned.

## Recommendation

Treat the result as a **privacy-hardened commercial client**, not as
trustworthy free software. If you need to trust the game code too, run it in a
separate user account / VM, and keep the patched launcher in its own directory.
