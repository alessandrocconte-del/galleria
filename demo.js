// ============================================================
// DEMO 360 STEREO - pagina autonoma (demo.html + demo.js)
// Scarica le serie dalla cartella BASE, mostra "Enter VR" quando la prima e' pronta,
// poi in VR: qualsiasi tasto = serie successiva, dopo AUTO_MS dalla comparsa completa avanza da sola, in loop.
// Parte 360 ripresa dal capitolo 9 di main.js (stessi due layer riutilizzati, stessa scrittura dei pixel).
// ============================================================
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';

// ---------- IMPOSTAZIONI ----------
const SERIES = ['01', '02', '03', '04'];     // prefissi dei file: 01_L_fronte.jpg, 01_L_retro.jpg, 01_R_fronte.jpg, 01_R_retro.jpg
const BASE = 'demo360/';                     // cartella dei 16 file, relativa a demo.html
const EXT = 'jpg';
const AUTO_MS = 30000;                       // avanzamento automatico: ms da quando la serie e' completamente visibile
const INPUT_GUARD_MS = 1000;                 // ignora i tasti per 1 s dopo l'ingresso in VR (il clic su Enter VR)
const DEBOUNCE_MS = 600;                     // due pressioni piu' vicine di cosi' contano come una
const PANO_PPD = 40;
const PANO_E_MIN = -70;                      // elevazione dell'ultima riga dei file (gradi)
const LAYER_H_MIN = 5880;                    // altezza minima dei layer (righe): le serie piu' basse (senza cappello) vi stanno dentro senza ricreare i layer
const PANO_ORIENT = [{ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 1, z: 0, w: 0 }];   // fronte, retro

// ---------- LOG (solo console; a schermo con demo.html?debug, e in questo caso sopravvive a un ricaricamento) ----------
const DEBUG = new URLSearchParams(location.search).has('debug');
let logBox = null;
if (DEBUG) {
  logBox = document.createElement('pre');
  logBox.style.cssText = 'position:fixed;bottom:0;left:0;color:#0f0;font-size:14px;z-index:10;margin:0';
  try { logBox.textContent = localStorage.getItem('demolog') || ''; } catch (e) { }
  document.body.appendChild(logBox);
}
function log(msg) {
  console.log(msg);
  if (!logBox) return;
  logBox.textContent = ((logBox.textContent + msg + '\n').split('\n')).slice(-14).join('\n');
  try { localStorage.setItem('demolog', logBox.textContent); } catch (e) { }
}
log('--- demo.js caricato - versione 3 ---');

const statusEl = document.getElementById('status');


// ---- DOWNLOAD BEGIN ----
const KEYS = { Lf: 'L_fronte', Lr: 'L_retro', Rf: 'R_fronte', Rr: 'R_retro' };

async function fetchBlob(url, prog) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status + ' - ' + url);
  prog.total += Number(r.headers.get('Content-Length')) || 0;
  const reader = r.body.getReader();
  const parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    prog.loaded += value.length;
    if (prog.onChange) prog.onChange(prog);
  }
  return new Blob(parts, { type: 'image/jpeg' });
}

async function downloadSet(id, prog) {
  const keys = Object.keys(KEYS);
  const blobs = await Promise.all(keys.map(k => fetchBlob(BASE + id + '_' + KEYS[k] + '.' + EXT, prog)));
  const out = {};
  keys.forEach((k, i) => { out[k] = blobs[i]; });
  return out;
}
// ---- DOWNLOAD END ----


// ============================================================
// SCENA, RENDERER E MODALITA' VR (la scena e' vuota: le immagini stanno nei layer)
// ============================================================
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(16, 16);
renderer.xr.enabled = true;
renderer.xr.setFramebufferScaleFactor(0.5);
renderer.xr.setFoveation(0);
renderer.domElement.addEventListener('webglcontextlost', () => log('CONTESTO WEBGL PERSO'));
camera.position.set(0, 1.6, 3);


