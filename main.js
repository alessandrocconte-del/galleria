// ============================================================
// 1. IMPORTAZIONI
// Le due librerie arrivano dall'importmap definita in index.html
// ============================================================
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';


// ============================================================
// 2. LOG A SCHERMO
// Scrive messaggi in verde in alto a sinistra sulla pagina.
// Serve perché dentro la VR non si vedono né alert né console.
// ============================================================
const logBox = document.createElement('pre');
logBox.style.cssText = 'position:fixed;bottom:0;left:0;color:#0f0;font-size:14px;z-index:10;margin:0';
document.body.appendChild(logBox);
function log(msg) {
  console.log(msg);
  const lines = (logBox.textContent + msg + '\n').split('\n');
  logBox.textContent = lines.slice(-9).join('\n');
  try { localStorage.setItem('logsalvato', logBox.textContent); } catch (e) { }
}
try { logBox.textContent = localStorage.getItem('logsalvato') || ''; } catch (e) { }
log('main.js caricato - versione 69');


// ============================================================
// 3. STATO GENERALE
// ============================================================
let photoFiles = [];                  // i file scelti dal selettore
let currentIndex = 0;                 // foto attualmente mostrata
const EQ_W = 8192, EQ_H = 4570;       // dimensioni (pixel) del layer equirettangolare per i fisheye
let thetaMaxDeg = 93.7;                 // metà dell'angolo diagonale della lente (gradi)
let kProj = 0;                        // forma della proiezione: 0 = equidistante
const PROVA_SENZA_CONVERSIONE = false;      // TEMPORANEA: true = niente conversione, scrive il fisheye grezzo





// ============================================================
// 4. INTERFACCIA SULLA PAGINA (visibile prima di entrare in VR)
// Selettore di file e caselle "caselle fisheye, stereo e 360"
// ============================================================

// --- selettore di file ---
const picker = document.createElement('input');
picker.type = 'file';
// picker.accept = '.jpg,.jpeg,.png';
picker.multiple = true;
picker.style.cssText = 'position:fixed;top:60px;left:0;z-index:10;color:#fff; transform: scale(2); transform-origin:left top';
document.body.appendChild(picker);
picker.addEventListener('change', () => {
  logBox.textContent = ''
  if (box360.checked) { start360(Array.from(picker.files)); return; }
  pano = null;
  photoFiles = Array.from(picker.files);
  photoFlags = photoFiles.map(() => fishBox.checked);
  photoStereoFlags = photoFiles.map(() => stereoBox.checked);
  currentIndex = 0;
  log('foto scelte: ' + photoFiles.length);
  loadPhoto(0).catch(e => log('ERRORE foto: ' + e));
});

// --- le tre caselle (fisheye, stereo, 360): colonna al centro, con le scritte a destra ---
const boxPanel = document.createElement('div');
boxPanel.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:10;display:grid;grid-template-columns:auto auto;column-gap:16px;row-gap:16px;align-items:center;justify-items:start';
document.body.appendChild(boxPanel);
function addBox(text) {
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.style.cssText = 'width:32px;height:32px;margin:0';
  const label = document.createElement('span');
  label.textContent = text;
  label.style.cssText = 'color:#fff;font-size:22px';
  boxPanel.appendChild(box);
  boxPanel.appendChild(label);
  return box;
}
const fishBox = addBox('fisheye');       // vale per tutte le foto scelte in quel momento
const stereoBox = addBox('stereo');      // file sopra-sotto: sopra occhio sinistro, sotto destro
const box360 = addBox('360');            // quattro file per serie: L_fronte, L_retro, R_fronte, R_retro
let photoFlags = [];                     // un valore true/false per ogni foto scelta
let photoStereoFlags = [];               // true/false per ogni foto: file sopra-sotto


// ============================================================
// 5. SCENA, TELECAMERA, RENDERER E MODALITA' VR
// La scena di three.js ora è quasi vuota: le foto stanno nei layer
// ============================================================
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 100);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });   // alpha: true serve per vedere i layer dietro la scena
renderer.domElement.addEventListener('webglcontextlost', () => log('CONTESTO WEBGL PERSO'));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

