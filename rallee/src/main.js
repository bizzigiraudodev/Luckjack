import * as THREE from 'three';
import { World, SURFACES, DEFAULT_MIX, randomSeed } from './world.js';
import { Car } from './car.js';
import { CAR_MODELS } from './cars.js';
import { loadCarModels } from './carmodels.js';
import { Input } from './input.js';
import { Dust } from './effects.js';
import { CarAudio } from './audio.js';
import { buildPacenotes, noteIcon, CoDriver } from './pacenotes.js';
import { Tuning } from './tuning.js';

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
scene.add(new THREE.HemisphereLight(0xdff2ff, 0x6a8a4a, 1.2));
const sun = new THREE.DirectionalLight(0xfff2dc, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 260 });
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(0.45, 1, 0.3).normalize();

const OPT_KEY = 'rallee.opts.v1';
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin storage */ } },
};
const opts = { gearbox: 'auto', codriver: 'voice', assist: 'simcade', car: 'awd', ...store.get(OPT_KEY, {}) };
if (!CAR_MODELS[opts.car]) opts.car = 'awd';
opts.mix = normMix(opts.mix || DEFAULT_MIX);

// semilla del tramo: ?tramo=123 en la URL, o la última usada, o una nueva al azar
const urlSeed = parseInt(new URLSearchParams(location.search).get('tramo'), 10);
opts.seed = Number.isFinite(urlSeed) && urlSeed > 0 ? urlSeed : (opts.seed > 0 ? opts.seed : randomSeed());
let world = new World(scene, opts.seed);
const car = new Car(scene, CAR_MODELS[opts.car]);
const input = new Input();
const dust = new Dust(scene);
const audio = new CarAudio();
const codriver = new CoDriver();
let tuning = new Tuning(car, input);
// modelos 3D: mientras cargan se ve la carrocería simple; al terminar se reemplaza
loadCarModels(CAR_MODELS).then(() => car.rebuildMesh()).catch((e) => console.warn('No se pudieron cargar los modelos 3D', e));

// ------------------------------------------------------------ tramo
let M = world.track.count;
let STAGE = world.stage;
let SPLITS = [0.25, 0.5, 0.75].map((f) => Math.floor(f * STAGE.length));

/** Porcentajes enteros que suman 100. */
function normMix(m) {
  const g = Math.max(0, +m.gravel || 0), d = Math.max(0, +m.dirt || 0), t = Math.max(0, +m.tarmac || 0);
  const s = g + d + t;
  if (!s) return { ...DEFAULT_MIX };
  const gr = Math.round((g / s) * 100), dr = Math.round((d / s) * 100);
  return { gravel: gr, dirt: dr, tarmac: 100 - gr - dr };
}

// notas: si una curva se puede cortar se decide una sola vez (las piedras puestas después no cuentan)
let notes = [], cutMap = null, noCut = [], curvature = new Float32Array(1);
function rebuildNotes() {
  world.setSurfaceMix(opts.mix);
  ({ notes, curvature } = buildPacenotes(world.track, STAGE.start, STAGE.length, world, cutMap));
  if (!cutMap) {
    cutMap = new Map(notes.filter((n) => n.kind === 'corner').map((n) => [n.at, n.cut]));
    world.addCutMarkers(notes.filter((n) => n.kind === 'corner' && !n.cut).map((n) => ({ index: (STAGE.start + n.apex) % M, side: n.side })));
  }
  noCut = notes.filter((n) => n.kind === 'corner' && !n.cut);
}
rebuildNotes();

// récord por auto y por mezcla de superficies
const storeKey = () => `rallee.stage.v3.${opts.seed}.${opts.car}.${opts.mix.gravel}-${opts.mix.dirt}-${opts.mix.tarmac}`;
let record = store.get(storeKey(), null); // { time, splits: [] }

const race = {
  state: 'menu', // menu | countdown | racing | finished | paused
  countdown: 0, time: 0, trackIdx: 0,
  progress: 0, // metros recorridos válidos
  splitTimes: [], nextSplit: 0,
  callIdx: 0, showIdx: 0,
  wrongWay: 0, flippedTime: 0, finishT: 0,
  penalties: [], penTotal: 0, cutIdx: 0,
};

// ------------------------------------------------------------ penalizaciones
const fmtS = (x) => x.toFixed(1).replace('.', ',');
function penalize(kind, why, secs, detail = '') {
  race.penalties.push({ kind, why, secs, at: race.time });
  race.penTotal += secs;
  race.time += secs;
  flash(`${why}${detail} <span class="bad">+${fmtS(secs)} s</span>`, 2.2);
  ui.pen.textContent = `+${fmtS(race.penTotal)} s pen.`;
}

/**
 * Corte de curva en una "no cortar": se estima el tiempo ganado y se penaliza en proporción.
 * Ir por adentro de una curva de radio R a e metros más adentro acorta el recorrido en e/R
 * por cada metro de camino: ganancia ≈ ∫ e·κ·dt (κ = curvatura del tramo en ese punto).
 * Solo cuenta lo que pasa del margen permitido (calzada + 0,8 m para el centro del auto).
 */
