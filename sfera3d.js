// ============================================================
// SFERA 3D - pagina autonoma (sfera3d.html + sfera3d.js)
// Una sfera con i vertici spostati alla distanza misurata (mappa di profondita' da profondita.py) e l'immagine dell'occhio
// sinistro come texture. In VR la geometria e' vera: lo stereo nasce dalla posizione reale degli occhi e muovendo la testa
// di qualche centimetro si ha parallasse.
//
// Cartella dei dati (da profondita.py): colore_sx.jpg, colore_dx.jpg, prof_alto.png, prof_basso.png
//   sfera3d.html                       -> cartella predefinita DEFAULT_FOLDER
//   sfera3d.html?f=sfera3d/02/         -> un'altra cartella
// Altri parametri (tutti facoltativi): rot=GRADI (ruota la sfera attorno alla verticale), grid=COLONNE (default 1200),
//   tune (pannello in VR per regolare la mappatura con le levette), flat (sfera semplice, solo colore: serve a controllare la mappatura), emax=77 (elevazione della riga alta del colore), ipd=6.8, nocenter (non centra la sfera sulla testa), fs=2 (risoluzione del visore), bias=-3 (nitidezza texture: negativo = piu' nitida), debug
// ============================================================
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';

// ---------- IMPOSTAZIONI ----------
const DEFAULT_FOLDER = 'sfera3d/01/';
const Q = new URLSearchParams(location.search);
const FOLDER = (Q.get('f') || DEFAULT_FOLDER).replace(/\/?$/, '/');
const VERSION = '10';
const TUNE = new URLSearchParams(location.search).has('tune');   // pannello in VR per regolare la mappatura
const E_MAX = Number(Q.get('emax') || 77);                // elevazione della prima riga del colore (gradi)
const IPD_CM = Number(Q.get('ipd') || 6.8);               // lo stesso usato nello stitch e in profondita.py
const GRID_AZ = Math.max(120, Math.round(Number(Q.get('grid') || (TUNE ? 360 : 1200)) / 2) * 2);   // colonne di vertici su tutta la sfera
const ROT_DEG = Number(Q.get('rot') || 0);
const FB_SCALE = Number(Q.get('fs') || 2.0);
const TILE_MARGIN = 8;                                    // pixel di sovrapposizione tra le due texture (nasconde la giunzione)

