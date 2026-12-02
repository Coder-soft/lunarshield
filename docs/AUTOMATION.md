# Automatic update → patch → GitHub release (on e3)

The `lunarshield-update.timer` on **e3** runs **every 6 hours** (00:00, 06:00,
12:00, 18:00 PKT; the box is off 03:00–05:00, so `Persistent=true` catches a
missed run). Each run:

1. Asks Lunar's own API for the updater feed
   (`/launcher/metadata/misc` → `updater.feedUrl` + `channel`).
2. Fetches `<feedUrl>/<channel>-linux.yml` (e.g. `latest-ow-linux.yml`).
3. If a GitHub release for that version already exists, stops.
4. Downloads the AppImage and verifies its **sha512**.
5. Patches it with LunarShield (fails closed on anchor drift).
6. Rebuilds a runnable AppImage by keeping the original ELF runtime and
   appending a fresh squashfs built with `mksquashfs`.
7. Writes `<file>.sha256` + `<file>.manifest.json`.
8. Publishes a GitHub release named `lunar-<version>` with those assets.

## One-time setup

On e3:

```bash
export GITHUB_REPO=owner/name
export GH_TOKEN=ghp_...          # repo scope
export SUDO_PASSWORD=...         # only if sudo prompts
bash scripts/bootstrap-e3.sh
```

The bootstrap script:

- installs `squashfs-tools`, `gh`, `git`;
- clones this repo to `~/lunarshield`;
- writes `/etc/lunarshield.env` (`600 root:root`) with `GH_TOKEN`,
  `GITHUB_REPO`;
- installs and enables `lunarshield-update.timer`.

## Manual operations

```bash
# what would it find?
node scripts/lunar-release.mjs --check

# build the latest without publishing
node scripts/lunar-release.mjs

# publish the latest now
node scripts/lunar-release.mjs --publish --repo owner/name

# patch every AppImage in a directory (one release each)
node scripts/lunar-release.mjs --from-dir ~/Downloads --publish --repo owner/name

# force a re-release of a version
node scripts/lunar-release.mjs --version 3.8.2 --force --publish --repo owner/name
```

Logs:

```bash
journalctl -u lunarshield-update -n 100 --no-pager
systemctl list-timers lunarshield-update.timer
```

The service runs `git pull --ff-only` first (failures ignored), so updates to
this repo reach e3 automatically on the next run.

## Notes and limits

- **Disk**: each build needs ~1 GB of scratch under
  `~/.local/share/lunarshield/release`. e3 has ~300 GB free.
- **CPU**: `mksquashfs` is pinned to 2 processors so the box stays responsive.
  A build takes a few minutes.
- **Downloaded AppImage is kept** in the release work dir, so re-runs are cheap.
- **Upstream sha512 is verified** before patching; a corrupted download is
  discarded and retried on the next run.
- **The release is a full client**, not a diff. It is the original runtime plus
  a patched squashfs. The original AppImage on the user's machine is never
  touched.
- **Token hygiene**: `GH_TOKEN` lives only in `/etc/lunarshield.env` (0600).
  Rotate it if the box is ever rebuilt.
