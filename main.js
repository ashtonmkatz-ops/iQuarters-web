/* =====================================================================
   iQuarters — browser edition
   A from-scratch reimplementation of the 2010 iOS game, using art,
   audio and scene data extracted from the original app bundle.
   ===================================================================== */

import * as THREE from './vendor/three.module.js';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const DEG = Math.PI / 180;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get(k, fb) { try { const v = localStorage.getItem(k); return v === null ? fb : v; } catch { return fb; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */
// Recovered (AOT): Unity default gravity (-9.81), no Physics.gravity override found.
// QuarterTrigger..cctor: minShotAngle=45, maxShotAngle=55, shotMagnitude=9.0
// GameManagerScript..cctor: shotMagnitude=6.0 (default), defaultShotAngle=50, shotAngle=50
// Launch (QuarterTrigger.fUpdate 332): mag = QuarterTrigger.shotMagnitude(9.0) * GameManagerScript.shotMagnitude(power 0..1)
//   v = (shotMagX, mag*sin(shotAngle*0.0175), mag*cos(shotAngle*0.0175)); pos.y += 1 before launch.
// Angle control (ProcessTouchforAngle 347): vertical drag only, n = int(dy * 0.075), shotAngle = clamp(shotAngle - n, 45, 55).
const PHYS = {
  gravity: 9.81,         // recovered: Unity default
  coinR: 0.2,            // collision sphere radius (visual disc is 0.484 wide)
  tableR: 4.92,
  fixed: 1 / 180,
  maxFlight: 8.5,
};
const SHOT = {
  minAngle: 45,          // QuarterTrigger.minShotAngle
  maxAngle: 55,          // QuarterTrigger.maxShotAngle
  defaultAngle: 50,      // GameManagerScript.defaultShotAngle
  baseMagnitude: 9.0,    // QuarterTrigger.shotMagnitude (cctor)
  angleDragFactor: 0.075,// ProcessTouchforAngle: (int)(deltaY * 0.075)
  // Recovered from QuarterTrigger scene serialized fields (level0, fieldsHex anchor at glassShadow IDs):
  // debugFlickPower=0.02, touchYScale=1.8, debugTargetRange=0.9, magThreshFlick=0.9,
  // shotPowerPower=1.0, shakeYScale=1.975, debugTargetRangeShake=0.8, magThresh=0.0
  // FixedUpdate (354): power = Mathf.Pow(clamp(dragDot / debugTargetRangeShake, 0..1), shotPowerPower)
  // Second Pow path: pow(clamp((val*touchYScale)/debugTargetRange,0..1), debugFlickPower)
  powerExponent: 1.0,    // shotPowerPower (f3f4)
  powerDivisor: 0.8,     // debugTargetRangeShake (f3fc)
  shakeYScale: 1.975,    // f3f8
  magThreshFlick: 0.9,   // f3f0
  touchYScale: 1.8,      // f3e8
  debugTargetRange: 0.9, // f3ec
  debugFlickPower: 0.02, // f3e4
};
const START = new THREE.Vector3(0, 2.476, -4.31);
const CAM_POS = new THREE.Vector3(0, 6, -11);
const CAM_LOOK = new THREE.Vector3(0, 0, 1.5);
const GAME_LOOK = new THREE.Vector3(0, 0, 2.0);
const MENU_CAM = new THREE.Vector3(0, 4.4, -6.4);
const INNER_MESH = { shot: '284', short: '270', tall: '291', wide: '374', martini: '245', whiskey: '247' };
const FLYING_ANIMS = new Set(['bird', 'biplane', 'helicopter']);
const GLASS_SOUNDS = {
  shot: ['coin_glass_shot1', 'coin_glass_shot2'],
  tall: ['coin_glass_tall1', 'coin_glass_tall3'],
  martini: ['coin_glass_martini1', 'coin_glass_martini2'],
  bonus: ['coin_glass_martini1', 'coin_glass_martini2'],
  whiskey: ['coin_bottle_pop'],
  beer: ['coin_glass_big1', 'coin_glass_big3'],
  short: ['coin_glass_med1', 'coin_glass_med3'],
  wide: ['coin_glass_med1', 'coin_glass_med3'],
};
const PROP_SOUNDS = {
  cellphone: ['cell_flip'], lighter: ['coin_lighter'], bobble: ['coin_bobblehead'],
  ballista: ['coin_catapult', 'catapult_flip'], pendulum: ['coin_bottle_pop'],
  hula: ['coin_table_hit1'], bird: ['coin_plane'], biplane: ['coin_plane'],
  helicopter: ['coin_plane'], lazy: ['coin_lighter'], static: ['coin_book'],
};
const pick = (a) => a[(Math.random() * a.length) | 0];

// Recovered per-instance ricochet kicks from the level0 LighterScript /
// LauncherScript components (scene.json serialized fields, matched to the prop
// names). Values are (xVel, yVel, zVel) in UNITY WORLD SPACE, assigned directly
// to the struck rigidbody's velocity on a top hit (AOT OnCollisionEnter:
// 288 LighterScript, 297 LauncherScript, 308 NewtonsCradleScript).
const PROP_KICK_BY_NAME = {
  // LighterScript: fieldsHex float indices [4]=xVel, [5]=yVel, [6]=zVel
  lighter:       [2.5, 14.0, -2.5],
  lighter2:      [-2.0, 12.0, -3.6],
  lighter3:      [-4.1, 14.0, 1.25],
  lighter4:      [-3.5, 12.0, 1.2],
  lighter5:      [-1.0, 10.0, -2.0],
  lighter6:      [-1.4, 14.0, -2.0],
  lighterBonus1: [4.5, 10.0, 0.0],
  lighterBonus2: [-7.0, 12.0, 2.5],
  lighterBonus3: [6.25, 12.0, 0.0],
  lighterBonus4: [-7.0, 11.0, -3.0],
  lighterBonus5: [5.5, 14.0, -3.5],
  lighterBonus6: [-6.0, 12.0, 0.0],
  lighterBonus7: [3.0, 12.0, 6.0],
  // LauncherScript: fieldsHex float indices [1]=xVel, [2]=yVel, [3]=zVel
  cellphone_00:  [4.0, 14.0, 4.0],
  cellphone_01:  [-2.0, 20.0, 0.0],
  cellphone_02:  [-1.0, 15.0, -4.0],
  cellphone_03:  [2.8, 10.0, 0.0],
  cellphone_04:  [2.0, 14.0, -2.0],
  cellphone_05:  [5.0, 14.0, 2.0],
  cellphone_06:  [-2.0, 14.0, 0.8],
  cellphone_07:  [-4.85, 14.0, 0.0],
  hula_00:       [3.0, 10.0, 0.5],
  bobble_00:     [-2.5, 10.0, 0.8],
  ballista_00:   [8.0, 11.5, 0.0],
};
// Fallbacks by animation type when the prop name isn't in the recovered table
// (CellPhoneScript ctor: xVel=-2.5, yVel=14, zVel=2.5).
const PROP_KICK_BY_ANIM = {
  cellphone: [-2.5, 14.0, 2.5],
  lighter:   [0.0, 12.0, 0.0],
  ballista:  [8.0, 11.5, 0.0],
  hula:      [3.0, 10.0, 0.5],
  bobble:    [-2.5, 10.0, 0.8],
};

// Raw AOT values are assigned 1:1 in the original, but feel too strong in this
// port's simplified physics/colliders. Scale keeps direction/magnitude ratios.
const KICK_SCALE = 0.7;

function applyPropKick(v, c, nx, ny, nz) {
  // Original: only on a top hit (contact normal.y < -threshold; 0.5 lighter, 0.707 others).
  // Our collision normal points outward from the prop, so top hit => ny > 0.7.
  if (!(ny > 0.7)) return false;
  const k = PROP_KICK_BY_NAME[c.name] || PROP_KICK_BY_ANIM[c.anim];
  if (!k) return false;
  // Original assigns rb.velocity = (xVel, yVel, zVel) directly (world space).
  // Mirror X for our Unity->three.js handedness conversion.
  v.x = -k[0] * KICK_SCALE;
  v.y = k[1] * KICK_SCALE;
  v.z = k[2] * KICK_SCALE;
  return true;
}

/* ------------------------------------------------------------------ */
/* Global state                                                        */
/* ------------------------------------------------------------------ */
let DATA = null, MESHES = null, ANIMS = null;
let renderer, scene, camera, clock;
let texLoader;
const geoCache = new Map(), texCache = new Map(), matCache = new Map();
const audioBuf = new Map();
let actx = null, masterGain = null;
let muted = LS.get('iq_muted', '0') === '1';

let envGroup = null, roundGroup = null, coinGroup = null, coinMesh = null;
let coinShadow = null, previewLine = null, previewRing = null;
let glassObjs = [];        // {data, group, active, sinking, baseScale, getPos()}
let propObjs = [];         // {data, group, parts:{name:mesh}, anim, phase, trigger, tray, basePos}
let clipFreeze = null;     // optional inspection hook: hold every clip at a fixed time
let propColliders = [];    // {id, anim, cx, cz, r, y0, h}
let lazyState = null;      // {tray, glass, center}
let framedPos = new THREE.Vector3(0, 5.2, -7.6);
let framedLook = new THREE.Vector3(0, 0.2, 1.7);
let framedFov = 56;

// Instant-replay cameras recovered from level0 (Camera Replay, Replay2, Replay3).
// Unity -> three.js X mirror applied to both position and look direction; fov 55.
const REPLAY_CAMS = [
  { pos: [-7.9827, 5.9188, 7.9832], look: [0.4221, 4.2695, -0.4216], fov: 55 },
  { pos: [12.0806, 7.0893, 7.1063], look: [1.3078, 5.4427, 2.0829], fov: 55 },
  { pos: [5.0928, 12.6515, 0.6587], look: [0.0213, 1.7758, 0.6587], fov: 55 },
];

let appState = 'loading';  // loading | menu | aiming | flying | resolving | replay | paused | over
let prePauseState = 'aiming';
let mode = 'classic';
let playerCount = 1;
let players = [];          // {name, score, roundPts, quarters}
let pi = 0, shotInTurn = 0, roundMakes = 0, roundIdx = 0;
let gameToken = 0, savedScores = false;

// Lateral/forward aim in drag-power units (pixels * dragPowerPerPx). Original stores lateral as shotMagX.
const aim = { lateral: 0, forward: 45, pitchDeg: SHOT.defaultAngle, power: 45 };
let flight = null, flightResolve = null, settleTimer = 0, lastTableSnd = 0, lastGlassSnd = 0;
let replay = null, replayResolve = null, replayCamIdx = 0;
let contactCount = 0;   // ricochets this session (debug hook)
let drag = null;           // pointer aim drag state
const keys = new Set();
let bannerTimer = null, toastTimer = null;
const sinkAnims = [];

/* ------------------------------------------------------------------ */
/* Audio                                                               */
/* ------------------------------------------------------------------ */
function ensureAudio() {
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = actx.createGain();
    masterGain.gain.value = muted ? 0 : 0.9;
    masterGain.connect(actx.destination);
  } catch { actx = null; }
}
async function loadAudio(key) {
  if (!DATA || !DATA.audio[key] || audioBuf.has(key)) return audioBuf.get(key);
  try {
    const res = await fetch('assets/audio/' + DATA.audio[key]);
    const ab = await res.arrayBuffer();
    const buf = await actx.decodeAudioData(ab);
    audioBuf.set(key, buf);
    return buf;
  } catch { return null; }
}
function playSound(key, vol = 0.9, rate = 1) {
  if (muted || !actx || !DATA) return;
  const buf = audioBuf.get(key);
  if (!buf) { loadAudio(key).then((b) => { if (b) playSound(key, vol, rate); }); return; }
  try {
    const src = actx.createBufferSource();
    src.buffer = buf; src.playbackRate.value = rate;
    const g = actx.createGain(); g.gain.value = vol;
    src.connect(g); g.connect(masterGain);
    src.start();
  } catch { /* ignore */ }
}
function playAny(keysArr, vol = 0.9, rate = 1) {
  if (keysArr && keysArr.length) playSound(pick(keysArr), vol, rate);
}
function setMuted(m) {
  muted = m;
  LS.set('iq_muted', m ? '1' : '0');
  if (masterGain) masterGain.gain.value = m ? 0 : 0.9;
  const img = $('#muteIcon');
  if (img) img.src = m ? 'assets/tex/ui_sound_off.png' : 'assets/tex/ui_sound_on.png';
  $('#titleMute').textContent = m ? 'Sound Off' : 'Sound On';
}

/* ------------------------------------------------------------------ */
/* Three.js caches                                                     */
/* ------------------------------------------------------------------ */
function getGeometry(meshId) {
  if (geoCache.has(meshId)) return geoCache.get(meshId);
  const d = MESHES[meshId];
  if (!d) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(d.p, 3));
  if (d.n && d.n.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(d.n, 3));
  if (d.u && d.u.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(d.u, 2));
  g.setIndex(d.i);
  g.computeBoundingSphere();
  geoCache.set(meshId, g);
  return g;
}
function getTexture(file) {
  if (!file) return null;
  if (texCache.has(file)) return texCache.get(file);
  const t = texLoader.load('assets/tex/' + file);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  texCache.set(file, t);
  return t;
}
function getMaterial(texFile, kind) {
  const key = (kind || 'std') + '|' + (texFile || '');
  if (matCache.has(key)) return matCache.get(key);
  const map = getTexture(texFile);
  const alpha = texFile && DATA.texInfo[texFile] ? DATA.texInfo[texFile].alpha : 0;
  let mat;
  if (kind === 'sky') {
    mat = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, depthWrite: false, fog: false });
  } else if (kind === 'glass') {
    mat = new THREE.MeshStandardMaterial({
      map, transparent: true, opacity: 0.85, alphaTest: 0.03, side: THREE.DoubleSide, depthWrite: false,
      roughness: 0.14, metalness: 0.04, emissive: 0x0d1013,
    });
  } else if (kind === 'coin') {
    mat = new THREE.MeshStandardMaterial({ map, metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide });
  } else {
    const hasA = alpha > 0.04;
    // Props with an alpha channel are cutouts (bird, decals): render them
    // opaque with alphaTest so depth sorting can't put parts in the wrong
    // layer. Environment art keeps blended transparency.
    const cutout = hasA && kind === 'prop';
    mat = new THREE.MeshStandardMaterial({
      map, transparent: hasA && !cutout, alphaTest: hasA ? 0.4 : 0, side: THREE.DoubleSide,
      roughness: 0.6, metalness: 0.08, depthWrite: !hasA || cutout,
    });
  }
  matCache.set(key, mat);
  return mat;
}
function applyMatrix(obj, arr) {
  const m = new THREE.Matrix4().fromArray(arr);
  m.decompose(obj.position, obj.quaternion, obj.scale);
  return obj;
}
function makeMesh(meshId, texFile, kind, matrixArr) {
  const geo = getGeometry(meshId);
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, getMaterial(texFile, kind));
  if (matrixArr) applyMatrix(mesh, matrixArr);
  return mesh;
}