renderer.xr.enabled = true;
renderer.xr.setFramebufferScaleFactor(0.5);   // la scena è vuota: risoluzione minima
renderer.xr.setFoveation(0);                // foveazione spenta
document.body.appendChild(VRButton.createButton(renderer, { optionalFeatures: ['local-floor', 'layers'] }));


camera.position.set(0, 1.6, 3);





// ============================================================
// 6. CARICAMENTO DI UNA FOTO
// Decodifica il file scelto in un ImageBitmap (photoBitmap)
// Se è stereo (sopra-sotto) lo taglia a metà: photoBitmap = occhio sinistro, photoBitmapR = destro
// ============================================================
let photoBitmap, photoBitmapR, photoW = 0, photoH = 0;
let photoFisheye = false, photoStereo = false;
async function loadPhoto(i) {
  const stereo = photoStereoFlags[i];
  let bmp, bmpR = null;
  if (stereo) {
    // nessuna riduzione: si taglia il file in due metà esatte
    const full = await createImageBitmap(photoFiles[i]);
    const hh = Math.floor(full.height / 2);
    bmp = await createImageBitmap(full, 0, 0, full.width, hh, { imageOrientation: 'flipY' });
    bmpR = await createImageBitmap(full, 0, hh, full.width, hh, { imageOrientation: 'flipY' });
    full.close();
  } else {
    // decodifica; 'flipY' serve perché WebGL legge le righe al contrario
    bmp = await createImageBitmap(photoFiles[i], { imageOrientation: 'flipY' });
    // se un lato supera 8192 pixel (limite delle texture), riduce
    const s = Math.min(1, 8192 / Math.max(bmp.width, bmp.height));
    if (s < 1) {
      const r = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * s), resizeHeight: Math.round(bmp.height * s), resizeQuality: 'high' });
      bmp.close();
      bmp = r;
    }
  }
  // sostituisce la foto precedente e libera la sua memoria
  const old = photoBitmap, oldR = photoBitmapR;
  photoBitmap = bmp;
  photoBitmapR = bmpR;
  photoW = bmp.width;
  photoH = bmp.height;
  if (old) old.close();
  if (oldR) oldR.close();
  photoFisheye = photoFlags[i];
  photoStereo = stereo;
  log(photoFiles[i].name + ': ' + photoW + 'x' + photoH + (stereo ? ' per occhio' : '') + (photoFisheye ? ' (FISHEYE)' : '') + (stereo ? ' (STEREO)' : ''));
}



// ============================================================
// 7. LAYER PER LE FOTO NORMALI (quad layer)
// Un rettangolo piatto disegnato direttamente dal compositor.
// Il lato lungo misura 6 metri, l'altro segue il rapporto della foto.
// Foto stereo (9 mm): due immagini, distanza fissa 2,2 m (6 / 2,7272)
// ============================================================
let photoLayer, builtFor = null, building = false;
let lastBuiltStereo = false;
async function buildLayer() {
  eqKey = null;
  const session = renderer.xr.getSession();
  const glBinding = renderer.xr.getBinding();
  const refSpace = await session.requestReferenceSpace('local-floor');
  const k = 6 / Math.max(photoW, photoH);
  // stereo: posizione fissa; tornando a una foto normale, rimette la distanza di partenza
  if (photoStereo) Object.assign(photoPos, { x: 0, z: -5.5 });
  else if (lastBuiltStereo) Object.assign(photoPos, { x: 0, y: 1.6, z: -6 });
  lastBuiltStereo = photoStereo;
  const old = photoLayer;
  photoLayer = glBinding.createQuadLayer({
    space: refSpace,
    width: photoW * k, height: photoH * k,
    viewPixelWidth: photoW, viewPixelHeight: photoH,
    isStatic: true, layout: photoStereo ? 'stereo' : 'mono',
    textureType: photoStereo ? 'texture-array' : 'texture',
    transform: new XRRigidTransform(photoPos)
  });
  log('quad ' + photoLayer.width.toFixed(2) + ' x ' + photoLayer.height.toFixed(2) + ' m, z ' + photoPos.z);
  // il nuovo layer va davanti agli altri; il vecchio viene tolto e distrutto
  const others = Array.from(session.renderState.layers).filter(l => l !== old);
  session.updateRenderState({ layers: [photoLayer, ...others] });
  if (old) old.destroy();
  photoDrawn = false;
}