const TEST = Q.has('test');                               // al posto del colore una griglia numerata (azimut / elevazione)
const FLAT = Q.has('flat') || TEST;                               // sfera semplice con il solo colore (nessuna profondita', raggio 10 m)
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
log('sfera3d.js caricato - versione ' + VERSION + (FLAT ? ' (flat)' : ''));
document.getElementById('ver').textContent = 'Version ' + VERSION + (FLAT ? ' (flat)' : '');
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
  const adj = o.adj || { az: 360, vspan: eMax - eMin, elShift: 0 };
  const azK = adj.az / 360, vK = adj.vspan / (eMax - eMin), eC = (eMax + eMin) / 2;
  const DEG = Math.PI / 180, r = ipdCm / 200;
  const nV = (nAz + 1) * (nEl + 1);
  const pos = new Float32Array(nV * 3), uv = new Float32Array(nV * 2);
  const dxCell = (az1 - az0) / nAz / 360 * dw, dyCell = dh / nEl;
  let k = 0;
  for (let j = 0; j <= nEl; j++) {
    const e = eMax - (eMax - eMin) * j / nEl;                 // elevazione del pixel nell'immagine
    const eg = Math.max(-89.5, Math.min(89.5, eC + (e - eC) * vK + adj.elShift));   // elevazione a cui viene messo sulla sfera
    const ce = Math.cos(eg * DEG), te = Math.tan(eg * DEG);
    const y0 = (eMax - e) / (eMax - eMin) * dh;
    for (let i = 0; i <= nAz; i++, k++) {
      const phi = az0 + (az1 - az0) * i / nAz;
      const x0 = (phi + 180) / 360 * dw;
      let s = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s += sampleDepth(dep, dw, dh, x0 + a * dxCell / 3, y0 + b * dyCell / 3);
      const D = s / 9 / 1000;                                 // metri
      const rho = Math.max(D * ce, r * 1.001, 1e-6);
      const t = Math.sqrt(rho * rho - r * r);
      const sp = Math.sin(phi * azK * DEG), cp = Math.cos(phi * azK * DEG);
      pos[3 * k] = -r * cp + t * sp;
      pos[3 * k + 1] = t * te;
      pos[3 * k + 2] = -r * sp - t * cp;
      uv[2 * k] = ((phi + 180) * ppd - tileC0) / tileW;
      uv[2 * k + 1] = 1 - (eMax - e) * ppd / colH;            // v = 1 in alto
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


// Dimensioni del JPEG dall'intestazione (senza decodificarlo)
async function jpegSize(blob) {
  const u = new Uint8Array(await blob.slice(0, 1 << 20).arrayBuffer());
  let p = 2;
  while (p + 9 < u.length) {
    if (u[p] !== 0xFF) { p++; continue; }
    const m = u[p + 1];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: (u[p + 5] << 8) | u[p + 6], w: (u[p + 7] << 8) | u[p + 8] };
    p += 2 + ((u[p + 2] << 8) | u[p + 3]);
  }
  throw new Error('intestazione JPEG non riconosciuta');
}

// Griglia di prova 14400 x 5880: linee ogni 10 gradi, numeri ogni 30; colore = azimut; azimut 0 al centro dell'immagine
async function testImage() {
  const W = 14400, H = 5880, P = 40, EM = E_MAX;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d');
  for (let a = -180; a < 180; a += 10) {
    g.fillStyle = 'hsl(' + ((a + 180) / 360 * 300) + ',55%,' + (Math.round((a + 180) / 10) % 2 ? 30 : 38) + '%)';
    g.fillRect((a + 180) * P, 0, 10 * P, H);
  }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 150px sans-serif';
  for (let e = Math.floor(EM / 10) * 10; e >= EM - H / P; e -= 10) {
    const y = (EM - e) * P;
    g.fillStyle = e === 0 ? '#fff' : '#000'; g.fillRect(0, y - (e === 0 ? 8 : 3), W, e === 0 ? 16 : 6);
  }
  for (let a = -180; a < 180; a += 10) {
    g.fillStyle = '#000'; g.fillRect((a + 180) * P - 3, 0, 6, H);
  }
  g.fillStyle = '#fff';
  for (let a = -180; a < 180; a += 30) for (let e = 60; e >= -60; e -= 30) {
    g.fillText(a + ' / ' + e, (a + 180) * P + 5 * P, (EM - e) * P - 90);
  }
  g.font = 'bold 260px sans-serif';
  g.fillText('TOP', 7200, 250); g.fillText('BOTTOM', 3600, H - 200); g.fillText('BOTTOM', 10800, H - 200);
  const tw = W / 2 + TILE_MARGIN;                       // due pezzi, come i file di profondita.py
  return Promise.all([0, W - tw].map(x => {
    const t = new OffscreenCanvas(tw, H);
    t.getContext('2d').drawImage(c, -x, 0);
    return t.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  }));
}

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

const group = new THREE.Group();
scene.add(group);
let centerFrames = 0;                                        // dopo l'ingresso in VR la sfera viene centrata sulla testa
renderer.xr.addEventListener('sessionstart', () => { centerFrames = 3; center.set(0, 0, 0); move.set(0, 0, 0); hudPlaced = false; applyRigid(); });
renderer.xr.addEventListener('sessionend', () => {      // i valori regolati restano scritti sulla pagina
  if (TUNE) statusEl.textContent = 'az ' + adj.az.toFixed(1) + ' | vspan ' + adj.vspan.toFixed(1) + ' | elShift ' + adj.elShift.toFixed(2) + ' | h ' + adj.h.toFixed(2) + ' | rot ' + adj.rot.toFixed(1) + ' | bias ' + adj.bias.toFixed(2);
});
const prevStick = {};

// ---------- NITIDEZZA DELLA TEXTURE: spostamento del livello di mipmap (negativo = piu' nitida) ----------
const BIAS = { value: Number(Q.get('bias') || -3) };
function sharpMaterial(tex) {
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uBias = BIAS;
    sh.fragmentShader = 'uniform float uBias;\n' + sh.fragmentShader.replace('#include <map_fragment>',
      'diffuseColor *= texture2D( map, vMapUv, uBias );');
  };
  return mat;
}