const CUT_MARGIN = 0.8, CUT_FACTOR = 1.5, CUT_MIN = 0.05;
const _rel = new THREE.Vector3();
function settleCut(c) {
  if (c.settled) return;
  c.settled = true;
  const gain = c.gain || 0;
  if (gain < CUT_MIN) { if (gain > 0.005) flash('Corte leve · <span class="good">sin penalización</span>', 1.4); return; }
  const secs = Math.max(0.1, Math.ceil(gain * CUT_FACTOR * 10) / 10);
  penalize('cut', 'Corte de curva', secs, ` · ganaste ${fmtS(gain)} s`);
  race.penalties[race.penalties.length - 1].gain = gain;
}
function checkCut(dt, idx, j) {
  while (race.cutIdx < noCut.length && noCut[race.cutIdx].end + 8 < j) settleCut(noCut[race.cutIdx++]);
  const c = noCut[race.cutIdx];
  if (!c || j < c.at - 4) return;
  const p = world.track.points[idx], t = world.track.tangents[idx];
  _rel.copy(car.pos).sub(p);
  const lat = _rel.x * t.z - _rel.z * t.x; // + = izquierda
  const e = Math.abs(lat) - (world.halfW + CUT_MARGIN);
  if (Math.sign(lat) !== c.side || e <= 0 || car.speed < 1) return;
  const along = Math.max(0, car.vel.x * t.x + car.vel.z * t.z);
  const k = Math.abs(curvature[Math.max(0, Math.min(curvature.length - 1, j))]);
  c.gain = (c.gain || 0) + Math.min(e, 25) * k * (along / car.speed) * dt;
}

function stageDist(idx) {
  let j = (idx - STAGE.start + M) % M;
  if (j > STAGE.length + 40) j -= M; // detrás de la largada
  return j;
}

function placeCarAt(idx, back = 0) {
  const i = (idx - back + M) % M;
  const p = world.track.points[i], t = world.track.tangents[i];
  car.reset(new THREE.Vector3(p.x, world.heightAt(p.x, p.z) + 0.75, p.z), Math.atan2(t.x, t.z));
  race.trackIdx = i;
}

function resetToTrack() {
  const n = world.nearestTrackIndex(car.pos.x, car.pos.z, race.trackIdx, 200);
  placeCarAt(n.index);
  penalize('reset', 'Recolocación', 5);
}

function applyOpts() {
  car.manual = opts.gearbox === 'manual';
  codriver.enabled = opts.codriver === 'voice';
  document.body.classList.toggle('manual', car.manual);
  for (const seg of document.querySelectorAll('.seg')) {
    for (const b of seg.children) b.classList.toggle('sel', opts[seg.dataset.opt] === b.dataset.v);
  }
  store.set(OPT_KEY, opts);
}

function startStage() {
  applyOpts();
  placeCarAt(STAGE.start, 12);
  car.gear = 1;
  Object.assign(race, { state: 'countdown', countdown: 4, time: 0, progress: -12, splitTimes: [], nextSplit: 0, callIdx: 0, showIdx: 0, wrongWay: 0, flippedTime: 0, penalties: [], penTotal: 0, cutIdx: 0 });
  for (const n of noCut) { n.gain = 0; n.settled = false; }
  ui.pen.textContent = '';
  for (const id of ['menu', 'pause', 'results']) $(id).classList.add('hidden');
  ui.hud.classList.remove('hidden-hud');
  document.body.classList.add('racing');
  ui.delta.textContent = ''; ui.delta.className = 'delta';
  audio.start();
  codriver.unlock();
  codriver.stop();
  renderNotes(true);
  // el copiloto lee la primera nota en la cuenta regresiva
  setTimeout(() => { if (race.state === 'countdown') callNotes(true); }, 600);
}

function toMenu() {
  race.state = 'menu';
  codriver.stop();
  for (const id of ['pause', 'results']) $(id).classList.add('hidden');
  $('menu').classList.remove('hidden');
  ui.hud.classList.add('hidden-hud');
  document.body.classList.remove('racing');
  placeCarAt(STAGE.start, 12);
  refreshMenu();
}

// ------------------------------------------------------------ UI
const $ = (id) => document.getElementById(id);
const ui = {
  hud: $('hud'), time: $('time'), delta: $('delta'), best: $('best'), notes: $('notes'),
  progFill: $('prog-fill'), progCar: $('prog-car'), cd: $('countdown'), msg: $('msg'), wrong: $('wrongway'), pen: $('pen'),
};
if (isTouch) document.body.classList.add('touch');

const fmt = (t) => {
  if (t == null || !Number.isFinite(t)) return '–:––.–––';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
};
const fmtDelta = (d) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;

