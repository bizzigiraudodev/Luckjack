// Pacenotes: analiza el tramo y genera las notas del copiloto.
// Convención: 6 = curva más abierta (casi a fondo) … 1 = muy cerrada; H = horquilla.
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const SEV_WORD = { 1: 'uno', 2: 'dos', 3: 'tres', 4: 'cuatro', 5: 'cinco', 6: 'seis' };
const DIST_STEPS = [30, 50, 70, 100, 150, 200, 250, 300, 400, 500];

/**
 * @param track  { points, tangents, surf, count }
 * @param start  índice de largada
 * @param length cantidad de muestras (≈ metros) hasta la meta
 * @param world  (opcional) para decidir si cada curva se puede cortar
 * @returns {{ notes: Note[], curvature: Float32Array }}
 */
export function buildPacenotes(track, start, length, world = null, cutMap = null) {
  const { points: P, tangents: T, surf, count: M } = track;
  const at = (j) => (start + j + M * 4) % M;

  // curvatura con signo por metro (+ = izquierda)
  const head = new Float32Array(M);
  for (let i = 0; i < M; i++) head[i] = Math.atan2(T[i].x, T[i].z);
  const raw = new Float32Array(length + 40);
  for (let j = -20; j < length + 20; j++) {
    const a = head[at(j - 4)], b = head[at(j + 4)];
    raw[j + 20] = wrap(b - a) / 8;
  }
  const kap = new Float32Array(length);
  for (let j = 0; j < length; j++) {
    let s = 0;
    for (let w = -6; w <= 6; w++) s += raw[Math.min(raw.length - 1, Math.max(0, j + 20 + w))];
    kap[j] = s / 13;
  }

  // ---- curvas: tramos con el mismo signo por encima del umbral
  const K_MIN = 1 / 260;
  const corners = [];
  let cur = null;
  for (let j = 0; j < length; j++) {
    const k = kap[j];
    const sign = Math.abs(k) > K_MIN ? Math.sign(k) : 0;
    if (cur && sign === cur.sign) { cur.end = j; continue; }
    if (cur && sign === 0 && j - cur.end < 10) continue; // pequeño respiro dentro de la misma curva
    if (cur) corners.push(cur);
    cur = sign ? { sign, start: j, end: j } : null;
  }
  if (cur) corners.push(cur);

  const events = [];
  for (const c of corners) {
    let angle = 0, kmax = 0, kFirst = 0, kLast = 0, apex = c.start;
    const len = c.end - c.start + 1;
    for (let j = c.start; j <= c.end; j++) {
      const a = Math.abs(kap[j]);
      angle += kap[j];
      if (a > kmax) { kmax = a; apex = j; }
      if (j < c.start + len / 3) kFirst = Math.max(kFirst, a);
      if (j > c.end - len / 3) kLast = Math.max(kLast, a);
    }
    if (Math.abs(angle) < 0.21) continue; // < 12°: no vale una nota
    const minR = 1 / kmax;
    let sev;
    if (minR < 15 || (minR < 21 && Math.abs(angle) > 2.4)) sev = 'H';
    else if (minR < 22) sev = 1;
    else if (minR < 31) sev = 2;
    else if (minR < 45) sev = 3;
    else if (minR < 65) sev = 4;
    else if (minR < 95) sev = 5;
    else sev = 6;
    const mods = [];
    if (len > 75 && sev !== 'H') mods.push('larga');
    if (len > 25) {
      if (kLast > kFirst * 1.45) mods.push('cierra');
      else if (kFirst > kLast * 1.45) mods.push('abre');
    }
    const cut = cutMap?.has(c.start) ? cutMap.get(c.start) : canCut(world, P, T, at, apex, c.sign, sev, angle);
    events.push({ kind: 'corner', at: c.start, end: c.end, apex, dir: c.sign > 0 ? 'L' : 'R', side: c.sign, sev, mods, minR, angle, cut });
  }

  // ---- crestas y saltos (convexidad del perfil de la ruta)
  const y = (j) => P[at(j)].y;
  let lastCrest = -999;
  for (let j = 20; j < length - 20; j++) {
    const c = y(j) - (y(j - 18) + y(j + 18)) / 2;
    if (c > 1.0 && c >= y(j - 1) - (y(j - 19) + y(j + 17)) / 2 && c >= y(j + 1) - (y(j - 17) + y(j + 19)) / 2 && j - lastCrest > 70) {
      lastCrest = j;
      events.push({ kind: c > 2.2 ? 'jump' : 'crest', at: j - 6, end: j + 6, strength: c });
    }
  }

  // ---- cambios de superficie
  for (let j = 1; j < length; j++) {
    const a = surf[at(j - 1)], b = surf[at(j)];
    if (a !== b) events.push({ kind: 'surface', at: j, end: j, to: b });
  }

  events.push({ kind: 'finish', at: length - 1, end: length - 1 });
  events.sort((a, b) => a.at - b.at);

  // ---- distancias entre notas y texto
  const notes = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i], next = events[i + 1];
    const gap = next ? next.at - e.end : 0;
    let link = '';
    if (next) {
      if (gap < 18) link = 'y';
      else if (gap < 40) link = 'entra';
      else link = String(DIST_STEPS.reduce((best, d) => (Math.abs(d - gap) < Math.abs(best - gap) ? d : best), 30));
      if (gap > 520) link = 'larga recta';
    }
    // "cuidado" antes de algo cerrado tras una recta larga
    const prev = notes[notes.length - 1];
    const caution = e.kind === 'corner' && (e.sev === 'H' || e.sev <= 2) && prev && (prev.gap > 160 || prev.link === 'larga recta');
    notes.push({ ...e, gap, link, caution, text: '', spoken: '' });
  }
  for (const n of notes) {
    n.label = labelOf(n);
    n.spoken = speakOf(n);
  }
  return { notes, curvature: kap };
}