// ---------- REGOLAZIONE DAL VISORE (?tune) ----------
const meshes = [];                                           // { geo, opts } per ricostruire i vertici
const PARAMS = [
  { k: 'az',      name: 'Copertura azimut (gradi)',   def: 360, step: 0.5,  rate: 20,  min: 270, max: 450 },
  { k: 'vspan',   name: 'Apertura verticale (gradi)', def: 147, step: 0.5,  rate: 15,  min: 90,  max: 179 },
  { k: 'elShift', name: 'Spostamento verticale (gradi)', def: 0, step: 0.25, rate: 8,  min: -45, max: 45 },
  { k: 'h',       name: 'Altezza del centro (m)',     def: 0,   step: 0.05, rate: 1,   min: -3,  max: 3 },
  { k: 'rot',     name: 'Rotazione (gradi)',          def: ROT_DEG, step: 0.5, rate: 40, min: -360, max: 360 },
  { k: 'bias',    name: 'Nitidezza (negativo = di piu)', def: BIAS.value, step: 0.1, rate: 1, min: -3, max: 1 }
];
const adj = {};
for (const p of PARAMS) adj[p.k] = p.def;
const center = new THREE.Vector3();                          // posizione della testa all'ingresso
let sel = 0, hudOn = TUNE, dirty = false, lastBuild = 0, lastHud = 0, lastT = 0, stickLatch = false, hudPlaced = false;

// ---------- SPOSTAMENTO (levetta destra; con il grilletto destro premuto: su / giu) ----------
const move = new THREE.Vector3();                            // dove ci si trova rispetto al punto di ripresa
const MOVE_SPEED = 1.5, MOVE_MAX = 10;                       // m/s a levetta tutta spinta; distanza massima (m)
let moveT = 0, aLatch = false;
function moveFrame(session, t) {
  const dt = Math.min(0.05, (t - moveT) / 1000); moveT = t;
  for (const src of session.inputSources) {
    const gp = src.gamepad;
    if (!gp || src.handedness !== 'right') continue;
    const dz = v => Math.abs(v) < 0.15 ? 0 : Math.sign(v) * (Math.abs(v) - 0.15) / 0.85;      // zona morta
    const x = dz(gp.axes[2] || 0), y = dz(gp.axes[3] || 0);
    const trigger = !!(gp.buttons[0] && gp.buttons[0].value > 0.5);
    if (trigger) {
      move.y -= y * MOVE_SPEED * dt;                          // levetta avanti = su
    } else {
      const m = renderer.xr.getCamera().matrixWorld.elements;
      let fx = -m[8], fz = -m[10];                           // direzione dello sguardo, proiettata in orizzontale
      const n = Math.hypot(fx, fz) || 1; fx /= n; fz /= n;
      move.x += (-y * fx - x * fz) * MOVE_SPEED * dt;
      move.z += (-y * fz + x * fx) * MOVE_SPEED * dt;
    }
    const a = !!(gp.buttons[4] && gp.buttons[4].pressed);    // A = torna al punto di ripresa (a pannello nascosto)
    if (a && !aLatch && !hudOn) move.set(0, 0, 0);
    aLatch = a;
  }
  move.clampLength(0, MOVE_MAX);
}
function applyRigid() {
  BIAS.value = adj.bias;
  group.position.set(center.x - move.x, center.y + adj.h - move.y, center.z - move.z);
  group.rotation.y = -adj.rot * Math.PI / 180;
}
function rebuild() {
  for (const m of meshes) {
    const g = buildHalf(Object.assign({}, m.opts, { adj }));
    m.geo.attributes.position.array.set(g.pos);
    m.geo.attributes.position.needsUpdate = true;
  }
}

const hudCanvas = document.createElement('canvas');
hudCanvas.width = 1024; hudCanvas.height = 640;
const hudTex = new THREE.CanvasTexture(hudCanvas);
hudTex.colorSpace = THREE.SRGBColorSpace;
const hud = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.5),
  new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, depthTest: false, side: THREE.DoubleSide }));
hud.renderOrder = 10; hud.visible = false;
scene.add(hud);
const reticle = new THREE.Mesh(new THREE.RingGeometry(0.008, 0.012, 24),
  new THREE.MeshBasicMaterial({ color: 0xffff00, depthTest: false, side: THREE.DoubleSide }));
reticle.renderOrder = 11; reticle.visible = false;
scene.add(reticle);

const headPos = new THREE.Vector3(), headDir = new THREE.Vector3();
const headQuat = new THREE.Quaternion();

// Azimut ed elevazione (rispetto al centro della sfera) del punto al centro dello sguardo, per la sfera di 10 m
function gazeAngles() {
  const o = headPos.clone().sub(group.position);
  const b = o.dot(headDir), c = o.lengthSq() - 100;
  const p = o.addScaledVector(headDir, -b + Math.sqrt(Math.max(0, b * b - c)));
  p.applyAxisAngle(new THREE.Vector3(0, 1, 0), -group.rotation.y);
  return { az: Math.atan2(p.x, -p.z) * 180 / Math.PI, el: Math.atan2(p.y, Math.hypot(p.x, p.z)) * 180 / Math.PI };
}