function stageLabels() {
  $('stage-name').textContent = STAGE.name;
  $('stage-km').textContent = `${(STAGE.length / 1000).toFixed(2)} km`;
  $('menu-stage').textContent = STAGE.name;
  $('res-stage').textContent = STAGE.name;
  $('menu-seed').textContent = `Tramo #${opts.seed}`;
  }
stageLabels();

/** Genera otro tramo (terreno, trazado, decorado, notas) sin recargar la página. */
function loadStage(seed) {
  seed = Math.max(1, Math.min(999999, Math.floor(seed) || 1));
  world.dispose();
  opts.seed = seed;
  world = new World(scene, seed);
  M = world.track.count;
  STAGE = world.stage;
  SPLITS = [0.25, 0.5, 0.75].map((f) => Math.floor(f * STAGE.length));
  cutMap = null;
  rebuildNotes();
  store.set(OPT_KEY, opts);
  try { const u = new URL(location.href); u.searchParams.set('tramo', seed); history.replaceState(null, '', u); } catch { /* sin history */ }
  stageLabels();
  placeCarAt(STAGE.start, 12);
  refreshMenu();
}
function mixBar(el, mix) {
  el.innerHTML = [['gravel', 'Ripio'], ['dirt', 'Tierra'], ['tarmac', 'Asfalto']].filter(([k]) => mix[k] > 0)
    .map(([k, name]) => `<span class="mx ${k}" style="flex:${mix[k]}">${mix[k] >= 28 ? `${name} ${mix[k]}%` : `${mix[k]}%`}</span>`).join('');
}
function refreshMenu() {
  record = store.get(storeKey(), null);
  const corners = notes.filter((n) => n.kind === 'corner');
  $('menu-meta').textContent = `${(STAGE.length / 1000).toFixed(2)} km · ${corners.length} curvas · ${corners.filter((n) => !n.cut).length} sin corte`;
  mixBar($('menu-mix'), opts.mix);
  const m = CAR_MODELS[opts.car];
  $('car-info').innerHTML = `<b>${m.name}</b> · ${m.kind}<div class="car-blurb">${m.blurb}</div>`;
  $('menu-best').textContent = record ? `Récord ${fmt(record.time)}` : 'Sin récord todavía';
  ui.best.textContent = record ? `Récord ${fmt(record.time)}` : '';
}
refreshMenu();

for (const seg of document.querySelectorAll('.seg')) {
  for (const b of seg.children) b.addEventListener('click', () => {
    opts[seg.dataset.opt] = b.dataset.v;
    if (seg.dataset.opt === 'assist') { tuning.preset(b.dataset.v); renderTune(); }
    if (seg.dataset.opt === 'car') { selectCar(b.dataset.v); return; }
    applyOpts();
  });
}
applyOpts();
$('play').addEventListener('click', startStage);

function selectCar(id) {
  opts.car = id;
  car.setModel(CAR_MODELS[id]);
  car.manual = opts.gearbox === 'manual';
  tuning = new Tuning(car, input);
  tuning.preset(opts.assist);
  placeCarAt(STAGE.start, 12);
  applyOpts();
  refreshMenu();
}

// ------------------------------------------------------------ superficies del tramo
const SURF_KEYS = ['gravel', 'dirt', 'tarmac'];
let draftMix = { ...opts.mix };
function renderSurf() {
  for (const k of SURF_KEYS) { $('sf-' + k).value = draftMix[k]; $('sv-' + k).textContent = `${draftMix[k]} %`; }
  mixBar($('surf-bar'), draftMix);
}
$('surf-list').addEventListener('input', (e) => {
  const key = e.target.dataset?.key;
  if (!key) return;
  // mover uno reparte el resto entre los otros dos, manteniendo su proporción
  const v = Math.round(+e.target.value / 5) * 5;
  const others = SURF_KEYS.filter((k) => k !== key);
  const rest = 100 - v, sumO = others.reduce((a, k) => a + draftMix[k], 0);
  const a = sumO ? Math.round((draftMix[others[0]] / sumO) * rest / 5) * 5 : Math.round(rest / 10) * 5;
  draftMix = { ...draftMix, [key]: v, [others[0]]: a, [others[1]]: rest - a };
  renderSurf();
});
for (const b of document.querySelectorAll('[data-mix]')) b.addEventListener('click', () => {
  const [g, d, t] = b.dataset.mix.split(',').map(Number);
  draftMix = { gravel: g, dirt: d, tarmac: t };
  renderSurf();
});
$('open-surf').addEventListener('click', () => { draftMix = { ...opts.mix }; $('seed-in').value = opts.seed; renderSurf(); $('menu').classList.add('hidden'); $('surface').classList.remove('hidden'); });
$('seed-rand').addEventListener('click', () => { $('seed-in').value = randomSeed(); });
$('seed-in').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
$('new-stage').addEventListener('click', () => {
  const b = $('new-stage'); b.textContent = 'Generando…'; b.disabled = true;
  setTimeout(() => { loadStage(randomSeed()); b.textContent = 'Nuevo tramo 🎲'; b.disabled = false; }, 30); // deja pintar el aviso antes de generar
});
$('surf-close').addEventListener('click', () => {
  const mix = normMix(draftMix);
  const seed = parseInt($('seed-in').value, 10);
  const mixChanged = SURF_KEYS.some((k) => mix[k] !== opts.mix[k]);
  opts.mix = mix;
  if (seed > 0 && seed !== opts.seed) loadStage(seed);
  else if (mixChanged) { store.set(OPT_KEY, opts); rebuildNotes(); }
  $('surface').classList.add('hidden'); $('menu').classList.remove('hidden');
  refreshMenu();
});

