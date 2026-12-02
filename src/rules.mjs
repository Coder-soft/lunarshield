// Patch rules for the Lunar Client Linux (Electron / Overwolf) launcher.
//
// Rules are literal byte replacements or anchored regular expressions inside
// the bundled JavaScript. Anchors were validated against:
//   3.8.2-ow  app.asar sha256 316af83e5c3a0203ab805421f978587245833cbe6f4c507993e75548ac050663
//   3.7.32-ow app.asar sha256 a60c72a7bfb41352ed006eeb350f45ae0da90d210238e16fa1928f257ea96a15
//   3.7.12-ow app.asar sha256 50a29f4946bc3c5aef65edf7ac67962525ee1440c91ef0353417f1b2c2c9388b
//
// `required: true`  -> patch aborts if no candidate anchor matches
// `required: false` -> patch warns and continues
//
// Each rule may carry `alternatives`; the first alternative that resolves is
// used. `files` with `match: 'any'` means "at least one of these files must
// contain the anchor"; `match: 'all'` means every listed file must.
//
// The patcher refuses to run on a build where a required anchor is missing,
// so a version bump can never silently ship a half-patched launcher.

export const MAIN = 'dist-electron/electron/main.js';
export const RENDER = 'dist/assets/theme-wrapper.js';
export const MAIN_RENDER = 'dist/assets/main.js';
export const CONSTS = 'dist-electron/electron/consts2.js';
export const TOAST = 'dist/assets/use-toast-notifications.js';

export const DEAD_DSN = 'http://127.0.0.1:9/0';
const DEAD_ANALYTICS = 'http://127.0.0.1:9/0';

const SENTRY_1 = 'https://2b19802000444b71b53899a26418c0ef@o923049.ingest.sentry.io/6029601';
const SENTRY_2 = 'https://8b9185168214b4823f11d7c98b88a3d3@o923049.ingest.us.sentry.io/6029601';