// ============================================================
// STATO: le serie e la serie in corso
// sets[i] = { name, dl, prog }  dl = promessa dei 4 blob (null = non scaricata o gia' liberata)
// ============================================================
let pano = null;     // { sets, idx, sel, step, layers, ldim, busy, bmps, w, h, gen, pre, doneAt }
let inputReadyAt = 0, lastAdvance = 0;
const prevDown = {}, prevStick = {};

function getSet(i) {
  const s = pano.sets[i];
  if (!s.dl) {
    const p = downloadSet(s.name, s.prog || { loaded: 0, total: 0 });
    s.dl = p;
    p.catch(() => { if (s.dl === p) s.dl = null; });      // in caso di errore si potra' riprovare
  }
  return s.dl;
}

function initPano() {
  const sets = SERIES.map(name => ({ name, dl: null, prog: null }));
  pano = { sets, idx: 0, sel: sets[0], step: 0, layers: [], ldim: [], busy: false, bmps: null, w: 0, h: 0, gen: 0, pre: null, doneAt: 0 };
}

// libera i bitmap decodificati (serie corrente e precaricata) e annulla il precarico in corso
function panoFreeBitmaps() {
  if (!pano) return;
  if (pano.bmps) pano.bmps.forEach(b => b.close());
  pano.bmps = null;
  if (pano.pre) {
    pano.pre.dead = true;
    if (pano.pre.bmps) pano.pre.bmps.forEach(b => b.close());
    pano.pre = null;
  }
}

// passa alla serie successiva (d = 1) o precedente (d = -1), in modo circolare
function changePano(d) {
  const p = pano;
  const idx = (p.idx + d + p.sets.length) % p.sets.length;
  p.gen++;                                  // annulla ogni lavoro in corso
  p.busy = false;
  p.doneAt = 0;
  if (p.bmps) { p.bmps.forEach(b => b.close()); p.bmps = null; }
  let pre = null;
  if (p.pre) {
    if (p.pre.idx === idx && p.pre.bmps) pre = p.pre.bmps;
    else { p.pre.dead = true; if (p.pre.bmps) p.pre.bmps.forEach(b => b.close()); }
    p.pre = null;
  }
  // i layer restano dove sono: la vecchia serie resta visibile finche' non viene riscritta
  p.idx = idx; p.sel = p.sets[idx]; p.step = 0; p.w = 0; p.h = 0;
  if (pre) { p.bmps = pre; p.w = pre[0].width; p.h = pre[0].height; }
  log('360 ' + (idx + 1) + '/' + p.sets.length + ': ' + p.sel.name + (pre ? ' (precaricata)' : ''));
}

// scarica e decodifica in anticipo la coppia fronte della serie successiva (solo a serie corrente finita)
function panoPreload() {
  if (!pano || pano.sets.length < 2 || pano.pre || pano.busy) return;
  const idx = (pano.idx + 1) % pano.sets.length;
  const pre = { idx, bmps: null, dead: false };
  pano.pre = pre;
  (async () => {
    const t0 = performance.now();
    const blobs = await getSet(idx);
    if (pre.dead) return;
    const b = [];
    for (const k of ['Lf', 'Rf']) {
      b.push(await createImageBitmap(blobs[k], { imageOrientation: 'flipY' }));
      if (pre.dead) { b.forEach(x => x.close()); return; }
    }
    pre.bmps = b;
    log('precaricata ' + pano.sets[idx].name + ' ' + Math.round(performance.now() - t0) + ' ms');
  })().catch(e => log('ERRORE precarico: ' + e));
}

// toglie dalla scena e distrugge il layer dello step i (solo se la nuova serie ha dimensioni diverse)
function panoDropLayer(i) {
  const l = pano.layers[i];
  if (!l) return;
  pano.layers[i] = undefined;
  const session = renderer.xr.getSession();
  // lista propria: session.renderState.layers si aggiorna solo al frame dopo e conterrebbe ancora il layer da distruggere
  if (session) session.updateRenderState({ layers: pano.layers.filter(Boolean) });
  try { l.destroy(); } catch (e) { }
}