function drawHud() {
  const g = hudCanvas.getContext('2d');
  g.clearRect(0, 0, 1024, 640);
  g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillRect(0, 0, 1024, 640);
  g.font = '40px sans-serif'; g.textBaseline = 'middle';
  PARAMS.forEach((p, i) => {
    const y = 50 + i * 66;
    g.fillStyle = i === sel ? '#ff0' : '#fff';
    g.textAlign = 'left'; g.fillText((i === sel ? '\u25B6 ' : '   ') + p.name, 20, y);
    g.textAlign = 'right'; g.fillText(adj[p.k].toFixed(2), 1000, y);
  });
  const a = gazeAngles(), d = headPos.clone().sub(group.position);
  g.textAlign = 'left'; g.fillStyle = '#8fd'; g.font = '34px sans-serif';
  g.fillText('Mirino: azimut ' + a.az.toFixed(1) + '   elevazione ' + a.el.toFixed(1), 20, 410);
  g.fillText('Testa dal centro (m): x ' + d.x.toFixed(2) + '  y ' + d.y.toFixed(2) + '  z ' + d.z.toFixed(2), 20, 455);
  g.fillStyle = '#bbb'; g.font = '30px sans-serif';
  g.fillText('Levetta SINISTRA: su/giu scegli, lati cambia', 20, 520);
  g.fillText('A o X: azzera la voce   B o Y: nascondi il pannello', 20, 562);
  g.fillText('Click levetta destra: esci', 20, 604);
  hudTex.needsUpdate = true;
}

function placeHud() {                                        // davanti a chi guarda, un po' in basso, poi resta fermo
  const f = headDir.clone(); f.y = 0;
  if (f.lengthSq() < 1e-4) f.set(0, 0, -1);
  f.normalize();
  hud.position.copy(headPos).addScaledVector(f, 1.3); hud.position.y -= 0.4;
  hud.lookAt(headPos);
  hudPlaced = true;
}

function tuneFrame(session, t) {
  const dt = Math.min(0.05, (t - lastT) / 1000); lastT = t;
  const cam = renderer.xr.getCamera();
  headPos.setFromMatrixPosition(cam.matrixWorld);
  headQuat.setFromRotationMatrix(cam.matrixWorld);
  headDir.set(0, 0, -1).applyQuaternion(headQuat);
  let ax = 0, ay = 0;
  for (const src of session.inputSources) {
    const gp = src.gamepad;
    if (!gp) continue;
    if (src.handedness !== 'right') { ax = gp.axes[2] || 0; ay = gp.axes[3] || 0; }   // la destra serve per muoversi
    for (const n of [4, 5]) {                                // 4 = A/X, 5 = B/Y
      const key = src.handedness + n, down = !!(gp.buttons[n] && gp.buttons[n].pressed);
      if (down && !prevStick[key]) {
        if (n === 5) { hudOn = !hudOn; if (hudOn) placeHud(); }
        else if (hudOn) { adj[PARAMS[sel].k] = PARAMS[sel].def; dirty = true; }
      }
      prevStick[key] = down;
    }
  }
  if (hudOn) {
    if (Math.abs(ay) > 0.7 && Math.abs(ay) > Math.abs(ax)) {
      if (!stickLatch) sel = (sel + (ay > 0 ? 1 : PARAMS.length - 1)) % PARAMS.length;
      stickLatch = true;
    } else if (Math.abs(ay) < 0.4) stickLatch = false;
    if (Math.abs(ax) > 0.25 && Math.abs(ax) > Math.abs(ay)) {
      const p = PARAMS[sel];                                 // poco inclinata = lento, tutta = veloce
      adj[p.k] = Math.min(p.max, Math.max(p.min, adj[p.k] + Math.sign(ax) * ax * ax * p.rate * dt));
      dirty = true;
    }
  }
  if (dirty && t - lastBuild > 100) { rebuild(); lastBuild = t; dirty = false; }
  hud.visible = reticle.visible = hudOn;
  if (hudOn) {
    if (!hudPlaced) placeHud();
    reticle.position.copy(headPos).addScaledVector(headDir, 1.2);
    reticle.quaternion.copy(headQuat);
    if (t - lastHud > 120) { drawHud(); lastHud = t; }
  }
}
renderer.setAnimationLoop((t) => {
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
  if (session && centerFrames > 0) {
    if (--centerFrames === 0 && !Q.has('nocenter')) {
      const p = renderer.xr.getCamera().position;
      center.copy(p); hudPlaced = false;
      applyRigid();
      log('sfera centrata sulla testa: ' + p.x.toFixed(2) + ' ' + p.y.toFixed(2) + ' ' + p.z.toFixed(2));
    }
  }
  if (session && centerFrames === 0) {
    moveFrame(session, t);
    if (TUNE) tuneFrame(session, t);
    applyRigid();
  }
  if (!session) hud.visible = reticle.visible = false;
  renderer.render(scene, camera);
});