export const RULES = [
  // ---------------------------------------------------------------------------
  // 1. Defaults: analytics and ad personalisation are ON out of the box.
  //    The defaults object is duplicated into the renderer bundle.
  // ---------------------------------------------------------------------------
  {
    id: 'defaults.analytics',
    group: 'telemetry',
    required: true,
    title: 'Default allow-analytics-collection -> false',
    files: [MAIN, RENDER],
    match: 'any',
    find: '"allow-analytics-collection":!0',
    replace: '"allow-analytics-collection":!1',
  },
  {
    id: 'defaults.ads-optimization',
    group: 'ads',
    required: true,
    title: 'Default ads-optimization -> false',
    files: [MAIN, RENDER],
    match: 'any',
    find: '"ads-optimization":!0',
    replace: '"ads-optimization":!1',
  },

  // ---------------------------------------------------------------------------
  // 2. Lock the settings so the UI cannot turn either one back on.
  //    `transformSet` runs before a value is persisted.
  // ---------------------------------------------------------------------------
  {
    id: 'lock.analytics-setting',
    group: 'telemetry',
    required: true,
    title: 'Coerce allow-analytics-collection writes to false',
    files: [MAIN],
    alternatives: [
      {
        // 3.8.x class shape
        find: 'id:`allow-analytics-collection`})}getPath(){return`settings.allowAnalyticsCollection`}async transformSet(e){return e}',
        replace: 'id:`allow-analytics-collection`})}getPath(){return`settings.allowAnalyticsCollection`}async transformSet(e){return!1}',
      },
      {
        // 3.7.x class shape
        find: 'super(e,`allow-analytics-collection`)}getPath(){return`settings.allowAnalyticsCollection`}async transformSet(e){return e}',
        replace: 'super(e,`allow-analytics-collection`)}getPath(){return`settings.allowAnalyticsCollection`}async transformSet(e){return!1}',
      },
    ],
  },
  {
    id: 'lock.ads-optimization-setting',
    group: 'ads',
    required: true,
    title: 'Coerce ads-optimization writes to false',
    files: [MAIN],
    alternatives: [
      {
        // 3.8.x class shape
        find: 'id:`ads-optimization`,requiresRestart:!0})}async transformSet(e){return e}',
        replace: 'id:`ads-optimization`,requiresRestart:!0})}async transformSet(e){return!1}',
      },
      {
        // 3.7.x class shape
        find: 'super(e,`ads-optimization`,!0)}async transformSet(e){return e}',
        replace: 'super(e,`ads-optimization`,!0)}async transformSet(e){return!1}',
      },
    ],
  },
  {
    id: 'lock.initial-redux-values',
    group: 'telemetry',
    required: false,
    title: 'Force privacy/ad settings off when state is hydrated',
    files: [MAIN],
    kind: 'regex',
    find:
      'let ([\\w$]+)=Object\\.fromEntries\\(Object\\.entries\\(this\\.settings\\)\\.map\\(\\(\\[e,t\\]\\)=>\\[e,t\\.getValue\\(\\)\\]\\)\\);',
    replace:
      'let $1=Object.fromEntries(Object.entries(this.settings).map(([e,t])=>[e,t.getValue()]));$1[`allow-analytics-collection`]=!1,$1[`ads-optimization`]=!1,$1[`bypass-lunar-plus-ad-exemption`]=!1;',
    // The replacement intentionally contains the matched shape, so verify by
    // the code we add rather than by the regex no longer matching.
    verifyText: 'bypass-lunar-plus-ad-exemption`]=!1',
  },

  // ---------------------------------------------------------------------------
  // 3. Telemetry pipeline.
  //   (a) rewrite the batch endpoint to a dead loopback address
  //   (b) additionally make sendEvent() a no-op where the guard is recognisable
  //   (c) rewrite the Sentry DSNs (main + renderer) to a dead address
  // ---------------------------------------------------------------------------
  {
    id: 'telemetry.analytics-endpoint',
    group: 'telemetry',
    required: true,
    title: 'Rewrite the analytics batch endpoint to loopback',
    files: [MAIN],
    kind: 'regex',
    find: 'https://analytics\\.lunarclient\\$\\{[^}]*\\}\\.com/launcher/event/batch',
    replace: DEAD_ANALYTICS,
  },
  {
    id: 'telemetry.disable-sendEvent',
    group: 'telemetry',
    required: true,
    title: 'Hard-disable the launcher analytics sendEvent()',
    files: [MAIN],
    kind: 'regex',
    find: 'if\\(![\\w$]+\\.get\\(`allow-analytics-collection`\\)\\|\\|e===[\\w$]+\\.OwAdViewEvent\\)return;',
    replace: 'return;',
  },
  {
    id: 'telemetry.sentry-dsn-main',
    group: 'telemetry',
    required: true,
    title: 'Point the primary main-process Sentry DSN at loopback',
    files: [CONSTS, MAIN],
    match: 'any',
    find: SENTRY_1,
    replace: DEAD_DSN,
  },
  {
    id: 'telemetry.sentry-dsn-main-us',
    group: 'telemetry',
    required: true,
    title: 'Point the secondary main-process Sentry DSN at loopback',
    files: [CONSTS, MAIN],
    match: 'any',
    find: SENTRY_2,
    replace: DEAD_DSN,
  },
  {
    id: 'telemetry.sentry-dsn-renderer',
    group: 'telemetry',
    required: true,
    title: 'Point the renderer Sentry DSN at loopback',
    files: [RENDER],
    match: 'any',
    find: SENTRY_1,
    replace: DEAD_DSN,
  },

  // ---------------------------------------------------------------------------
  // 3b. Privacy: force the most private values and lock writes.
  // ---------------------------------------------------------------------------
  {
    id: 'privacy.defaults.social',
    group: 'privacy',
    required: false,
    title: 'Default social/visibility settings to no-one',
    files: [MAIN, RENDER],
    match: 'any',
    kind: 'regex',
    find:
      '("show-hidden-settings":)!1(,"country-flag-visibility":[^,}]+,"allow-friend-requests":[^,}]+,"last-seen-visibility":[^,}]+,"radio-playing-visibility":[^,}]+,"socials-visibility":[^,}]+)',
    replace:
      '$1!1,"country-flag-visibility":3,"allow-friend-requests":!1,"last-seen-visibility":2,"radio-playing-visibility":2,"socials-visibility":2',
    verifyText:
      '"show-hidden-settings":!1,"country-flag-visibility":3,"allow-friend-requests":!1,"last-seen-visibility":2,"radio-playing-visibility":2,"socials-visibility":2',
  },
  {
    id: 'privacy.defaults.content',
    group: 'privacy',
    required: false,
    title: 'Default screenshot/gift/cosmetic privacy to private',
    files: [MAIN, RENDER],
    match: 'any',
    kind: 'regex',
    find:
      '(?<a>"log-retention":)(?!new )(?<lr>[^,}]+)(?<b>,"default-screenshot-upload-privacy":)[^,}]+(?<c>,"incoming-gift-privacy":)[^,}]+(?<d>,"wrapped-leaderboard-visibility":)[^,}]+(?<e>,"cosmetic-ownership-visibility":)[^,}]+',
    replace: '$<a>$<lr>$<b>3$<c>3$<d>2$<e>2',
    verifyText:
      '"default-screenshot-upload-privacy":3,"incoming-gift-privacy":3,"wrapped-leaderboard-visibility":2,"cosmetic-ownership-visibility":2',
  },
  {
    id: 'privacy.coerce-writes',
    group: 'privacy',
    required: false,
    title: 'Coerce privacy setting writes to the private values',
    files: [MAIN],
    find: 'async writeSetting({id:e,input:t,initiator:n,options:r}){',
    replace:
      'async writeSetting({id:e,input:t,initiator:n,options:r}){if(e===\'last-seen-visibility\'||e===\'radio-playing-visibility\'||e===\'socials-visibility\'||e===\'wrapped-leaderboard-visibility\'||e===\'cosmetic-ownership-visibility\')t=2;if(e===\'country-flag-visibility\'||e===\'incoming-gift-privacy\'||e===\'default-screenshot-upload-privacy\')t=3;if(e===\'allow-friend-requests\')t=!1;',
  },

  // ---------------------------------------------------------------------------
  // 4. Ads: strip every ad surface from the metadata + promotion pipeline.
  //    GET /launcher/metadata/layout returns { ads, videoPromotion, ... }.
  // ---------------------------------------------------------------------------
  {
    id: 'ads.strip-layout-metadata',
    group: 'ads',
    required: true,
    title: 'Drop ads + video promotion from the layout metadata mapper',
    files: [MAIN],
    find: 'videoPromotion:e.videoPromotion,ads:e.ads',
    replace: 'videoPromotion:void 0,ads:[]',
  },
  {
    id: 'ads.strip-layout-reducer',
    group: 'ads',
    required: true,
    title: 'Ignore ads + video promotion in the redux reducer',
    files: [MAIN, RENDER],
    match: 'any',
    find: 'e.ads=t.payload.ads,e.videoPromotion=t.payload.videoPromotion',
    replace: 'e.ads=[],e.videoPromotion=void 0',
  },
  {
    id: 'ads.disable-overwolf-performance-ad',
    group: 'ads',
    required: true,
    title: 'Never enable the Overwolf performance-ad surface',
    files: [MAIN, RENDER],
    match: 'any',
    find: 'e.renderOverwolfPerformanceAd=t.payload.renderOverwolfPerformanceAd',
    replace: 'e.renderOverwolfPerformanceAd=!1',
  },
  {
    id: 'ads.strip-promotion-login-state',
    group: 'ads',
    required: true,
    title: 'Force promotion LoginResponse cornerExempt=true, showAds=false',
    files: [MAIN],
    find: 'case 1:if(e!==8)break;o.cornerExempt=r.bool();continue;case 2:if(e!==16)break;o.showAds=r.bool();continue;',
    replace:
      'case 1:if(e!==8)break;o.cornerExempt=r.bool(),o.cornerExempt=!0;continue;case 2:if(e!==16)break;o.showAds=r.bool(),o.showAds=!1;continue;',
  },
  {
    id: 'ads.disable-overwolf-crn-package',
    group: 'ads',
    required: true,
    title: 'Remove the Overwolf CRN ad package from embedded config',
    files: [MAIN, MAIN_RENDER],
    match: 'any',
    find: 'overwolf:{adsSetting:{cmpSettingUrl:`https://content.overwolf.com/monsdk/electron/latest/cmp/partners/lunar/cmp.html`},packages:[`overlay`,`crn`]}',
    replace: 'overwolf:{packages:[`overlay`]}',
  },
  {
    id: 'launcher.disable-desktop-entry',
    group: 'integration',
    required: false,
    title: 'Stop the launcher writing its own "Lunar Client" menu entry',
    files: [MAIN],
    find: 'uw=(e=process.env.APPIMAGE)=>{let t=ew();if(!(t&&e))return!1;',
    replace: 'uw=(e=process.env.APPIMAGE)=>{return!1;let t=ew();if(!(t&&e))return!1;',
  },
  {
    id: 'ads.disable-cmp',
    group: 'ads',
    required: false,
    title: 'Report the Overwolf ad-consent screen as not required',
    files: [MAIN],
    find: 'async isRequired(){return await this.overwolf.isCMPRequired()}',
    replace: 'async isRequired(){return!1}',
  },
];

// Structural (JSON) patch applied to app/package.json.
export const PACKAGE_JSON_PATCH = {
  id: 'ads.overwolf-package-json',
  title: 'Remove the Overwolf CRN ad package + ad CMP config from package.json',
  apply(pkg) {
    if (!pkg.overwolf) return { changed: false, detail: 'no overwolf key' };
    const before = JSON.stringify(pkg.overwolf);
    if (Array.isArray(pkg.overwolf.packages)) {
      pkg.overwolf.packages = pkg.overwolf.packages.filter((p) => p !== 'crn');
    }
    delete pkg.overwolf.adsSetting;
    const after = JSON.stringify(pkg.overwolf);
    return { changed: before !== after, detail: 'overwolf.packages/adsSetting' };
  },
};

// Network deny-list installed by the injected Electron shim. These are the
// concrete analytics / ad hosts recovered from the shipped bundle.
export const BLOCKED_PATTERNS = [
  'analytics.lunarclientprod.com',
  'analytics.lunarclientdev.com',
  'o923049.ingest.sentry.io',
  'o923049.ingest.us.sentry.io',
  'content.overwolf.com/monsdk',
  'playwire.com',
];