/* ------------------------------------------------------------------ */
/* UI helpers                                                          */
/* ------------------------------------------------------------------ */
function showLayer(id) { $('#' + id).classList.remove('hidden'); }
function hideLayer(id) { $('#' + id).classList.add('hidden'); }
function showScreen(name) {
  $$('#menu .screen').forEach((s) => s.classList.toggle('active', s.id === 'scr-' + name));
}
function showBanner(top, sub, ms = 1600) {
  const b = $('#banner');
  $('#bannerTop').textContent = top || '';
  $('#bannerSub').textContent = sub || '';
  b.classList.remove('hidden');
  b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => b.classList.add('hidden'), ms);
}
function showToast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function floatText(worldPos, text, cls = '') {
  const v = worldPos.clone().project(camera);
  if (v.z > 1) return;
  const el = document.createElement('div');
  el.className = 'float ' + cls;
  el.textContent = text;
  const game = $('#game').getBoundingClientRect();
  el.style.left = ((v.x * 0.5 + 0.5) * 100) + '%';
  el.style.top = ((-v.y * 0.5 + 0.5) * 100) + '%';
  $('#floats').appendChild(el);
  setTimeout(() => el.remove(), 1300);
  void game;
}
function fade(inOut) {
  const f = $('#fader');
  f.classList.toggle('show', inOut);
  return delay(inOut ? 210 : 210);
}
/* ------------------------------------------------------------------ */
/* Scene setup                                                         */
/* ------------------------------------------------------------------ */
function initThree() {
  const canvas = $('#scene');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setClearColor(0x120b06, 1);
  texLoader = new THREE.TextureLoader();

  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x140c07, 18, 60);
  camera = new THREE.PerspectiveCamera(70, 2 / 3, 0.1, 200);
  camera.position.copy(MENU_CAM);
  camera.lookAt(CAM_LOOK);

  scene.add(new THREE.HemisphereLight(0xffe6c0, 0x201209, 1.35));
  const key = new THREE.DirectionalLight(0xffe2b0, 2.1);
  key.position.set(4, 8, -3);
  scene.add(key);
  const warm = new THREE.PointLight(0xffb45e, 26, 30, 1.8);
  warm.position.set(0, 4.5, 1.5);
  scene.add(warm);
  const fill = new THREE.DirectionalLight(0xbfd4ff, 0.45);
  fill.position.set(-5, 3, 6);
  scene.add(fill);
  clock = new THREE.Clock();
}

function fitRenderer() {
  if (!renderer) return;
  const game = $('#game');
  const w = game.clientWidth || window.innerWidth;
  const h = game.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  // Keep UI sized like the original portrait play area, but let the 3D
  // background/canvas fill the whole window.
  const uiW = Math.min(w, h * (2 / 3));
  document.documentElement.style.setProperty('--u', (uiW / 100) + 'px');
  if (cueCtx) sizeCue();
}

function buildEnvironment() {
  envGroup = new THREE.Group();
  scene.add(envGroup);

  // Skybox (inside-out bar scene cube, mesh 404 groups)
  for (const part of DATA.skybox) {
    const m = makeMesh(part.mesh, DATA.textures[String(part.tex).toLowerCase()] || part.tex + '.png', 'sky', part.matrix);
    if (m) { m.renderOrder = -10; m.frustumCulled = false; envGroup.add(m); }
  }
  // Table (top surface normalized to y=0 by the build script)
  const tableTex = DATA.textures['table_00'] || 'table_00.png';
  const table = makeMesh(DATA.table.mesh, tableTex, 'std', DATA.table.matrix);
  if (table) envGroup.add(table);

  // The quarter
  coinGroup = new THREE.Group();
  coinGroup.position.copy(START);
  coinMesh = makeMesh('272', DATA.textures['quarter00'] || 'quarter00.png', 'coin');
  coinGroup.add(coinMesh);
  scene.add(coinGroup);

  // Soft blob shadow that follows the coin
  const shTex = getTexture(DATA.textures['shadow_00'] || 'shadow_00.png');
  coinShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 24),
    new THREE.MeshBasicMaterial({ map: shTex, transparent: true, opacity: 0.5, depthWrite: false })
  );
  coinShadow.rotation.x = -Math.PI / 2;
  coinShadow.position.set(START.x, 0.015, START.z);
  coinShadow.renderOrder = 1;
  scene.add(coinShadow);

  // Trajectory preview
  previewLine = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.85 })
  );
  previewLine.frustumCulled = false;
  previewLine.visible = false;
  scene.add(previewLine);
  previewRing = new THREE.Mesh(
    new THREE.RingGeometry(0.3, 0.42, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
  );
  previewRing.rotation.x = -Math.PI / 2;
  previewRing.renderOrder = 2;
  previewRing.visible = false;
  scene.add(previewRing);
}

function resolveTex(file) {
  if (!file) return null;
  return DATA.textures[file.toLowerCase()] || file;
}

/* ------------------------------------------------------------------ */
/* Round construction                                                  */
/* ------------------------------------------------------------------ */
function clearRound() {
  if (lazyState && lazyState.tray) scene.remove(lazyState.tray);
  if (roundGroup) { scene.remove(roundGroup); roundGroup = null; }
  glassObjs = []; propObjs = []; propColliders = []; lazyState = null; sinkAnims.length = 0;
}

function frameCamera(roundData) {
  framedPos.set(0, 5.2, -7.6);
  framedLook.set(0, 0.2, 1.7);
  framedFov = 56;
  if (!roundData || !roundData.glasses || !roundData.glasses.length || !camera) return;
  const pts = [];
  for (const g of roundData.glasses) {
    pts.push(new THREE.Vector3(g.pos[0], g.pos[1] + 0.1, g.pos[2]));
    pts.push(new THREE.Vector3(g.pos[0], g.pos[1] + g.h, g.pos[2]));
  }
  const aspect = camera.aspect || 2 / 3;
  const testCam = new THREE.PerspectiveCamera(56, aspect, 0.1, 200);
  const baseDir = framedPos.clone().sub(framedLook);
  const v = new THREE.Vector3();
  for (let f = 1; f <= 2.61; f += 0.12) {
    const pos = framedLook.clone().addScaledVector(baseDir, f);
    const fov = Math.min(74, 56 + (f - 1) * 16);
    testCam.position.copy(pos);
    testCam.fov = fov;
    testCam.lookAt(framedLook);
    testCam.updateProjectionMatrix();
    testCam.updateMatrixWorld();
    let ok = true;
    for (const p of pts) {
      v.copy(p).project(testCam);
      if (Math.abs(v.x) > 0.9 || v.y < -0.55 || v.y > 0.97) { ok = false; break; }
    }
    framedPos.copy(pos);
    framedFov = fov;
    if (ok) break;
  }
}

