'use strict';
// Runtime hook installed into the patched Electron main process.
//
// The Lunar launcher downloads lunar.jar into a per-launch cache and then
// spawns the JVM with `-cp <cache>/lunar.jar:...`. We hook child_process.spawn
// and rewrite that jar the moment before the JVM starts. Because this runs
// after the launcher's own hash check, it survives artifact re-downloads: on
// the next launch the launcher fetches a clean jar, then we patch it again.
//
// A sidecar records the patched file's size/mtime so an already-patched jar is
// not rewritten on every launch.

const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { patchLunarJar } = require('./patch.cjs');

const SIDECAR = (jar) => `${jar}.lunarshield.json`;
const UI_SCRIPT = 'lunarshield-ingame.js';
const UI_TAG = `<script src="${UI_SCRIPT}" defer></script>`;
const UI_TAG_OLD = `<script src="/${UI_SCRIPT}" defer></script>`;

const UI_HIDER = `(function(){
'use strict';
var O=__OPTS__;
function txt(e){return (e.textContent||'').replace(/\\s+/g,' ').trim();}
function hide(e){if(!e||e.__lsHidden)return;e.__lsHidden=1;e.style.setProperty('display','none','important');}
function card(el){
  var n=el,best=el;
  for(var i=0;i<8&&n;i++){
    var r=n.getBoundingClientRect();
    if(r.width>420||r.height>340)break;
    if(r.width>=120&&r.height>=24)best=n;
    n=n.parentElement;
  }
  return best;
}
function smallest(re,maxLen){
  var all=document.querySelectorAll('div,section,aside,header,footer,a,button,span');
  var best=null,len=1e9;
  for(var i=0;i<all.length;i++){
    var t=txt(all[i]);
    if(!t||t.length>maxLen||t.length>=len)continue;
    if(!re.test(t))continue;
    len=t.length;best=all[i];
  }
  return best;
}
function scan(){
  if(!O.hidePromos)return;
  var g=smallest(/gift gauntlet/i,260);
  if(g)hide(card(g));
  var labels=document.querySelectorAll('[aria-label],[title]');
  for(var i=0;i<labels.length;i++){
    var lab=String(labels[i].getAttribute('aria-label')||labels[i].getAttribute('title')||'').toLowerCase();
    if(/gift|promotion|promoted|offer|reward|gauntlet/.test(lab)&&lab.indexOf('gift request')===-1)hide(card(labels[i]));
  }
  var W=window.innerWidth,H=window.innerHeight;
  var nodes=document.querySelectorAll('div,section,aside,a,button,span,li');
  for(var i=0;i<nodes.length;i++){
    var e=nodes[i];
    if(e.children.length>4)continue;
    var t=txt(e);
    if(!t||t.length>110)continue;
    var r=e.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    var corner=(r.left<W*0.4&&r.top>H*0.62)||(r.left>W*0.55&&r.top<H*0.16);
    if(!corner)continue;
    if(/^\\d+\\s+(gifts?|points)$/i.test(t)||/enter the gauntlet|gift gauntlet|ends in|claim (free )?(reward|cosmetic)|\\d+% off|limited time|exclusive offer/i.test(t))hide(card(e));
  }
  var links=document.querySelectorAll('a[href*="store.lunarclient.com"]');
  for(var i=0;i<links.length;i++)hide(card(links[i]));
}
function boot(){
  scan();
  try{
    new MutationObserver(function(){clearTimeout(window.__lsT);window.__lsT=setTimeout(scan,300);})
      .observe(document.documentElement,{childList:true,subtree:true});
  }catch(e){}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();`;

function findUiDir(args) {
  if (!Array.isArray(args)) return null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (typeof a !== 'string') continue;
    if (a === '--uiDir') return args[i + 1] ?? null;
    if (a.startsWith('--uiDir=')) return a.slice('--uiDir='.length);
  }
  return null;
}

