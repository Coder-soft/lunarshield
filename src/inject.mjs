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
    (Array.isArray(ui.hideSidebarLabels) && ui.hideSidebarLabels.length > 0) ||
    ui.hideTopbarSearch ||
    ui.hideTopbarCoins ||
    ui.hideTopbarInstances ||
    ui.hideLaunchpadNews ||
    ui.showVersionsOnLaunchpad ||
    ui.lockPrivacy;

  const uiScript = `function(U,D){var apply=function(){try{
if(U.showBanner&&!document.getElementById('lunarshield-banner')){var b=document.createElement('div');b.id='lunarshield-banner';b.textContent='LunarShield: ads, telemetry and privacy settings are disabled.';b.style.cssText='position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#12261a;color:#7ee787;border:1px solid #2ea043;border-radius:8px;padding:5px 10px;font:12px system-ui,sans-serif;pointer-events:none;box-shadow:0 2px 8px #0008';document.body.appendChild(b);}
if(U.lockPrivacy&&!window.__lsPrivacyPushed){window.__lsPrivacyPushed=1;try{if(window.lunar&&window.lunar.settings&&window.lunar.settings.set){var V=[['last-seen-visibility',2],['country-flag-visibility',3],['allow-friend-requests',false],['default-screenshot-upload-privacy',3],['incoming-gift-privacy',3],['wrapped-leaderboard-visibility',2],['cosmetic-ownership-visibility',2],['radio-playing-visibility',2]];for(var vi=0;vi<V.length;vi++){try{var vr=window.lunar.settings.set({id:V[vi][0],input:V[vi][1],initiator:'settings_modal'});if(vr&&vr.catch)vr.catch(function(){})}catch(e){}}}}catch(e){}}
var clickables=document.querySelectorAll('button,a,[role="button"],[data-lc-button]');var textOf=function(e){return ((e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('data-tooltip')||e.getAttribute('data-tip')||'').replace(/\\s+/g,' ').trim())};
if(U.hideSidebarLabels&&U.hideSidebarLabels.length){for(var i=0;i<clickables.length;i++){var e=clickables[i];if(U.hideSidebarLabels.indexOf(textOf(e))!==-1)e.style.display='none';}
var side=[].filter.call(document.querySelectorAll('button,a,[role="button"],[data-lc-button]'),function(e){var r=e.getBoundingClientRect();return r.left>=0&&r.left<=24&&r.width>=30&&r.width<=70&&r.height>=30&&r.height<=70&&r.top>0;}).sort(function(a,b){return a.getBoundingClientRect().top-b.getBoundingClientRect().top;});
if(side.length>=7){var IDX={'Launchpad':0,'Versions':1,'Explore':2,'Servers':3,'Satellite':4,'Lunar Client News':5,'Lunar Client Store':6,'Settings':8};for(var si=0;si<U.hideSidebarLabels.length;si++){var ix=IDX[U.hideSidebarLabels[si]];if(ix!==undefined&&side[ix])side[ix].style.display='none';}}}
if(U.hideTopbarSearch){var ins=document.querySelectorAll('input[placeholder*="earch"],input[type="search"],[aria-label="Search"]');for(var i=0;i<ins.length;i++){ins[i].style.display='none';}}
if(U.hideTopbarCoins){var cs=document.querySelectorAll('[aria-label*="coin" i],[title*="coin" i]');for(var i=0;i<cs.length;i++)cs[i].style.display='none';}
if(U.hideTopbarInstances){var ris=document.querySelectorAll('[aria-label*="running" i],[aria-label*="instance" i]');for(var i=0;i<ris.length;i++)ris[i].style.display='none';for(var i=0;i<clickables.length;i++){if(/running instance/i.test(textOf(clickables[i])))clickables[i].style.display='none';}}
if(U.hideLaunchpadNews){var cands=document.querySelectorAll('div,section');var hdr=null;for(var i=0;i<cands.length;i++){var t=cands[i].innerText||'';if(t.indexOf('Latest News')!==-1&&t.indexOf('Explore the Lunarverse')!==-1){if(!hdr||t.length<(hdr.innerText||'').length)hdr=cands[i];}}if(hdr){hdr.style.display='none';var hid=0;var nx=hdr.nextElementSibling;while(nx&&hid<2){if(nx.getBoundingClientRect().height>100){nx.style.display='none';hid++;}nx=nx.nextElementSibling;}if(hid===0&&hdr.parentElement&&hdr.parentElement.getBoundingClientRect().height<600){hdr.parentElement.style.display='none';}}}
if(U.showVersionsOnLaunchpad&&D&&((D.profiles||[]).length||(D.versions||[]).length)){var hdr=null;var cands=document.querySelectorAll('div,section');for(var i=0;i<cands.length;i++){var t=cands[i].innerText||'';if(t.indexOf('Latest News')!==-1&&t.indexOf('Explore the Lunarverse')!==-1){if(!hdr||t.length<(hdr.innerText||'').length)hdr=cands[i];}}if(hdr&&hdr.parentElement&&!document.getElementById('lunarshield-library')){var sec=hdr.parentElement;var lib=document.createElement('div');lib.id='lunarshield-library';lib.style.cssText='margin:20px 0 24px 0;width:100%;font-family:system-ui,sans-serif;';var title=document.createElement('div');title.style.cssText='margin-bottom:12px;font-size:16px;font-weight:700;color:#f4f4f5;';title.textContent='Your Versions & Profiles';lib.appendChild(title);var chips=document.createElement('div');chips.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;';var vs=D.versions||[];for(var vi=0;vi<vs.length;vi++){var c=document.createElement('span');c.textContent=vs[vi];c.style.cssText='background:#1c1c20;border:1px solid #2a2a30;border-radius:999px;padding:4px 10px;font-size:12px;color:#c9c9d1;';chips.appendChild(c);}lib.appendChild(chips);var grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;';var ps=D.profiles||[];for(var pi=0;pi<ps.length;pi++){var p=ps[pi];var card=document.createElement('div');card.style.cssText='background:#17171a;border:1px solid #26262b;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:4px;';var n=document.createElement('div');n.textContent=p.name;n.style.cssText='font-size:14px;font-weight:600;color:#f4f4f5;';var sub=document.createElement('div');sub.textContent=(p.version||'?')+(p.loader?' • '+p.loader:'')+(p.type?' • '+p.type:'');sub.style.cssText='font-size:12px;color:#8b8b93;';card.appendChild(n);card.appendChild(sub);grid.appendChild(card);}lib.appendChild(grid);if(hdr.parentElement===sec){sec.insertBefore(lib,hdr);}else{sec.appendChild(lib);}}}
if(U.lockPrivacy){var P=['Last Seen Visibility','Country Flag Visibility','Radio Playing Visibility','Social Visibility','Friend Requests','Screenshot Upload Privacy','Incoming Gift Privacy','Wrapped Leaderboard','Cosmetic Ownership'];var sw=document.querySelectorAll('[data-state],button,[role="switch"]');for(var i=0;i<sw.length;i++){var e=sw[i];var p=e;for(var d=0;d<4&&p;d++){var t=p.innerText||'';for(var j=0;j<P.length;j++){if(t.indexOf(P[j])!==-1){e.style.pointerEvents='none';e.style.opacity='0.55';if(!p.querySelector('.lunarshield-lock')){var s=document.createElement('span');s.className='lunarshield-lock';s.textContent='Disabled by LunarShield';s.style.cssText='margin-left:8px;font:10px system-ui;color:#7ee787';p.appendChild(s);}d=99;break;}}p=p.parentElement;}}}
}catch(e){}};apply();try{var mo=new MutationObserver(function(){clearTimeout(window.__lsT);window.__lsT=setTimeout(apply,250);});mo.observe(document.documentElement,{childList:true,subtree:true});}catch(e){}}`;

  const dumpScript = `JSON.stringify([...document.querySelectorAll('button,a,[role="button"],[data-lc-button]')].map(function(e){var r=e.getBoundingClientRect();var at={};for(var i=0;i<e.attributes.length;i++){var a=e.attributes[i];if(a.name.indexOf('data-')===0||a.name.indexOf('aria-')===0||a.name==='title'||a.name==='href')at[a.name]=a.value.slice(0,80)}return {t:(e.innerText||'').replace(/\\s+/g,' ').trim().slice(0,40),attrs:at,l:Math.round(r.left),t2:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)}}))+'|LIB|'+(function(){var e=document.getElementById('lunarshield-library');if(!e)return 'none';var r=e.getBoundingClientRect();return JSON.stringify({l:Math.round(r.left),t:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height),parent:(e.parentElement&&e.parentElement.className)||'',pt:((e.parentElement&&e.parentElement.innerText)||'').slice(0,80)})})()+'|NEWS|'+(function(){var c=document.querySelectorAll('div,section');var h=null;for(var i=0;i<c.length;i++){var t=c[i].innerText||'';if(t.indexOf('Latest News')!==-1&&t.indexOf('Explore the Lunarverse')!==-1){if(!h||t.length<(h.innerText||'').length)h=c[i];}}if(!h)return 'none';var out=[];var a=h;for(var d=0;d<7&&a;d++){var r=a.getBoundingClientRect();out.push({tag:a.tagName,cls:((a.className&&a.className.baseVal)||a.className||'').toString().slice(0,40),l:Math.round(r.left),t:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height),kids:a.children.length,scroll:a.scrollHeight>a.clientHeight+10});a=a.parentElement;}return JSON.stringify(out);})()`;

  const uiBlock = uiEnabled
    ? `
const __lsUIFnSrc=${JSON.stringify(uiScript)};
const __lsUIOpts=${JSON.stringify({
  showBanner: Boolean(ui.showBanner),
  hideSidebarLabels: Array.isArray(ui.hideSidebarLabels) ? ui.hideSidebarLabels : [],
  hideTopbarSearch: Boolean(ui.hideTopbarSearch),
  hideTopbarCoins: Boolean(ui.hideTopbarCoins),
  hideTopbarInstances: Boolean(ui.hideTopbarInstances),
  hideLaunchpadNews: Boolean(ui.hideLaunchpadNews),
  showVersionsOnLaunchpad: Boolean(ui.showVersionsOnLaunchpad),
  lockPrivacy: Boolean(ui.lockPrivacy),
})};
const __lsLibraryData=()=>{try{
  const os=require('node:os'),path=require('node:path'),fs=require('node:fs');
  const base=process.env.LUNAR_CLIENT_DIRECTORY?path.resolve(process.env.LUNAR_CLIENT_DIRECTORY):path.join(os.homedir(),'.lunarclient');
  const db=path.join(base,'db','profiles.db');
  if(!fs.existsSync(db))return {profiles:[],versions:[]};
  let DatabaseSync;try{({DatabaseSync}=require('node:sqlite'))}catch(e){return {profiles:[],versions:[]}}
  const d=new DatabaseSync(db,{readOnly:true});
  const rows=d.prepare('SELECT name,major_game_version,game_version,lunar_module,type FROM profiles').all();
  d.close();
  const profiles=rows.map(r=>({name:r.name,version:r.game_version||r.major_game_version||'',loader:r.lunar_module||'',type:r.type||''}));
  const versions=Array.from(new Set(rows.map(r=>r.major_game_version).filter(Boolean)));
  return {profiles:profiles,versions:versions};
}catch(e){return {profiles:[],versions:[]}}};
const __lsApplyUI=(wc)=>{try{var u=wc.getURL();if(/embedded|checkout|updater|satellite|visualise/i.test(u))return;var data={profiles:[],versions:[]};try{data=__lsLibraryData()}catch(e){};var src='('+__lsUIFnSrc+')('+JSON.stringify(__lsUIOpts)+','+JSON.stringify(data)+')';var r=wc.executeJavaScript(src,true);if(r&&r.catch)r.catch(function(){})}catch(e){}};
const __lsInstallUI=(c)=>{if(!c||c.__lsUI)return;c.__lsUI=1;try{c.on('did-finish-load',()=>__lsApplyUI(c))}catch(e){}try{c.on('did-navigate-in-page',()=>__lsApplyUI(c))}catch(e){}};
try{app.on('web-contents-created',(e,c)=>__lsInstallUI(c))}catch(e){}
try{app.whenReady().then(()=>{try{for(const c of require('electron').webContents.getAllWebContents())__lsInstallUI(c)}catch(e){}})}catch(e){}
`
    : '';

  const dumpBlock = `
try{if(process.env.LUNARSHIELD_DUMP_DOM){app.whenReady().then(()=>setTimeout(()=>{try{for(const c of require('electron').webContents.getAllWebContents()){try{var r=c.executeJavaScript(${JSON.stringify(dumpScript)},true);if(r&&r.then)r.then(t=>console.log('LUNARSHIELD_DOM',t)).catch(()=>{})}catch(e){}}}catch(e){}},15000))}}catch(e){}
`;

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
  ${dumpBlock}
}catch(e){}})();
`;
}
