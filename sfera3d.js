// ============================================================
// SFERA 3D - pagina autonoma (sfera3d.html + sfera3d.js)
// Una sfera con i vertici spostati alla distanza misurata (mappa di profondita' da profondita.py) e l'immagine dell'occhio
// sinistro come texture. In VR la geometria e' vera: lo stereo nasce dalla posizione reale degli occhi e muovendo la testa
// di qualche centimetro si ha parallasse.
//
// Cartella dei dati (da profondita.py): colore.jpg, prof_alto.png, prof_basso.png
//   sfera3d.html                       -> cartella predefinita DEFAULT_FOLDER
//   sfera3d.html?f=sfera3d/02/         -> un'altra cartella
// Altri parametri (tutti facoltativi): rot=GRADI (ruota la sfera attorno alla verticale), grid=COLONNE (default 1200),
//   flat (sfera semplice, solo colore: serve a controllare la mappatura), emax=77 (elevazione della riga alta del colore: 77 per 5880 righe, 70 per 5600), ipd=6.8, fs=1.2 (risoluzione del visore), debug
// ============================================================
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';

// ---------- IMPOSTAZIONI ----------
const DEFAULT_FOLDER = 'sfera3d/01/';
const Q = new URLSearchParams(location.search);
const FOLDER = (Q.get('f') || DEFAULT_FOLDER).replace(/\/?$/, '/');
const PPD = 40;                                           // pixel per grado del colore
const E_MAX = Number(Q.get('emax') || 77);                // elevazione della prima riga del colore (gradi)
const E_MIN = -70;                                        // elevazione dell'ultima riga del colore
const IPD_CM = Number(Q.get('ipd') || 6.8);               // lo stesso usato nello stitch e in profondita.py
const GRID_AZ = Math.max(120, Math.round(Number(Q.get('grid') || 1200) / 2) * 2);   // colonne di vertici su tutta la sfera
const GRID_EL = Math.round(GRID_AZ * (E_MAX - E_MIN) / 360);                        // righe di vertici (stessa densita' angolare)
const ROT_DEG = Number(Q.get('rot') || 0);
const FB_SCALE = Number(Q.get('fs') || 1.2);
const TILE_MARGIN = 8;                                    // pixel di sovrapposizione tra le due texture (nasconde la giunzione)
const COL_W = 360 * PPD, COL_H = Math.round((E_MAX - E_MIN) * PPD);

const FLAT = Q.has('flat');                               // sfera semplice con il solo colore (nessuna profondita', raggio 10 m)
const DEBUG = Q.has('debug');
let logBox = null;
if (DEBUG) {
  logBox = document.createElement('pre');
  logBox.style.cssText = 'position:fixed;bottom:0;left:0;color:#0f0;font-size:14px;z-index:10;margin:0';
  document.body.appendChild(logBox);
}
function log(msg) {
  console.log(msg);
  if (logBox) logBox.textContent = ((logBox.textContent + msg + '\n').split('\n')).slice(-14).join('\n');
}
log('sfera3d.js caricato - versione 2' + (FLAT ? ' (flat)' : ''));
const statusEl = document.getElementById('status');


// ---- GEOMETRY BEGIN ----
// Profondita' campionata in (x, y) pixel, bilineare, con avvolgimento in orizzontale
function sampleDepth(dep, dw, dh, x, y) {
  const fx = x - 0.5, fy = y - 0.5;
  let x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  let x1 = x0 + 1, y1 = y0 + 1;
  x0 = ((x0 % dw) + dw) % dw; x1 = ((x1 % dw) + dw) % dw;
  y0 = Math.min(dh - 1, Math.max(0, y0)); y1 = Math.min(dh - 1, Math.max(0, y1));
  const a = dep[y0 * dw + x0], b = dep[y0 * dw + x1], c = dep[y1 * dw + x0], d = dep[y1 * dw + x1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

// Una meta' della sfera (azimut az0..az1, gradi). Geometria ODS dell'occhio sinistro:
// il raggio del pixel (azimut phi, elevazione e) parte da O = (-r cos phi, 0, -r sin phi), tangente al cerchio di raggio r = IPD/2,
// e la distanza orizzontale dal centro e' rho = D cos e (D = profondita' dal file). Lungo il raggio si percorre t = sqrt(rho^2 - r^2).
// Convenzioni di three.js: azimut 0 verso -Z, azimut positivo verso +X, y verso l'alto.
function buildHalf(o) {
  const { dep, dw, dh, az0, az1, nAz, nEl, eMax, eMin, ipdCm, ppd, colH, tileC0, tileW } = o;
  const DEG = Math.PI / 180, r = ipdCm / 200;
  const nV = (nAz + 1) * (nEl + 1);
  const pos = new Float32Array(nV * 3), uv = new Float32Array(nV * 2);
  const dxCell = (az1 - az0) / nAz / 360 * dw, dyCell = dh / nEl;
  let k = 0;
  for (let j = 0; j <= nEl; j++) {
    const e = eMax - (eMax - eMin) * j / nEl;
    const ce = Math.cos(e * DEG), te = Math.tan(e * DEG);
    const y0 = (eMax - e) / (eMax - eMin) * dh;
    for (let i = 0; i <= nAz; i++, k++) {
      const phi = az0 + (az1 - az0) * i / nAz;
      const x0 = (phi + 180) / 360 * dw;
      let s = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += sampleDepth(dep, dw, dh, x0 + a * dxCell / 3, y0 + b * dyCell / 3);
      const D = s / 9 / 1000;                                 // metri
      const rho = Math.max(D * ce, r * 1.001, 1e-6);
      const t = Math.sqrt(rho * rho - r * r);
      const sp = Math.sin(phi * DEG), cp = Math.cos(phi * DEG);
      pos[3 * k] = -r * cp + t * sp;
      pos[3 * k + 1] = t * te;
      pos[3 * k + 2] = -r * sp - t * cp;
      uv[2 * k] = ((phi + 180) * ppd - tileC0) / tileW;
      uv[2 * k + 1] = 1 - (eMax - e) * ppd / colH;            // bitmap capovolto alla decodifica: v = 0 in basso
    }
  }
  const idx = new Uint32Array(nAz * nEl * 6);
  let n = 0;
  for (let j = 0; j < nEl; j++) for (let i = 0; i < nAz; i++) {
    const a = j * (nAz + 1) + i, b = a + 1, c = a + nAz + 1, d = c + 1;
    idx[n++] = a; idx[n++] = c; idx[n++] = b;
    idx[n++] = b; idx[n++] = c; idx[n++] = d;
  }
  return { pos, uv, idx };
}
// ---- GEOMETRY END ----


// ---- DOWNLOAD BEGIN ----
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
  return new Blob(parts);
}
// ---- DOWNLOAD END ----

function showProgress(p) {
  const pct = p.total ? Math.min(99, Math.floor(100 * p.loaded / p.total)) : null;
  statusEl.textContent = 'Downloading… ' + (pct !== null ? pct + '%' : Math.round(p.loaded / 1048576) + ' MB');
}

// PNG in grigio 8 bit -> dati RGBA, senza conversioni di colore
async function readGray(blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const w = bmp.width, h = bmp.height;
  bmp.close();
  return { w, h, d: g.getImageData(0, 0, w, h).data };
}


// ============================================================
// SCENA E RENDERER (spazio 'local': l'origine e' dove si trova la testa all'ingresso in VR)
// ============================================================
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 200);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(16, 16);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local');
renderer.xr.setFramebufferScaleFactor(FB_SCALE);
renderer.xr.setFoveation(0);
renderer.domElement.addEventListener('webglcontextlost', () => log('CONTESTO WEBGL PERSO'));
scene.background = new THREE.Color(0x000000);