/** Inject (or remove) the in-game overlay hider in the WebOSR UI dir. */
function patchUiDir(dir, opts) {
  if (!dir || !fs.existsSync(dir)) return;
  const index = path.join(dir, 'index.html');
  const script = path.join(dir, UI_SCRIPT);
  if (!fs.existsSync(index)) return;
  let html;
  try {
    html = fs.readFileSync(index, 'utf8');
  } catch {
    return;
  }
  const enabled = Boolean(opts && opts.hidePromos);
  let present = html.includes(UI_TAG);
  if (html.includes(UI_TAG_OLD)) {
    html = html.split(UI_TAG_OLD).join(UI_TAG);
    present = true;
    try {
      fs.writeFileSync(index, html);
    } catch {
      /* ignore */
    }
  }

  if (enabled) {
    try {
      fs.writeFileSync(script, UI_HIDER.replace('__OPTS__', JSON.stringify(opts)));
    } catch (e) {
      log(`failed to write in-game UI hider: ${e.message}`);
    }
    if (!present) {
      try {
        html = html.includes('</body>')
          ? html.replace('</body>', `${UI_TAG}\n</body>`)
          : `${html}\n${UI_TAG}\n`;
        fs.writeFileSync(index, html);
        log('patched in-game UI overlay (gift/promo overlays hidden)');
      } catch (e) {
        log(`failed to patch in-game UI: ${e.message}`);
      }
    }
  } else if (present) {
    try {
      html = html.replace(`${UI_TAG}\n`, '').replace(UI_TAG, '');
      fs.writeFileSync(index, html);
      try {
        fs.unlinkSync(script);
      } catch {
        /* ignore */
      }
      log('restored in-game UI overlay');
    } catch (e) {
      log(`failed to restore in-game UI: ${e.message}`);
    }
  }
}


function log(msg) {
  try {
    process.stderr.write(`[LunarShield] ${msg}\n`);
  } catch {
    /* ignore */
  }
}

function findLunarJar(args) {
  if (!Array.isArray(args)) return null;
  let cpArg = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (typeof a !== 'string') continue;
    if (a === '-cp' || a === '-classpath') {
      cpArg = args[i + 1];
      break;
    }
    if (a.startsWith('-cp=') || a.startsWith('-classpath=')) {
      cpArg = a.slice(a.indexOf('=') + 1);
      break;
    }
  }
  if (typeof cpArg !== 'string') return null;
  const sep = process.platform === 'win32' ? ';' : ':';
  return cpArg.split(sep).find((e) => e && path.basename(e) === 'lunar.jar') ?? null;
}

function needsPatch(jar) {
  try {
    const st = fs.statSync(jar);
    const sidecar = SIDECAR(jar);
    if (!fs.existsSync(sidecar)) return true;
    const m = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
    return m.size !== st.size || m.mtimeMs !== st.mtimeMs;
  } catch {
    return true;
  }
}

function patchIfNeeded(jar) {
  if (!jar || !fs.existsSync(jar) || !needsPatch(jar)) return;
  try {
    const res = patchLunarJar(jar);
    const st = fs.statSync(jar);
    try {
      fs.writeFileSync(
        SIDECAR(jar),
        JSON.stringify(
          {
            size: st.size,
            mtimeMs: st.mtimeMs,
            patchedAt: new Date().toISOString(),
            classes: res.classes,
            replacements: res.replacements,
          },
          null,
          2,
        ),
      );
    } catch {
      /* sidecar is an optimisation */
    }
    if (res.changed) {
      log(`patched lunar.jar: ${res.classes} class(es), ${res.replacements} host constant(s)`);
    } else {
      log('lunar.jar had no known telemetry hosts (already clean or build changed)');
    }
  } catch (e) {
    log(`failed to patch lunar.jar: ${e.message}`);
  }
}

let installed = false;

function install(opts) {
  if (installed) return;
  installed = true;
  const ingame = (opts && opts.ingame) || {};
  const patchJar = !opts || opts.jar !== false;
  log('jar patcher active (lunar.jar telemetry will be rewritten before JVM start)');

  const origSpawn = cp.spawn;
  cp.spawn = function patchedSpawn(command, args, options) {
    try {
      if (patchJar) patchIfNeeded(findLunarJar(args));
      patchUiDir(findUiDir(args), ingame);
    } catch {
      /* never block the launch */
    }
    return origSpawn.call(this, command, args, options);
  };

  const origSpawnSync = cp.spawnSync;
  cp.spawnSync = function patchedSpawnSync(command, args, options) {
    try {
      if (patchJar) patchIfNeeded(findLunarJar(args));
      patchUiDir(findUiDir(args), ingame);
    } catch {
      /* never block the launch */
    }
    return origSpawnSync.call(this, command, args, options);
  };

  const origExecFile = cp.execFile;
  cp.execFile = function patchedExecFile(file, args, options, callback) {
    try {
      if (Array.isArray(args)) {
        if (patchJar) patchIfNeeded(findLunarJar(args));
        patchUiDir(findUiDir(args), ingame);
      }
    } catch {
      /* never block */
    }
    return origExecFile.call(this, file, args, options, callback);
  };
}

module.exports = { install, findLunarJar, findUiDir, patchIfNeeded, patchUiDir };