function buildRound(roundData) {
  clearRound();
  roundGroup = new THREE.Group();
  scene.add(roundGroup);

  // Glasses
  for (const g of roundData.glasses) {
    const grp = new THREE.Group();
    const m = new THREE.Matrix4().fromArray(g.matrix);
    m.decompose(grp.position, grp.quaternion, grp.scale);
    const tex = resolveTex(g.tex);
    const outer = makeMesh(g.mesh, tex, 'glass');
    if (outer) { outer.renderOrder = 3; grp.add(outer); }
    const innerId = INNER_MESH[g.type];
    if (innerId) {
      const inner = makeMesh(innerId, tex, 'glass');
      if (inner) { inner.renderOrder = 2; grp.add(inner); }
    }
    roundGroup.add(grp);
    // Blob shadow under the glass
    const sh = new THREE.Mesh(
      new THREE.CircleGeometry(g.r * 1.25, 24),
      new THREE.MeshBasicMaterial({ map: getTexture(resolveTex('shadow_00.png')), transparent: true, opacity: 0.42, depthWrite: false })
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.set(g.pos[0], 0.012, g.pos[2]);
    sh.renderOrder = 1;
    roundGroup.add(sh);
    glassObjs.push({
      data: g, group: grp, shadow: sh, active: true, sunk: false, sinking: 0,
      basePos: grp.position.clone(), baseScale: grp.scale.clone(), baseQuat: grp.quaternion.clone(),
    });
  }

  // Props.  Build the real Unity node hierarchy when available so animated
  // parents carry their children (propellers with aircraft, lids with hinges).
  for (const p of roundData.props) {
    const grp = new THREE.Group();
    applyMatrix(grp, p.matrix);
    const parts = {};
    const partList = [];
    const nodesByPath = new Map();
    if (p.tree) {
      const prefix = (p.name || '') + '/';
      const buildNode = (nd, parentWorld) => {
        const g = new THREE.Group();
        g.name = nd.name || '';
        const path = nd.path || '';
        g.userData.clipPath = path.startsWith(prefix) ? path.slice(prefix.length) : path;
        const world = new THREE.Matrix4().fromArray(nd.matrix);
        const local = parentWorld
          ? parentWorld.clone().invert().multiply(world) : world.clone();
        local.decompose(g.position, g.quaternion, g.scale);
        g.userData.baseWorld = world;
        g.userData.baseLocal = local;
        if (nd.mesh) {
          const mesh = makeMesh(nd.mesh, resolveTex(nd.tex), 'prop');
          if (mesh) {
            mesh.name = g.name;
            mesh.userData.baseQuat = mesh.quaternion.clone();
            mesh.userData.basePos = mesh.position.clone();
            mesh.userData.baseScale = mesh.scale.clone();
            g.add(mesh);
            parts[g.name] = mesh;
            partList.push(mesh);
          }
        }
        for (const ch of nd.children || []) g.add(buildNode(ch, world));
        nodesByPath.set(g.userData.clipPath, g);
        return g;
      };
      grp.add(buildNode(p.tree, null));
    } else {
      for (const part of p.parts || []) {
        const mesh = makeMesh(part.mesh, resolveTex(part.tex), 'prop', part.matrix);
        if (!mesh) continue;
        mesh.userData.baseQuat = mesh.quaternion.clone();
        mesh.userData.basePos = mesh.position.clone();
        mesh.userData.baseScale = mesh.scale.clone();
        grp.add(mesh);
        parts[part.name] = mesh;
        partList.push(mesh);
      }
    }

    roundGroup.add(grp);
    const po = {
      data: p, group: grp, parts, partList, nodesByPath, anim: p.anim || 'static',
      phase: 0, trigger: 0, basePos: grp.position.clone(),
      baseQuat: grp.quaternion.clone(), baseScale: grp.scale.clone(), tray: null,
      clipData: (ANIMS && p.clip && ANIMS[String(p.clip)]) || null,
      bindings: null, animTime: 0, playing: false, pend: null,
      // Clips play forward as authored in Unity (including propeller spin).
      reverse: false,
      // Lighter: rest with lid flat (identity rotation).
      clipRestT: 0,
      clipHoldT: (p.anim === 'lighter' ? 0.1666666667 : null),
    };
    if (po.anim === 'pendulum') {
      // Swinging arm: simulate a real pendulum instead of replaying the clip.
      const arm = parts['pend_00'] || partList[1];
      if (arm) {
        arm.geometry.computeBoundingBox();
        const c = arm.geometry.boundingBox.getCenter(new THREE.Vector3());
        arm.updateMatrix();
        // Part matrices are relative to the prop root: include the root scale.
        const len = Math.max(0.2, c.applyMatrix4(arm.matrix).multiply(grp.scale).length());
        // Always swinging (toy pendulum), with real dynamics and damping.
        po.pend = { arm, angle: 0.78, vel: 0, len, damp: 0.18 };
      }
    }
    propObjs.push(po);

    if (p.lazy && p.lazy.tray) {
      // Rotating tray centred on the lazy-susan axis; the glass rides it.
      const tray = new THREE.Group();
      tray.position.set(p.lazy.center[0], p.lazy.center[1], p.lazy.center[2]);
      tray.quaternion.copy(grp.quaternion);
      tray.scale.copy(grp.scale);
      tray.userData.baseQuat = tray.quaternion.clone();
      tray.userData.basePos = tray.position.clone();
      tray.userData.baseScale = tray.scale.clone();
      for (const tpart of p.lazy.tray) {
        const tm = makeMesh(tpart.mesh, resolveTex(tpart.tex), 'prop', tpart.matrix);
        if (tm) tray.add(tm);
      }
      scene.add(tray);
      po.tray = tray;
      const ride = glassObjs.find((go) => !po.attached && go.data.name === 'glassShortMedium5') || glassObjs[0];
      if (ride) {
        tray.attach(ride.group);
        lazyState = { tray, glass: ride, center: tray.position.clone() };
        ride.data._live = true;
      }
    }

    // Collision shapes. Use the actual rendered world bounds (not the baked
    // bbox) so colliders match visible meshes even when mirroring/layout differs.
    {
      grp.updateWorldMatrix(true, true);
      const _wb = new THREE.Box3().setFromObject(grp);
      const x0 = _wb.min.x, y0 = _wb.min.y, z0 = _wb.min.z;
      const x1 = _wb.max.x, y1 = _wb.max.y, z1 = _wb.max.z;
      const baseY = Math.max(0, y0);
      const hasColCells = (p.parts || []).some((part) => (part.col || []).length > 0);
      if (hasColCells) {
        // Tight oriented boxes per occupied cell. Flying props update per frame;
        // static props (e.g. check holder wedge) are computed once.
        po.dynCols = [];
        const dynamic = FLYING_ANIMS.has(po.anim);
        for (const part of p.parts || []) {
          const mesh = parts[part.name];
          if (!mesh) continue;
          for (const cell of part.col || []) {
            const col = {
              id: 'prop:' + p.name + ':' + part.name, name: p.name, anim: po.anim, prop: po,
              kind: 'obb', dynamic, partMesh: mesh,
              cellCenter: new THREE.Vector3(
                (cell[0] + cell[3]) / 2, (cell[1] + cell[4]) / 2, (cell[2] + cell[5]) / 2),
              cellHalf: [(cell[3] - cell[0]) / 2, (cell[4] - cell[1]) / 2, (cell[5] - cell[2]) / 2],
              center: new THREE.Vector3(), half: [0, 0, 0],
              axes: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
              cx: (x0 + x1) / 2, cz: (z0 + z1) / 2,
              y0: baseY, h: Math.max(0.15, y1 - baseY), _kick: -9,
            };
            po.dynCols.push(col);
            propColliders.push(col);
          }
        }
      } else {
        // Use an oriented box in the prop's local space so rotated props
        // (e.g. wallet/check holder) don't get a huge world-axis AABB.
        const inv = grp.matrixWorld.clone().invert();
        const lb = new THREE.Box3();
        grp.traverse((o) => {
          if (!o.isMesh || !o.geometry) return;
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          const b = o.geometry.boundingBox.clone();
          b.applyMatrix4(o.matrixWorld).applyMatrix4(inv);
          lb.union(b);
        });
        if (lb.isEmpty()) lb.set(new THREE.Vector3(x0,y0,z0), new THREE.Vector3(x1,y1,z1));
        const lCenter = lb.getCenter(new THREE.Vector3());
        const lSize = lb.getSize(new THREE.Vector3());
        const col = {
          id: 'prop:' + p.name, name: p.name, anim: po.anim, prop: po,
          cx: (x0 + x1) / 2, cz: (z0 + z1) / 2,
          y0: baseY, h: Math.max(0.15, y1 - baseY), _kick: -9,
        };
        const dirFromLocal = (x, y, z) => {
          const v = new THREE.Vector3(x, y, z).applyQuaternion(po.group.quaternion);
          v.y = 0;
          return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(1, 0, 0);
        };
        const useOBB = (po.anim === 'cellphone' || po.anim === 'lighter' || po.anim === 'ballista' || po.anim === 'static');
        if (useOBB) {
          // Oriented box in prop local space (tight even when rotated).
          grp.updateWorldMatrix(true, true);
          const wm = grp.matrixWorld.clone();
          const wCenter = lCenter.clone().applyMatrix4(wm);
          const wq = new THREE.Quaternion(); const ws = new THREE.Vector3(); const wp = new THREE.Vector3();
          wm.decompose(wp, wq, ws);
          col.kind = 'obb';
          col.center = wCenter;
          col.axes = [
            new THREE.Vector3(1,0,0).applyQuaternion(wq),
            new THREE.Vector3(0,1,0).applyQuaternion(wq),
            new THREE.Vector3(0,0,1).applyQuaternion(wq),
          ];
          col.half = [Math.abs(lSize.x * ws.x) / 2, Math.abs(lSize.y * ws.y) / 2, Math.abs(lSize.z * ws.z) / 2];
          // Keep min/max/cx/cz/y0/h as broad-phase fallbacks
          col.min = [x0, baseY, z0];
          col.max = [x1, y1, z1];
          // Kick along the direction the prop actually moves when triggered.
          const kickLocal = po.anim === 'lighter' ? [1, 0, 0.4] : [0, 1, 0];
          col.kickDir = po.anim === 'cellphone'
            ? new THREE.Vector3(-2.5, 0, 2.5).normalize()
            : dirFromLocal(kickLocal[0], kickLocal[1], kickLocal[2]);
        } else {
          col.kind = 'cyl';
          const radiusByAnim = { pendulum: 0.5, bobble: 0.6, hula: 0.85, lazy: 2.45 };
          col.r = radiusByAnim[po.anim] !== undefined
            ? radiusByAnim[po.anim]
            : clamp(Math.min(x1 - x0, z1 - z0) * 0.5, 0.3, 1.15);
          if (po.anim === 'pendulum') {
            // Only the swinging bob up high is solid; the frame is open.
            col.y0 = 3.1;
            col.h = Math.max(0.4, y1 - 3.1);
          }
        }
        propColliders.push(col);
      }
    }
  }
  updateDynamicColliders();
  frameCamera(roundData);
  resetCoinToStart();
}

function resetCoinToStart() {
  if (!coinGroup) return;
  coinGroup.position.copy(START);
  coinGroup.quaternion.copy(_startQ);
  if (coinMesh) coinMesh.rotation.set(0, 0, 0);
  if (coinShadow) {
    coinShadow.position.set(START.x, 0.015, START.z);
    coinShadow.material.opacity = 0.42;
  }
  hidePreview();
}

function hidePreview() {
  if (previewLine) previewLine.visible = false;
  if (previewRing) previewRing.visible = false;
}

function triggerPropAnim(propObj) {
  if (!propObj) return;
  propObj.trigger = 1;
  if (propObj.clipData && CLIP_TRIGGER.has(propObj.anim)) {
    // Lighter (clip 488) starts its trigger at t=0 (open) so the clip
    // runs open -> snap closed; playback then stops at clipHoldT.
    propObj.animTime = (propObj.clipHoldT != null) ? 0 : (propObj.clipRestT || 0);
    propObj.playing = true;
  }
}

/* ------------------------------------------------------------------ */
/* Aiming                                                              */
/* ------------------------------------------------------------------ */
function velFromAim() {
  // Recovered (QuarterTrigger.fUpdate 332):
  //   a = shotAngle * 0.0175; mag = 9.0 * power; v = (shotMagX, mag*sin(a), mag*cos(a))
  // Lateral is mapped directly from drag-line X pixels (same per-pixel scale as power).
  const a = aim.pitchDeg * DEG;
  const fwd = Math.max(0, aim.forward);
  const total = Math.max(0.001, Math.hypot(aim.lateral, fwd));
  const powerNorm = Math.pow(clamp((Math.min(total, 100) / 100) / SHOT.powerDivisor, 0, 1), SHOT.powerExponent);
  const mag = SHOT.baseMagnitude * powerNorm;
  // Split total magnitude by drag direction so the drag line matches shot direction.
  const fwdRatio = fwd / total;
  const latRatio = aim.lateral / total;
  return new THREE.Vector3(
    latRatio * Math.cos(a) * mag, // lateral from drag X pixels
    Math.sin(a) * mag,
    fwdRatio * Math.cos(a) * mag
  );
}
function glassCenter(go) {
  if (!go._center) go._center = go.basePos.clone();
  if (go.data._live && lazyState && lazyState.glass === go) {
    go.group.getWorldPosition(go._center);
    return go._center;
  }
  go._center.copy(go.basePos);
  return go._center;
}
function glassTopPos(go) {
  const c = glassCenter(go);
  c.y = go.basePos.y + go.data.h;
  return c;
}
// Interior bottom of the cup, read from the inner glass mesh profile (local z
// is up).  Stemmed glasses have a foot below the bowl, so start at the last
// axis (zero-radius) vertex and find where a coin of radius PHYS.coinR rests.
function glassFloorY(go) {
  if (go._floorY !== undefined) return go._floorY;
  const d = MESHES[INNER_MESH[go.data.type]];
  let floor = PHYS.coinR + 0.01;
  if (d && d.p) {
    const s = go.data.scale;
    const sr = (s[0] + s[1]) * 0.5;
    const levels = new Map();
    for (let i = 0; i < d.p.length; i += 3) {
      const z = Math.round(d.p[i + 2] * s[2] * 1000);
      const rad = Math.hypot(d.p[i], d.p[i + 1]) * sr;
      if (!levels.has(z) || rad > levels.get(z)) levels.set(z, rad);
    }
    const ls = [...levels.entries()].sort((a, b) => a[0] - b[0])
      .map(([z, rad]) => ({ y: z / 1000, rad }));
    let k = -1;
    for (let i = 0; i < ls.length; i++) if (ls[i].rad < 0.02) k = i;
    const apex = ls[k], next = ls[k + 1];
    if (next) {
      if (next.rad >= PHYS.coinR) floor = next.y;
      else if (apex) floor = apex.y + (next.y - apex.y) * PHYS.coinR / Math.max(1e-4, next.rad);
    }
  }
  go._floorY = floor;
  return floor;
}

/* ------------------------------------------------------------------ */
/* Physics.  One fixed step for a plain {p, v, prev} state.           */
/* cb (optional) receives contact/capture events; null for preview.  */
/* ------------------------------------------------------------------ */
function stepFlight(s, dt, cb) {
  if (s.inGlass) { stepInGlass(s, dt, cb); return; }
  s.prev.copy(s.p);
  s.v.y -= PHYS.gravity * dt;
  s.p.addScaledVector(s.v, dt);
  s.t += dt;
  const p = s.p, v = s.v;

  // --- glasses -------------------------------------------------------
  for (const go of glassObjs) {
    if (!go.active) continue;
    const c = glassCenter(go);
    const topY = c.y + go.data.h;
    const dx = p.x - c.x, dz = p.z - c.z;
    const d = Math.hypot(dx, dz);
    // Capture: dropping through the mouth plane inside the rim.  The coin
    // keeps falling inside the cup until it reaches the bottom (s.done).
    const rimR = go.data.rim;
    if (v.y < 0 && p.y <= topY + 0.02 && s.prev.y >= topY - 0.35 &&
        p.y > c.y + 0.08 && d < rimR * 0.95) {
      s.captured = go; s.inGlass = go;
      s.glassC = c.clone(); s.glassBottom = false; s.glassSettle = 0;
      if (cb) cb.capture(go);
      return;
    }
    // Side / rim bounce. Taper martini (cone) so we don't fill the empty
    // space around the stem/bowl like a cylinder.
    let R = go.data.r * 0.95;
    if (go.data.type === 'martini') {
      const t = clamp((p.y - c.y) / Math.max(0.001, go.data.h), 0, 1);
      // Cone: narrow at stem/bottom, full rim at top.
      R = Math.max(0.10, go.data.rim * (0.15 + 0.85 * t)) * 0.95;
    }
    if (d < R + PHYS.coinR && d > 1e-6 && p.y > c.y - 0.15 && p.y < topY - 0.04) {
      const nx = dx / d, nz = dz / d;
      p.x = c.x + nx * (R + PHYS.coinR);
      p.z = c.z + nz * (R + PHYS.coinR);
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) {
        v.x -= (1 + 0.45) * vn * nx;
        v.z -= (1 + 0.45) * vn * nz;
        if (cb) cb.contact('glass', go, p.clone());
      }
    }
  }

  // --- props (AABB faces for boxy/lid props, cylinders for the rest,
  //     oriented boxes for the moving props) --
  for (const c of propColliders) {
    if (c.kind === 'obb') {
      const dx = p.x - c.center.x, dy = p.y - c.center.y, dz = p.z - c.center.z;
      const A = c.axes;
      const local = [
        dx * A[0].x + dy * A[0].y + dz * A[0].z,
        dx * A[1].x + dy * A[1].y + dz * A[1].z,
        dx * A[2].x + dy * A[2].y + dz * A[2].z,
      ];
      const h = [Math.max(1e-4, c.half[0]), Math.max(1e-4, c.half[1]), Math.max(1e-4, c.half[2])];
      const cl = [clamp(local[0], -h[0], h[0]), clamp(local[1], -h[1], h[1]), clamp(local[2], -h[2], h[2])];
      let nx, ny, nz;
      const inside = cl[0] === local[0] && cl[1] === local[1] && cl[2] === local[2];
      if (inside) {
        // Centre inside: push out along the shallowest face.
        let bi = 0, bd = Infinity;
        for (let i = 0; i < 3; i++) {
          const d = h[i] - Math.abs(local[i]);
          if (d < bd) { bd = d; bi = i; }
        }
        const sg = local[bi] >= 0 ? 1 : -1;
        nx = A[bi].x * sg; ny = A[bi].y * sg; nz = A[bi].z * sg;
        const off = h[bi] + PHYS.coinR - Math.abs(local[bi]);
        p.x += nx * off; p.y += ny * off; p.z += nz * off;
      } else {
        const qx = c.center.x + A[0].x * cl[0] + A[1].x * cl[1] + A[2].x * cl[2];
        const qy = c.center.y + A[0].y * cl[0] + A[1].y * cl[1] + A[2].y * cl[2];
        const qz = c.center.z + A[0].z * cl[0] + A[1].z * cl[1] + A[2].z * cl[2];
        const ex = p.x - qx, ey = p.y - qy, ez = p.z - qz;
        const dist = Math.hypot(ex, ey, ez);
        if (dist >= PHYS.coinR) continue;
        if (dist < 1e-9) continue;
        nx = ex / dist; ny = ey / dist; nz = ez / dist;
        p.x = qx + nx * PHYS.coinR; p.y = qy + ny * PHYS.coinR; p.z = qz + nz * PHYS.coinR;
      }
      const vn = v.x * nx + v.y * ny + v.z * nz;
      if (vn < 0) {
        const k = (1 + 0.58) * vn;
        v.x -= k * nx; v.y -= k * ny; v.z -= k * nz;
        applyPropKick(v, c, nx, ny, nz);
        if (cb) cb.contact('prop', c, p.clone(), v);
      }
      continue;
    }
    if (c.kind === 'aabb') {
      const qx = clamp(p.x, c.min[0], c.max[0]);
      const qy = clamp(p.y, c.min[1], c.max[1]);
      const qz = clamp(p.z, c.min[2], c.max[2]);
      let nx = p.x - qx, ny = p.y - qy, nz = p.z - qz;
      const distSq = nx * nx + ny * ny + nz * nz;
      if (distSq >= PHYS.coinR * PHYS.coinR && distSq > 1e-12) continue;
      if (distSq <= 1e-12) {
        // Centre inside the box: push out along the shallowest face.
        const pens = [
          [p.x - c.min[0], -1, 0, 0], [c.max[0] - p.x, 1, 0, 0],
          [p.y - c.min[1], 0, -1, 0], [c.max[1] - p.y, 0, 1, 0],
          [p.z - c.min[2], 0, 0, -1], [c.max[2] - p.z, 0, 0, 1],
        ].sort((a, b) => a[0] - b[0]);
        const pen = pens[0];
        nx = pen[1]; ny = pen[2]; nz = pen[3];
        if (nx) p.x = nx < 0 ? c.min[0] - PHYS.coinR : c.max[0] + PHYS.coinR;
        if (ny) p.y = ny < 0 ? c.min[1] - PHYS.coinR : c.max[1] + PHYS.coinR;
        if (nz) p.z = nz < 0 ? c.min[2] - PHYS.coinR : c.max[2] + PHYS.coinR;
      } else {
        const d0 = Math.sqrt(distSq);
        nx /= d0; ny /= d0; nz /= d0;
        p.set(qx + nx * PHYS.coinR, qy + ny * PHYS.coinR, qz + nz * PHYS.coinR);
      }
      const vn = v.x * nx + v.y * ny + v.z * nz;
      if (vn < 0) {
        const k = (1 + 0.58) * vn;
        v.x -= k * nx; v.y -= k * ny; v.z -= k * nz;
        applyPropKick(v, c, nx, ny, nz); // per-instance recovered kick (distinct per object)
        if (cb) cb.contact('prop', c, p.clone(), v);
      }
      continue;
    }
    const dx = p.x - c.cx, dz = p.z - c.cz;
    const d = Math.hypot(dx, dz);
    const topY = c.y0 + c.h;
    // landing on top of a low prop
    if (d < c.r && v.y < 0 && s.prev.y >= topY && p.y < topY + PHYS.coinR && p.y > topY - 0.3) {
      p.y = topY + PHYS.coinR;
      if (v.y < -1) {
        v.y *= -0.52; v.x *= 0.85; v.z *= 0.85;
        applyPropKick(v, c, 0, 1, 0); // per-instance recovered kick (distinct per object)
        if (cb) cb.contact('prop', c, p.clone(), v);
      }
      else v.y = 0;
      continue;
    }
    if (d < c.r + PHYS.coinR && d > 1e-6 && p.y > c.y0 - PHYS.coinR && p.y < topY) {
      const nx = dx / d, nz = dz / d;
      p.x = c.cx + nx * (c.r + PHYS.coinR);
      p.z = c.cz + nz * (c.r + PHYS.coinR);
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) {
        v.x -= (1 + 0.58) * vn * nx;
        v.z -= (1 + 0.58) * vn * nz;
        applyPropKick(v, c, nx, 0, nz); // per-instance recovered kick (distinct per object)
        if (cb) cb.contact('prop', c, p.clone(), v);
      }
    }
  }

  // --- table ---------------------------------------------------------
  const rad = Math.hypot(p.x, p.z);
  if (rad <= PHYS.tableR + 0.25 && p.y < PHYS.coinR) {
    p.y = PHYS.coinR;
    if (v.y < -1.1) {
      const impact = -v.y;
      v.y *= -0.5; v.x *= 0.86; v.z *= 0.86;
      if (cb) cb.tableBounce(impact);
    } else {
      if (v.y < 0) v.y = 0;
      const fr = Math.exp(-2.6 * dt);
      v.x *= fr; v.z *= fr;
    }
  }
  // (original has no invisible rim wall; coins can fall off the table)

  // --- settle / timeout ----------------------------------------------
  const onTable = p.y <= PHYS.coinR + 0.02 && rad <= PHYS.tableR + 0.25;
  const flatSpeed = Math.hypot(v.x, v.z);
  if (onTable && flatSpeed < 0.35 && Math.abs(v.y) < 0.6) s.settle += dt; else s.settle = 0;
  if (s.settle > 0.45 || p.y < -2.4 || Math.hypot(p.x, p.z) > 30 || s.t > PHYS.maxFlight) s.done = true;
}

