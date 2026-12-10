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
log('main.js caricato - versione 58');


// ============================================================
// 3. STATO GENERALE
// ============================================================
let photoFiles = [];                  // i file scelti dal selettore
let currentIndex = 0;                 // foto attualmente mostrata
const EQ_W = 8192, EQ_H = 4570;       // dimensioni (pixel) del layer equirettangolare per i fisheye
let thetaMaxDeg = 93.7;                 // metà dell'angolo diagonale della lente (gradi)
let kProj = 0;                        // forma della proiezione: 0 = equidistante




// ============================================================
// 4. INTERFACCIA SULLA PAGINA (visibile prima di entrare in VR)
// Selettore di file e casella "fisheye"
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

// --- casella "fisheye" (vale per tutte le foto scelte in quel momento) ---
const fishBox = document.createElement('input');
fishBox.type = 'checkbox';
fishBox.style.cssText = 'position:fixed;top:60px;right:60px;z-index:10;transform:scale(2.5)';
document.body.appendChild(fishBox);
const fishLabel = document.createElement('span');
fishLabel.textContent = 'fisheye';
fishLabel.style.cssText = 'position:fixed;top:60px;right:0;z-index:10;color:#fff;font-size:18px';
document.body.appendChild(fishLabel);
let photoFlags = [];                  // un valore true/false per ogni foto scelta

// --- casella "stereo" (file sopra-sotto: sopra occhio sinistro, sotto destro) ---
const stereoBox = document.createElement('input');
stereoBox.type = 'checkbox';
stereoBox.style.cssText = 'position:fixed;top:110px;right:60px;z-index:10;transform:scale(2.5)';
document.body.appendChild(stereoBox);
const stereoLabel = document.createElement('span');
stereoLabel.textContent = 'stereo';
stereoLabel.style.cssText = 'position:fixed;top:110px;right:0;z-index:10;color:#fff;font-size:18px';
document.body.appendChild(stereoLabel);
let photoStereoFlags = [];            // true/false per ogni foto: file sopra-sotto

// --- casella "360" (quattro file: L_fronte, L_retro, R_fronte, R_retro) ---
const box360 = document.createElement('input');
box360.type = 'checkbox';
box360.style.cssText = 'position:fixed;top:160px;right:60px;z-index:10;transform:scale(2.5)';
document.body.appendChild(box360);
const label360 = document.createElement('span');
label360.textContent = '360';
label360.style.cssText = 'position:fixed;top:160px;right:0;z-index:10;color:#fff;font-size:18px';
document.body.appendChild(label360);


// ============================================================
// 5. SCENA, TELECAMERA, RENDERER E MODALITA' VR
// La scena di three.js ora è quasi vuota: le foto stanno nei layer
// ============================================================
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 100);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });   // alpha: true serve per vedere i layer dietro la scena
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


// passa alla foto successiva (d = 1) o precedente (d = -1), in modo circolare
function changePhoto(d) {
  if (photoFiles.length < 2) return;
  currentIndex = (currentIndex + d + photoFiles.length) % photoFiles.length;
  log('foto ' + (currentIndex + 1) + '/' + photoFiles.length);
  loadPhoto(currentIndex).catch(e => log('ERRORE foto: ' + e));
}

// ============================================================
// 9. PANORAMA 360 STEREO (due layer equirettangolari da 180 gradi)
// Fronte: azimut -90..+90. Retro: stesso layer ruotato di 180 gradi.
// Le due parti hanno un piccolo margine di sovrapposizione: le dimensioni
// (e quindi l'angolo del layer) si leggono dai file, a 40 pixel per grado.
// Ordine per ogni metà: decodifica dei due file -> creazione del layer
// -> scrittura dei pixel nel frame successivo. Un layer lasciato vuoto
// e inattivo per qualche secondo manda in crash il browser del Quest.
// ============================================================
const PANO_PPD = 40;                       // pixel per grado dei file prodotti dallo script
const PANO_ORIENT = [{ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 1, z: 0, w: 0 }];   // fronte, retro
let pano = null;      // { sel, step, layers, busy, bmps, w, h }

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

// riconosce i quattro file scelti (..L_fronte, ..L_retro, ..R_fronte, ..R_retro) e prepara il 360
function start360(files) {
  const f = n => files.find(x => new RegExp('(^|[^a-z0-9])' + n).test(x.name.toLowerCase()));
  const sel = { Lf: f('l_fronte'), Lr: f('l_retro'), Rf: f('r_fronte'), Rr: f('r_retro') };
  if (Object.values(sel).some(x => !x)) { log('servono i 4 file: L_fronte, L_retro, R_fronte, R_retro'); return; }
  if (photoBitmap) { photoBitmap.close(); photoBitmap = undefined; }
  if (photoBitmapR) { photoBitmapR.close(); photoBitmapR = undefined; }
  photoFiles = [];
  photoFisheye = true;          // blocca le levette di spostamento
  pano = { sel, step: 0, layers: [], busy: false, bmps: null, w: 0, h: 0 };
  log('360: file ok, entra in VR');
}