// ============================================================
// 8. STATO DEI CONTROLLI E CAMBIO FOTO
// ============================================================
let photoDrawn = false;                      // true quando i pixel sono già stati copiati nel layer
const photoPos = { x: 0, y: 1.6, z: -6 };    // posizione della foto (metri), modificata dalle levette
const prevPressed = {};                      // stato precedente dei pulsanti, per reagire solo alla pressione
const prevStick = {};
let photoLoading = false;
function changePhoto(d) {
  if (pano && pano.sets && pano.sets.length > 1) { changePano(d); return; }
  if (photoFiles.length < 2 || photoLoading) return;
  photoLoading = true;
  currentIndex = (currentIndex + d + photoFiles.length) % photoFiles.length;
  log('foto ' + (currentIndex + 1) + '/' + photoFiles.length);
  loadPhoto(currentIndex).catch(e => log('ERRORE foto: ' + e)).finally(() => { photoLoading = false; });
}





// ============================================================
// 9. PANORAMA 360 STEREO (due layer equirettangolari da 180 gradi) + SLIDESHOW
// Ogni serie = 4 file: ..L_fronte, ..L_retro, ..R_fronte, ..R_retro (png o jpg).
// Fronte: azimut -90..+90. Retro: stesso layer ruotato di 180 gradi.
// Le due parti hanno un piccolo margine di sovrapposizione: le dimensioni
// (e quindi l'angolo del layer) si leggono dai file, a 40 pixel per grado.
// Ordine per ogni metà: decodifica dei due file -> creazione del layer
// -> scrittura dei pixel nel frame successivo. Un layer lasciato vuoto
// e inattivo per qualche secondo manda in crash il browser del Quest.
// Si possono scegliere piu' serie insieme: tasto B/Y (come per le foto) = successiva/precedente.
// I due layer (fronte e retro) NON sono statici e vengono creati una volta sola: cambiando serie
// si riscrivono solo i pixel. Creare e distruggere layer a ogni cambio consumava ~400 MB per serie
// (la memoria dei layer distrutti si libera solo a fine sessione) e portava il browser al limite.
// ============================================================
const PANO_PPD = 40;                       // pixel per grado dei file prodotti dallo script