// ------------------------------------------------------------ taller de manejo
let tuneFrom = 'menu';
function renderTune() {
  let html = '', group = '';
  for (const t of tuning.list) {
    if (t.group !== group) { group = t.group; html += `<div class="tune-group">${group}</div>`; }
    const v = tuning.values[t.key];
    if (t.type === 'bool') {
      html += `<div class="tune-row bool"><label id="lb-${t.key}">${t.label}</label><button class="toggle" role="switch" aria-labelledby="lb-${t.key}" aria-checked="${!!v}" data-key="${t.key}"></button></div>`;
    } else {
      html += `<div class="tune-row"><label for="tn-${t.key}">${t.label}</label><span class="val" id="tv-${t.key}">${t.fmt(v)}</span>` +
        `<input type="range" id="tn-${t.key}" data-key="${t.key}" min="${t.min}" max="${t.max}" step="${t.step}" value="${v}">` +
        (t.hint ? `<div class="hint">${t.hint}</div>` : '') + '</div>';
    }
  }
  $('tune-list').innerHTML = html;
  $('tune-code').value = tuning.exportCode();
  // reflejar ayudas en el selector del menú
  const v = tuning.values;
  opts.assist = v.countersteer === 0 && v.assist === 0 ? 'sim' : 'simcade';
  applyOpts();
}
$('tune-list').addEventListener('input', (e) => {
  const el = e.target, key = el.dataset?.key;
  if (!key || el.type !== 'range') return;
  const t = tuning.list.find((x) => x.key === key), v = parseFloat(el.value);
  tuning.set(key, v); tuning.save();
  $('tv-' + key).textContent = t.fmt(v);
  $('tune-code').value = tuning.exportCode();
});
$('tune-list').addEventListener('click', (e) => {
  const el = e.target.closest('.toggle');
  if (!el) return;
  const v = el.getAttribute('aria-checked') !== 'true';
  tuning.set(el.dataset.key, v); tuning.save();
  el.setAttribute('aria-checked', String(v));
  $('tune-code').value = tuning.exportCode();
});
for (const b of document.querySelectorAll('[data-preset]')) b.addEventListener('click', () => { tuning.preset(b.dataset.preset); renderTune(); tuneMsg('Ayudas aplicadas', 'ok'); });
$('tune-reset').addEventListener('click', () => { tuning.reset(); renderTune(); tuneMsg('Valores de fábrica restablecidos', 'ok'); });
$('tune-copy').addEventListener('click', async () => {
  const code = tuning.exportCode();
  $('tune-code').value = code;
  try { await navigator.clipboard.writeText(code); tuneMsg('Código copiado', 'ok'); }
  catch { $('tune-code').select(); tuneMsg('Seleccioná el código y copialo a mano', ''); }
});
$('tune-load').addEventListener('click', () => {
  const parsed = Tuning.parseCode($('tune-code').value);
  if (!parsed) { tuneMsg('Ese código no es válido (tiene que empezar con RLY2:)', 'err'); return; }
  if (parsed.car !== opts.car) {
    if (race.state !== 'menu') { tuneMsg(`Ese ajuste es del ${CAR_MODELS[parsed.car].name}: cargalo desde el menú`, 'err'); return; }
    selectCar(parsed.car);
  }
  tuning.importDiff(parsed.diff); renderTune(); tuneMsg(`Ajuste cargado en el ${CAR_MODELS[parsed.car].name}`, 'ok');
});
function tuneMsg(text, cls) { const m = $('tune-msg'); m.textContent = text; m.className = 'tune-msg ' + cls; }
function openTune(from) {
  tuneFrom = from;
  $('tune-car').textContent = CAR_MODELS[opts.car].name;
  renderTune();
  $(from).classList.add('hidden');
  $('tune').classList.remove('hidden');
}
$('open-tune').addEventListener('click', () => openTune('menu'));
$('pause-tune').addEventListener('click', () => openTune('pause'));
$('tune-close').addEventListener('click', () => { $('tune').classList.add('hidden'); $(tuneFrom).classList.remove('hidden'); });
renderTune();
$('again').addEventListener('click', startStage);
$('resume').addEventListener('click', () => togglePause(false));
$('restart').addEventListener('click', startStage);
$('tomenu').addEventListener('click', toMenu);
$('res-menu').addEventListener('click', toMenu);