// crea il layer della metà corrente (step 0 = fronte, 1 = retro), con le dimensioni dei file
async function buildPanoLayer() {
  const session = renderer.xr.getSession();
  const glBinding = renderer.xr.getBinding();
  const refSpace = await session.requestReferenceSpace('local-floor');
  const deg = Math.PI / 180;
  const ha = pano.w / PANO_PPD;               // ampiezza orizzontale (gradi), compresa la sovrapposizione
  const va = pano.h / PANO_PPD / 2;           // limite verticale (gradi)
  const layer = glBinding.createEquirectLayer({
    space: refSpace,
    viewPixelWidth: pano.w, viewPixelHeight: pano.h,
    isStatic: true, layout: 'stereo', textureType: 'texture-array',
    radius: 0,
    centralHorizontalAngle: ha * deg,
    upperVerticalAngle: va * deg, lowerVerticalAngle: -va * deg,
    transform: new XRRigidTransform({ x: 0, y: 1.6, z: 0 }, PANO_ORIENT[pano.step])
  });
  pano.layers.push(layer);
  const others = Array.from(session.renderState.layers).filter(l => !pano.layers.includes(l));
  session.updateRenderState({ layers: [...pano.layers, ...others] });
  log('layer ' + pano.w + 'x' + pano.h + ' ' + ha.toFixed(2) + ' gradi');
}

// un passo per frame: decodifica la coppia -> crea il layer -> scrive i due occhi nello stesso frame
function pano360Step(frame) {
  if (!pano || pano.busy || pano.step >= PANO_ORIENT.length || !renderer.xr.isPresenting) return;

  if (!pano.bmps) {
    pano.busy = true;
    const n = pano.step === 0 ? ['Lf', 'Rf'] : ['Lr', 'Rr'];
    (async () => {
      const b = [];
      const t0 = performance.now();
      for (const k of n) b.push(await createImageBitmap(pano.sel[k], { imageOrientation: 'flipY' }));
      if (b[0].width !== b[1].width || b[0].height !== b[1].height) throw new Error('i due occhi hanno dimensioni diverse');
      if (b[0].width > 8192 || b[0].height > 8192) throw new Error('file troppo grande per un layer (max 8192 px)');
      pano.w = b[0].width; pano.h = b[0].height;
      pano.bmps = b;
      log('decodifica ' + Math.round(performance.now() - t0) + ' ms');
    })().catch(e => log('ERRORE decodifica: ' + e)).finally(() => { pano.busy = false; });
    return;
  }

  if (pano.layers.length <= pano.step) {
    pano.busy = true;
    buildPanoLayer().catch(e => log('ERRORE layer: ' + e)).finally(() => { pano.busy = false; });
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
async function buildEquirectLayer() {
  const session = renderer.xr.getSession();
  const glBinding = renderer.xr.getBinding();
  const refSpace = await session.requestReferenceSpace('local-floor');
  const old = photoLayer;
  if (old) { old.destroy(); photoLayer = undefined; }   // libera il vecchio prima di creare il nuovo
  const deg = Math.PI / 180;
  photoLayer = glBinding.createEquirectLayer({
    space: refSpace,
    viewPixelWidth: EQ_W, viewPixelHeight: EQ_H,
    isStatic: true, layout: photoStereo ? 'stereo' : 'mono',
    textureType: photoStereo ? 'texture-array' : 'texture',
    radius: 0,                              // 0 = sfera a distanza infinita
    centralHorizontalAngle: 190 * deg,      // ampiezza orizzontale
    upperVerticalAngle: 53 * deg,           // limite superiore
    lowerVerticalAngle: -53 * deg,          // limite inferiore
    transform: new XRRigidTransform({ x: 0, y: 1.6, z: 0 })
  });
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
// ============================================================
function fisheyeToEquirect(bmp, W, H, azSpan, elUp, elLow) {
  const canvas = new OffscreenCanvas(W, H);
  const g = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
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

  // --- un rettangolo che copre tutto il canvas ---
  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(prog, 'p');
  g.enableVertexAttribArray(loc);
  g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);

  // --- la foto fisheye come texture ---
  const tex = g.createTexture();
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
  return canvas;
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
          const c = fisheyeToEquirect(bmp, EQ_W, EQ_H, 190 * deg, 53 * deg, -53 * deg);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY, sub.colorTexture);
          gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, v.x, v.y, sub.imageIndex || 0, EQ_W, EQ_H, 1, gl.RGBA, gl.UNSIGNED_BYTE, c);
          const loseExt = c.getContext('webgl2').getExtension('WEBGL_lose_context');
          if (loseExt) loseExt.loseContext();
          c.width = 1; c.height = 1;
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
          // libera subito la memoria del canvas di conversione
          const loseExt = c.getContext('webgl2').getExtension('WEBGL_lose_context');
          if (loseExt) loseExt.loseContext();
          c.width = 1; c.height = 1;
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
  photoLayer = undefined;
  builtFor = null;
  photoDrawn = false;
  if (pano) { pano.layers = []; pano.step = 0; if (pano.bmps) pano.bmps.forEach(b => b.close()); pano.bmps = null; pano.busy = false; }
});
renderer.setAnimationLoop(animate);