const PANO_PRELOAD = true;                 // decodifica in anticipo la coppia fronte della serie successiva
const PANO_ORIENT = [{ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 1, z: 0, w: 0 }];   // fronte, retro
let pano = null;      // { sets, idx, sel, step, layers, ldim, busy, bmps, w, h, gen, pre }
const PANO_E_MIN = -70;                    // elevazione dell'ultima riga dei file (gradi); in alto arriva a PANO_E_MIN + altezza / PANO_PPD
const LAYER_H_MIN = 5880;                  // altezza minima dei layer (righe): le serie piu' basse (senza cappello) vi stanno dentro senza ricreare i layer
// copia 1:1 di un bitmap in un canvas WebGL (i pixel viaggiano GPU -> GPU)
function bitmapToGLCanvas(bmp, W, H) {
  const canvas = new OffscreenCanvas(W, H);
  const g = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  const compile = (type, src) => {
    const s = g.createShader(type);
    g.shaderSource(s, src);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s));
    return s;
  };
  const prog = g.createProgram();
  g.attachShader(prog, compile(g.VERTEX_SHADER, `#version 300 es
    in vec2 p;
    void main() { gl_Position = vec4(p, 0.0, 1.0); }`));
  g.attachShader(prog, compile(g.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform sampler2D map;
    out vec4 outColor;
    void main() { outColor = texelFetch(map, ivec2(gl_FragCoord.xy), 0); }`));
  g.linkProgram(prog);
  if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog));
  g.useProgram(prog);
  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(prog, 'p');
  g.enableVertexAttribArray(loc);
  g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  const tex = g.createTexture();
  g.bindTexture(g.TEXTURE_2D, tex);
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, bmp);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
  g.uniform1i(g.getUniformLocation(prog, 'map'), 0);
  g.viewport(0, 0, W, H);
  g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  return canvas;
}

// raggruppa i file scelti in serie, dal nome: <prefisso>_L_fronte.png, <prefisso>_R_retro.jpg, ...
function groupPanoSets(files) {
  const map = new Map();
  for (const f of files) {
    const m = f.name.match(/^(.*?)[_\- ]?([lr])_(fronte|retro)\.(png|jpe?g)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (!map.has(key)) map.set(key, { name: m[1] || '(senza nome)' });
    map.get(key)[m[2].toUpperCase() + m[3][0].toLowerCase()] = f;     // Lf, Lr, Rf, Rr
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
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

// prepara il 360 con le serie scelte (si parte dalla prima)
function start360(files) {
  const all = groupPanoSets(files);
  const sets = all.filter(s => s.Lf && s.Lr && s.Rf && s.Rr);
  if (all.length > sets.length) log((all.length - sets.length) + ' serie incomplete ignorate');
  if (!sets.length) { log('servono i 4 file di una serie: L_fronte, L_retro, R_fronte, R_retro'); return; }
  panoFreeBitmaps();
  if (photoBitmap) { photoBitmap.close(); photoBitmap = undefined; }
  if (photoBitmapR) { photoBitmapR.close(); photoBitmapR = undefined; }
  photoFiles = [];
  photoFisheye = true;          // blocca le levette di spostamento
  pano = { sets, idx: 0, sel: sets[0], step: 0, layers: [], ldim: [], busy: false, bmps: null, w: 0, h: 0, gen: 0, pre: null };
  log('360: ' + sets.length + (sets.length === 1 ? ' serie' : ' serie (B/Y per cambiare)') + ', entra in VR');
}

// passa alla serie successiva (d = 1) o precedente (d = -1), in modo circolare
function changePano(d) {
  const p = pano;
  const idx = (p.idx + d + p.sets.length) % p.sets.length;
  // 1. annulla ogni lavoro in corso (decodifiche e creazioni di layer di quella serie)
  p.gen++;
  p.busy = false;
  if (p.bmps) { p.bmps.forEach(b => b.close()); p.bmps = null; }
  // 2. se la coppia fronte di questa serie era gia' pronta la riusa, altrimenti scarta il precarico
  let pre = null;
  if (p.pre) {
    if (p.pre.idx === idx && p.pre.bmps) pre = p.pre.bmps;
    else { p.pre.dead = true; if (p.pre.bmps) p.pre.bmps.forEach(b => b.close()); }
    p.pre = null;
  }
  // 3. i layer restano dove sono: la vecchia serie resta visibile finche' non viene riscritta
  // 4. riparte dalla nuova serie (ricomincia dalla fronte)
  p.idx = idx; p.sel = p.sets[idx]; p.step = 0; p.w = 0; p.h = 0;
  if (pre) { p.bmps = pre; p.w = pre[0].width; p.h = pre[0].height; }
  log('360 ' + (idx + 1) + '/' + p.sets.length + ': ' + p.sel.name + (pre ? ' (precaricata)' : ''));
}

// decodifica in anticipo la coppia fronte della serie successiva (solo a serie corrente finita)
function panoPreload() {
  if (!PANO_PRELOAD || !pano || pano.sets.length < 2 || pano.pre || pano.busy) return;
  const idx = (pano.idx + 1) % pano.sets.length;
  const set = pano.sets[idx];
  const pre = { idx, bmps: null, dead: false };
  pano.pre = pre;
  (async () => {
    const t0 = performance.now();
    const b = [];
    for (const k of ['Lf', 'Rf']) {
      b.push(await createImageBitmap(set[k], { imageOrientation: 'flipY' }));
      if (pre.dead) { b.forEach(x => x.close()); return; }
    }
    pre.bmps = b;
    log('precaricata ' + set.name + ' ' + Math.round(performance.now() - t0) + ' ms');
  })().catch(e => log('ERRORE precarico: ' + e));
}

// toglie dalla scena e distrugge il layer dello step i (usato solo se la nuova serie ha dimensioni diverse)
function panoDropLayer(i) {
  const l = pano.layers[i];
  if (!l) return;
  pano.layers[i] = undefined;
  const session = renderer.xr.getSession();
  if (session) session.updateRenderState({ layers: pano.layers.filter(Boolean) });
  try { l.destroy(); } catch (e) { }
}

// crea il layer della metà corrente (step 0 = fronte, 1 = retro), con le dimensioni dei file
async function buildPanoLayer() {
  const p = pano, gen = p.gen, step = p.step;
  const session = renderer.xr.getSession();
  const glBinding = renderer.xr.getBinding();
  const refSpace = await session.requestReferenceSpace('local-floor');
  if (gen !== p.gen) return;                  // nel frattempo e' stata cambiata serie
  const deg = Math.PI / 180;
  const ha = p.w / PANO_PPD;                  // ampiezza orizzontale (gradi), compresa la sovrapposizione
  const lh = Math.max(p.h, LAYER_H_MIN);               // altezza del layer (righe)
  const eMax = PANO_E_MIN + lh / PANO_PPD;             // 77 con 5880 righe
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

// un passo per frame: decodifica la coppia -> crea il layer -> scrive i due occhi nello stesso frame
function pano360Step(frame) {
  if (!pano || !renderer.xr.isPresenting) return;
  if (pano.step >= PANO_ORIENT.length) { panoPreload(); return; }     // serie finita: prepara la prossima
  if (pano.busy) return;

  if (!pano.bmps) {
    const p = pano, gen = p.gen, sel = p.sel;
    p.busy = true;
    const n = p.step === 0 ? ['Lf', 'Rf'] : ['Lr', 'Rr'];
    (async () => {
      const t0 = performance.now();
      const b = [];
      for (const k of n) b.push(await createImageBitmap(sel[k], { imageOrientation: 'flipY' }));
      if (gen !== p.gen) { b.forEach(x => x.close()); return; }       // nel frattempo e' stata cambiata serie
      if (b[0].width !== b[1].width || b[0].height !== b[1].height) throw new Error('i due occhi hanno dimensioni diverse');
      if (b[0].width > 8192 || b[0].height > 8192) throw new Error('file troppo grande per un layer (max 8192 px)');
      p.w = b[0].width; p.h = b[0].height;
      p.bmps = b;
      log('decodifica ' + Math.round(performance.now() - t0) + ' ms');
    })().catch(e => log('ERRORE decodifica: ' + e)).finally(() => { if (gen === p.gen) p.busy = false; });
    return;
  }

  // layer esistente ma di dimensioni diverse da quelle della serie: lo ricrea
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

    const DIRETTO = true;     // true = bitmap direttamente nel layer; false = vecchia strada via canvas GL
    ['left', 'right'].forEach((eye, i) => {
      const t2 = performance.now();
      const sub = binding.getSubImage(layer, frame, eye);
      const v = sub.viewport;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, sub.colorTexture);
      if (DIRETTO) {
        // il bitmap e' gia' capovolto alla decodifica (flipY), quindi nessun capovolgimento qui
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y, sub.imageIndex || 0, pano.w, pano.h, 1, gl.RGBA, gl.UNSIGNED_BYTE, pano.bmps[i]);
      } else {
        const c = bitmapToGLCanvas(pano.bmps[i], pano.w, pano.h);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y, sub.imageIndex || 0, pano.w, pano.h, 1, gl.RGBA, gl.UNSIGNED_BYTE, c);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        const loseExt = c.getContext('webgl2').getExtension('WEBGL_lose_context');
        if (loseExt) loseExt.loseContext();
        c.width = 1; c.height = 1;
      }
      const lh = pano.ldim[pano.step].h;
      if (pano.h < lh) {      // serie senza cappello: le righe in alto del layer vanno a zero (nero)
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y + pano.h, sub.imageIndex || 0, pano.w, lh - pano.h, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pano.w * (lh - pano.h) * 4));
      }
      pano.bmps[i].close();
      log('360 ' + (pano.step ? 'retro ' : 'fronte ') + eye + ' GL ' + gl.getError() + ' ' + Math.round(performance.now() - t2) + ' ms');
    });
    log('scrittura ' + Math.round(performance.now() - t1) + ' ms');
  } catch (e) { log('ERRORE disegno 360: ' + e); }
  pano.bmps = null;
  pano.step++;
}





// ============================================================
// 10. LAYER EQUIRETTANGOLARE PER LE FOTO FISHEYE
// Una cupola di 190 x 106 gradi attorno a te, disegnata dal compositor.
// ============================================================
let eqKey = null;     // configurazione del layer equirettangolare esistente (per riusarlo)
async function buildEquirectLayer() {
  const key = photoStereo ? 'stereo' : 'mono';
  if (photoLayer && eqKey === key) { photoDrawn = false; return; }    // TEST: riusa il layer, riscrive solo i pixel
  const session = renderer.xr.getSession();
  const glBinding = renderer.xr.getBinding();
  const refSpace = await session.requestReferenceSpace('local-floor');
  const old = photoLayer;
  if (old) { old.destroy(); photoLayer = undefined; }
  const deg = Math.PI / 180;
  photoLayer = glBinding.createEquirectLayer({
    space: refSpace,
    viewPixelWidth: EQ_W, viewPixelHeight: EQ_H,
    isStatic: false, layout: photoStereo ? 'stereo' : 'mono',
    textureType: photoStereo ? 'texture-array' : 'texture',
    radius: 0,
    centralHorizontalAngle: 190 * deg,
    upperVerticalAngle: 53 * deg,
    lowerVerticalAngle: -53 * deg,
    transform: new XRRigidTransform({ x: 0, y: 1.6, z: 0 })
  });
  eqKey = key;
  const others = Array.from(session.renderState.layers).filter(l => l !== old);
  session.updateRenderState({ layers: [photoLayer, ...others] });
  photoDrawn = false;
}

// ============================================================
// 11. CONVERSIONE FISHEYE -> EQUIRETTANGOLARE
// Usa un canvas nascosto con un suo contesto WebGL: per ogni pixel
// dell'immagine di uscita calcola la direzione (azimut, elevazione),
// la trasforma nel punto del fisheye (proiezione equidistante,
// 190 gradi sulla diagonale) e legge quel pixel.
// Il canvas, gli shader e il buffer vengono creati UNA VOLTA e riusati
// per tutte le foto: creare e buttare un canvas da 8192x4570 a ogni
// foto accumulava memoria della GPU. Per ogni foto si crea e si cancella
// solo la texture sorgente.
// ============================================================
let feCtx = null;     // { W, H, canvas, g, prog, buf }

function makeFisheyeConverter(W, H) {
  const canvas = new OffscreenCanvas(W, H);
  const g = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  const ctx = { W, H, canvas, g, prog: null };
  canvas.addEventListener('webglcontextlost', () => { log('CONTESTO CONVERSIONE PERSO'); if (feCtx === ctx) feCtx = null; });
  // --- compilazione degli shader ---
  const compile = (type, src) => {
    const s = g.createShader(type);
    g.shaderSource(s, src);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s));
    return s;
  };
  const prog = g.createProgram();
  g.attachShader(prog, compile(g.VERTEX_SHADER, `#version 300 es
    in vec2 p;
    out vec2 uv;
    void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`));
  g.attachShader(prog, compile(g.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
        precision highp int;
    vec4 catmull(float t) {
      float t2 = t * t, t3 = t2 * t;
      return vec4(
        -0.5 * t3 + t2 - 0.5 * t,
         1.5 * t3 - 2.5 * t2 + 1.0,
        -1.5 * t3 + 2.0 * t2 + 0.5 * t,
         0.5 * t3 - 0.5 * t2);
    }
    vec3 sampleBicubic(sampler2D tex, vec2 uv) {
      ivec2 size = textureSize(tex, 0);
      vec2 px = uv * vec2(size) - 0.5;
      vec2 f = fract(px);
      ivec2 i = ivec2(floor(px));
      vec4 wx = catmull(f.x);
      vec4 wy = catmull(f.y);
      vec3 c = vec3(0.0);
      for (int y = 0; y < 4; y++) {
      for (int x = 0; x < 4; x++) {
      ivec2 p = clamp(i + ivec2(x - 1, y - 1), ivec2(0), size - 1);
          c += texelFetch(tex, p, 0).rgb * wx[x] * wy[y];
        }
      }
      return c;
    }
    uniform sampler2D map;
    uniform float thetaMax, aspect, azSpan, elUp, elLow, kProj;
    in vec2 uv;
    out vec4 outColor;
    void main() {
      float a = (uv.x - 0.5) * azSpan;
      float e = mix(elLow, elUp, uv.y);
      vec3 d = vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
      float theta = acos(clamp(-d.z, -1.0, 1.0));
      float l = length(d.xy);
      vec2 dir = l > 1e-6 ? d.xy / l : vec2(0.0);
      float halfDiag = 0.5 * sqrt(aspect * aspect + 1.0);
      float rn = (theta + kProj * theta * theta * theta) / (thetaMax + kProj * thetaMax * thetaMax * thetaMax);
      vec2 q = dir * rn * halfDiag;
      vec2 s = vec2(0.5 + q.x / aspect, 0.5 + q.y);
      if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
      outColor = vec4(clamp(sampleBicubic(map, s), 0.0, 1.0), 1.0);
    }`));
  g.linkProgram(prog);
  if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog));
  g.useProgram(prog);
  ctx.prog = prog;

  // --- un rettangolo che copre tutto il canvas ---
  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(prog, 'p');
  g.enableVertexAttribArray(loc);
  g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  g.viewport(0, 0, W, H);
  return ctx;
}

