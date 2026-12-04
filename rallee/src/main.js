import * as THREE from 'three';
import { World, SURFACES } from './world.js';
import { Car } from './car.js';
import { Input } from './input.js';
import { Dust } from './effects.js';
import { CarAudio } from './audio.js';

// ------------------------------------------------------------ escena
const canvas = document.getElementById('game');
const isTouch = matchMedia('(pointer: coarse)').matches;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch || devicePixelRatio < 2, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcdeeff, 180, 900);
const camera = new THREE.PerspectiveCamera(62, 1, 0.2, 3000);

const hemi = new THREE.HemisphereLight(0xdff2ff, 0x6a8a4a, 1.2);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2dc, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
const sc = sun.shadow.camera;
sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 260;
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(0.45, 1, 0.3).normalize();

const world = new World(scene);
const car = new Car(scene);
const input = new Input();
const dust = new Dust(scene);
const audio = new CarAudio();

// ------------------------------------------------------------ estado de carrera
const M = world.track.count;
const CPS = 10;
const cpIndex = Array.from({ length: CPS }, (_, i) => Math.floor((i * M) / CPS));
const race = {
  state: 'menu', // menu | countdown | racing | paused
  countdown: 0,
  lapStart: 0,
  time: 0,
  lap: 1,
  nextCp: 1,
  trackIdx: 0,
  lapTimes: [],
  best: loadBest(),
  wrongWay: 0,
  flippedTime: 0,
  lastSplit: null,
};

function loadBest() {
  try { const v = parseFloat(localStorage.getItem('rallee.best')); return Number.isFinite(v) ? v : null; } catch { return null; }
}
function saveBest(v) { try { localStorage.setItem('rallee.best', String(v)); } catch { /* sin storage */ } }

function placeCarAt(idx, back = 0) {
  const P = world.track.points, Tn = world.track.tangents;
  const i = (idx - back + M) % M;
  const p = P[i], t = Tn[i];
  const y = world.heightAt(p.x, p.z) + 0.75;
  car.reset(new THREE.Vector3(p.x, y, p.z), Math.atan2(t.x, t.z));
  race.trackIdx = i;
}

function resetToTrack() {
  const n = world.nearestTrackIndex(car.pos.x, car.pos.z, race.trackIdx, 200);
  placeCarAt(n.index);
  flash('¡Al camino!');
}

function startRace() {
  placeCarAt(0, 14);
  race.state = 'countdown';
  race.countdown = 3.2;
  race.lap = 1; race.nextCp = 1; race.time = 0; race.lapTimes = [];
  ui.menu.classList.add('hidden');
  ui.pause.classList.add('hidden');
  audio.start();
}

// ------------------------------------------------------------ UI
const $ = (id) => document.getElementById(id);
const ui = {
  menu: $('menu'), pause: $('pause'), speed: $('speed'), gear: $('gear'), rpm: $('rpmfill'),
  lap: $('lap'), time: $('time'), best: $('best'), surf: $('surf'), cd: $('countdown'), msg: $('msg'),
  split: $('split'), mini: $('minimap'), touch: $('touch'), sound: $('soundbtn'),
};
if (isTouch) document.body.classList.add('touch');
$('play').addEventListener('click', startRace);
$('resume').addEventListener('click', () => togglePause(false));
$('restart').addEventListener('click', startRace);
for (const el of document.querySelectorAll('[data-touch]')) input.bindTouch(el, el.dataset.touch);
input.bindSteerPad($('steerpad'), $('t-left'), $('t-right'));
// iOS: sin zoom por pellizco ni doble toque, sin menú de mantener presionado
for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || !e.target.closest?.('.card')) e.preventDefault(); }, { passive: false });
input.bindTap($('t-reset'), 'reset');
input.bindTap($('t-cam'), 'camera');
input.bindTap($('t-pause'), 'pause');

let camMode = 0;
let muted = false;
input.on('reset', () => { if (race.state === 'racing') resetToTrack(); });
input.on('camera', () => { camMode = (camMode + 1) % 3; });
input.on('mute', () => { muted = !muted; audio.setMuted(muted); });
input.on('pause', () => togglePause());
ui.sound.addEventListener('click', () => { muted = !muted; audio.setMuted(muted); ui.sound.textContent = muted ? '🔇' : '🔊'; });