// Falling inside a captured glass: gravity, interior wall bounces, carry with
// a rotating lazy-susan glass, and a small settle on the bottom of the cup.
function stepInGlass(s, dt, cb) {
  const go = s.inGlass;
  const c = glassCenter(go);
  s.prev.copy(s.p);
  if (s.glassC) {
    s.p.x += c.x - s.glassC.x;
    s.p.z += c.z - s.glassC.z;
  }
  s.glassC = c.clone();
  const v = s.v;
  const drag = Math.exp(-1.8 * dt);
  v.x *= drag; v.z *= drag;
  v.y -= PHYS.gravity * dt;
  s.p.addScaledVector(v, dt);
  s.t += dt;

  const topY = c.y + go.data.h;
  const bottomY = c.y + glassFloorY(go) + 0.03;
  const frac = clamp((topY - s.p.y) / Math.max(0.2, topY - bottomY), 0, 1);
  const wallR = Math.max(PHYS.coinR, go.data.rim * 0.95 * (1 - frac) + PHYS.coinR * frac);
  let dx = s.p.x - c.x, dz = s.p.z - c.z;
  const d = Math.hypot(dx, dz);
  if (d > wallR && d > 1e-6) {
    const nx = dx / d, nz = dz / d;
    s.p.x = c.x + nx * wallR; s.p.z = c.z + nz * wallR;
    const vn = v.x * nx + v.z * nz;
    if (vn > 0) {
      v.x -= 1.3 * vn * nx; v.z -= 1.3 * vn * nz;
      if (cb && cb.glassWall) cb.glassWall(go, s.p.clone());
    }
  }
  if (s.p.y <= bottomY) {
    s.p.y = bottomY;
    if (v.y < -1.2 && (s.glassBounces || 0) < 3) {
      s.glassBounces = (s.glassBounces || 0) + 1;
      v.y *= -0.28; v.x *= 0.7; v.z *= 0.7;
      if (cb && cb.glassWall) cb.glassWall(go, s.p.clone());
    } else {
      v.y = 0;
      s.glassBottom = true;
      v.x *= Math.exp(-5 * dt); v.z *= Math.exp(-5 * dt);
      s.glassSettle += dt;
      if (s.glassSettle > 0.12 || s.t > PHYS.maxFlight) s.done = true;
    }
  } else {
    s.glassSettle = 0;
  }
}

function simulatePreview() {
  const s = {
    p: START.clone(), prev: START.clone(), v: velFromAim(),
    t: 0, hits: new Set(), captured: null, inGlass: null, done: false, settle: 0,
  };
  const pts = [s.p.clone()];
  for (let i = 0; i < 980 && !s.done; i++) {
    stepFlight(s, PHYS.fixed, null);
    if (i % 3 === 0 || s.done) pts.push(s.p.clone());
  }
  return { pts, state: s };
}

function updatePreview() {
  // The original game does not display a predicted trajectory; aiming is
  // feedback-only (coin shadow + glass view).  Keep the hook for the
  // input code but never draw a path.
  hidePreview();
}

/* ------------------------------------------------------------------ */
/* Shooting                                                            */
/* ------------------------------------------------------------------ */
function shoot() {
  if (appState !== 'aiming' || flight) return;
  ensureAudio();
  const pl = players[pi];
  if (!pl) return;
  if (mode === 'classic') {
    if (pl.quarters <= 0) { advanceAfterShot(false); return; }
    pl.quarters--;
  }
  appState = 'flying';
  hidePreview();
  flight = {
    p: START.clone(), prev: START.clone(), v: velFromAim(),
    t: 0, hits: new Set(), captured: null, inGlass: null, done: false, settle: 0,
    // ReplayController.SaveShotTick equivalent: record the shot to replay from
    // an alternate camera angle, with ricochet events attached to their ticks.
    rec: [{ t: 0, p: START.clone(), q: coinGroup.quaternion.clone(), shadow: 0.42, events: [] }],
    pendingEvents: [],
  };
  settleTimer = 0; lastTableSnd = 0; lastGlassSnd = 0;
  playSound('coin_flip', 0.85);
  updateHUD();
  const token = gameToken;
  flightPromise = new Promise((res) => { flightResolve = res; }).then(async () => {
    if (token !== gameToken) return;
    await finishFlight(token);
  });
}
let flightPromise = null;

const flightEvents = {
  tableBounce(impact) {
    const now = performance.now();
    if (now - lastTableSnd < 110) return;
    lastTableSnd = now;
    playSound(Math.random() < 0.5 ? 'coin_table_hit1' : 'coin_table_hit3',
      clamp(0.25 + impact * 0.09, 0.25, 0.95));
  },
  contact(kind, obj, pos, vel) {
    if (!flight) return;
    const key = kind === 'glass' ? obj : obj;
    if (!flight.hits.has(key)) {
      flight.hits.add(key);
      contactCount++;
      // Ricochet sound/cue belongs to the instant replay (RicochetExciter),
      // not the live shot. Queue it on this recorded tick instead.
      if (flight.pendingEvents) {
        flight.pendingEvents.push({ pos: pos.clone(), rico: flight.hits.size * 10 });
      }
      if (kind === 'prop') {
        triggerPropAnim(obj.prop);
        if (obj.prop.pend && vel) {
          // Impulse: the upright arm's top is pushed along the hit direction.
          const dir = new THREE.Vector3(1, 0, 0).applyQuaternion(obj.prop.pend.arm.userData.baseQuat);
          const hv = new THREE.Vector3(vel.x, 0, vel.z);
          const push = clamp(hv.length() * 0.4, 0.25, 2.5) * (hv.dot(dir) >= 0 ? 1 : -1);
          obj.prop.pend.vel += push;
        }
      }
    }
    const now = performance.now();
    if (now - lastGlassSnd < 140) return;
    lastGlassSnd = now;
    if (kind === 'glass') playAny(GLASS_SOUNDS[obj.data.type] || GLASS_SOUNDS.short, 0.8);
    else playAny(PROP_SOUNDS[obj.anim] || PROP_SOUNDS.static, 0.8);
  },
  capture() { /* scoring fires when the coin lands at the bottom */ },
  glassWall(go) {
    const now = performance.now();
    if (now - lastGlassSnd < 110) return;
    lastGlassSnd = now;
    playAny(GLASS_SOUNDS[go.data.type] || GLASS_SOUNDS.short, 0.32);
  },
};

function sinkGlass(go) {
  // Detach the rotating lazy-susan glass so it sinks in place.
  if (lazyState && lazyState.glass === go && roundGroup) {
    roundGroup.attach(go.group);
    go.basePos.copy(go.group.position);
    go.baseScale.copy(go.group.scale);
    go.baseQuat.copy(go.group.quaternion);
  }
  go.active = false;
  go.sinking = 0.001;
  sinkAnims.push(go);
}

async function finishFlight(token) {
  const f = flight;
  flight = null;
  appState = 'resolving';
  const pl = players[pi];
  if (f && f.captured && pl) {
    // Recovered (FixedUpdate 354): AddScore(isInGlass()*25) base, then
    // AddScore((collisionCount-1)*10) ricochet bonus; IncrementCurrentStreak().
    // isInGlass() returns 1-4 for COL..COL4 => 25/50/75/100 base.
    // Wrapped in try/catch so a scoring error can never softlock the game.
    try {
      const go = f.captured;
      go.sunk = true; // glass stays visible, but counts as sunk for the round
      const rico = f.hits.size * 10; // (collisionCount-1)*10
      const pts = go.data.points + rico;
      pl.score += pts;
      pl.roundPts += pts;
      pl.streak = (pl.streak || 0) + 1; // IncrementCurrentStreak()
      playAny(GLASS_SOUNDS[go.data.type] || GLASS_SOUNDS.short, 1);
      const top = glassTopPos(go).clone();
      // The coin has already fallen to the cup bottom during flight; keep that
      // position (only level it flat) instead of teleporting it.
      const c = glassCenter(go);
      coinGroup.position.set(f.p.x, c.y + glassFloorY(go) + 0.03, f.p.z);
      coinGroup.quaternion.copy(_flatQ);
      if (coinShadow) coinShadow.material.opacity = 0;
      floatText(top, '+' + pts);
      // Original does not sink/remove the glass on a made shot (FixedUpdate 354);
      // it scores, triggers streak/bonus FX, and continues. Keep glass visible.
    } catch (err) {
      console.error('score error', err);
    }
    updateHUD();
  } else if (pl) {
    // Recovered (AddScore 192): amount==0 resets currentTotalStreak/currentRoundStreak.
    pl.streak = 0;
    pl.roundStreak = 0;
    // Settle coin flat where it landed (on the table, or wherever it fell to).
    if (f) {
      const onTable = Math.hypot(f.p.x, f.p.z) <= PHYS.tableR + 0.6 && f.p.y > -0.5;
      coinGroup.position.set(f.p.x, onTable ? PHYS.coinR : f.p.y, f.p.z);
      if (coinShadow) coinShadow.material.opacity = onTable ? 0.18 : 0.0;
    }
    coinGroup.quaternion.copy(_flatQ);
    floatText(coinGroup.position.clone(), 'MISS', 'miss');
    playSound('coin_table_hit3', 0.4, 0.75);
  }
  const hadRicochet = !!(f && f.hits && f.hits.size > 0);
  if (f && f.captured && hadRicochet && f.rec && f.rec.length > 2) {
    // Instant replay only when the shot ricocheted AND made it into a cup
    // (RicochetExciter / replay flow).
    await playReplay(f.rec, token);
  } else {
    await delay(780);
  }
  if (token !== gameToken) return;
  resetCoinToStart();
  advanceAfterShot(!!(f && f.captured));
}

