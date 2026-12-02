// Code prepended to the Electron main bundle. It does two jobs:
//
//  1. Chromium-level deny-list, so ad/analytics traffic never leaves even if a
//     future build re-introduces a call site.
//  2. Electron hardening: deny permissions, block non-http(s) schemes, strip
//     webview Node access, deny screen capture, and (optionally) force renderer
//     sandboxing and close devtools.
//
// This runs in the main process (CommonJS) before the rest of main.js. Every
// step is wrapped so a rejected API cannot stop the launcher from booting.

export const SHIM_MARKER = '/*LUNARSHIELD-SHIM:v3*/';
export const HARDEN_MARKER = '/*LUNARSHIELD-HARDEN*/';
export const JAR_MARKER = '/*LUNARSHIELD-JAR*/';

const INTERNAL_HOST_RE =
  '(^|\\\\.)(lunarclient\\\\.com|lunarclientprod\\\\.com|lunarclientdev\\\\.com|lunarclientcdn\\\\.com|moonsworthllc\\\\.workers\\\\.dev|overwolf\\\\.com|login\\\\.live\\\\.com|login\\\\.microsoftonline\\\\.com|account\\\\.microsoft\\\\.com|xboxlive\\\\.com|minecraftservices\\\\.com|mojang\\\\.com)$';