/**
 * ¿Se puede cortar la curva? Mira la cuerda interna alrededor del vértice:
 * árboles o piedras cerca, zanja/talud fuerte, o curva cerrada y larga → no cortar.
 */
function canCut(world, P, T, at, apex, side, sev, angle) {
  if (sev !== 'H' && sev <= 2 && Math.abs(angle) > 1.6) return false;
  if (sev === 'H') return false;
  if (!world) return true;
  const hw = world.halfW;
  let blocked = 0, steep = 0, n = 0;
  for (let dj = -10; dj <= 10; dj += 5) {
    const i = at(apex + dj), p = P[i], t = T[i];
    const lx = t.z * side, lz = -t.x * side; // hacia adentro de la curva
    for (const off of [hw + 2, hw + 5, hw + 8]) {
      const x = p.x + lx * off, z = p.z + lz * off;
      for (const tr of world.treesNear(x, z)) if (Math.hypot(tr.x - x, tr.z - z) < tr.r + 1.6) blocked++;
    }
    const dh = world.heightAt(p.x + lx * (hw + 5), p.z + lz * (hw + 5)) - p.y;
    if (Math.abs(dh) > 0.9) steep++;
    n++;
  }
  return blocked === 0 && steep < 2;
}

function labelOf(n) {
  switch (n.kind) {
    case 'corner': return { big: n.sev === 'H' ? 'H' : String(n.sev), small: n.mods.join(' · '), cut: n.cut };
    case 'crest': return { big: 'CRESTA', small: '' };
    case 'jump': return { big: 'SALTO', small: 'ojo' };
    case 'surface': return { big: n.to === 2 ? 'ASFALTO' : n.to === 3 ? 'TIERRA' : 'RIPIO', small: 'cambio' };
    case 'finish': return { big: 'META', small: '' };
  }
  return { big: '', small: '' };
}

function speakOf(n) {
  let s = '';
  if (n.caution) s += 'cuidado, ';
  switch (n.kind) {
    case 'corner': {
      const d = n.dir === 'L' ? 'izquierda' : 'derecha';
      s += n.sev === 'H' ? `horquilla ${d}` : `${d} ${SEV_WORD[n.sev]}`;
      if (n.mods.length) s += ' ' + n.mods.join(', ');
      s += n.cut ? ', corta' : ', no cortar';
      break;
    }
    case 'crest': s += 'cresta'; break;
    case 'jump': s += 'salto, ojo'; break;
    case 'surface': s += n.to === 2 ? 'pasa a asfalto' : n.to === 3 ? 'pasa a tierra' : 'pasa a ripio'; break;
    case 'finish': s += 'a fondo hasta meta'; break;
  }
  if (n.link === 'y') s += ' y';
  else if (n.link === 'entra') s += ', entra';
  else if (n.link) s += `, ${n.link}`;
  return s;
}