// crea il layer della meta' corrente (step 0 = fronte, 1 = retro), con le dimensioni dei file
async function buildPanoLayer() {
  const p = pano, gen = p.gen, step = p.step;
  const session = renderer.xr.getSession();
  const glBinding = renderer.xr.getBinding();
  const refSpace = await session.requestReferenceSpace('local-floor');
  if (gen !== p.gen) return;
  const deg = Math.PI / 180;
  const ha = p.w / PANO_PPD;
  const lh = Math.max(p.h, LAYER_H_MIN);               // altezza del layer (righe)
  const eMax = PANO_E_MIN + lh / PANO_PPD;             // elevazione della riga piu' alta del layer: 77 con 5880 righe
  const layer = glBinding.createEquirectLayer({
    space: refSpace,
    viewPixelWidth: p.w, viewPixelHeight: lh,
    isStatic: false, layout: 'stereo', textureType: 'texture-array',
    radius: 0,
    centralHorizontalAngle: ha * deg,
    upperVerticalAngle: eMax * deg, lowerVerticalAngle: PANO_E_MIN * deg,
    transform: new XRRigidTransform({ x: 0, y: 1.6, z: 0 }, PANO_ORIENT[step])
  });
  p.layers[step] = layer;
  p.ldim[step] = { w: p.w, h: lh };
  session.updateRenderState({ layers: p.layers.filter(Boolean) });
  log('layer ' + p.w + 'x' + lh + ' ' + ha.toFixed(2) + ' gradi, elevazione ' + PANO_E_MIN + '..' + eMax.toFixed(1));
}

// un passo per frame: (scarica e) decodifica la coppia -> crea il layer -> scrive i due occhi nello stesso frame
function pano360Step(frame) {
  if (!pano || !renderer.xr.isPresenting) return;
  if (pano.step >= PANO_ORIENT.length) { panoPreload(); return; }     // serie finita: prepara la prossima
  if (pano.busy) return;

  if (!pano.bmps) {
    const p = pano, gen = p.gen, idx = p.idx;
    p.busy = true;
    const n = p.step === 0 ? ['Lf', 'Rf'] : ['Lr', 'Rr'];
    (async () => {
      const t0 = performance.now();
      const blobs = await getSet(idx);                                 // gia' pronti, tranne se si e' andati molto in fretta
      if (gen !== p.gen) return;
      const b = [];
      for (const k of n) b.push(await createImageBitmap(blobs[k], { imageOrientation: 'flipY' }));
      if (gen !== p.gen) { b.forEach(x => x.close()); return; }
      if (b[0].width !== b[1].width || b[0].height !== b[1].height) throw new Error('i due occhi hanno dimensioni diverse');
      if (b[0].width > 8192 || b[0].height > 8192) throw new Error('file troppo grande per un layer (max 8192 px)');
      p.w = b[0].width; p.h = b[0].height;
      p.bmps = b;
      log('decodifica ' + Math.round(performance.now() - t0) + ' ms');
    })().catch(e => log('ERRORE decodifica: ' + e)).finally(() => { if (gen === p.gen) p.busy = false; });
    return;
  }

  const dim = pano.ldim[pano.step];
  if (pano.layers[pano.step] && (dim.w !== pano.w || dim.h !== Math.max(pano.h, LAYER_H_MIN))) panoDropLayer(pano.step);

  if (!pano.layers[pano.step]) {
    const p = pano, gen = p.gen;
    p.busy = true;
    buildPanoLayer().catch(e => log('ERRORE layer: ' + e)).finally(() => { if (gen === p.gen) p.busy = false; });
    return;
  }

  if (!frame) return;
  const t1 = performance.now();
  try {
    const gl = renderer.getContext();
    const binding = renderer.xr.getBinding();
    const layer = pano.layers[pano.step];
    ['left', 'right'].forEach((eye, i) => {
      const sub = binding.getSubImage(layer, frame, eye);
      const v = sub.viewport;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, sub.colorTexture);
      // il bitmap e' gia' capovolto alla decodifica (flipY)
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y, sub.imageIndex || 0, pano.w, pano.h, 1, gl.RGBA, gl.UNSIGNED_BYTE, pano.bmps[i]);
      const lh = pano.ldim[pano.step].h;
      if (pano.h < lh) {      // serie senza cappello: le righe in alto del layer (sopra il file) vanno a zero (nero)
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y + pano.h, sub.imageIndex || 0, pano.w, lh - pano.h, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pano.w * (lh - pano.h) * 4));
      }
      pano.bmps[i].close();
      log('360 ' + (pano.step ? 'retro ' : 'fronte ') + eye + ' GL ' + gl.getError());
    });
    log('scrittura ' + Math.round(performance.now() - t1) + ' ms');
  } catch (e) { log('ERRORE disegno 360: ' + e); }
  pano.bmps = null;
  pano.step++;
  if (pano.step >= PANO_ORIENT.length) {
    pano.doneAt = performance.now();                 // da qui partono i 30 secondi
    pano.sets[pano.idx].dl = null;                   // libera i blob di questa serie (al prossimo giro tornano dalla cache o si riscaricano)
  }
}