function pickReplayCam(frames) {
  const pts = [];
  for (const fr of frames) {
    for (const ev of fr.events) pts.push(ev.pos);
  }
  if (pts.length) pts.push(frames[frames.length - 1].p);
  let best = 0, bestScore = -Infinity;
  // Cycle first so consecutive replays vary; prefer the angle that sees every
  // ricochet point and the final cup landing without clipping off-screen.
  for (let k = 0; k < REPLAY_CAMS.length; k++) {
    const idx = (replayCamIdx + k) % REPLAY_CAMS.length;
    const c = REPLAY_CAMS[idx];
    const cp = _vA.set(c.pos[0], c.pos[1], c.pos[2]);
    const fwd = _vB.set(c.look[0] - c.pos[0], c.look[1] - c.pos[1], c.look[2] - c.pos[2]).normalize();
    let score = pts.length ? Infinity : 0;
    for (const p of pts) {
      const d = _vC.set(p.x - cp.x, p.y - cp.y, p.z - cp.z).normalize();
      score = Math.min(score, d.dot(fwd));
    }
    score += (k === 0 ? 0.04 : 0); // slight bias to the next camera in rotation
    if (score > bestScore) { bestScore = score; best = idx; }
  }
  replayCamIdx = (best + 1) % REPLAY_CAMS.length;
  return REPLAY_CAMS[best];
}

function playReplay(frames, token) {
  const cam = pickReplayCam(frames);
  const tag = $('#replayTag');
  if (tag) tag.classList.remove('hidden');
  const hint = $('#aimHint');
  if (hint) hint.textContent = 'Instant replay…';
  appState = 'replay';
  replay = {
    frames, cam, token, t: 0, idx: 0, end: frames[frames.length - 1].t + 0.35, speed: 1.25,
  };
  return new Promise((res) => { replayResolve = res; });
}

function stepReplay(dt) {
  if (!replay) return;
  const r = replay;
  if (r.token !== gameToken) { finishReplay(); return; }
  r.t += dt * r.speed;
  const frames = r.frames;
  while (r.idx + 1 < frames.length && frames[r.idx + 1].t <= r.t) {
    r.idx++;
    for (const ev of frames[r.idx].events) {
      playSound('rico01', 0.9);
      const rp = ev.pos.clone(); rp.y += 0.9;
      floatText(rp, '+' + ev.rico + ' RICOCHET', 'small');
    }
  }
  const fr = frames[r.idx];
  coinGroup.position.copy(fr.p);
  coinGroup.quaternion.copy(fr.q);
  if (coinShadow) {
    coinShadow.position.set(fr.p.x, 0.015, fr.p.z);
    const sc = clamp(1.5 - fr.p.y * 0.12, 0.45, 1.4);
    coinShadow.scale.set(sc, sc, 1);
    coinShadow.material.opacity = fr.shadow;
  }
  if (r.t >= r.end) finishReplay();
}

function finishReplay() {
  replay = null;
  if (appState === 'replay') appState = 'resolving';
  const tag = $('#replayTag');
  if (tag) tag.classList.add('hidden');
  const r = replayResolve; replayResolve = null;
  if (r) r();
}

function stepFlightLive(dt) {
  if (!flight) return;
  let remaining = dt;
  const step = PHYS.fixed;
  while (remaining > 0 && flight && !flight.done) {
    const h = Math.min(step, remaining);
    stepFlight(flight, h, flightEvents);
    remaining -= h;
  }
  if (!flight) return;
  coinGroup.position.copy(flight.p);
  const sp = flight.v.length();
  const onTable = !flight.captured && flight.p.y <= PHYS.coinR + 0.03 && Math.hypot(flight.p.x, flight.p.z) <= PHYS.tableR + 0.6;
  const onFloor = !flight.captured && flight.p.y <= PHYS.coinR + 0.03;
  const settling = (onTable || onFloor) && sp < 1.8;
  const atGlassBottom = !!(flight.inGlass && flight.glassBottom);
  if (sp > 0.08 && !settling && !atGlassBottom) {
    _axis.set(flight.v.z, 0, -flight.v.x).normalize();
    if (_axis.lengthSq() > 0.01) {
      _q.setFromAxisAngle(_axis, dt * sp * 1.4);
      coinGroup.quaternion.premultiply(_q);
    } else if (flight.inGlass) {
      // Falling straight down inside a cup still tumbles gently.
      _q.setFromAxisAngle(_axis.set(1, 0, 0), dt * clamp(Math.abs(flight.v.y), 0, 8) * 1.1);
      coinGroup.quaternion.premultiply(_q);
    }
  } else if (settling || atGlassBottom) {
    // Coin falls flat once it settles on the table or reaches the cup bottom.
    coinGroup.quaternion.slerp(_flatQ, Math.min(1, dt * 12));
    if (onTable || onFloor) {
      flight.p.y = PHYS.coinR;
      flight.v.y = Math.min(0, flight.v.y);
    }
  }
  if (coinShadow) {
    coinShadow.position.set(flight.p.x, 0.015, flight.p.z);
    const sc = clamp(1.5 - flight.p.y * 0.12, 0.45, 1.4);
    coinShadow.scale.set(sc, sc, 1);
    // Fade the table shadow out as the coin drops into a glass.
    const fade = flight.inGlass
      ? clamp((glassCenter(flight.inGlass).y + flight.inGlass.data.h - flight.p.y) / 0.45, 0, 1)
      : 1;
    coinShadow.material.opacity = clamp(0.55 - flight.p.y * 0.06, 0.1, 0.5) * fade;
  }
  if (flight.rec && flight.rec.length < 600) {
    flight.rec.push({
      t: flight.t,
      p: coinGroup.position.clone(),
      q: coinGroup.quaternion.clone(),
      shadow: coinShadow ? coinShadow.material.opacity : 0,
      events: flight.pendingEvents.splice(0),
    });
  } else if (flight.pendingEvents) {
    flight.pendingEvents.length = 0;
  }
  if (flight.done) {
    const r = flightResolve; flightResolve = null;
    if (r) r();
  }
}
const _axis = new THREE.Vector3(1, 0, 0);
const _q = new THREE.Quaternion();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
// Coin mesh is a disk in the XY plane (thin axis along local Z).
// Rotating -90 deg about X lays it flat on the table, face up.
const _flatQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const _startQ = _flatQ.clone();

/* ------------------------------------------------------------------ */
/* Input: pointer flick, sliders, keyboard                             */
/* ------------------------------------------------------------------ */
function syncSliders() {
  const aR = clamp((aim.pitchDeg - SHOT.minAngle) / (SHOT.maxAngle - SHOT.minAngle), 0, 1);
  const pR = clamp(aim.power / 100, 0, 1);
  const angleFill = $('#angleFill'); if (angleFill) angleFill.style.height = (aR * 100) + '%';
  const angleKnob = $('#angleKnob'); if (angleKnob) angleKnob.style.bottom = (aR * 100) + '%';
  const powerFill = $('#powerFill'); if (powerFill) powerFill.style.height = (pR * 100) + '%';
  const powerKnob = $('#powerKnob'); if (powerKnob) powerKnob.style.bottom = (pR * 100) + '%';
  const miniPowerFill = $('#miniPowerFill'); if (miniPowerFill) miniPowerFill.style.width = (pR * 100) + '%';
  const angleValue = $('#angleValue'); if (angleValue) angleValue.textContent = Math.round(aim.pitchDeg) + '°';
  const powerValue = $('#powerValue'); if (powerValue) powerValue.textContent = Math.round(aim.power) + '%';
  const powerValueSide = $('#powerValueSide'); if (powerValueSide) powerValueSide.textContent = Math.round(aim.power) + '%';
}

function bindSlider(id, apply) {
  const el = $('#' + id);
  let active = false;
  const set = (e) => {
    const r = el.getBoundingClientRect();
    if (r.height <= 0) return;
    apply(clamp(1 - (e.clientY - r.top) / r.height, 0, 1));
  };
  el.addEventListener('pointerdown', (e) => {
    ensureAudio(); active = true;
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    set(e);
  });
  el.addEventListener('pointermove', (e) => { if (active) set(e); });
  const end = () => { active = false; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

// Drag tuning: per-pixel rates. Same 0-100 power and +-0.9 yaw range as before
// (power levels unchanged), but a longer mouse travel is needed to reach them.
const DRAG = { yawPerPx: 0.0016, powerPerPx: 0.25, flickBoost: 0.024, refCamDist: 7.0 };
// EDIT THIS: manual multiplier for drag power sensitivity (1.0 = default).
const POWER_PER_PIXEL_MULT = 1.75;
function camDistScale() {
  // Farther camera => MORE power per pixel. Edit POWER_PER_PIXEL_MULT to tune.
  const ref = DRAG.refCamDist || 7.0;
  try {
    const dist = (framedPos && START && framedPos.distanceTo) ? framedPos.distanceTo(START) : ref;
    if (!isFinite(dist) || dist <= 0.01) return 1 * POWER_PER_PIXEL_MULT;
    return clamp(dist / ref, 0.5, 3.0) * POWER_PER_PIXEL_MULT;
  } catch (_) { return 1 * POWER_PER_PIXEL_MULT; }
}
function dragPowerPerPx() {
  return DRAG.powerPerPx * camDistScale();
}
function dragFlickBoost() {
  return DRAG.flickBoost * camDistScale();
}

/* Visual drag cue: line from the press point to the cursor, ruler ticks every
   50 px (labelled every 100), and a live power/aim readout. */
let cueCtx = null;
function setupCue() {
  const cv = $('#dragCue');
  if (!cv) return;
  cueCtx = cv.getContext('2d');
  sizeCue();
}
function sizeCue() {
  const cv = $('#dragCue');
  if (!cv || !cueCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = cv.clientWidth || 1, h = cv.clientHeight || 1;
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  cueCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function hideCue() {
  const cv = $('#dragCue');
  if (cv && cueCtx) cueCtx.clearRect(0, 0, cv.clientWidth, cv.clientHeight);
}
function drawCue(x0, y0, x, y, power, yaw) {
  const cv = $('#dragCue');
  if (!cv || !cueCtx) return;
  const ctx = cueCtx;
  const w = cv.clientWidth, h = cv.clientHeight;
  ctx.clearRect(0, 0, w, h);
  if (x0 == null) return;
  const r = cv.getBoundingClientRect();
  const ax = x0 - r.left, ay = y0 - r.top, bx = x - r.left, by = y - r.top;
  const dx = bx - ax, dy = by - ay;
  const len = Math.hypot(dx, dy);
  const ux = len > 1e-6 ? dx / len : 0, uy = len > 1e-6 ? dy / len : -1;
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(255,214,140,0.85)';
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ax, ay, 9, 0, Math.PI * 2); ctx.stroke();
  ctx.font = '11px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = 'rgba(255,232,190,0.9)';
  for (let d = 50; d <= len + 1; d += 50) {
    const px = ax + ux * d, py = ay + uy * d;
    const nx = -uy, ny = ux;
    const big = d % 100 === 0;
    ctx.lineWidth = big ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(px - nx * (big ? 8 : 4), py - ny * (big ? 8 : 4));
    ctx.lineTo(px + nx * (big ? 8 : 4), py + ny * (big ? 8 : 4));
    ctx.stroke();
    if (big) ctx.fillText(String(d), px + nx * 14 - 6, py + ny * 14 + 4);
  }
  ctx.beginPath(); ctx.arc(bx, by, 5, 0, Math.PI * 2); ctx.fill();
  const side = Math.abs(yaw) < 0.5 ? 'CENTER' : (yaw > 0 ? 'RIGHT' : 'LEFT');
  const label = `POWER ${Math.round(power)}%  ·  AIM ${side}`;
  const tw = ctx.measureText(label).width;
  const tx = clamp(bx + 16, 8, w - tw - 20);
  const ty = clamp(by - 18, 20, h - 10);
  ctx.fillStyle = 'rgba(12,8,4,0.72)';
  ctx.fillRect(tx - 8, ty - 15, tw + 16, 22);
  ctx.fillStyle = 'rgba(255,226,170,0.95)';
  ctx.fillText(label, tx, ty);
}

function bindInput() {
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', (e) => {
    ensureAudio();
    if (appState !== 'aiming') return;
    // Reset aim so swipe follows mouse from neutral (not accumulated from last shot).
    aim.lateral = 0;
    aim.forward = 0;
    aim.power = 0;
    syncSliders();
    updatePreview();
    drag = {
      id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, lt: performance.now(),
      startYaw: 0, startPower: 0, velY: 0, moved: false,
    };
    drawCue(drag.x0, drag.y0, e.clientX, e.clientY, 0, 0);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id || appState !== 'aiming') return;
    const now = performance.now();
    const dt = Math.max(1, now - drag.lt);
    drag.velY = ((drag.ly - e.clientY) / dt) * 1000; // px/s upward
    drag.lx = e.clientX; drag.ly = e.clientY; drag.lt = now;
    // Follow the mouse (absolute drag delta), not accumulated from last shot.
    // Lateral/forward match the drag line pixels directly (same per-pixel scale).
    const dx = e.clientX - drag.x0;
    const dy = drag.y0 - e.clientY;
    const scale = dragPowerPerPx();
    aim.lateral = -dx * scale; // match drag direction (right = right)
    aim.forward = dy * scale;
    const dragDist = Math.hypot(dx, dy);
    aim.power = clamp(dragDist * scale, 0, 100);
    drag.moved = dragDist > 14;
    drawCue(drag.x0, drag.y0, e.clientX, e.clientY, aim.power, aim.lateral);
    syncSliders();
    updatePreview();
  });
  const release = (e, cancelled) => {
    if (!drag || e.pointerId !== drag.id) return;
    const flick = drag.velY;
    const moved = drag.moved;
    drag = null;
    hideCue();
    hidePreview();
    if (cancelled || appState !== 'aiming') return;
    if (moved || flick > 260) {
      if (flick > 450) aim.power = clamp(20 + flick * dragFlickBoost(), 5, 100);
      syncSliders();
      shoot();
    }
  };
  canvas.addEventListener('pointerup', (e) => release(e, false));
  canvas.addEventListener('pointercancel', (e) => release(e, true));

  bindSlider('angleSlider', (r) => { aim.pitchDeg = SHOT.minAngle + r * (SHOT.maxAngle - SHOT.minAngle); syncSliders(); });
  bindSlider('powerSlider', (r) => { aim.power = r * 100; syncSliders(); });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') { togglePause(); return; }
  });
}
/* ------------------------------------------------------------------ */
/* Prop & glass animation                                              */
/* ------------------------------------------------------------------ */
/* Original Unity AnimationClip playback (exact local channels).
   Clips exported by tools/parse_anim.py store absolute Unity local transforms
   for each animated node. The runtime consumes the data verbatim (no X
   mirroring), and the nested THREE.Group hierarchy carries children along
   automatically. Quaternion curve keys are unwrapped across segments
   (shortest arc per key step) so multi-revolution propellers spin
   continuously instead of wrapping at +/-pi. */
