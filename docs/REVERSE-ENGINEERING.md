# How Lunar Client works on Linux — evidence notes

Target: `Lunar Client-3.8.2-ow.AppImage` (127.9 MB).
`resources/app.asar` sha256 `316af83e5c3a0203ab805421f978587245833cbe6f4c507993e75548ac050663`.
Method: static extraction of the shipped ASAR (it is not encrypted), plus one
controlled boot under Xvfb. Nothing was executed from the renderer besides a
normal launcher start.

Corroborating tooling: REA `analyze_javascript_application` over the extracted
tree — evidence id `ev_e943f2038805d8cbbaa377a72cdf1ba8a5582daa29c4d076050d46a3e01b9b8b`,
subject digest `f813a506e8df3d0fe0e235dc402d820c393db2e733e4534b55bbd2504eea4a10`,
883 parsed JS files, 7 context-bridge APIs, 436 IPC operations.

---

## 1. Packaging

`package.json`:

```json
{ "name": "lunarclient", "version": "3.8.2-ow",
  "main": "dist-electron/electron/main.js" }
```

`resources/app-update.yml`:

```yaml
provider: generic
url: https://launcher-releases.lunarclientprod.com/master/6e18b5a4...
channel: latest
```

Binary: Electron. Identifiers in the bundle: `IS_OVERWOLF_ELECTRON in process.env`,
`overwolfInfo()`, and package metadata:

```
aa = function(e){ return e.electron=`electron`, e._overwolf_ow_electron=`@overwolf/ow-electron`, e.unknown=`unknown`, e }
```

`package.json` → `overwolf`:

```json
{
  "adsSetting": { "cmpSettingUrl": "https://content.overwolf.com/monsdk/electron/latest/cmp/partners/lunar/cmp.html" },
  "packages": ["overlay", "crn"],
  "uid": "jilehohlakeokncafogkgnicgndeecdiengddbcc"
}
```

`crn` is Overwolf's ad package; `adsSetting` is the ad-consent (CMP) config.
The same object is duplicated as a literal in `dist/assets/main.js`, so both
are patched.

The AppImage has per-file ASAR integrity hashes, but **no** signature on the
archive itself. Extracting to `resources/app/` (a plain directory) makes
Electron load the directory and bypass ASAR integrity entirely — this is how
LunarShield avoids repacking and avoids touching a signed artifact.

---

## 2. Telemetry

### 2.1 Endpoint

```js
Tle = () => `https://analytics.lunarclient${o.S()?`dev`:`prod`}.com/launcher/event/batch`
```

The URL is assembled at runtime, so it does not appear as a literal string.
In 3.7.x it is the same shape with different minified names.

### 2.2 Event model

`sendEvent` (3.8.2):

```js
sendEvent = async ({type:e, additionalData:t, session:n}) => {
  if (!Z.get(`allow-analytics-collection`) || e === Lh.OwAdViewEvent) return;
  ...
}
```

Note `OwAdViewEvent` is filtered **even when analytics is on** — it is reported
through Overwolf's own SDK instead.

Event payload schema (`Ole`):

```js
event_id, timestamp, installation_id, player_uuid (optional),
session_id, assetserver_session_id (optional), cpu_architecture,
operating_system, operating_system_release, launcher_version,
updater_stream, online
```

Event types (`Lh`), 39 of them:

```
alert.interaction, auth.error, updater.error, blogpost.interaction,
external.open, launch.crash, launch.init, launch.requestsuccess,
launch.spawn, launcher.deeplink, launcher.start, launcher.auth,
route.switch, server.interaction, sidebar.interaction, storage.info,
launch.success, launch.cancel, notification.interaction, owadview.event,
owcrn.event, mod.install, mod.uninstall, modpack.install, window.error,
logupload.complete, setting.update, terms.accept, resourcepack.install,
resourcepack.uninstall, carousel.interaction, announcement.interaction,
promotion.init, shader.install, shader.uninstall, datapack.install,
datapack.uninstall, content.interaction, profile.import, profile.export
```

Failed batches are written to `~/.lunarclient/launcher-cache/offline-analytics.cache`,
encrypted with Electron `safeStorage`, and retried later.

Default:

```js
{"allow-analytics-collection":!0}
```

UI copy: "Lunar Client collects analytics and usage data to improve the user
experience."

### 2.3 Sentry

```js
m = `https://2b19802000444b71b53899a26418c0ef@o923049.ingest.sentry.io/6029601`,
h = `https://8b9185168214b4823f11d7c98b88a3d3@o923049.ingest.us.sentry.io/6029601`,
v = production ? m : h, sampleRate .05, tracesSampleRate .01
```

`beforeSend` scrubs base64 payloads and filters events whose
`crashed_url` contains `overwolf.com/monsdk` or whose subresource is an `.mp4`.
Analytics requests also carry a `sentry-trace` header.

The DSNs live in `dist-electron/electron/consts2.js` in 3.8.x and inline in
`dist-electron/electron/main.js` in 3.7.x. The renderer copy is always in
`dist/assets/theme-wrapper.js`.

---

## 3. Ads

Lunar's free tier monetises through three channels.

### 3.1 Overwolf performance ad

State field `renderOverwolfPerformanceAd` (default `false`, set true by
server/Overwolf). Renderer:

```jsx
y ? <Ro debug height={300} width={400} type={xo.performance}
       onUnmount={()=>i(gi({renderOverwolfPerformanceAd:!1}))}/> : null