const prevStick = {};
renderer.setAnimationLoop(() => {
  const session = renderer.xr.getSession();
  if (session) {
    for (const src of session.inputSources) {
      const gp = src.gamepad;
      if (!gp || src.handedness !== 'right') continue;
      const b = gp.buttons[3];                               // click della levetta destra = esce dalla VR
      const down = !!(b && b.pressed);
      if (down && !prevStick.r) session.end();
      prevStick.r = down;
    }
  }
  renderer.render(scene, camera);
});


// ============================================================
// CARICAMENTO: scarica i tre file, costruisce le due meta' della sfera, poi compare "Enter VR"
// ============================================================
async function start() {
  const prog = { loaded: 0, total: 0, onChange: showProgress };
  const names = FLAT ? ['colore.jpg'] : ['colore.jpg', 'prof_alto.png', 'prof_basso.png'];
  const [bColor, bHi, bLo] = await Promise.all(names.map(n => fetchBlob(FOLDER + n, prog)));
  statusEl.textContent = 'Preparing…';
  log('scaricati: colore ' + (bColor.size / 1e6).toFixed(1) + ' MB');

  // --- profondita': mm = alto * 256 + basso ---
  let dw = 16, dh = 8, dep = new Float32Array(dw * dh).fill(10000);       // flat: sfera di raggio 10 m
  if (!FLAT) {
    const [hi, lo] = await Promise.all([readGray(bHi), readGray(bLo)]);
    if (hi.w !== lo.w || hi.h !== lo.h) throw new Error('i due file di profondita\' hanno dimensioni diverse');
    dw = hi.w; dh = hi.h;
    dep = new Float32Array(dw * dh);
    for (let n = 0; n < dep.length; n++) dep[n] = hi.d[4 * n] * 256 + lo.d[4 * n];
  }
  log('profondita ' + dw + 'x' + dh);

  // --- colore: due texture con un margine di sovrapposizione (limite di dimensione delle texture) ---
  const tileW = COL_W / 2 + TILE_MARGIN;
  const tiles = [
    { c0: 0, az0: -180, az1: 0 },
    { c0: COL_W - tileW, az0: 0, az1: 180 }
  ];
  const group = new THREE.Group();
  group.rotation.y = -ROT_DEG * Math.PI / 180;
  for (const T of tiles) {
    const bmp = await createImageBitmap(bColor, T.c0, 0, tileW, COL_H, { imageOrientation: 'flipY' });
    const tex = new THREE.Texture(bmp);
    tex.flipY = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    tex.onUpdate = () => { try { bmp.close(); } catch (e) { } };      // dopo il caricamento sulla GPU libera la memoria
    tex.needsUpdate = true;

    const g = buildHalf({ dep, dw, dh, az0: T.az0, az1: T.az1, nAz: GRID_AZ / 2, nEl: GRID_EL, eMax: E_MAX, eMin: E_MIN,
                          ipdCm: FLAT ? 0 : IPD_CM, ppd: PPD, colH: COL_H, tileC0: T.c0, tileW });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
    geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  scene.add(group);
  log('mesh: ' + GRID_AZ + ' x ' + GRID_EL + ' vertici (' + (GRID_AZ * GRID_EL * 2) + ' triangoli)');

  // un primo disegno carica subito le texture sulla GPU: all'ingresso in VR la scena e' gia' pronta
  renderer.render(scene, camera);
  statusEl.textContent = 'Ready. Press “Enter VR”.';
  document.body.appendChild(VRButton.createButton(renderer, { optionalFeatures: ['local-floor'] }));
}

start().catch(e => {
  statusEl.textContent = 'Failed (' + e.message + '). Please reload the page.';
  statusEl.className = 'err';
  log('ERRORE: ' + e);
});