function togglePause(force) {
  if (race.state === 'menu') return;
  const pausing = force ?? race.state !== 'paused';
  if (pausing && race.state !== 'paused') { race.prevState = race.state; race.state = 'paused'; ui.pause.classList.remove('hidden'); audio.ctx?.suspend(); }
  else if (!pausing && race.state === 'paused') { race.state = race.prevState; ui.pause.classList.add('hidden'); audio.start(); }
}
document.addEventListener('visibilitychange', () => { if (document.hidden && (race.state === 'racing' || race.state === 'countdown')) togglePause(true); });

let msgTimer = 0;
function flash(text, secs = 1.6) { ui.msg.textContent = text; ui.msg.classList.add('show'); msgTimer = secs; }

const fmt = (t) => {
  if (t == null) return '--:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
};

// minimapa: se dibuja una vez el trazado
const mini = ui.mini, mctx = mini.getContext('2d');
const miniBg = document.createElement('canvas');
function drawMiniBg() {
  const W = (mini.width = miniBg.width = 300), H = (mini.height = miniBg.height = 300);
  const c = miniBg.getContext('2d');
  const P = world.track.points;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of P) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const s = 260 / Math.max(maxX - minX, maxZ - minZ);
  miniBg.map = (x, z) => [W / 2 + (x - (minX + maxX) / 2) * s, H / 2 + (z - (minZ + maxZ) / 2) * s];
  const path = () => { c.beginPath(); P.forEach((p, i) => { const [x, y] = miniBg.map(p.x, p.z); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); };
  c.lineJoin = 'round';
  path(); c.strokeStyle = '#1b1724'; c.lineWidth = 16; c.stroke();
  path(); c.strokeStyle = '#fff8ec'; c.lineWidth = 9; c.stroke();
  const [sx, sy] = miniBg.map(P[0].x, P[0].z);
  c.fillStyle = '#ff4b3e'; c.beginPath(); c.arc(sx, sy, 9, 0, 7); c.fill(); c.lineWidth = 3; c.strokeStyle = '#1b1724'; c.stroke();
}
drawMiniBg();
function drawMini() {
  mctx.clearRect(0, 0, 300, 300);
  mctx.drawImage(miniBg, 0, 0);
  const [x, y] = miniBg.map(car.pos.x, car.pos.z);
  const f = car.forward;
  const a = Math.atan2(f.z, f.x);
  mctx.save(); mctx.translate(x, y); mctx.rotate(a);
  mctx.beginPath(); mctx.moveTo(14, 0); mctx.lineTo(-9, 9); mctx.lineTo(-5, 0); mctx.lineTo(-9, -9); mctx.closePath();
  mctx.fillStyle = '#ff7a1a'; mctx.fill(); mctx.lineWidth = 3.5; mctx.strokeStyle = '#1b1724'; mctx.stroke();
  mctx.restore();
}

// ------------------------------------------------------------ cámara
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const _tmp = new THREE.Vector3(), _dir = new THREE.Vector3(), _lookT = new THREE.Vector3();
let camInit = false, shake = 0;
function updateCamera(dt) {
  const f = car.forward;
  _dir.set(f.x, 0, f.z).normalize();
  // en derrape la cámara mira más hacia donde va el auto (sensación de cruce)
  if (car.speed > 6) {
    _tmp.set(car.vel.x, 0, car.vel.z).normalize();
    if (_tmp.dot(_dir) > -0.2) _dir.lerp(_tmp, 0.35).normalize();
  }
  let dist = 6.6, height = 2.5, lookAhead = 3.5, lookUp = 0.9;
  if (camMode === 1) { dist = 10; height = 4.2; lookAhead = 2; lookUp = 0.6; }
  const target = _tmp.copy(car.pos).addScaledVector(_dir, -dist);
  target.y = Math.max(car.pos.y + height, world.heightAt(target.x, target.z) + 1.2);
  _lookT.copy(car.pos).addScaledVector(_dir, lookAhead); _lookT.y += lookUp;

  if (camMode === 2) {
    // cámara capó
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(car.q);
    camera.position.copy(car.pos).addScaledVector(up, 0.75).addScaledVector(f, 0.6);
    _lookT.copy(car.pos).addScaledVector(up, 0.6).addScaledVector(f, 20);
    camera.up.copy(up);
    camera.lookAt(_lookT);
    camera.fov = 72;
    camera.updateProjectionMatrix();
    camInit = false;
    return;
  }
  camera.up.set(0, 1, 0);
  if (!camInit) { camPos.copy(target); camLook.copy(_lookT); camInit = true; }
  const k = 1 - Math.exp(-dt * 6.5);
  camPos.lerp(target, k);
  camLook.lerp(_lookT, 1 - Math.exp(-dt * 12));
  shake = Math.max(shake * Math.exp(-dt * 8), car.impact > 4 ? Math.min(0.5, car.impact * 0.04) : 0);
  camera.position.copy(camPos);
  if (shake > 0.01) camera.position.add(_tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shake));
  camera.lookAt(camLook);
  const fov = 60 + Math.min(14, car.speed * 0.28);
  camera.fov += (fov - camera.fov) * Math.min(1, dt * 3);
  camera.updateProjectionMatrix();
}