for (const el of document.querySelectorAll('[data-touch]')) input.bindTouch(el, el.dataset.touch);
input.bindSteerPad($('steerpad'), $('t-left'), $('t-right'));
input.bindTap($('t-reset'), 'reset');
input.bindTap($('t-cam'), 'camera');
input.bindTap($('t-pause'), 'pause');
input.bindTap($('t-up'), 'shiftUp');
input.bindTap($('t-down'), 'shiftDown');
for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || !e.target.closest?.('.sheet')) e.preventDefault(); }, { passive: false });

const CAMS = ['Persecución', 'Lejana', 'Capó'];
let camMode = 0, muted = false;
input.on('reset', () => { if (race.state === 'racing') resetToTrack(); });
input.on('camera', () => { camMode = (camMode + 1) % CAMS.length; flash(`Cámara: ${CAMS[camMode]}`, 0.9); });
input.on('mute', () => setMuted(!muted));
input.on('pause', () => togglePause());
input.on('shiftUp', () => { if (car.manual && race.state === 'racing') car.shiftUp(); });
input.on('shiftDown', () => { if (car.manual && race.state === 'racing') car.shiftDown(); });
input.on('repeatNote', () => { const n = notes[race.showIdx]; if (n) codriver.say(n.spoken, true); });
$('soundbtn').addEventListener('click', () => setMuted(!muted));
function setMuted(m) { muted = m; audio.setMuted(m); $('soundbtn').textContent = m ? '🔇' : '🔊'; if (m) codriver.stop(); }

function togglePause(force) {
  if (race.state === 'menu' || race.state === 'finished') return;
  const pausing = force ?? race.state !== 'paused';
  if (pausing && race.state !== 'paused') { race.prevState = race.state; race.state = 'paused'; $('pause').classList.remove('hidden'); audio.ctx?.suspend(); codriver.stop(); }
  else if (!pausing && race.state === 'paused') { race.state = race.prevState; $('pause').classList.add('hidden'); audio.start(); }
}
document.addEventListener('visibilitychange', () => { if (document.hidden && (race.state === 'racing' || race.state === 'countdown')) togglePause(true); });

let msgTimer = 0;
function flash(html, secs = 1.6) { ui.msg.innerHTML = html; ui.msg.classList.add('show'); msgTimer = secs; }

// ------------------------------------------------------------ pacenotes
let renderedIdx = -1;
function renderNotes(force = false) {
  if (!force && renderedIdx === race.showIdx) return;
  renderedIdx = race.showIdx;
  const list = notes.slice(race.showIdx, race.showIdx + 3);
  ui.notes.innerHTML = list.map((n, k) => {
    const word = n.kind !== 'corner';
    const cls = ['note', k === 0 ? 'now pop' : '', word ? 'word' : '', n.caution ? 'caution' : ''].join(' ');
    const linkTxt = n.link === 'y' ? 'y' : n.link === 'entra' ? 'entra' : n.link === 'larga recta' ? 'recta' : n.link ? `${n.link} m` : '';
    const cut = n.kind === 'corner' ? `<div class="cut ${n.cut ? 'yes' : 'no'}">${n.cut ? 'CORTA' : 'NO CORTAR'}</div>` : '';
    return `<div class="${cls}">${noteIcon(n, k === 0 ? 64 : 44)}<div class="big">${n.label.big}</div>${n.label.small ? `<div class="small">${n.label.small}</div>` : ''}${cut}${k === 0 ? '<div class="dist" id="note-dist"></div>' : `<div class="link">${linkTxt}</div>`}</div>`;
  }).join('');
}

function callNotes(force = false) {
  // distancia de lectura: más lejos cuanto más rápido (≈ 3,4 s de anticipación)
  const callDist = force ? 120 : 45 + car.speed * 3.4;
  if (race.callIdx >= notes.length) return;
  let n = notes[race.callIdx];
  if (n.at - race.progress > callDist) return;
  let text = n.spoken;
  race.callIdx++;
  // encadenar notas pegadas ("y", "entra")
  while ((n.link === 'y' || n.link === 'entra') && race.callIdx < notes.length) {
    n = notes[race.callIdx++];
    text += ' ' + n.spoken;
  }
  codriver.say(text);
}

