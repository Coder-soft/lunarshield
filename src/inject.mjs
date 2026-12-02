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
  const ingameOpts = opts.ingame ?? {};
  const runtimeInstall = jarPatch || ingameOpts.hidePromos === true;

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
    (Array.isArray(ui.hideSidebarLabels) && ui.hideSidebarLabels.length > 0) ||
    ui.hideTopbarSearch ||
    ui.hideTopbarCoins ||
    ui.hideTopbarInstances ||
    ui.hideLaunchpadNews ||
    ui.hideGiftCount ||
    ui.hideLaunchBackground ||
    ui.hideLauncherPromos ||
    ui.lockPrivacy;

  const uiScript = `function(U,D){var apply=function(){try{
if(U.lockPrivacy&&!window.__lsPrivacyPushed){window.__lsPrivacyPushed=1;try{if(window.lunar&&window.lunar.settings&&window.lunar.settings.set){var V=[['last-seen-visibility',2],['country-flag-visibility',3],['allow-friend-requests',false],['default-screenshot-upload-privacy',3],['incoming-gift-privacy',3],['wrapped-leaderboard-visibility',2],['cosmetic-ownership-visibility',2],['radio-playing-visibility',2]];for(var vi=0;vi<V.length;vi++){try{var vr=window.lunar.settings.set({id:V[vi][0],input:V[vi][1],initiator:'settings_modal'});if(vr&&vr.catch)vr.catch(function(){})}catch(e){}}}}catch(e){}}
var clickables=document.querySelectorAll('button,a,[role="button"],[data-lc-button]');var textOf=function(e){return ((e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||e.getAttribute('data-tooltip')||e.getAttribute('data-tip')||'').replace(/\\s+/g,' ').trim())};
if(U.hideSidebarLabels&&U.hideSidebarLabels.length){for(var i=0;i<clickables.length;i++){var e=clickables[i];if(U.hideSidebarLabels.indexOf(textOf(e))!==-1)e.style.display='none';}
if(!window.__lsSideOrder||window.__lsSideOrder.some(function(e){return !e||!e.isConnected;})){var arr=[].filter.call(document.querySelectorAll('button,a,[role="button"],[data-lc-button]'),function(e){var r=e.getBoundingClientRect();return r.left>=0&&r.left<=24&&r.width>=30&&r.width<=70&&r.height>=30&&r.height<=70&&r.top>0;});arr.sort(function(a,b){return a.getBoundingClientRect().top-b.getBoundingClientRect().top;});window.__lsSideOrder=arr;}
var side=window.__lsSideOrder||[];
if(side.length>=7){var IDX={'Launchpad':0,'Versions':1,'Explore':2,'Servers':3,'Satellite':4,'Lunar Client News':5,'Lunar Client Store':6,'Settings':8};for(var ky in IDX){var se=side[IDX[ky]];if(se)se.style.display=U.hideSidebarLabels.indexOf(ky)!==-1?'none':'';}}}
if(U.hideTopbarSearch){var ins=document.querySelectorAll('input[placeholder*="earch"],input[type="search"],[aria-label="Search"]');for(var i=0;i<ins.length;i++){ins[i].style.display='none';}}
if(U.hideTopbarCoins){var cs=document.querySelectorAll('[aria-label*="coin" i],[title*="coin" i]');for(var i=0;i<cs.length;i++)cs[i].style.display='none';}
if(U.hideTopbarInstances){var ris=document.querySelectorAll('[aria-label*="running" i],[aria-label*="instance" i]');for(var i=0;i<ris.length;i++)ris[i].style.display='none';for(var i=0;i<clickables.length;i++){if(/running instance/i.test(textOf(clickables[i])))clickables[i].style.display='none';}}
if(U.hideLaunchpadNews){var cands=document.querySelectorAll('div,section');var hdr=null;for(var i=0;i<cands.length;i++){var t=cands[i].innerText||'';if(t.indexOf('Latest News')!==-1&&t.indexOf('Explore the Lunarverse')!==-1){if(!hdr||t.length<(hdr.innerText||'').length)hdr=cands[i];}}if(hdr){hdr.style.display='none';var hid=0;var nx=hdr.nextElementSibling;while(nx&&hid<2){if(nx.getBoundingClientRect().height>100){nx.style.display='none';hid++;}nx=nx.nextElementSibling;}if(hid===0&&hdr.parentElement&&hdr.parentElement.getBoundingClientRect().height<600){hdr.parentElement.style.display='none';}}}
if(U.hideGiftCount){var gb=document.querySelectorAll('button[aria-label="Gift Gauntlet"],button[aria-label*="gift gauntlet" i],button[aria-label*="gift" i]');for(var i=0;i<gb.length;i++){var ge=gb[i];ge.style.display='none';var gp=ge.parentElement;if(gp&&/^[0-9,]+\\s*gifts?$/i.test((gp.innerText||'').replace(/\\s+/g,' ').trim()))gp.style.display='none';}}
if(U.hideLaunchBackground){var bgs=document.querySelectorAll('#launch-container-background-img');for(var i=0;i<bgs.length;i++){var bgi=bgs[i];bgi.style.display='none';var hero=bgi.parentElement;if(hero){var hb=hero.querySelectorAll('button');for(var j=0;j<hb.length;j++){var hr=hb[j].getBoundingClientRect();if(hr.width<=48&&hr.height<=48)hb[j].style.display='none';}}}}
if(U.hideLauncherPromos){var adHit=function(el){if(!el||el.__lsAd)return;el.__lsAd=1;el.style.setProperty('display','none','important');};var adText=/(^|\\b)(advertisement|sponsored|view promotion|claim a free reward|official hosting partner|claim free cosmetic)(\\b|$)/i;var adNodes=document.querySelectorAll('div,section,aside,a,iframe,img,button');for(var i=0;i<adNodes.length;i++){var an=adNodes[i];var at=(an.innerText||'').replace(/\\s+/g,' ').trim();if(at&&at.length<170&&adText.test(at)){adHit(an);continue;}var asrc=String(an.src||an.getAttribute&&an.getAttribute('src')||'');if(asrc&&/overwolf|playwire|doubleclick|advert|adserver|\\/ads?\\//i.test(asrc)){adHit(an);}}
var rm=null;for(var i=0;i<adNodes.length;i++){if((adNodes[i].innerText||'').replace(/\\s+/g,' ').trim().toLowerCase()==='read more'){rm=adNodes[i];break;}}if(rm){var blk=rm;for(var d=0;d<7&&blk.parentElement;d++){var bp=blk.parentElement;var bpt=bp.innerText||'';if(bpt.indexOf('Launch Game')!==-1)break;if(bp.getBoundingClientRect().width>340)break;blk=bp;}adHit(blk);}}
if(U.lockPrivacy){var P=['Last Seen Visibility','Country Flag Visibility','Radio Playing Visibility','Social Visibility','Friend Requests','Screenshot Upload Privacy','Incoming Gift Privacy','Wrapped Leaderboard','Cosmetic Ownership'];var sw=document.querySelectorAll('[data-state],button,[role="switch"]');for(var i=0;i<sw.length;i++){var e=sw[i];var p=e;for(var d=0;d<4&&p;d++){var t=p.innerText||'';for(var j=0;j<P.length;j++){if(t.indexOf(P[j])!==-1){e.style.pointerEvents='none';e.style.opacity='0.55';if(!p.querySelector('.lunarshield-lock')){var s=document.createElement('span');s.className='lunarshield-lock';s.textContent='Disabled by LunarShield';s.style.cssText='margin-left:8px;font:10px system-ui;color:#7ee787';p.appendChild(s);}d=99;break;}}p=p.parentElement;}}}
}catch(e){}};apply();try{var mo=new MutationObserver(function(){clearTimeout(window.__lsT);window.__lsT=setTimeout(apply,250);});mo.observe(document.documentElement,{childList:true,subtree:true});}catch(e){}}`;

  const dumpScript = `(function(){
var snap=function(name,test,max){max=max||60;var out=[];var all=document.querySelectorAll('div,button,a,section,header,footer,aside,img,svg,span,iframe');
for(var i=0;i<all.length;i++){var e=all[i];var r=e.getBoundingClientRect();if(r.width<12||r.height<8)continue;if(!test(r))continue;
var t=(e.innerText||'').replace(/\\s+/g,' ').trim();if(out.length>max)break;
var at={};for(var j=0;j<e.attributes.length;j++){var a=e.attributes[j];if(a.name.indexOf('data-')===0||a.name.indexOf('aria-')===0||a.name==='title'||a.name==='role'||a.name==='href'||a.name==='id')at[a.name]=String(a.value).slice(0,100)}
out.push({tag:e.tagName,text:t.slice(0,70),cls:String(e.className&&e.className.baseVal!==undefined?e.className.baseVal:e.className||'').slice(0,80),attrs:at,r:[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)]});}
return out;};
var H=window.innerHeight,W=window.innerWidth;
var res={top:snap('top',function(r){return r.top<95&&r.height<90}),
bottomLeft:snap('bl',function(r){return r.top>H-190&&r.left<W*0.55}),
bottomRight:snap('br',function(r){return r.top>H-190&&r.left>=W*0.45}),
center:snap('c',function(r){return r.top>H*0.32&&r.top<H*0.85&&r.left>W*0.15&&r.left<W*0.75&&r.width>80}),
tree:snap('t',function(r){return r.left>60&&r.top>45&&r.width>60&&r.height>30},200),
h:W,x:H};
return JSON.stringify(res);})()`;

  const uiBlock = uiEnabled
    ? `
const __lsUIFnSrc=${JSON.stringify(uiScript)};
const __lsUIOpts=${JSON.stringify({
  hideSidebarLabels: Array.isArray(ui.hideSidebarLabels) ? ui.hideSidebarLabels : [],
  hideTopbarSearch: Boolean(ui.hideTopbarSearch),
  hideTopbarCoins: Boolean(ui.hideTopbarCoins),
  hideTopbarInstances: Boolean(ui.hideTopbarInstances),
  hideLaunchpadNews: Boolean(ui.hideLaunchpadNews),
  hideGiftCount: Boolean(ui.hideGiftCount),
  hideLaunchBackground: Boolean(ui.hideLaunchBackground),
  hideLauncherPromos: Boolean(ui.hideLauncherPromos),
  lockPrivacy: Boolean(ui.lockPrivacy),
})};
const __lsApplyUI=(wc)=>{try{var u=wc.getURL();if(/embedded|checkout|updater|satellite|visualise/i.test(u))return;var data={};var src='('+__lsUIFnSrc+')('+JSON.stringify(__lsUIOpts)+','+JSON.stringify(data)+')';var r=wc.executeJavaScript(src,true);if(r&&r.catch)r.catch(function(){})}catch(e){}};
const __lsInstallUI=(c)=>{if(!c||c.__lsUI)return;c.__lsUI=1;try{c.on('did-finish-load',()=>__lsApplyUI(c))}catch(e){}try{c.on('did-navigate-in-page',()=>__lsApplyUI(c))}catch(e){}};
try{app.on('web-contents-created',(e,c)=>__lsInstallUI(c))}catch(e){}
try{app.whenReady().then(()=>{try{for(const c of require('electron').webContents.getAllWebContents())__lsInstallUI(c)}catch(e){}})}catch(e){}
`
    : '';

  const dumpBlock = `
try{if(process.env.LUNARSHIELD_DUMP_DOM){app.whenReady().then(()=>setTimeout(()=>{try{for(const c of require('electron').webContents.getAllWebContents()){try{var r=c.executeJavaScript(${JSON.stringify(dumpScript)},true);if(r&&r.then)r.then(t=>console.log('LUNARSHIELD_DOM',t)).catch(()=>{})}catch(e){}}}catch(e){}},15000))}
if(process.env.LUNARSHIELD_DUMP_NAV){app.whenReady().then(()=>setTimeout(()=>{try{for(const c of require('electron').webContents.getAllWebContents()){try{var route=process.env.LUNARSHIELD_DUMP_NAV||'/';var nav=c.executeJavaScript("try{window.lunar.misc.switchRoute({route:"+JSON.stringify(route)+",initiator:'lunarshield'})}catch(e){};'nav'",true);if(nav&&nav.then)nav.then(()=>setTimeout(()=>{try{var r2=c.executeJavaScript(${JSON.stringify(dumpScript)},true);if(r2&&r2.then)r2.then(t=>console.log('LUNARSHIELD_NAV',t)).catch(()=>{})}catch(e){}},4500)).catch(()=>{})}catch(e){}}}catch(e){}},18000))}}catch(e){}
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
  ${runtimeInstall ? `${JAR_MARKER}
  try{const __jp=require('node:path');require(__jp.join(process.resourcesPath||'', 'lunarshield','install.cjs')).install(${JSON.stringify({ jar: jarPatch, ingame: ingameOpts })})}catch(e){}` : ''}
  ${harden}
  ${uiBlock}
  ${dumpBlock}
}catch(e){}})();
`;
}
