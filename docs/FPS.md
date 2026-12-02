# Why Lunar Client is heavy, and what to change

Static analysis of the shipped artifacts only:

- `lunar.jar` (69.9 MB, MC 26.3 multiver) — `javap` on the settings classes
- `app.asar` → `dist-electron/electron/main.js` (launcher 3.8.2-ow)
- the persisted config: `~/.minecraft/options.txt`,
  `~/.lunarclient/settings/**`

No source access, no runtime instrumentation of gameplay. Conclusions below are
marked **[observed]** (read directly out of the artifact), **[inferred]** (follows
from the code path), or **[unknown]**.

## 1. Where the resources actually go

### 1.1 JVM — ZGC + a pre-touched 3 GB heap

**[observed]** `~/.lunarclient/settings/launcher.json`:

```
"allocatedMemory": 3072
```

**[observed]** the launcher's JVM command line in a real launch log:

```
-Xmx3072m -XX:+UseZGC -XX:+AlwaysPreTouch
-XX:+UseStringDeduplication -XX:+UseCompactObjectHeaders
```

**[observed]** `app.asar` (`main.js`) picks the collector from
`settings.garbageCollector` (`AUTOMATIC` | `ZGC` | `G1`) and, for G1, filters
`-XX:+AlwaysPreTouch` out of the argument list before appending:

```
-XX:+UseG1GC -XX:G1NewSizePercent=20 -XX:G1ReservePercent=20
-XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M
```

**[inferred]** on a 2-core / 4-thread CPU (i5-7300U here) ZGC's concurrent
mark/relocate threads compete with the game and chunk-builder threads, and
`AlwaysPreTouch` commits and zeroes the whole heap on every launch. G1 avoids
both. This is the single cheapest change and costs nothing visually.

### 1.2 Vanilla renderer — the defaults are "pretty", not "fast"

**[observed]** the current `options.txt`:

| key | value | effect |
| --- | --- | --- |
| `renderDistance` | `16` | 1089 chunk columns loaded/drawn |
| `simulationDistance` | `12` | 625 columns ticking entities/redstone |
| `graphicsPreset` | `"fancy"` | fancy leaves/water/translucency path |
| `entityShadows` | `true` | extra shadow pass per entity |
| `ao` | `true` | smooth lighting, per-vertex pass |
| `mipmapLevels` | `4` | 4 mip chains generated per texture |
| `enableVsync` | `true` | caps to monitor refresh + adds input latency |
| `renderClouds` | `"true"` | full 3D cloud layer |
| `cloudRange` | `64` | 64-block cloud draw distance |
| `particles` | `0` | **all** particles (0=all, 1=decreased, 2=minimal) |
| `entityDistanceScaling` | `1.0` | 100% entity render range |
| `biomeBlendRadius` | `2` | per-block biome colour blending |

**[inferred]** render distance 16 → 6 cuts loaded chunk columns by ~84%
(1089 → 169). That is the dominant GPU/CPU/RAM saving.

### 1.3 Lunar cosmetics — every player is fully dressed, by default

**[observed]** `com.moonsworth.lunar.client.u.h.g.c` (the `general.json`
settings class) defaults:

| key | default |
| --- | --- |
| `cosmeticRenderMode` | `EVERYONE` (id `everyone`) |
| `emoteRenderMode` | `EVERYONE` |
| `sprayRenderMode` | `EVERYONE` |
| `renderClothCloaks` | `true` |
| `renderEmotes` | `true` |
| `renderEmoteParticles` | `true` |
| `renderSprays` | `true` |
| `renderCosmeticParticles` | `true` |

The enum ids are lowercase (`everyone`, `self_only`, `friends`) because the
codec serializes `id()`, not `name()`.

**[inferred]** each visible player gets cloth-cloak geometry, emote meshes,
sprays and an extra particle pass. In a lobby this multiplies per-entity draw
work. `self_only` keeps your own cosmetics but skips everyone else's.

### 1.4 Lunar "Performance" tab — defaults are middle of the road

**[observed]** `com.moonsworth.lunar.client.u.h.g.e` (`performance.json`) defaults:

| key | default | range |
| --- | --- | --- |
| `renderRegions` | `true` | bool |
| `fastEntityState` | `true` | bool |
| `turboBoost` | `true` | bool |
| `turboEntityMode` / `turboBlockEntityMode` | `true` | bool |
| `turboEntityRate` / `turboBlockEntityRate` | `2` | 2..20 |
| `lazyChunkLoading` | `MEDIUM` (id `medium`) | `offVanilla`, `highest`, `high`, `medium`, `low`, `lowest` |
| `hudCaching` | `true` | bool |
| `entities` | `48` | 16..256 |
| `tileEntities` | `48` | 16..256 |
| `shouldLimitUnfocusedFps` | `true` | bool |
| `limitFps` | `30` | 15..300 |
| `menuFpsLimit` | `120` | 30..500 |
| `terrainAtlasMinLod` | `4.0` | 0..4, step 10 |