// ------------------------------------------------------------ carrera
function updateRace(dt) {
  if (race.state === 'countdown') {
    race.countdown -= dt;
    const n = Math.ceil(race.countdown);
    ui.cd.textContent = race.countdown > 0.2 ? (n > 3 ? '' : String(n)) : '¡YA!';
    ui.cd.classList.toggle('go', race.countdown <= 0.2);
    if (race.countdown <= 0) { race.state = 'racing'; race.lapStart = performance.now() / 1000; setTimeout(() => (ui.cd.textContent = ''), 700); }
    return;
  }
  if (race.state !== 'racing') return;
  race.time += dt;
  const n = world.nearestTrackIndex(car.pos.x, car.pos.z, race.trackIdx);
  const prev = race.trackIdx;
  race.trackIdx = n.index;

  // sentido contrario
  const t = world.track.tangents[n.index];
  const along = car.vel.x * t.x + car.vel.z * t.z;
  race.wrongWay = along < -4 ? race.wrongWay + dt : 0;
  if (race.wrongWay > 1.2) flash('¡Contramano!', 0.3);

  // checkpoints en orden
  const target = cpIndex[race.nextCp % CPS];
  const passed = (a, b, c) => { // ¿cruzamos c yendo de a a b (avanzando)?
    const d1 = (c - a + M) % M, d2 = (b - a + M) % M;
    return d2 > 0 && d2 < M / 4 && d1 > 0 && d1 <= d2;
  };
  if (n.dist < 40 && passed(prev, n.index, target)) {
    if (race.nextCp % CPS === 0) {
      // vuelta completa
      const lt = race.time;
      race.lapTimes.push(lt);
      const isBest = race.best == null || lt < race.best;
      if (isBest) { race.best = lt; saveBest(lt); }
      flash(isBest ? `¡Récord! ${fmt(lt)}` : `Vuelta ${race.lap}: ${fmt(lt)}`, 2.6);
      race.lap++; race.time = 0; race.nextCp = 1;
    } else {
      race.nextCp++;
    }
  }

  // auto-rescate si quedó volcado
  if (car.isFlipped() && car.speed < 3) race.flippedTime += dt; else race.flippedTime = 0;
  if (race.flippedTime > 2) { resetToTrack(); race.flippedTime = 0; }
  // fuera del mapa
  if (Math.abs(car.pos.x) > 690 || Math.abs(car.pos.z) > 690 || car.pos.y < -200) resetToTrack();
}

// ------------------------------------------------------------ efectos
const _wp = new THREE.Vector3();
function updateEffects(dt) {
  for (const w of car.wheels) {
    if (!w.contact) continue;
    const S = SURFACES[w.surf];
    const loose = w.surf !== 2;
    const amount = loose ? w.slipVel * 0.6 + car.speed * 0.12 : Math.max(0, w.slipVel - 4) * 0.8;
    let count = Math.min(4, amount * dt * (loose ? 1.6 : 1.2));
    while (count > 0) {
      if (Math.random() < count) {
        _wp.copy(w.contactPoint);
        dust.emit(
          _wp.x + (Math.random() - 0.5) * 0.4, _wp.y + 0.15, _wp.z + (Math.random() - 0.5) * 0.4,
          -car.vel.x * 0.15 + (Math.random() - 0.5) * 2, 1 + Math.random() * 1.5, -car.vel.z * 0.15 + (Math.random() - 0.5) * 2,
          S.dust, loose ? 0.45 + Math.random() * 0.35 : 0.6, loose ? 0.7 + Math.random() * 0.5 : 1.2,
        );
      }
      count -= 1;
    }
  }
  dust.update(dt, renderer.domElement.height / renderer.getPixelRatio());
}