export function buildShim(patterns, opts = {}) {
  const hardening = opts.hardening !== false;
  const sandbox = opts.sandbox === true;
  const noDevtools = opts.noDevtools === true;
  const networkBlock = opts.networkBlock !== false;
  const jarPatch = opts.jarPatch !== false;

  const harden = hardening
    ? `
${HARDEN_MARKER}
const __lsInternal=(u)=>{try{const x=new URL(u);if(x.protocol==='file:'||x.protocol==='lunarclient:')return true;return new RegExp(${JSON.stringify(INTERNAL_HOST_RE)}).test(x.hostname||'')}catch(e){return false}};
const __lsScheme=(u)=>{try{const x=new URL(u);return x.protocol==='https:'||x.protocol==='http:'||x.protocol==='mailto:'}catch(e){return false}};
const __lsHarden=(c)=>{if(!c||c.__lsHardened)return;c.__lsHardened=1;
  try{c.setWindowOpenHandler((o)=>({action:__lsScheme(o.url)?'allow':'deny'}))}catch(e){}
  try{c.on('will-navigate',(e,u)=>{if(__lsInternal(u))return;e.preventDefault();if(__lsScheme(u)){try{shell.openExternal(u).catch(()=>{})}catch(e){}}})}catch(e){}
  try{c.on('will-attach-webview',(e,wc,params)=>{delete params.preload;params.nodeIntegration=!1;params.contextIsolation=!0;params.webSecurity=!0})}catch(e){}
  ${noDevtools ? "try{c.on('devtools-opened',()=>{try{c.closeDevTools()}catch(e){}})}catch(e){}" : ''}
};
try{app.on('web-contents-created',(e,c)=>__lsHarden(c))}catch(e){}
try{app.whenReady().then(()=>{try{for(const c of require('electron').webContents.getAllWebContents())__lsHarden(c)}catch(e){}})}catch(e){}
try{const __origOpen=shell.openExternal.bind(shell);shell.openExternal=(u,o)=>__lsScheme(u)?__origOpen(u,o):Promise.resolve();}catch(e){}
`
    : '';

  const sandboxLine = sandbox
    ? `try{app.enableSandbox()}catch(e){}`
    : '';

  const ui = opts.ui ?? {};
  const uiEnabled =
    ui.showBanner ||
    ui.hideSidebar ||
    ui.hideTopbarSearch ||
    ui.hideTopbarCoins ||
    ui.hideTopbarInstances ||
    ui.lockPrivacy;

  const uiScript = `(function(){var U=${JSON.stringify({
    showBanner: Boolean(ui.showBanner),
    hideSidebar: Boolean(ui.hideSidebar),
    hideTopbarSearch: Boolean(ui.hideTopbarSearch),
    hideTopbarCoins: Boolean(ui.hideTopbarCoins),
    hideTopbarInstances: Boolean(ui.hideTopbarInstances),
    lockPrivacy: Boolean(ui.lockPrivacy),
  })};var apply=function(){try{
if(U.showBanner&&!document.getElementById('lunarshield-banner')){var b=document.createElement('div');b.id='lunarshield-banner';b.textContent='LunarShield: ads, telemetry and privacy settings are disabled.';b.style.cssText='position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#12261a;color:#7ee787;border:1px solid #2ea043;border-radius:8px;padding:5px 10px;font:12px system-ui,sans-serif;pointer-events:none;box-shadow:0 2px 8px #0008';document.body.appendChild(b);}
if(U.lockPrivacy&&!window.__lsPrivacyPushed){window.__lsPrivacyPushed=1;try{if(window.lunar&&window.lunar.settings&&window.lunar.settings.set){var V=[['last-seen-visibility',2],['country-flag-visibility',3],['allow-friend-requests',false],['default-screenshot-upload-privacy',3],['incoming-gift-privacy',3],['wrapped-leaderboard-visibility',2],['cosmetic-ownership-visibility',2],['radio-playing-visibility',2]];for(var vi=0;vi<V.length;vi++){try{var vr=window.lunar.settings.set({id:V[vi][0],input:V[vi][1],initiator:'settings_modal'});if(vr&&vr.catch)vr.catch(function(){})}catch(e){}}}}catch(e){}}
var clickables=document.querySelectorAll('button,a,[role="button"],[data-lc-button]');var textOf=function(e){return ((e.innerText||e.getAttribute('aria-label')||'').replace(/\\s+/g,' ').trim())};
if(U.hideSidebar){var L=['Launchpad','Servers','Versions','Explore','Settings','Lunar Client News','Lunar Client Store','Badlion Versions','Satellite'];for(var i=0;i<clickables.length;i++){var e=clickables[i];if(L.indexOf(textOf(e))!==-1)e.style.display='none';}}
if(U.hideTopbarSearch){var ins=document.querySelectorAll('input[placeholder*="earch"],input[type="search"]');for(var i=0;i<ins.length;i++){var p=ins[i].closest('div');(p||ins[i]).style.display='none';}}
if(U.hideTopbarCoins){var cs=document.querySelectorAll('[aria-label*="coin" i],[title*="coin" i]');for(var i=0;i<cs.length;i++)cs[i].style.display='none';}
if(U.hideTopbarInstances){for(var i=0;i<clickables.length;i++){if(/running instance/i.test(textOf(clickables[i])))clickables[i].style.display='none';}}
if(U.lockPrivacy){var P=['Last Seen Visibility','Country Flag Visibility','Radio Playing Visibility','Social Visibility','Friend Requests','Screenshot Upload Privacy','Incoming Gift Privacy','Wrapped Leaderboard','Cosmetic Ownership'];var sw=document.querySelectorAll('[data-state],button,[role="switch"]');for(var i=0;i<sw.length;i++){var e=sw[i];var p=e;for(var d=0;d<4&&p;d++){var t=p.innerText||'';for(var j=0;j<P.length;j++){if(t.indexOf(P[j])!==-1){e.style.pointerEvents='none';e.style.opacity='0.55';if(!p.querySelector('.lunarshield-lock')){var s=document.createElement('span');s.className='lunarshield-lock';s.textContent='Disabled by LunarShield';s.style.cssText='margin-left:8px;font:10px system-ui;color:#7ee787';p.appendChild(s);}d=99;break;}}p=p.parentElement;}}}
}catch(e){}};apply();try{var mo=new MutationObserver(function(){clearTimeout(window.__lsT);window.__lsT=setTimeout(apply,250);});mo.observe(document.documentElement,{childList:true,subtree:true});}catch(e){}})();`;

  const uiBlock = uiEnabled
    ? `
const __lsUISrc=${JSON.stringify(uiScript)};
const __lsApplyUI=(wc)=>{try{var u=wc.getURL();if(/embedded|checkout|updater|satellite|visualise/i.test(u))return;var r=wc.executeJavaScript(__lsUISrc,true);if(r&&r.catch)r.catch(function(){})}catch(e){}};
const __lsInstallUI=(c)=>{if(!c||c.__lsUI)return;c.__lsUI=1;try{c.on('did-finish-load',()=>__lsApplyUI(c))}catch(e){}try{c.on('did-navigate-in-page',()=>__lsApplyUI(c))}catch(e){}};
try{app.on('web-contents-created',(e,c)=>__lsInstallUI(c))}catch(e){}
try{app.whenReady().then(()=>{try{for(const c of require('electron').webContents.getAllWebContents())__lsInstallUI(c)}catch(e){}})}catch(e){}
`
    : '';

  return `${SHIM_MARKER}
;(()=>{try{
  const {app,session,shell}=require('electron');
  ${sandboxLine}
  const P=${JSON.stringify(patterns)};
  const blocked=(u)=>{try{const x=new URL(u);const h=(x.host||'')+(x.pathname||'');return P.some(p=>h.includes(p))}catch(e){return false}};
  const install=(s)=>{if(!s||s.__lunarshield)return;s.__lunarshield=1;
    ${networkBlock ? 'try{s.webRequest.onBeforeRequest((d,cb)=>cb({cancel:blocked(d.url)}))}catch(e){}' : ''}
    try{s.setPermissionRequestHandler((w,p,cb)=>cb(false))}catch(e){}
    try{s.setPermissionCheckHandler(()=>false)}catch(e){}
    try{s.setDisplayMediaRequestHandler((r,cb)=>cb({}))}catch(e){}
  };
  try{app.on('session-created',install)}catch(e){}
  try{app.whenReady().then(()=>install(session.defaultSession))}catch(e){}
  ${jarPatch ? `${JAR_MARKER}
  try{const __jp=require('node:path');require(__jp.join(process.resourcesPath||'', 'lunarshield','install.cjs')).install()}catch(e){}` : ''}
  ${harden}
  ${uiBlock}
}catch(e){}})();
`;
}