```

`Ro` is the `@overwolf/ow-electron` ad component. The `crn` package serves it.

### 3.2 Playwire video promotions

`GET /launcher/metadata/layout` returns `{ ads, videoPromotion, ... }`.

```js
vFe = async () => {
  let e = await od({url:`${Jc()}/metadata/layout`, requestMethod:`GET`})...
  return { alert, blogPosts, serversCta, servers, navItems,
           videoPromotion:e.videoPromotion, ads:e.ads, theme:`default`,
           carousel, announcements }
}
```

Sidebar injection:

```js
Gp = ({items:e, videoPromotion:t, promotionEligible:n, t:r}) => {
  let i = t?.positioning.sidebar?.slot;
  return t && i && i > 0 && t.activeCreatives.length >= 1 && n &&
    e.splice(i-1, 0, {type:`promotion`, id:`promotion`, ...,
      onClick:()=>{ window.lunar.promotions.play(Lp.sidebar) }}), e
}
```

Launch toast:

```js
sendPromptNotification(){ let e = metadata.videoPromotion, t = e?.launchToastDelay||-1;
  t >= 0 && setTimeout(()=>{ e && e.activeCreatives.length >= 1 && ...,
    notifications.sendNotification({ notificationType:G.playwire_promotion_available,
      title:"Free Cosmetics available" ... })})}
```

Analytics events: `playwire_promotion_available`, `_starting`, `_exited`,
`_errored`, `_reward_received`, `_reward_already_redeemed`, `_no_rewards`, ...

### 3.3 In-game promotion flag

The launcher is an assetserver gRPC client:

```js
gxe = class extends PromotionServiceClientImpl {
  async handleLogin(){
    let e = (await this.Login(LoginRequest.create())).cornerExempt,
        t = Q.getModule(`promotions`);
    t.cornerExempt = e;   // Lunar+ ad exemption
  }
}
```

Proto defaults/fields (`lunarclient.websocket.promotion.v1.LoginResponse`):

```
cornerExempt:!1, showAds:!1, outplayedPromotionState:0,
pendingRewards:[], medalPromotionState:0
```

`cornerExempt` is the Lunar-Plus "no corner ad" perk and `showAds` is the
blanket ad gate. LunarShield forces the decoded values to `cornerExempt=true`,
`showAds=false`.

### 3.4 Hidden ad setting

```
"bypass-lunar-plus-ad-exemption":!1
```

It is a real setting (path `settings.bypassLunarPlusAdExemption`) that bypasses
the Lunar+ exemption. LunarShield pins it off.

### 3.5 "Optimized ads" setting

```js
class extends J { constructor(e){super({store:e, id:`ads-optimization`, requiresRestart:!0})}
  async transformSet(e){return e}
  getPath(){return`settings.adsOptimization`} }