// ------------------------------------------------------------ tacómetro (SVG)
const MAX_RPM = 8000, A0 = 135, SWEEP = 270;
const polar = (r, deg) => { const a = (deg * Math.PI) / 180; return [100 + r * Math.cos(a), 100 + r * Math.sin(a)]; };
(function buildTach() {
  let s = '<svg viewBox="0 0 200 200"><circle class="face" cx="100" cy="100" r="96"/>';
  const [rx0, ry0] = polar(84, A0 + (7000 / MAX_RPM) * SWEEP), [rx1, ry1] = polar(84, A0 + SWEEP);
  s += `<path class="red" d="M${rx0} ${ry0} A84 84 0 0 1 ${rx1} ${ry1}"/>`;
  for (let r = 0; r <= MAX_RPM; r += 500) {
    const deg = A0 + (r / MAX_RPM) * SWEEP, major = r % 1000 === 0;
    const [x0, y0] = polar(major ? 76 : 80, deg), [x1, y1] = polar(88, deg);
    s += `<line class="tk ${major ? 'major' : ''}" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"/>`;
    if (major) { const [tx, ty] = polar(64, deg); s += `<text class="num" x="${tx}" y="${ty}">${r / 1000}</text>`; }
  }
  for (let i = 0; i < 5; i++) s += `<circle class="shift-light" id="sl${i}" cx="${80 + i * 10}" cy="66" r="3.5"/>`;
  s += '<line id="needle" class="needle" x1="100" y1="100" x2="100" y2="22"/><circle class="hub" cx="100" cy="100" r="6"/>';
  s += '<text id="t-gear" class="gear" x="100" y="96">1</text><text id="t-spd" class="spd" x="100" y="140">0</text><text class="unit" x="100" y="154">KM/H</text>';
  s += '<text id="t-mode" class="mode" x="100" y="178">AUTO</text></svg>';
  $('tach').innerHTML = s;
})();
const tachEls = { needle: $('needle'), gear: $('t-gear'), spd: $('t-spd'), mode: $('t-mode'), lights: [0, 1, 2, 3, 4].map((i) => $('sl' + i)) };
let needleRpm = 900;

// ------------------------------------------------------------ cámara
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const _tmp = new THREE.Vector3(), _dir = new THREE.Vector3(), _lookT = new THREE.Vector3(), _up = new THREE.Vector3();
let camInit = false, shake = 0;
function updateCamera(dt) {
  const f = car.forward;
  if (camMode === 2) {
    _up.set(0, 1, 0).applyQuaternion(car.q);
    camera.position.copy(car.pos).addScaledVector(_up, 0.78).addScaledVector(f, 0.55);
    _lookT.copy(car.pos).addScaledVector(_up, 0.62).addScaledVector(f, 20);
    camera.up.copy(_up);
    camera.lookAt(_lookT);
    camera.fov = 74; camera.updateProjectionMatrix();
    camInit = false;
    return;
  }
  _dir.set(f.x, 0, f.z).normalize();
  if (car.speed > 6) {
    _tmp.set(car.vel.x, 0, car.vel.z).normalize();
    if (_tmp.dot(_dir) > -0.2) _dir.lerp(_tmp, 0.3).normalize();
  }
  const [dist, height, ahead, lookUp] = camMode === 1 ? [9.5, 3.8, 2, 0.6] : [5.6, 1.9, 4, 0.85];
  const target = _tmp.copy(car.pos).addScaledVector(_dir, -dist);
  target.y = Math.max(car.pos.y + height, world.heightAt(target.x, target.z) + 1.1);
  _lookT.copy(car.pos).addScaledVector(_dir, ahead); _lookT.y += lookUp;
  camera.up.set(0, 1, 0);
  if (!camInit) { camPos.copy(target); camLook.copy(_lookT); camInit = true; }
  camPos.lerp(target, 1 - Math.exp(-dt * 7));
  camLook.lerp(_lookT, 1 - Math.exp(-dt * 12));
  shake = Math.max(shake * Math.exp(-dt * 8), car.impact > 4 ? Math.min(0.5, car.impact * 0.04) : 0);
  // vibración leve en ripio
  const onGravel = car.wheels.some((w) => w.contact && w.surf !== 2);
  const rumble = onGravel ? Math.min(0.035, car.speed * 0.0012) : 0;
  camera.position.copy(camPos);
  const sh = shake + rumble;
  if (sh > 0.005) camera.position.add(_tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(sh));
  camera.lookAt(camLook);
  const fov = 62 + Math.min(14, car.speed * 0.28);
  camera.fov += (fov - camera.fov) * Math.min(1, dt * 3);
  camera.updateProjectionMatrix();
}