// ============================================================
// CARICAMENTO: scarica i tre file, costruisce le due meta' della sfera, poi compare "Enter VR"
// ============================================================
async function start() {
  const prog = { loaded: 0, total: 0, onChange: showProgress };
  const names = TEST ? [] : ['colore_sx.jpg', 'colore_dx.jpg'].concat(FLAT ? [] : ['prof_alto.png', 'prof_basso.png']);
  const files = await Promise.all(names.map(n => fetchBlob(FOLDER + n, prog)));
  const bColor = TEST ? await testImage() : files.slice(0, 2);
  const bHi = files[files.length - 2], bLo = files[files.length - 1];
  if (TEST) log('immagine di prova generata');
  statusEl.textContent = 'Preparing…';
  log('scaricati: colore ' + ((bColor[0].size + bColor[1].size) / 1e6).toFixed(1) + ' MB');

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

  const sizes = await Promise.all(bColor.map(jpegSize));
  const tileW = sizes[0].w, COL_H = sizes[0].h, COL_W = (tileW - TILE_MARGIN) * 2;
  if (sizes[1].w !== tileW || sizes[1].h !== COL_H) throw new Error('colore_sx e colore_dx hanno dimensioni diverse');
  const PPD = COL_W / 360;
  const E_MIN = E_MAX - COL_H / PPD;
  const GRID_EL = Math.max(8, Math.round(GRID_AZ * (E_MAX - E_MIN) / 360));
  log('colore ' + COL_W + 'x' + COL_H + ' = ' + PPD.toFixed(2) + ' px/gradi, elevazione ' + E_MAX + ' .. ' + E_MIN.toFixed(1));
  statusEl.textContent = 'Preparing… (' + COL_W + ' x ' + COL_H + ')';

  // --- colore: due JPEG separati (il Quest riduce a 7/8 un JPEG da 14400 x 5880: si verifica la dimensione decodificata) ---
  const tiles = [
    { c0: 0, az0: -180, az1: 0 },
    { c0: COL_W - tileW, az0: 0, az1: 180 }
  ];
  group.rotation.y = -ROT_DEG * Math.PI / 180;
  for (let n = 0; n < tiles.length; n++) {
    const T = tiles[n];
    const bmp = await createImageBitmap(bColor[n], { imageOrientation: 'flipY' });
    log('tile ' + bmp.width + 'x' + bmp.height + ' (atteso ' + tileW + 'x' + COL_H + ')');
    if (bmp.width !== tileW || bmp.height !== COL_H) throw new Error('il visore ha ridotto l\'immagine: ' + bmp.width + 'x' + bmp.height + ' invece di ' + tileW + 'x' + COL_H);
    const tex = new THREE.Texture(bmp);
    tex.flipY = false;                                        // bitmap gia' capovolto alla decodifica: v = 1 e' la riga in alto
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    tex.onUpdate = () => { try { bmp.close(); } catch (e) { } };      // dopo il caricamento sulla GPU libera la memoria
    tex.needsUpdate = true;

    const opts = { dep, dw, dh, az0: T.az0, az1: T.az1, nAz: GRID_AZ / 2, nEl: GRID_EL, eMax: E_MAX, eMin: E_MIN,
                          ipdCm: FLAT ? 0 : IPD_CM, ppd: PPD, colH: COL_H, tileC0: T.c0, tileW };
    if (PARAMS[1].def !== E_MAX - E_MIN) PARAMS[1].def = adj.vspan = E_MAX - E_MIN;
    const g = buildHalf(Object.assign({}, opts, { adj }));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
    geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
    const mesh = new THREE.Mesh(geo, sharpMaterial(tex));
    mesh.frustumCulled = false;
    group.add(mesh);
    meshes.push({ geo, opts });
  }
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