function fisheyeToEquirect(bmp, W, H, azSpan, elUp, elLow) {
  if (!feCtx || feCtx.W !== W || feCtx.H !== H || feCtx.g.isContextLost()) feCtx = makeFisheyeConverter(W, H);
  const { g, prog, canvas } = feCtx;
  g.useProgram(prog);

  // --- la foto fisheye come texture (solo per questa conversione) ---
  const tex = g.createTexture();
  g.activeTexture(g.TEXTURE0);
  g.bindTexture(g.TEXTURE_2D, tex);
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, bmp);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);

  // --- parametri dello shader e disegno ---
  g.uniform1i(g.getUniformLocation(prog, 'map'), 0);
  g.uniform1f(g.getUniformLocation(prog, 'thetaMax'), thetaMaxDeg * Math.PI / 180);   // metà dell'angolo diagonale della lente
  g.uniform1f(g.getUniformLocation(prog, 'aspect'), bmp.width / bmp.height);
  g.uniform1f(g.getUniformLocation(prog, 'azSpan'), azSpan);
  g.uniform1f(g.getUniformLocation(prog, 'elUp'), elUp);
  g.uniform1f(g.getUniformLocation(prog, 'elLow'), elLow);
  g.uniform1f(g.getUniformLocation(prog, 'kProj'), kProj);
  g.viewport(0, 0, W, H);
  g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  g.deleteTexture(tex);           // libera subito la texture della foto sorgente
  return canvas;                  // il canvas resta vivo e viene riusato: NON perdere il contesto
}