// ------------------------------------------------------------ carrera
function updateRace(dt) {
  if (race.state === 'countdown') {
    race.countdown -= dt;
    const lit = Math.max(0, Math.min(3, Math.ceil(4 - race.countdown) - 1));
    const go = race.countdown <= 0;
    ui.cd.innerHTML = [0, 1, 2].map((i) => `<div class="lamp ${go ? 'green' : i < lit ? 'red' : ''}"></div>`).join('');
    if (go) {
      race.state = 'racing';
      setTimeout(() => { if (race.state === 'racing') ui.cd.innerHTML = ''; }, 800);
    }
    return;
  }
  if (race.state === 'finished') {
    race.finishT += dt;
    if (race.finishT > 1.6 && $('results').classList.contains('hidden')) showResults();
    return;
  }
  if (race.state !== 'racing') return;
  race.time += dt;

  const n = world.nearestTrackIndex(car.pos.x, car.pos.z, race.trackIdx);
  race.trackIdx = n.index;
  const j = stageDist(n.index);
  // solo se avanza de a poco: evita "atajos" que salten el tramo
  if (n.dist < 30 && j > race.progress && (j - race.progress < 40 || (n.dist < world.halfW + 2 && j - race.progress < 250))) race.progress = j;

  checkCut(dt, n.index, j);

  const t = world.track.tangents[n.index];
  const along = car.vel.x * t.x + car.vel.z * t.z;
  race.wrongWay = along < -3 ? race.wrongWay + dt : 0;
  ui.wrong.classList.toggle('show', race.wrongWay > 1);

  // parciales
  if (race.nextSplit < SPLITS.length && race.progress >= SPLITS[race.nextSplit]) {
    const k = race.nextSplit++;
    race.splitTimes[k] = race.time;
    const ref = record?.splits?.[k];
    if (ref != null) {
      const d = race.time - ref;
      ui.delta.textContent = fmtDelta(d);
      ui.delta.className = 'delta ' + (d <= 0 ? 'good' : 'bad');
      flash(`Parcial ${k + 1}  ${fmt(race.time)}  <span class="${d <= 0 ? 'good' : 'bad'}">${fmtDelta(d)}</span>`, 2.2);
    } else flash(`Parcial ${k + 1}  ${fmt(race.time)}`, 2.2);
  }

  // copiloto
  callNotes();
  while (race.showIdx < notes.length - 1 && notes[race.showIdx].end < race.progress - 2) race.showIdx++;
  renderNotes();

  // meta
  if (race.progress >= STAGE.length - 1) finishStage();

  if (car.isFlipped() && car.speed < 3) race.flippedTime += dt; else race.flippedTime = 0;
  if (race.flippedTime > 2.5) { resetToTrack(); race.flippedTime = 0; }
  if (Math.abs(car.pos.x) > 690 || Math.abs(car.pos.z) > 690 || car.pos.y < -200) resetToTrack();
}

function finishStage() {
  while (race.cutIdx < noCut.length) settleCut(noCut[race.cutIdx++]);
  race.state = 'finished';
  race.finishT = 0;
  race.final = race.time;
  ui.wrong.classList.remove('show');
  const prev = record;
  race.wasRecord = !prev || race.final < prev.time;
  race.prevRecord = prev;
  if (race.wasRecord) { record = { time: race.final, splits: race.splitTimes.slice() }; store.set(storeKey(), record); }
  const d = prev ? race.final - prev.time : null;
  flash(`META  ${fmt(race.final)}${d != null ? `  <span class="${d <= 0 ? 'good' : 'bad'}">${fmtDelta(d)}</span>` : ''}`, 3);
  codriver.say(race.wasRecord ? 'Meta. ¡Récord del tramo!' : 'Meta.', true);
}

function showResults() {
  document.body.classList.remove('racing');
  $('res-time').textContent = fmt(race.final);
  const prev = race.prevRecord;
  const badge = $('res-badge');
  if (!prev) { badge.textContent = 'Primer tiempo registrado'; badge.className = 'res-badge'; }
  else if (race.wasRecord) { badge.textContent = `¡Nuevo récord! ${fmtDelta(race.final - prev.time)} s`; badge.className = 'res-badge'; }
  else { badge.textContent = `${fmtDelta(race.final - prev.time)} s del récord`; badge.className = 'res-badge bad'; }
  const rows = [...race.splitTimes.map((tm, k) => [`P${k + 1}`, tm, prev?.splits?.[k]]), ['Meta', race.final, prev?.time]];
  $('res-splits').innerHTML = rows.map(([name, tm, ref]) => {
    const d = ref != null ? tm - ref : null;
    return `<tr><td>${name}</td><td>${fmt(tm)}</td><td>${ref != null ? fmt(ref) : '–'}</td><td class="${d == null ? '' : d <= 0 ? 'good' : 'bad'}">${d == null ? '–' : fmtDelta(d)}</td></tr>`;
  }).join('');
  const pens = race.penalties;
  if (pens.length) {
    const by = {};
    for (const p of pens) { by[p.why] = by[p.why] || { n: 0, s: 0, g: 0 }; by[p.why].n++; by[p.why].s += p.secs; by[p.why].g += p.gain || 0; }
    $('res-pen').innerHTML = `<div class="ev-label">Penalizaciones · +${fmtS(race.penTotal)} s</div>` +
      Object.entries(by).map(([why, v]) => `<div class="pen-row"><span>${why}${v.n > 1 ? ` ×${v.n}` : ''}${v.g ? ` <small>(ganaste ${fmtS(v.g)} s)</small>` : ''}</span><span class="bad">+${fmtS(v.s)} s</span></div>`).join('');
  } else $('res-pen').innerHTML = '<div class="pen-clean">Tramo limpio: sin penalizaciones</div>';
  $('res-car').textContent = `${CAR_MODELS[opts.car].name} · ${opts.mix.gravel}% ripio · ${opts.mix.dirt}% tierra · ${opts.mix.tarmac}% asfalto`;
  $('results').classList.remove('hidden');
  refreshMenu();
}