// ============================================================
// INGRESSO UTENTE: qualsiasi tasto di un controller (o un pizzico con le mani) = serie successiva
// ============================================================
function advance() {
  const now = performance.now();
  if (!pano || !renderer.xr.isPresenting || now < inputReadyAt || now - lastAdvance < DEBOUNCE_MS) return;
  lastAdvance = now;
  changePano(1);
}

renderer.xr.addEventListener('sessionstart', () => {
  inputReadyAt = performance.now() + INPUT_GUARD_MS;
  for (const k in prevDown) delete prevDown[k];
  const s = renderer.xr.getSession();
  s.addEventListener('selectstart', advance);        // pizzico delle mani (per i controller e' un doppione: lo assorbe il debounce)
});

renderer.xr.addEventListener('sessionend', () => {
  if (pano) { pano.gen++; pano.layers = []; pano.ldim = []; pano.step = 0; pano.doneAt = 0; panoFreeBitmaps(); pano.busy = false; }
});


// ============================================================
// CICLO PRINCIPALE
// ============================================================
function animate(time, frame) {
  pano360Step(frame);
  const session = renderer.xr.getSession();
  if (session && pano) {
    if (pano.doneAt && performance.now() - pano.doneAt > AUTO_MS) changePano(1);
    for (const src of session.inputSources) {
      const gp = src.gamepad;
      if (!gp) continue;
      const st = gp.buttons[3];                                   // click della levetta destra = esce dalla VR
      const stDown = !!(st && st.pressed);
      if (stDown && !prevStick[src.handedness] && src.handedness === 'right') session.end();
      prevStick[src.handedness] = stDown;
      const down = gp.buttons.some((b, i) => b.pressed && !(i === 3 && src.handedness === 'right'));
      const id = src.handedness || 'x';
      if (down && !prevDown[id]) advance();
      prevDown[id] = down;
    }
  }
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(animate);


// ============================================================
// PAGINA: scarica la prima serie, poi compare "Enter VR"
// ============================================================
function showProgress(p) {
  const pct = p.total ? Math.min(99, Math.floor(100 * p.loaded / p.total)) : null;
  statusEl.textContent = 'Downloading… ' + (pct !== null ? pct + '%' : Math.round(p.loaded / 1048576) + ' MB');
}

initPano();
pano.sets[0].prog = { loaded: 0, total: 0, onChange: showProgress };
getSet(0).then(() => {
  statusEl.textContent = 'Ready. Press “Enter VR”.';
  document.body.appendChild(VRButton.createButton(renderer, { optionalFeatures: ['local-floor', 'layers'] }));
}).catch(e => {
  statusEl.textContent = 'Download failed (' + e.message + '). Please reload the page.';
  statusEl.className = 'err';
  log('ERRORE download: ' + e);
});
