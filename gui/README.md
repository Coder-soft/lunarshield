# LunarShield GUI (GPUI)

A small native settings window for LunarShield, written in Rust with
[GPUI](https://crates.io/crates/gpui) 0.2 (Zed's GPU UI framework).

It does not reimplement the patcher. It edits the shared settings file and calls
the Node CLI:

```
~/.config/lunarshield/settings.json
```

## Build

```bash
cd gui
cargo build --release
```

Then either:

```bash
cd ..
node bin/lunarshield.mjs gui
# or
./gui/target/release/lunarshield-gui
```

The GUI finds the repo from `LUNARSHIELD_DIR`, or by walking up from its own
path looking for `bin/lunarshield.mjs`.

### Linux dependencies

GPUI needs Vulkan, X11/Wayland and fontconfig:

- `vulkan-icd-loader` / a Vulkan driver
- `libx11`, `wayland`, `libxkbcommon`
- `fontconfig`, `freetype2`

On Arch/CachyOS these are already present on a desktop install.

### `xattr` patch

GPUI 0.2.2 pulls `xattr 0.2.3`, which does not compile against current `libc`
(`ENOATTR` no longer exists). `gui/vendor/xattr` is that crate with one line
changed to `libc::ENODATA`, wired in via `[patch.crates-io]` in `Cargo.toml`.

## What the window does

- Shows every patch toggle:
  launcher ads, launcher analytics, launcher Sentry, in-game `lunar.jar`
  telemetry, Electron hardening, renderer sandbox, devtools, network deny-list,
  the launcher's duplicate menu entry, privacy locking, per-item sidebar
  hiding, top-bar search/coins/instance hiding, launchpad-news hiding, a
  "Your Versions & Profiles" launchpad section (only available while hide-news
  is off), and the LunarShield banner.
- **Apply patches** saves the settings and re-patches the detected AppImage.
- **Refresh** re-reads `lunarshield status --json`.
- **Launch** runs the patched client.
- **Auto-patch launcher** installs a menu entry whose Exec is
  `lunarshield run`, so every future Lunar update is re-patched with the saved
  settings on launch.

Settings are written as you toggle them, so they persist for future patches.