```

UI copy: "Whether to use cookies and similar technologies to personalize ads
based on your interests." Default `true`.

### 3.6 Overwolf ad email hashes

The Overwolf module reads/writes the OS registry for ad frequency capping:

```js
getOverwolfApp().overwolf.setUserEmailHashes({})
getCachedEmailHashes(e) ... U9.getCachedOWAEH()
```

Cached under the electron-store key `owaeh`.

---

## 4. Settings storage

- Base dir: `~/.lunarclient` (`Da`), overridable with `LUNAR_CLIENT_DIRECTORY`.
- Settings: `~/.lunarclient/settings/launcher.json`.
- Defaults object: the `"allocated-memory":1024, ... "allow-analytics-collection":!0 ...
  "ads-optimization":!0 ...` literal in `main.js` and the renderer bundle.
- Writes go through `settings:set` → `set()` → `writeSetting()` →
  `transformSet(input)`.

LunarShield patches `transformSet` for both keys to `return !1`, so a UI write
of `true` is coerced back to `false`.

---

## 5. In-game telemetry (`lunar.jar`)

`lunar.jar` (sha1 `4ab6792c7ec92f81c48346eac148f6a3560acb95` for launcher 3.8.2,
67 MB, 19,969 classes) contains a shaded **Segment analytics** SDK under
`com/moonsworth/lunar/a/a/`:

- `com/moonsworth/lunar/a/a/b.class` — client; field `basePath` and `servers`
  list are `https://analytics.lunarclientprod.com` and
  `https://analytics.lunarclientdev.com`.
- `com/moonsworth/lunar/a/a/a/a.class` — batch sender; posts to
  `/game/event/batch` (string in the constant pool).
- `com/lunarclient/apollo/api/ApiServiceType.class` — enum with
  `API = api.lunarclientprod.com/apollo/` (functional) and
  `ANALYTICS = analytics.lunarclientprod.com/apollo/` (telemetry).

It also embeds **Sentry** (`io.sentry`) with two DSNs:

```
https://49c0ccff7276e28e55e9e82de4addd1d@o923049.ingest.sentry.io/6029559
https://49db0029d2304d69bd80986185f7fafd@o923049.ingest.sentry.io/6029559
```

and a separate `ingest.sentry.io` reference for the OSR (embedded browser)
overlay in `com/moonsworth/lunar/client/ui/osr/b/d.class`.

The jar is **not signed**, so class constant-pool rewrites are safe. LunarShield
rewrites these UTF-8 constants to `127.0.0.1:9`:

- `analytics.lunarclientprod.com`
- `analytics.lunarclientdev.com`
- `o923049.ingest.sentry.io`
- `ingest.sentry.io`

The functional `api.lunarclientprod.com/apollo/` host is left alone.

### Why it is patched at launch

The launcher stores artifacts in a per-launch cache and re-hashes them
(`bulk-hash` → `sha1` compare → re-download on mismatch) before every launch.
A disk-only edit would be detected and overwritten. Instead, the patched
launcher prepends a hook (`resources/lunarshield/install.cjs`) that wraps
`child_process.spawn`: when the JVM is spawned with
`-cp <cache>/lunar.jar:...`, the jar is rewritten in place *after* the
launcher's hash check and *before* Java starts. A sidecar avoids re-writing an
already-patched file.

This means the patch applies to **whatever `lunar.jar` that launcher version
downloads**, including new MC versions and Lunar updates.

## 6. What is *not* in scope

`lunar.jar` (69.9 MB, ~19k classes) is downloaded at launch from
`multiver-releases.lunarclientprod.com` and is obfuscated. It contains the game
features and any in-game analytics. It is re-downloaded per version, so it is
not patched here. The launcher-side promotion flags above are the only
in-game ad controls exposed to the launcher.

See `docs/SAFETY.md` for the security assessment.
