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
}catch(e){}})();
`;
}