// ------------------------------------------------------------ HUD
let hudT = 0;
function updateHud(dt) {
  hudT += dt;
  if (hudT < 1 / 20) return;
  hudT = 0;
  ui.speed.textContent = Math.round(Math.abs(car.fwdSpeed) * 3.6);
  ui.gear.textContent = car.gear === -1 ? 'R' : car.gear;
  ui.rpm.style.transform = `scaleX(${Math.min(1, car.rpm / 7600).toFixed(3)})`;
  ui.rpm.classList.toggle('red', car.rpm > 7000);
  ui.lap.textContent = `Vuelta ${race.lap}`;
  ui.time.textContent = fmt(race.state === 'menu' ? null : race.time);
  ui.best.textContent = `Mejor ${fmt(race.best)}`;
  const counts = [0, 0, 0];
  for (const w of car.wheels) if (w.contact) counts[w.surf]++;
  const s = counts.indexOf(Math.max(...counts));
  ui.surf.textContent = SURFACES[s].name;
  ui.surf.dataset.s = s;
  if (msgTimer > 0) { msgTimer -= 1 / 20; if (msgTimer <= 0) ui.msg.classList.remove('show'); }
  drawMini();
}

// ------------------------------------------------------------ loop
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
placeCarAt(0, 14);

// ------------------------------------------------------------ calidad adaptativa
// Mide el tiempo de cuadro y baja la calidad en teléfonos lentos.
const quality = { level: 0, acc: 0, n: 0, wait: 2, maxRatio: renderer.getPixelRatio() };
const QUALITY_STEPS = [
  () => renderer.setPixelRatio(Math.max(1, quality.maxRatio * 0.75)),
  () => { renderer.setPixelRatio(1); sun.shadow.mapSize.set(512, 512); sun.shadow.map?.dispose(); sun.shadow.map = null; },
  () => { renderer.shadowMap.enabled = false; scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; }); },
  () => { renderer.setPixelRatio(0.75); scene.fog.far = 600; camera.far = 1200; camera.updateProjectionMatrix(); },
];
function adaptQuality(rawDt) {
  if (race.state !== 'racing' || quality.level >= QUALITY_STEPS.length) return;
  if (quality.wait > 0) { quality.wait -= rawDt; return; }
  quality.acc += rawDt; quality.n++;
  if (quality.acc >= 2) {
    const fps = quality.n / quality.acc;
    quality.acc = 0; quality.n = 0;
    if (fps < 45) { QUALITY_STEPS[quality.level++](); resize(); quality.wait = 1; }
    else quality.level = QUALITY_STEPS.length; // va bien: no tocar más
  }
}

let last = performance.now();
let menuOrbit = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = (now - last) / 1000;
  const dt = Math.min(0.05, rawDt);
  last = now;
  adaptQuality(rawDt);
  input.update(dt);

  if (race.state === 'racing' || race.state === 'countdown') {
    car.update(dt, input, world, race.state === 'countdown');
    updateRace(dt);
    updateCamera(dt);
  } else if (race.state === 'menu') {
    // cámara orbitando el auto en el menú
    car.update(dt, { steer: 0, throttle: 0, brake: 0, handbrake: 1 }, world, true);
    menuOrbit += dt * 0.25;
    camera.position.set(car.pos.x + Math.cos(menuOrbit) * 8, car.pos.y + 2.6, car.pos.z + Math.sin(menuOrbit) * 8);
    camera.lookAt(car.pos.x, car.pos.y + 0.6, car.pos.z);
    camInit = false;
  }
  car.syncVisual(race.state === 'paused' ? 0 : dt);
  if (race.state !== 'paused') updateEffects(dt);
  audio.update(car);
  updateHud(dt);

  sun.target.position.copy(car.pos);
  sun.position.copy(car.pos).addScaledVector(SUN_DIR, 120);
  world.sky.position.copy(camera.position);
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// acceso para pruebas automáticas
window.__rallee = { car, world, race, input, startRace, quality, renderer };