// ============================================================
// 12. CICLO PRINCIPALE (si ripete a ogni frame, circa 90 volte al secondo)
// ============================================================
function animate(time, frame) {
  // --- 12a. quando c'è una foto nuova, costruisce il layer adatto ---
  if (renderer.xr.isPresenting && photoBitmap && photoBitmap !== builtFor && !building) {
    building = true;
    builtFor = photoBitmap;
    (photoFisheye ? buildEquirectLayer() : buildLayer())
      .catch(e => log('ERRORE layer: ' + e))
      .finally(() => { building = false; });
  }



  // --- 12b. copia i pixel nel layer (una volta sola per ogni foto) ---
  if (photoLayer && photoBitmap && frame && !photoDrawn) {
    photoDrawn = true;
    try {
      const gl = renderer.getContext();
      const binding = renderer.xr.getBinding();
      const deg = Math.PI / 180;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

      if (photoFisheye && photoStereo) {
        // due occhi: ognuno convertito da fisheye e scritto nel suo strato del layer
        for (const [eye, bmp] of [['left', photoBitmap], ['right', photoBitmapR]]) {
          const sub = binding.getSubImage(photoLayer, frame, eye);

          const v = sub.viewport;
          const c = PROVA_SENZA_CONVERSIONE ? bmp : fisheyeToEquirect(bmp, EQ_W, EQ_H, 190 * deg, 53 * deg, -53 * deg);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, sub.colorTexture);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y, sub.imageIndex || 0, PROVA_SENZA_CONVERSIONE ? bmp.width : EQ_W, PROVA_SENZA_CONVERSIONE ? bmp.height : EQ_H, 1, gl.RGBA, gl.UNSIGNED_BYTE, c);

          log(eye + ' idx ' + sub.imageIndex + ' GL ' + gl.getError());
        }
      } else if (photoStereo) {
        // foto stereo normale (9 mm): le due metà vanno dirette nello strato di ogni occhio
        for (const [eye, bmp] of [['left', photoBitmap], ['right', photoBitmapR]]) {
          const sub = binding.getSubImage(photoLayer, frame, eye);
          const v = sub.viewport;
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, sub.colorTexture);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y, sub.imageIndex || 0, bmp.width, bmp.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
          log(eye + ' idx ' + sub.imageIndex + ' GL ' + gl.getError());
        }
      } else {
        const sub = binding.getSubImage(photoLayer, frame);
        gl.bindTexture(gl.TEXTURE_2D, sub.colorTexture);
        if (photoFisheye) {
          const c = fisheyeToEquirect(photoBitmap, EQ_W, EQ_H, 190 * deg, 53 * deg, -53 * deg);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, EQ_W, EQ_H, gl.RGBA, gl.UNSIGNED_BYTE, c);

        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, photoBitmap);
        }
      }
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      log('foto disegnata');

    } catch (e) { log('ERRORE disegno: ' + e); }
  }

  // --- 12f. panorama 360 stereo ---
  pano360Step(frame);

  // --- 12c. controlli dei controller ---
  const xrSession = renderer.xr.getSession();
  if (xrSession) {
    for (const src of xrSession.inputSources) {
      // controller destro (non per le fisheye: la cupola non si sposta)
      if (src.handedness === 'right' && src.gamepad && !photoFisheye) {
        if (photoStereo) {
          // foto stereo normale: X/A scrive la posizione della testa e la distanza dal piano
          const bp = src.gamepad.buttons[4];
          const d4 = !!(bp && bp.pressed);
          if (d4 && !prevPressed.pos) {
            const h = camera.position;
            log('testa x ' + h.x.toFixed(2) + ' y ' + h.y.toFixed(2) + ' z ' + h.z.toFixed(2) + ' - distanza dal piano ' + (h.z - photoPos.z).toFixed(2) + ' m');
          }
          prevPressed.pos = d4;
        } else {
          // foto normale: levetta su/giù = avvicina/allontana; tasto 4 (X/A) = ricentra
          const dz = src.gamepad.axes[3];
          if (Math.abs(dz) > 0.15) photoPos.z -= dz * 0.03;
          if (src.gamepad.buttons[4] && src.gamepad.buttons[4].pressed) {
            photoPos.x = 0;
            photoPos.y = 1.6;
            photoPos.z = -6;
          }
        }
      }

      // controller sinistro (non per le fisheye)
      if (src.handedness === 'left' && src.gamepad && !photoFisheye) {
        const dy = src.gamepad.axes[3];
        if (Math.abs(dy) > 0.15) photoPos.y += dy * 0.03;
        if (!photoStereo) {
          const dx = src.gamepad.axes[2];
          if (Math.abs(dx) > 0.15) photoPos.x -= dx * 0.03;
        }
      }

      // tasto 5 (B a destra, Y a sinistra): foto successiva / precedente
      if (src.gamepad) {
        const b = src.gamepad.buttons[5];
        const down = !!(b && b.pressed);
        if (down && !prevPressed[src.handedness]) changePhoto(src.handedness === 'right' ? 1 : -1);
        prevPressed[src.handedness] = down;
        const st = src.gamepad.buttons[3];
        const stDown = !!(st && st.pressed);
        if (stDown && !prevStick[src.handedness] && src.handedness === 'right') xrSession.end();
        prevStick[src.handedness] = stDown;
      }
    }
  }


  // --- 12d. applica la posizione corrente al layer ---
  if (photoLayer) {
    photoLayer.transform = new XRRigidTransform(photoPos);
  }


  // --- 12e. disegna la scena di three.js (quasi vuota) ---
  renderer.render(scene, camera);
}



// ============================================================
// 13. AVVIO DEL CICLO
// ============================================================
renderer.xr.addEventListener('sessionend', () => {
  eqKey = null;
  photoLayer = undefined;
  builtFor = null;
  photoDrawn = false;
  if (pano) { pano.gen++; pano.layers = []; pano.ldim = []; pano.step = 0; panoFreeBitmaps(); pano.busy = false; }
});
renderer.setAnimationLoop(animate);