const CLIP_LOOP = new Set(['bird', 'biplane', 'helicopter', 'pendulum', 'hula', 'bobble', 'lazy']);
const CLIP_TRIGGER = new Set(['lighter', 'cellphone', 'ballista']);
const _clipMirrorM = new THREE.Matrix4().makeScale(-1, 1, 1);
const _clipM = new THREE.Matrix4(), _clipQa = new THREE.Quaternion(), _clipQb = new THREE.Quaternion();
function sampleCurve(curve, t) {
  const k = curve.k;
  if (!k || !k.length) return null;
  if (t <= k[0][0]) return k[0].slice(1);
  const last = k[k.length - 1];
  if (t >= last[0]) return last.slice(1);
  let i = 0;
  while (i < k.length - 2 && k[i + 1][0] < t) i++;
  const a = k[i], b = k[i + 1];
  const span = b[0] - a[0] || 1e-6;
  const u = (t - a[0]) / span;
  const out = [];
  for (let c = 1; c < a.length; c++) out.push(a[c] + (b[c] - a[c]) * u);
  return out;
}
function sampleQuatUnwrapped(curve, t) {
  const k = curve.k;
  if (!k || !k.length) return null;
  _clipQa.set(k[0][1], k[0][2], k[0][3], k[0][4]).normalize();
  if (t <= k[0][0]) return _clipQa.clone();
  for (let i = 1; i < k.length; i++) {
    _clipQb.set(k[i][1], k[i][2], k[i][3], k[i][4]).normalize();
    if (_clipQa.dot(_clipQb) < 0) _clipQb.set(-_clipQb.x, -_clipQb.y, -_clipQb.z, -_clipQb.w);
    const kt = k[i][0];
    if (t >= kt) { _clipQa.copy(_clipQb); continue; }
    const u = clamp((t - k[i - 1][0]) / (kt - k[i - 1][0] || 1e-6), 0, 1);
    return _clipQa.clone().slerp(_clipQb, u);
  }
  return _clipQa.clone();
}
function clipLocalMatrix(node, t) {
  const p = (node.pos && sampleCurve(node.pos, t)) || node.restPos || [0, 0, 0];
  const q = (node.rot && sampleQuatUnwrapped(node.rot, t))
    || (node.restRot && new THREE.Quaternion(node.restRot[0], node.restRot[1], node.restRot[2], node.restRot[3]).normalize())
    || null;
  const s = (node.scale && sampleCurve(node.scale, t)) || node.restScale || [1, 1, 1];
  _clipM.identity();
  if (q) _clipM.makeRotationFromQuaternion(q);
  // Unity TRS order T * R * S; scale columns so negative authored scales work.
  const e = _clipM.elements;
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) e[j * 4 + i] *= s[j];
  _clipM.setPosition(p[0], p[1], p[2]);
  // Mirror conjugate M * L * M (flip the x row and x column).
  e[1] = -e[1]; e[2] = -e[2]; e[4] = -e[4]; e[8] = -e[8]; e[12] = -e[12];
  return _clipM;
}
function bindTargetFor(po, path) {
  if (po.nodesByPath && po.nodesByPath.has(path)) return po.nodesByPath.get(path);
  const last = path.split('/').pop();
  if (po.nodesByPath) {
    for (const [k, v] of po.nodesByPath) {
      if (k.split('/').pop().toLowerCase() === last.toLowerCase()) return v;
    }
  }
  if (po.parts[last]) return po.parts[last];
  const names = Object.keys(po.parts);
  const ci = names.find((n) => n.toLowerCase() === last.toLowerCase());
  return ci ? po.parts[ci] : null;
}
function buildClipBindings(po) {
  const clip = po.clipData;
  const nodes = new Map();
  for (const kind of ['rot', 'pos', 'scale']) {
    for (const c of clip[kind] || []) {
      let n = nodes.get(c.path);
      if (!n) { n = { path: c.path, parent: null, rot: null, pos: null, scale: null }; nodes.set(c.path, n); }
      n[kind] = c;
    }
  }
  for (const n of nodes.values()) {
    const i = n.path.lastIndexOf('/');
    if (i > 0) n.parent = nodes.get(n.path.slice(0, i)) || null;
  }
  const out = [];
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
  for (const n of nodes.values()) {
    // baseLocal is already the mirrored three-space local matrix (M*L*M),
    // so conjugate once more by M to recover the original Unity channels.
    n.restPos = [0, 0, 0]; n.restRot = [0, 0, 0, 1]; n.restScale = [1, 1, 1];
    const isTray = !!(po.tray && n.path.split('/').pop() === 'lazy_susan_00');
    const target = isTray ? po.tray : bindTargetFor(po, n.path);
    if (!target) continue;
    // baseLocal is already the mirrored three-space local matrix (M*L*M),
    // so conjugate once more by M to recover the original Unity channels.
    if (target.userData.baseLocal) {
      const _mTmp = new THREE.Matrix4().copy(target.userData.baseLocal)
        .premultiply(_clipMirrorM).multiply(_clipMirrorM);
      _mTmp.decompose(_p, _q, _s);
      n.restPos = _p.toArray();
      n.restRot = [_q.x, _q.y, _q.z, _q.w];
      n.restScale = _s.toArray();
    }
    const bd = { node: n, target, tray: isTray };
    if (isTray) {
      bd.q0 = n.rot ? sampleQuatUnwrapped(n.rot, 0) : new THREE.Quaternion();
      bd.baseQuat = target.quaternion.clone();
    }
    out.push(bd);
  }
  out.sort((a, b) => a.node.path.split('/').length - b.node.path.split('/').length);
  return out;
}
function applyClip(po, t) {
  for (const bd of po.bindings) {
    if (bd.tray) {
      const q = sampleQuatUnwrapped(bd.node.rot, t);
      const dq = bd.q0.clone().invert().multiply(q);
      dq.set(dq.x, -dq.y, -dq.z, dq.w); // mirror conjugate
      bd.target.quaternion.copy(bd.baseQuat).multiply(dq);
      continue;
    }
    clipLocalMatrix(bd.node, t).decompose(bd.target.position, bd.target.quaternion, bd.target.scale);
  }
}
const _axisY = new THREE.Vector3(0, 1, 0);
const _qPend = new THREE.Quaternion();
const _vCol = new THREE.Vector3();
const _vObb = new THREE.Vector3(), _qObb = new THREE.Quaternion(), _sObb = new THREE.Vector3();
const _mObb = new THREE.Matrix4();
function updateDynamicColliders() {
  for (const po of propObjs) {
    if (!po.dynCols) continue;
    po.group.updateWorldMatrix(true, true);
    const cache = new Map();
    for (const c of po.dynCols) {
      let dec = cache.get(c.partMesh);
      if (!dec) {
        _mObb.copy(c.partMesh.matrixWorld).decompose(_vObb, _qObb, _sObb);
        dec = { p: _vObb.clone(), q: _qObb.clone(), s: _sObb.clone() };
        cache.set(c.partMesh, dec);
      }
      c.center.copy(c.cellCenter).multiply(dec.s).applyQuaternion(dec.q).add(dec.p);
      c.axes[0].set(1, 0, 0).applyQuaternion(dec.q);
      c.axes[1].set(0, 1, 0).applyQuaternion(dec.q);
      c.axes[2].set(0, 0, 1).applyQuaternion(dec.q);
      c.half[0] = c.cellHalf[0] * Math.abs(dec.s.x);
      c.half[1] = c.cellHalf[1] * Math.abs(dec.s.y);
      c.half[2] = c.cellHalf[2] * Math.abs(dec.s.z);
      c.cx = c.center.x; c.cz = c.center.z;
      c.y0 = Math.max(0, c.center.y - c.half[1]);
      c.h = Math.max(0.15, c.half[1] * 2);
    }
  }
}
function updateProps(dt, t) {
  for (const po of propObjs) {
    if (po.trigger > 0) po.trigger = Math.max(0, po.trigger - dt * 1.25);
    if (po.pend) {
      // Small-angle-exact pendulum: theta'' = -(g/L) sin(theta) - damping.
      const n = 4, h = dt / n, w2 = 9.81 / po.pend.len;
      for (let i = 0; i < n; i++) {
        const acc = -w2 * Math.sin(po.pend.angle) - po.pend.damp * po.pend.vel;
        po.pend.vel += acc * h;
        po.pend.angle = clamp(po.pend.angle + po.pend.vel * h, -1.5, 1.5);
      }
      // Escapement-style energy floor: it keeps swinging instead of dying out.
      const energy = 0.5 * po.pend.vel * po.pend.vel + w2 * (1 - Math.cos(po.pend.angle));
      const minE = w2 * (1 - Math.cos(0.72));
      if (energy < minE) {
        const need = Math.sqrt(Math.max(0, 2 * (minE - w2 * (1 - Math.cos(po.pend.angle)))));
        po.pend.vel = (po.pend.vel < 0 ? -1 : 1) * need;
      }
      _qPend.setFromAxisAngle(_axisY, po.pend.angle);
      po.pend.arm.quaternion.copy(po.pend.arm.userData.baseQuat).multiply(_qPend);
      continue;
    }
    if (po.clipData) {
      if (!po.bindings) po.bindings = buildClipBindings(po);
      if (clipFreeze !== null) continue;
      const dur = po.clipData.dur || 0;
      const loop = CLIP_LOOP.has(po.anim);
      if (loop) {
        po.animTime = ((po.animTime || 0) + dt) % (dur || 1);
        applyClip(po, po.reverse ? Math.max(0, dur - po.animTime) : po.animTime);
      } else if (po.playing) {
        po.animTime = (po.animTime || 0) + dt;
        const endT = (po.clipHoldT != null) ? po.clipHoldT : (po.clipData.dur || 0);
        if (po.animTime >= endT) { po.animTime = endT; po.playing = false; }
        applyClip(po, po.playing ? po.animTime : (po.clipRestT || 0));
      } else {
        // Rest pose (keeps lids seated closed on their props).
        applyClip(po, po.clipRestT || 0);
      }
      continue;
    }
  }
  updateDynamicColliders();
  // Lazy-susan glass shadow follows the orbiting glass
  if (lazyState && lazyState.glass && lazyState.glass.active) {
    const wp = glassCenter(lazyState.glass);
    if (lazyState.glass.shadow) lazyState.glass.shadow.position.set(wp.x, 0.012, wp.z);
  }
}