/** Ícono SVG de la nota (flecha curva según gravedad). */
export function noteIcon(n, size = 64) {
  const ink = 'currentColor';
  const svg = (inner) => `<svg viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">${inner}</svg>`;
  if (n.kind === 'corner') {
    // radio del arco visual según gravedad (H más cerrada)
    const sev = n.sev === 'H' ? 0 : n.sev;
    const sweep = [170, 120, 100, 80, 62, 46, 32][sev] * (Math.PI / 180);
    const r = [9, 13, 16, 20, 26, 34, 46][sev];
    const flip = n.dir === 'L' ? -1 : 1;
    // arranca abajo al centro, sube y dobla
    const x0 = 32 - flip * (sev === 0 ? 9 : 0), y0 = 58, straight = sev === 0 ? 18 : 14;
    const cx = x0 + flip * r, cy = y0 - straight;
    const ex = cx - flip * r * Math.cos(sweep), ey = cy - r * Math.sin(sweep);
    const large = sweep > Math.PI ? 1 : 0;
    const sw = flip > 0 ? 1 : 0;
    // punta de flecha
    const tx = flip * Math.sin(sweep), ty = -Math.cos(sweep); // tangente al final
    const ax = ex + tx * 9, ay = ey + ty * 9;
    const nx = -ty, ny = tx;
    const head = `${ax},${ay} ${ex + nx * 6},${ey + ny * 6} ${ex - nx * 6},${ey - ny * 6}`;
    return svg(`<path d="M${x0} ${y0} L${x0} ${cy} A${r} ${r} 0 ${large} ${sw} ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><polygon points="${head}" fill="${ink}"/>`);
  }
  if (n.kind === 'crest') return svg(`<path d="M6 46 Q32 6 58 46" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round"/>`);
  if (n.kind === 'jump') return svg(`<path d="M4 50 L22 50 Q30 50 34 40" fill="none" stroke="${ink}" stroke-width="7" stroke-linecap="round"/><path d="M40 28 Q48 14 58 22" fill="none" stroke="${ink}" stroke-width="5" stroke-dasharray="4 6" stroke-linecap="round"/>`);
  if (n.kind === 'surface') return svg(`<rect x="10" y="10" width="44" height="44" rx="6" fill="none" stroke="${ink}" stroke-width="6"/><path d="M18 40 L28 30 L36 38 L46 24" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
  if (n.kind === 'finish') {
    let sq = '';
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if ((r + c) % 2 === 0) sq += `<rect x="${12 + c * 10}" y="${10 + r * 10}" width="10" height="10" fill="${ink}"/>`;
    return svg(`<rect x="12" y="10" width="40" height="40" fill="none" stroke="${ink}" stroke-width="3"/>${sq}<rect x="10" y="10" width="3" height="48" fill="${ink}"/>`);
  }
  return svg('');
}

/** Copiloto con voz sintetizada (Web Speech). Si no hay voz, queda en silencio y la UI igual muestra las notas. */
export class CoDriver {
  constructor() {
    this.enabled = true;
    this.synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    this.voice = null;
    const pick = () => {
      const vs = this.synth?.getVoices?.() || [];
      this.voice = vs.find((v) => /es[-_](AR|419|MX|US)/i.test(v.lang)) || vs.find((v) => /^es/i.test(v.lang)) || null;
    };
    if (this.synth) { pick(); this.synth.onvoiceschanged = pick; }
  }
  /** Llamar dentro de un toque del usuario (iOS lo exige para habilitar la voz). */
  unlock() {
    if (!this.synth) return;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; this.synth.speak(u); } catch { /* sin voz */ }
  }
  say(text, urgent = false) {
    if (!this.enabled || !this.synth || !text) return;
    try {
      if (urgent) this.synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = this.voice?.lang || 'es-ES';
      if (this.voice) u.voice = this.voice;
      u.rate = 1.28; u.pitch = 1.0; u.volume = 1;
      this.synth.speak(u);
    } catch { /* sin voz */ }
  }
  stop() { try { this.synth?.cancel(); } catch { /* */ } }
  get busy() { return !!this.synth?.speaking; }
}