`lazyChunkLoading` amounts, from the enum constructor: `offVanilla`=1,
`highest`=2, `high`=5, `medium`=10, `low`=15, `lowest`=30.
**[inferred]** `highest` loads the smallest batch per frame — smooths frame
time at the cost of pop-in.

### 1.5 Lunar-only render features (not vanilla)

This is the part that a vanilla `options.txt` tweak does not touch.

**[observed]** `settings/game/<profile>/mods.json` registers **102 modules** in
`Default` and **36** in a fresh gameplay profile. Most are HUD widgets, but a
few add world/entity draw work:

| module | default | cost |
| --- | --- | --- |
| `3D_SKINS` | enabled (panelIndex 52, no `enabled:false`) | voxel skin model per visible player |
| `MOTION_BLUR` | enabled | full-screen post-process pass |
| `SHINY_POTS` | enabled | extra glint pass on dropped potions |
| `ITEM_PHYSICS` | enabled | per-item tick/animation work |
| `WAYPOINTS` | enabled in `Default` | world-space line/beam rendering |
| `BLOCK_OUTLINE` | enabled | block overlay geometry |

**[observed]** the 3D-skin settings class
(`com.moonsworth.lunar.client.j.e.aG.f`, id `3D_SKINS`) defaults every layer on
(`enableHat`, `enableJacket`, sleeves, pants), `showOthers = true`, and
`renderDistanceLod = 14` blocks. So every player within 14 blocks is rebuilt as
a voxel model with hat/jacket/sleeves/pants — the most expensive Lunar-only
feature in a busy lobby.

**[observed]** the game classpath always includes
`lunar-entitymodelfeatures-mixins`, `lunar-entitytexturefeatures-mixins`,
`lunar-sodium-mixins` and `lunar-moreculling-mixins`. EMF/ETF add extra model
geometry and texture layers; the Sodium/moreculling mixins are the fast paths,
not the cost.

**[inferred]** disabling `3D_SKINS` removes one skinned model per player; that
scales with player count, which is why lobbies feel worse than single-player.

### 1.6 Main menu

**[observed]** `com.moonsworth.lunar.client.u.h.g.c$c` defines two main-menu
styles, `LUNAR` (id `lunarStyle`, the default) and `VANILLA` (id
`vanillaStyle`, "the vanilla main menu with Lunar Client elements overlayed").
The `mainMenuStyle` key lives in each profile's `general.json`; the background
art theme is separate (`main_menu_theme_manager.json`, `selected`/`automatic`).

### 1.6 HUD modules

**[observed]** `settings/game/<profile>/mods.json` enables 40+ modules
(FPS, CPS, keystrokes, waypoints, scoreboard, potion effects, …). Each is a
small render pass; on a weak GPU the aggregate is measurable but secondary to
1.2/1.3/1.5.

## 2. What LunarShield changes

`lunarshield perf balanced|max` (also a **Performance** page in the GUI) writes
only the keys above. There is **no bytecode patching** for performance: every
one of these values is a plain string/number/bool in a config file, so changing
the jar's `iconst_1` defaults would be redundant and fragile.

### `balanced`

`options.txt`: renderDistance 10, simulationDistance 6, graphics `fast`, entity
shadows off, AO on, mipmaps 2, vsync off, fast clouds at 32, all→decreased
particles, entity distance 0.75, biome blend 1.

`performance.json`: `lazyChunkLoading: high`, `entities`/`tileEntities` 32,
`limitFps` 60, `menuFpsLimit` 60, turbo + HUD caching on.

`mods.json`: `3D_SKINS.enabled = false` (no per-player voxel models).

`general.json`: all cosmetic modes `self_only`, cloth cloaks / emotes / sprays /
cosmetic particles off, locked cosmetics hidden.

`launcher.json`: `settings.garbageCollector = "G1"` (also drops
`AlwaysPreTouch`).

### `max`

Same, plus renderDistance 6, simulationDistance 4, AO off, mipmaps 0, clouds
off, minimal particles, entity distance 0.5, biome blend 0,
`lazyChunkLoading: highest`, `entities`/`tileEntities` 16, and
`MOTION_BLUR.enabled = false`.

### Undo

`lunarshield perf off` restores each key to the value it had **before** the
first profile was applied, using `~/.local/state/lunarshield/perf-orig.json`.
Keys that did not exist are removed again. User changes made after that are
left alone.

## 3. Known limits

- **[unknown]** the cosmetic `general.json` enum values could not be verified
  in a live world (the test session never mapped a game window). The codec
  matches `id()` exactly, so `self_only` is correct by construction, but if a
  future version renames the id the key is ignored and the default applies.
- **[unknown]** actual FPS deltas. The analysis is static; no gameplay
  benchmark was captured on the i5-7300U / HD 620.
- Lunar rewrites `options.txt` on game exit, so a profile is re-applied on the
  next `patch`/`run`/Apply rather than being permanent.
- `garbageCollector` is ignored for MC < 26.1 by the launcher
  (`major<26 || (26 && minor<1)` returns early).