function updateSinkAnims(dt) {
  for (let i = sinkAnims.length - 1; i >= 0; i--) {
    const go = sinkAnims[i];
    go.sinking += dt * 1.7;
    const s = clamp(go.sinking, 0, 1);
    go.group.scale.set(
      go.baseScale.x * (1 - 0.5 * s),
      go.baseScale.y * (1 - 0.82 * s),
      go.baseScale.z * (1 - 0.5 * s)
    );
    go.group.position.y = go.basePos.y - s * 0.28;
    if (go.shadow) go.shadow.material.opacity = 0.42 * (1 - s);
    if (s >= 1) { go.group.visible = false; sinkAnims.splice(i, 1); }
  }
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */
function practiceLevels() {
  return DATA.practiceRounds.filter((r) => r.glasses && r.glasses.length);
}
function currentRounds() {
  return mode === 'classic' ? DATA.rounds : practiceLevels();
}
function renderLevelSelect() {
  const grid = $('#levelsGrid');
  if (!grid) return;
  grid.innerHTML = '';
  practiceLevels().forEach((r, i) => {
    const b = document.createElement('button');
    b.className = 'level-btn';
    const n = r.glasses.length;
    b.innerHTML = `${esc(r.name)}<small>${n} glass${n === 1 ? '' : 'es'}</small>`;
    b.addEventListener('click', () => { ensureAudio(); playSound('button_click01', 0.75); startPractice(i); });
    grid.appendChild(b);
  });
}
function startPractice(idx) {
  mode = 'practice';
  playerCount = 1;
  startGame(idx || 0);
}
function buildChips() {
  $('#playerStrip').innerHTML = players.map((p, i) => `
    <div class="chip" id="chip${i}">
      <div class="chip-name">${esc(p.name)}</div>
      <div class="chip-score" id="chipScore${i}">0</div>
      <div class="chip-meta"><img src="assets/tex/cover_coin_00.png" alt=""><span id="chipQ${i}">${mode === 'classic' ? p.quarters : '∞'}</span></div>
    </div>`).join('');
}
function updateHUD() {
  const pl = players[pi];
  const rounds = currentRounds();
  const rd = rounds[roundIdx];
  $('#hudMode').textContent = mode === 'classic' ? 'Classic' : 'Practice';
  $('#hudRound').textContent = mode === 'classic'
    ? `Round ${roundIdx + 1} / ${rounds.length}` : (rd ? rd.name : '');
  players.forEach((p, i) => {
    const chip = $('#chip' + i);
    if (!chip) return;
    const sc = $('#chipScore' + i), q = $('#chipQ' + i);
    if (sc) sc.textContent = p.score;
    if (q) q.textContent = mode === 'classic' ? p.quarters : '∞';
    chip.classList.toggle('active', i === pi && (appState === 'aiming' || appState === 'flying'
      || appState === 'resolving' || appState === 'replay'));
    chip.classList.toggle('out', mode === 'classic' && p.quarters <= 0);
  });
  if (pl) {
    $('#turnName').textContent = pl.name;
    $('#shotLine').textContent = mode === 'classic'
      ? `Shot ${Math.min(shotInTurn + 1, 3)} of 3` : 'Unlimited quarters';
    $('#quartersLeft').textContent = mode === 'classic' ? pl.quarters : '∞';
    const small = $('#coinBadge small');
    if (small) small.textContent = mode === 'classic' ? 'quarters' : 'practice';
  }
  { const _ah=$('#aimHint'); if(_ah) _ah.textContent = appState === 'aiming' ? 'Drag and release to shoot' : (appState === 'flying' ? '' : ''); }
  syncSliders();
}

/* ------------------------------------------------------------------ */
/* Turn / round flow                                                   */
/* ------------------------------------------------------------------ */
function startTurn() {
  const rd = currentRounds()[roundIdx];
  if (!rd) return;
  buildRound(rd);
  appState = 'aiming';
  updateHUD();
}
function startRound(withBanner = true) {
  pi = 0; shotInTurn = 0; roundMakes = 0;
  if (mode === 'classic') players.forEach((p) => { p.roundPts = 0; });
  const rd = currentRounds()[roundIdx];
  startTurn();
  if (withBanner && rd) showBanner(rd.name, mode === 'classic' ? `Round ${roundIdx + 1} of 12` : 'Practice layout');
}
function allPlayersBroke() {
  return players.length > 0 && players.every((p) => (p.quarters || 0) <= 0);
}
function advanceAfterShot(made) {
  // Only made shots count toward the 3 shots per player per round
  // (GameManagerScript tracks curMadeShotsThisRound separately).
  if (made) { shotInTurn++; roundMakes++; }
  // Complete when any 3 glasses are sunk (total makes this round), not 3 different glasses.
  const levelComplete = roundMakes >= 3;
  if (mode === 'practice') {
    // In practice mode keep playing; don't trigger level-complete.
    if (shotInTurn >= 3) shotInTurn = 0;
    appState = 'aiming'; updateHUD();
    return;
  }
  const broke = players[pi] && players[pi].quarters <= 0;
  if (broke && allPlayersBroke()) { finishGame(); return; }
  if (levelComplete) { roundComplete(); return; }
  if (shotInTurn >= 3 || broke) nextTurn();
  else { appState = 'aiming'; updateHUD(); }
}
function nextTurn() {
  const levelComplete = roundMakes >= 3;
  if (mode === 'classic' && allPlayersBroke()) { finishGame(); return; }
  if (mode === 'classic' && levelComplete) { roundComplete(); return; }
  for (let tries = 0; tries <= players.length * 2; tries++) {
    pi++;
    if (pi >= players.length) {
      if (mode === 'classic' && !levelComplete && !allPlayersBroke()) { pi = -1; continue; } // another round of turns
      roundComplete(); return;
    }
    if (mode === 'practice' || players[pi].quarters > 0) {
      shotInTurn = 0;
      startTurn();
      showToast(players[pi].name + ' to shoot');
      return;
    }
  }
  if (mode === 'classic' && allPlayersBroke()) finishGame();
  else roundComplete();
}
function scoreTableHTML(withBonus) {
  const head = withBonus
    ? '<div class="rt-row header"><span>Player</span><span>Unused bonus</span><span>Total</span></div>'
    : '<div class="rt-row header"><span>Player</span><span>This round</span><span>Total</span></div>';
  const rows = players.map((p, i) => `
    <div class="rt-row ${i === pi ? 'active' : ''}">
      <span class="rt-name">${esc(p.name)}</span>
      <span class="rt-round">${withBonus ? '+' + (p.bonusPts || 0) : '+' + p.roundPts}</span>
      <span class="rt-total">${p.score}</span>
    </div>`).join('');
  return head + rows;
}
function roundComplete() {
  const rd = currentRounds()[roundIdx];
  if (mode === 'practice') {
    // Back to the level picker so any layout can be chosen freely.
    playSound('stingerctch', 0.7);
    appState = 'menu';
    hideLayer('hud');
    showLayer('menu');
    showScreen('levels');
    renderLevelSelect();
    return;
  }
  appState = 'overlay';
  $('#roundKicker').textContent = `Round ${roundIdx + 1} of 12`;
  $('#roundOverTitle').textContent = 'Round Complete';
  $('#roundTable').innerHTML = scoreTableHTML(false);
  $('#nextRoundBtn').textContent = roundIdx >= DATA.rounds.length - 1 ? 'Final Results' : 'Continue';
  showLayer('roundOver');
  playSound('stingerctch', 0.85);
}
function nextRoundPressed() {
  hideLayer('roundOver');
  playSound('button_click01', 0.8);
  if (mode !== 'classic') return;
  roundIdx++;
  if (roundIdx >= DATA.rounds.length) finishGame();
  else startRound(true);
}
function confetti() {
  const g = $('#game');
  const colors = ['#ffd27a', '#7cb45c', '#ff6b5e', '#6bc3ff', '#f6f0ff'];
  for (let i = 0; i < 42; i++) {
    const s = document.createElement('span');
    s.className = 'confetti';
    s.style.left = (Math.random() * 96) + '%';
    s.style.background = pick(colors);
    s.style.animationDuration = (2.2 + Math.random() * 2.2) + 's';
    s.style.animationDelay = (Math.random() * 0.7) + 's';
    g.appendChild(s);
    setTimeout(() => s.remove(), 5600);
  }
}
function finishGame() {
  players.forEach((p) => { p.bonusPts = p.quarters * 5; p.score += p.bonusPts; });
  appState = 'over';
  const max = Math.max(...players.map((p) => p.score));
  const winners = players.filter((p) => p.score === max);
  $('#goKicker').textContent = 'Classic · Final Results';
  $('#goTitle').textContent = winners.length > 1 ? 'Tie Game!' : winners[0].name + ' Wins!';
  $('#goTable').innerHTML = scoreTableHTML(true);
  // High-score qualification uses the winning score.
  const list = loadScores().classic || [];
  const qualifies = max > 0 && (list.length < 8 || max > list[list.length - 1].score);
  $('#goHigh').classList.toggle('hidden', !qualifies);
  if (!savedScores) {
    saveScores('classic', players.map((p) => ({ name: p.name, score: p.score })));
    savedScores = true;
  }
  showLayer('gameOver');
  playSound('applause6', 0.9);
  playSound('stingerctch', 0.7);
  confetti();
  updateHUD();
}
/* ------------------------------------------------------------------ */
/* High scores (localStorage)                                          */
/* ------------------------------------------------------------------ */
const SCORE_KEY = 'iq_scores_v1';
function loadScores() {
  try {
    const o = JSON.parse(LS.get(SCORE_KEY, '{}'));
    return { classic: o.classic || [], practice: o.practice || [] };
  } catch { return { classic: [], practice: [] }; }
}
function saveScores(modeKey, entries) {
  const all = loadScores();
  const list = all[modeKey] || [];
  for (const e of entries) if (e.score > 0) list.push({ name: e.name, score: e.score, date: Date.now() });
  list.sort((a, b) => b.score - a.score);
  all[modeKey] = list.slice(0, 8);
  LS.set(SCORE_KEY, JSON.stringify(all));
}
function renderScores() {
  const all = loadScores();
  const group = (title, list) => `<div class="hs-group"><div class="hs-group-title">${title}</div>` +
    (list.length
      ? list.map((e, i) => `<div class="hs-row"><span class="hs-rank">${i + 1}</span><span class="hs-name">${esc(e.name)}</span><span class="hs-score">${e.score}</span></div>`).join('')
      : '<div class="hs-empty">No scores yet — be the first.</div>') + '</div>';
  $('#hsList').innerHTML = group('Classic', all.classic) + group('Practice', all.practice);
}

/* ------------------------------------------------------------------ */
/* Game lifecycle                                                      */
/* ------------------------------------------------------------------ */
function togglePause() {
  if (appState === 'paused') {
    hideLayer('pause');
    appState = prePauseState === 'paused' ? 'aiming' : prePauseState;
    if (appState === 'aiming') updateHUD();
  } else if (appState === 'aiming' || appState === 'flying' || appState === 'resolving' || appState === 'replay') {
    prePauseState = appState;
    appState = 'paused';
    showLayer('pause');
    playSound('button_click01', 0.6);
  }
}
async function startGame(levelIdx = 0) {
  ensureAudio();
  gameToken++; const token = gameToken;
  savedScores = false; flight = null; flightResolve = null; drag = null;
  const nameInputs = Array.from(document.querySelectorAll('.name-input'));
  const names = Array.from({ length: playerCount }, (_, i) => {
    const v = ((nameInputs[i] && nameInputs[i].value) || '').trim();
    return v || ('Player ' + (i + 1));
  });
  LS.set('iq_name', names[0] || '');
  LS.set('iq_names', JSON.stringify(names));
  players = Array.from({ length: playerCount }, (_, i) => ({
    name: names[i] || ('Player ' + (i + 1)),
    score: 0, roundPts: 0, quarters: 40, bonusPts: 0,
  }));
  pi = 0; shotInTurn = 0; roundMakes = 0; roundIdx = levelIdx;
  hideLayer('menu'); hideLayer('roundOver'); hideLayer('gameOver'); hideLayer('pause');
  buildChips(); showLayer('hud');
  await fade(true);
  if (token !== gameToken) return;
  startRound(true);
  fade(false);
  playSound('stab_music01', 0.45);
}
function quitToTitle() {
  gameToken++; flight = null; flightResolve = null; drag = null;
  // No high-score save on exit/practice.
  appState = 'menu';
  hideLayer('hud'); hideLayer('pause'); hideLayer('roundOver'); hideLayer('gameOver');
  if (DATA) buildRound(DATA.rounds[0]);
  showLayer('menu'); showScreen('title');
}

/* ------------------------------------------------------------------ */
/* Menu / button binding                                               */
/* ------------------------------------------------------------------ */
function bindUI() {
  const savedCount = clamp(parseInt(LS.get('iq_players', '1'), 10) || 1, 1, 4);
  playerCount = savedCount;
  function renderNameFields() {
    const wrap = $('#nameFields');
    if (!wrap) return;
    let names = [];
    try { names = JSON.parse(LS.get('iq_names', '[]')) || []; } catch { names = []; }
    const old = LS.get('iq_name', '');
    if (old && !names[0]) names[0] = old;
    wrap.innerHTML = '';
    for (let i = 0; i < playerCount; i++) {
      const label = document.createElement('label');
      label.className = 'name-field';
      label.innerHTML = `<span>Player ${i + 1}</span><input class="name-input" data-p="${i}" maxlength="12" autocomplete="off" spellcheck="false" placeholder="Player ${i + 1}">`;
      const inp = label.querySelector('input');
      inp.value = names[i] || (i === 0 ? old : '') || '';
      wrap.appendChild(label);
    }
  }
  $$('.pchoice').forEach((b) => {
    b.classList.toggle('selected', parseInt(b.dataset.players, 10) === playerCount);
    b.addEventListener('click', () => {
      ensureAudio(); playSound('button_click01', 0.7);
      playerCount = parseInt(b.dataset.players, 10) || 1;
      LS.set('iq_players', String(playerCount));
      $$('.pchoice').forEach((x) => x.classList.toggle('selected', x === b));
      renderNameFields();
    });
  });
  renderNameFields();

  const clickSnd = () => { ensureAudio(); playSound('button_click01', 0.75); };
  $$('[data-action]').forEach((btn) => btn.addEventListener('click', () => {
    clickSnd();
    switch (btn.dataset.action) {
      case 'choose-classic':
        mode = 'classic';
        $('#playersModeTitle').textContent = 'Classic';
        $('#playersModeSub').textContent = 'Twelve rounds · Three shots each · Forty quarters';
        showScreen('players');
        break;
      case 'choose-practice':
        mode = 'practice';
        renderLevelSelect();
        showScreen('levels');
        break;
      case 'scores': renderScores(); showScreen('scores'); break;
      case 'rules': showScreen('rules'); break;
      case 'about': showScreen('about'); break;
      case 'back-title': showScreen('title'); break;
      case 'start': startGame(); break;
      case 'resume': togglePause(); break;
      case 'restart': hideLayer('pause'); startGame(); break;
      case 'quit': quitToTitle(); break;
      case 'next-round': nextRoundPressed(); break;
      case 'again': hideLayer('gameOver'); startGame(); break;
      case 'title': quitToTitle(); break;
      default: break;
    }
  }));
  $('#btnPause').addEventListener('click', () => togglePause());
  $('#btnMute').addEventListener('click', () => { ensureAudio(); setMuted(!muted); });
  $('#titleMute').addEventListener('click', () => { ensureAudio(); setMuted(!muted); });
  const toggleFull = async () => {
    try {
      if (!document.fullscreenElement) await (document.documentElement.requestFullscreen?.() || Promise.resolve());
      else await (document.exitFullscreen?.() || Promise.resolve());
    } catch { /* fullscreen may be blocked */ }
  };
  const btnFull = $('#btnFull');
  if (btnFull) btnFull.addEventListener('click', toggleFull);
  document.addEventListener('fullscreenchange', () => {
    if (btnFull) btnFull.textContent = document.fullscreenElement ? '🗗' : '⛶';
  });
  $('#clearScores').addEventListener('click', () => {
    LS.set(SCORE_KEY, '{}');
    renderScores();
    showToast('High scores cleared');
    playSound('button_click01', 0.7);
  });
  document.addEventListener('pointerdown', () => ensureAudio());
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */
let time = 0;
function animate() {
  requestAnimationFrame(animate);
  const raw = Math.min(clock.getDelta(), 0.05);
  const dt = appState === 'paused' ? 0 : raw;
  time += dt;
  if (appState === 'menu') {
    camera.position.set(
      MENU_CAM.x + Math.sin(time * 0.16) * 0.6,
      MENU_CAM.y + Math.sin(time * 0.11) * 0.3,
      MENU_CAM.z
    );
    camera.lookAt(CAM_LOOK);
  } else if ((appState === 'replay' || (appState === 'paused' && prePauseState === 'replay')) && replay) {
    // Fixed instant-replay camera from the original level0 transforms.
    const c = replay.cam;
    camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
    camera.lookAt(c.look[0], c.look[1], c.look[2]);
    if (Math.abs(camera.fov - c.fov) > 0.01) {
      camera.fov = c.fov;
      camera.updateProjectionMatrix();
    }
  } else if (appState === 'flying' && flight) {
    // Follow the quarter during flight (user-reported missing behavior).
    const p = flight.p;
    const followPos = _vA.set(p.x * 0.35, Math.max(framedPos.y, p.y + 4.2), Math.min(framedPos.z, p.z - 5.5));
    const followLook = _vB.set(p.x * 0.5, Math.max(0.3, p.y * 0.4), p.z + 0.8);
    camera.position.lerp(followPos, 0.08);
    camera.lookAt(followLook);
    if (Math.abs(camera.fov - framedFov) > 0.01) {
      camera.fov = framedFov;
      camera.updateProjectionMatrix();
    }
  } else if (appState !== 'loading') {
    camera.position.lerp(framedPos, 0.12);
    const look = _vB.copy(framedLook);
    camera.lookAt(look);
    if (Math.abs(camera.fov - framedFov) > 0.01) {
      camera.fov = framedFov;
      camera.updateProjectionMatrix();
    }
  }
  if (dt > 0) {
    updateProps(dt, time);
    updateSinkAnims(dt);
    if (appState === 'flying') stepFlightLive(dt);
    else if (appState === 'replay') stepReplay(dt);
    // Coin rests flat; spin around its own normal (local Z) so it stays flat.
    else if (appState === 'aiming' && coinMesh) coinMesh.rotation.z += dt * (drag ? 0.25 : 0.9);
  }
  renderer.render(scene, camera);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
function setLoad(pct, text) {
  const f = $('#loadFill'); if (f) f.style.width = pct + '%';
  if (text) $('#loadText').textContent = text;
}
async function fetchJson(url) {
  // Cache-buster: when testing locally the browser can serve a stale copy of
  // game.json/meshes.json, hiding rebuilt data changes.
  const fresh = url + (url.includes('?') ? '&' : '?') + '_=' + Date.now();
  const r = await fetch(fresh);
  if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
  return r.json();
}


/* Unity scenes are left-handed; three.js is right-handed. The extracted data
   keeps Unity's transforms verbatim, so the scene would render mirrored.
   Convert by mirroring X: positions/normals x -> -x and transforms -> M*T*M.
   Materials are double sided, so the winding flip is harmless. */
const _mirrorM = new THREE.Matrix4().makeScale(-1, 1, 1);
const _mirrorTmp = new THREE.Matrix4();
function mirrorMatrixArr(arr) {
  if (!arr) return arr;
  _mirrorTmp.fromArray(arr);
  _mirrorTmp.premultiply(_mirrorM).multiply(_mirrorM);
  return _mirrorTmp.toArray();
}
function mirrorUnityToThree(game, meshes) {
  // Mirror placement (matrices/positions) but keep mesh geometry un-mirrored
  // so model facing matches the original while placement is mirrored.
  for (const key in meshes) {
    const g = meshes[key];
    const bb = g.bb;
    if (bb) { const x0 = bb[0], x1 = bb[3]; bb[0] = -x1; bb[3] = -x0; }
  }
  if (game.table) game.table.matrix = mirrorMatrixArr(game.table.matrix);
  for (const s of game.skybox || []) s.matrix = mirrorMatrixArr(s.matrix);
  const rounds = [...(game.rounds || []), ...(game.practiceRounds || [])];
  for (const r of rounds) {
    if (!r) continue;
    for (const g of r.glasses || []) {
      g.matrix = mirrorMatrixArr(g.matrix);
      if (g.pos) g.pos[0] = -g.pos[0];
    }
    for (const p of r.props || []) {
      p.matrix = mirrorMatrixArr(p.matrix);
      if (p.pos) p.pos[0] = -p.pos[0];
      for (const part of p.parts || []) part.matrix = mirrorMatrixArr(part.matrix);
      const mirrorTree = (nd) => {
        if (!nd) return;
        nd.matrix = mirrorMatrixArr(nd.matrix);
        for (const ch of nd.children || []) mirrorTree(ch);
      };
      mirrorTree(p.tree);
      if (p.bbox) { const b = p.bbox; p.bbox = [-b[3], b[1], b[2], -b[0], b[4], b[5]]; }
    }
  }
}
async function boot() {
  try {
    setLoad(12, 'Pouring drinks…');
    const [game, meshes, anims] = await Promise.all([
      fetchJson('assets/game.json'), fetchJson('assets/meshes.json'), fetchJson('assets/animations.json'),
    ]);
    DATA = game; MESHES = meshes; ANIMS = anims;

    mirrorUnityToThree(DATA, MESHES);
    setLoad(48, 'Setting the table…');
    initThree();
    buildEnvironment();
    buildRound(DATA.rounds[0]);
    setupCue();
    bindInput();
    bindUI();
    setMuted(muted);
    fitRenderer();
    if (window.ResizeObserver) new ResizeObserver(fitRenderer).observe($('#game'));
    window.addEventListener('resize', fitRenderer);
    syncSliders();
    setLoad(100, 'Ready');
    appState = 'menu';
    showLayer('menu');
    showScreen('title');
    const loading = $('#loading');
    loading.classList.add('fade-out');
    setTimeout(() => loading.remove(), 420);
    animate();
  } catch (err) {
    console.error('iQuarters boot failed:', err);
    const t = $('#loadText');
    if (t) t.textContent = 'Could not load the game data. Serve the web/ folder over http:// (e.g. python -m http.server) instead of opening the file directly.';
  }
}
boot();

/* Small introspection hook (used by automated checks; harmless in play). */
window.__iq = {
  coin: () => (coinGroup ? coinGroup.position.toArray().map((v) => +v.toFixed(3)) : null),
  state: () => appState,
  replay: () => replay ? ({
    cam: replay.cam.pos, t: +replay.t.toFixed(3), idx: replay.idx,
    frames: replay.frames.length,
    events: replay.frames.reduce((n, f) => n + f.events.length, 0),
    camera: camera.position.toArray().map((v) => +v.toFixed(3)),
  }) : null,
  aim: () => ({ ...aim }),
  fire: (yaw, power) => {
    if (appState !== 'aiming') return false;
    aim.yaw = yaw; aim.power = power;
    shoot();
    return true;
  },
  props: () => propObjs.map((p) => ({
    name: p.data.name, anim: p.anim, clip: p.data.clip || null,
    hasClip: !!p.clipData, bindings: p.bindings ? p.bindings.length : null,
    time: +(p.animTime || 0).toFixed(3),
    pose: p.bindings ? p.bindings.map((b) => b.target.quaternion.toArray().map((v) => +v.toFixed(3))) : null,
  })),
  partPos: () => propObjs.map((p) => ({
    name: p.data.name,
    parts: Object.fromEntries(p.partList.map((m, i) => {
      const v = new THREE.Vector3().setFromMatrixPosition(m.matrixWorld);
      return [m.name || (p.data.parts[i] || {}).name || String(m.id), v.toArray().map((x) => +x.toFixed(3))];
    })),
  })),
  poke: (i) => triggerPropAnim(propObjs[i]),
  swing: (v) => { const p = propObjs.find((x) => x.pend); if (p) p.pend.vel += v; return p ? p.pend : null; },
  pend: () => { const p = propObjs.find((x) => x.pend); return p ? { angle: p.pend.angle, vel: p.pend.vel, len: p.pend.len } : null; },
  cols: () => propColliders.map((c) => ({
    name: c.name, kind: c.kind, dynamic: !!c.dynamic,
    min: c.min ? c.min.map((v) => +v.toFixed(2)) : null,
    max: c.max ? c.max.map((v) => +v.toFixed(2)) : null,
    center: c.center ? c.center.toArray().map((v) => +v.toFixed(2)) : null,
    half: c.half ? c.half.map((v) => +v.toFixed(2)) : null,
  })),
  snap: (pos, look) => {
    if (!renderer) return null;
    const p0 = camera.position.clone(), q0 = camera.quaternion.clone();
    if (pos) { camera.position.set(...pos); if (look) camera.lookAt(...look); }
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    camera.position.copy(p0); camera.quaternion.copy(q0);
    return url;
  },
  load: (id) => {
    const rd = [...(DATA.practiceRounds || []), ...(DATA.rounds || [])].find((r) => String(r.id) === String(id));
    if (!rd) return false;
    buildRound(rd);
    appState = 'aiming';
    return { id, props: propObjs.map((p) => p.data.name) };
  },
  animAt: (t) => {
    clipFreeze = (t === null || t === undefined) ? null : +t;
    for (const p of propObjs) {
      if (!p.bindings && p.clipData) p.bindings = buildClipBindings(p);
      if (p.bindings && clipFreeze !== null) { p.animTime = clipFreeze; applyClip(p, clipFreeze); }
    }
    scene.updateMatrixWorld(true);
    updateDynamicColliders();
    return true;
  },
  matInfo: (name) => {
    const po = propObjs.find((p) => p.data.name === name);
    if (!po) return null;
    scene.updateMatrixWorld(true);
    const out = { group: po.group.matrixWorld.toArray().map((v) => +v.toFixed(4)), parts: {} };
    for (const m of po.partList) out.parts[m.name] = m.matrixWorld.toArray().map((v) => +v.toFixed(4));
    return out;
  },
  bindInfo: (name) => {
    const po = propObjs.find((p) => p.data.name === name);
    if (!po) return null;
    if (!po.bindings && po.clipData) po.bindings = buildClipBindings(po);
    const t = clipFreeze !== null ? clipFreeze : (po.animTime || 0);
    return (po.bindings || []).map((bd) => ({
      path: bd.node.path,
      restPos: bd.node.restPos.map((v) => +v.toFixed(5)),
      restRot: bd.node.restRot.map((v) => +v.toFixed(4)),
      restScale: bd.node.restScale.map((v) => +v.toFixed(5)),
      clipPos: bd.node.pos ? sampleCurve(bd.node.pos, t) : null,
      clipRot: bd.node.rot ? sampleQuatUnwrapped(bd.node.rot, t).toArray().map((v) => +v.toFixed(4)) : null,
      targetPos: bd.target.position.toArray().map((v) => +v.toFixed(5)),
      targetRot: bd.target.quaternion.toArray().map((v) => +v.toFixed(4)),
      targetScale: bd.target.scale.toArray().map((v) => +v.toFixed(5)),
      targetName: bd.target.name,
    }));
  },
  partBox: () => {
    scene.updateMatrixWorld(true);
    return propObjs.map((p) => ({
    name: p.data.name, anim: p.anim,
    boxes: p.partList.map((m) => {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
      return {
        name: m.name,
        center: bb.getCenter(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)),
        size: bb.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)),
      };
    }),
    }));
  },
};