// ------------------------------------------------------------ efectos
function updateEffects(dt) {
  for (const w of car.wheels) {
    if (!w.contact) continue;
    const S = SURFACES[w.surf];
    const loose = w.surf !== 2;
    const amount = loose ? w.slipVel * 0.6 + car.speed * 0.12 : Math.max(0, w.slipVel - 4) * 0.8;
    let count = Math.min(4, amount * dt * (loose ? 1.6 : 1.2));
    while (count > 0) {
      if (Math.random() < count) {
        const p = w.contactPoint;
        dust.emit(
          p.x + (Math.random() - 0.5) * 0.4, p.y + 0.15, p.z + (Math.random() - 0.5) * 0.4,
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
  // aguja suave cada cuadro
  needleRpm += (car.rpm - needleRpm) * Math.min(1, dt * 18);
  const deg = A0 + (Math.min(MAX_RPM, needleRpm) / MAX_RPM) * SWEEP + 90;
  tachEls.needle.setAttribute('transform', `rotate(${deg.toFixed(1)} 100 100)`);
  const lights = Math.max(0, Math.min(5, Math.floor((car.rpm - 5800) / 300)));
  tachEls.lights.forEach((el, i) => el.classList.toggle('on', i < lights));

  hudT += dt;
  if (hudT < 1 / 20) return;
  hudT = 0;
  tachEls.gear.textContent = car.gear === -1 ? 'R' : car.gear;
  tachEls.spd.textContent = Math.round(Math.abs(car.fwdSpeed) * 3.6);
  tachEls.mode.textContent = car.manual ? 'MANUAL' : 'AUTO';
  ui.time.textContent = fmt(race.state === 'finished' ? race.final : race.time);
  const frac = Math.max(0, Math.min(1, race.progress / STAGE.length));
  ui.progFill.style.height = `${frac * 100}%`;
  ui.progCar.style.bottom = `${frac * 100}%`;
  const dEl = document.getElementById('note-dist');
  const cur = notes[race.showIdx];
  if (dEl && cur) {
    const d = cur.at - race.progress;
    dEl.textContent = d > 3 ? `${Math.round(d / 10) * 10} m` : '';
  }
  if (msgTimer > 0) { msgTimer -= 1 / 20; if (msgTimer <= 0) ui.msg.classList.remove('show'); }
}
$('prog-ticks').innerHTML = SPLITS.map((s) => `<div class="tick" style="bottom:${(s / STAGE.length) * 100}%"></div>`).join('');

// ------------------------------------------------------------ calidad adaptativa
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
    else quality.level = QUALITY_STEPS.length;
  }
}

// ------------------------------------------------------------ loop
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
placeCarAt(STAGE.start, 12);

const IDLE = { steer: 0, throttle: 0, brake: 0, handbrake: 1 };
let last = performance.now(), menuOrbit = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.max(0, (now - last) / 1000); // el primer cuadro puede venir con tiempo negativo
  const dt = Math.min(0.05, rawDt);
  last = now;
  adaptQuality(rawDt);
  input.update(dt);

  if (race.state === 'racing' || race.state === 'countdown') {
    car.update(dt, input, world, race.state === 'countdown');
    updateRace(dt);
    updateCamera(dt);
  } else if (race.state === 'finished') {
    car.update(dt, { steer: 0, throttle: 0, brake: 0.6, handbrake: 0 }, world, false);
    updateRace(dt);
    updateCamera(dt);
  } else if (race.state === 'menu') {
    car.update(dt, IDLE, world, true);
    menuOrbit += dt * 0.22;
    if (window.__camAng != null) { const f = car.forward; menuOrbit = Math.atan2(f.z, f.x) + window.__camAng; } // pruebas
    const r = 7.5;
    camera.position.set(car.pos.x + Math.cos(menuOrbit) * r, car.pos.y + 1.9, car.pos.z + Math.sin(menuOrbit) * r);
    camera.up.set(0, 1, 0);
    camera.lookAt(car.pos.x, car.pos.y + 0.5, car.pos.z);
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
window.__rallee = {
  get tuning() { return tuning; }, get notes() { return notes; }, get noCut() { return noCut; }, get world() { return world; }, opts, loadStage, World,
  car, race, input, startStage, selectCar, quality, renderer, codriver, CAR_MODELS,
  setMix: (m) => { opts.mix = normMix(m); rebuildNotes(); refreshMenu(); },
  updateRaceOnly: (dt, forceJ) => { if (forceJ != null) checkCut(dt, (STAGE.start + forceJ) % M, forceJ); else updateRace(dt); },
  step: (dt) => { input.update(dt); car.update(dt, input, world, race.state === 'countdown'); updateRace(dt); },
};
