// Taller de manejo: parámetros ajustables en vivo, presets y código para compartir el ajuste.
import { SURFACES } from './world.js';

const pct = (v) => `${Math.round(v * 100)} %`;
const mult = (v) => `×${v.toFixed(2)}`;
const deg = (v) => `${Math.round((v * 180) / Math.PI)}°`;
const num = (u = '', d = 0) => (v) => `${v.toFixed(d)}${u}`;

// valores base de superficies (los multiplicadores se aplican sobre estos)
const SURF_BASE = SURFACES.map((s) => ({ ...s }));

export const TUNE = [
  { group: 'Ayudas', key: 'countersteer', label: 'Contravolante asistido', min: 0, max: 1, step: 0.05, fmt: pct, hint: 'Alinea las ruedas con el derrape' },
  { group: 'Ayudas', key: 'assist', label: 'Control de estabilidad', min: 0, max: 1, step: 0.05, fmt: pct, hint: 'Evita el trompo' },
  { group: 'Ayudas', key: 'abs', label: 'ABS', type: 'bool' },
  { group: 'Ayudas', key: 'tcs', label: 'Control de tracción', type: 'bool' },

  { group: 'Dirección', key: 'steerSpeed', label: 'Velocidad del volante', min: 1.5, max: 9, step: 0.1, fmt: num('', 1), hint: 'Teclado y táctil' },
  { group: 'Dirección', key: 'maxSteerLow', label: 'Ángulo máximo', min: 0.35, max: 0.8, step: 0.01, fmt: deg },
  { group: 'Dirección', key: 'maxSteerHigh', label: 'Ángulo a alta velocidad', min: 0.08, max: 0.4, step: 0.01, fmt: deg },

  { group: 'Neumáticos', key: 'grip', label: 'Agarre general', min: 0.7, max: 1.3, step: 0.01, fmt: mult },
  { group: 'Neumáticos', key: 'rearGrip', label: 'Agarre trasero relativo', min: 0.8, max: 1.2, step: 0.01, fmt: mult, hint: 'Menos = más sobreviraje' },
  { group: 'Neumáticos', key: 'gravelGrip', label: 'Agarre en ripio', min: 0.7, max: 1.3, step: 0.01, fmt: mult },
  { group: 'Neumáticos', key: 'gravelSlide', label: 'Agarre derrapando en ripio', min: 0.55, max: 1, step: 0.01, fmt: pct, hint: 'Cuánto agarre queda al deslizar' },
  { group: 'Neumáticos', key: 'dirtGrip', label: 'Agarre en tierra', min: 0.7, max: 1.3, step: 0.01, fmt: mult },
  { group: 'Neumáticos', key: 'tarmacGrip', label: 'Agarre en asfalto', min: 0.8, max: 1.3, step: 0.01, fmt: mult },

  { group: 'Motor y tracción', key: 'power', label: 'Potencia', min: 0.6, max: 1.6, step: 0.01, fmt: mult },
  { group: 'Motor y tracción', key: 'frontSplit', label: 'Reparto de tracción', min: 0.1, max: 0.9, step: 0.01, fmt: (v) => `${Math.round(v * 100)} / ${Math.round((1 - v) * 100)}`, hint: 'Adelante / atrás. Menos adelante = rota más con el gas', only: ['awd'] },
  { group: 'Motor y tracción', key: 'lsdFront', label: 'Autoblocante delantero', min: 0, max: 60, step: 1, fmt: num(), only: ['fwd', 'awd'] },
  { group: 'Motor y tracción', key: 'lsdRear', label: 'Autoblocante trasero', min: 0, max: 60, step: 1, fmt: num(), only: ['rwd', 'awd'] },
  { group: 'Motor y tracción', key: 'lsdCenter', label: 'Autoblocante central', min: 0, max: 60, step: 1, fmt: num(), only: ['awd'] },

  { group: 'Frenos', key: 'brakeTotal', label: 'Fuerza de freno', min: 2400, max: 6000, step: 50, fmt: num(' Nm') },
  { group: 'Frenos', key: 'brakeBias', label: 'Reparto adelante', min: 0.45, max: 0.8, step: 0.01, fmt: pct },
  { group: 'Frenos', key: 'handbrake', label: 'Freno de mano', min: 1500, max: 9000, step: 100, fmt: num(' Nm') },

  { group: 'Suspensión', key: 'springK', label: 'Resortes', min: 20000, max: 65000, step: 500, fmt: (v) => `${Math.round(v / 1000)} kN/m` },
  { group: 'Suspensión', key: 'damperC', label: 'Amortiguadores', min: 1500, max: 6500, step: 50, fmt: num() },
  { group: 'Suspensión', key: 'antiRollFront', label: 'Estabilizadora delantera', min: 0, max: 22000, step: 250, fmt: num() },
  { group: 'Suspensión', key: 'antiRollRear', label: 'Estabilizadora trasera', min: 0, max: 22000, step: 250, fmt: num() },
  { group: 'Suspensión', key: 'anchorY', label: 'Centro de gravedad', min: -0.15, max: 0.15, step: 0.01, fmt: (v) => (v > 0 ? `${Math.round(v * 100)} cm más bajo` : v < 0 ? `${Math.round(-v * 100)} cm más alto` : 'normal') },

  { group: 'Peso', key: 'mass', label: 'Masa', min: 950, max: 1650, step: 10, fmt: num(' kg') },
  { group: 'Peso', key: 'yawInertia', label: 'Inercia de giro', min: 900, max: 2600, step: 25, fmt: num(), hint: 'Menos = rota más rápido' },
];

export const PRESETS = {
  simcade: { countersteer: 0.8, assist: 0.6, abs: true, tcs: false },
  sim: { countersteer: 0, assist: 0, abs: false, tcs: false },
};

export const STEER_SPEED = 3.6;

/** Ajustes que aplican al auto actual (p. ej. el reparto solo existe en tracción total). */
export const tuneFor = (carId) => TUNE.filter((t) => !t.only || t.only.includes(carId));

export class Tuning {
  constructor(car, input, storageKey = `rallee.tune.v2.${car.model.id}`) {
    this.car = car; this.input = input; this.key = storageKey;
    this.list = tuneFor(car.model.id);
    this.defaults = this.read();
    this.values = { ...this.defaults };
    try {
      const saved = JSON.parse(localStorage.getItem(this.key));
      if (saved) for (const t of this.list) if (t.key in saved) this.values[t.key] = saved[t.key];
    } catch { /* sin storage */ }
    this.applyAll();
  }

  read() {
    const p = this.car.p, out = {};
    for (const t of this.list) {
      switch (t.key) {
        // superficies y volante: siempre desde los valores de fábrica (no del auto anterior)
        case 'steerSpeed': out[t.key] = STEER_SPEED; break;
        case 'gravelGrip': case 'tarmacGrip': case 'dirtGrip': out[t.key] = 1; break;
        case 'gravelSlide': out[t.key] = SURF_BASE[1].slide; break;
        case 'yawInertia': out[t.key] = p.inertia[1]; break;
        default: out[t.key] = p[t.key];
      }
    }
    return out;
  }

  set(key, v) {
    this.values[key] = v;
    const p = this.car.p;
    switch (key) {
      case 'steerSpeed': this.input.steerSpeed = v; break;
      case 'gravelGrip': SURFACES[1].mu = SURF_BASE[1].mu * v; SURFACES[0].mu = SURF_BASE[0].mu * v; break;
      case 'gravelSlide': SURFACES[1].slide = v; break;
      case 'tarmacGrip': SURFACES[2].mu = SURF_BASE[2].mu * v; break;
      case 'dirtGrip': SURFACES[3].mu = SURF_BASE[3].mu * v; break;
      case 'yawInertia': p.inertia[1] = v; this.car.invI.y = 1 / v; break;
      case 'mass': p.mass = v; this.car.mass = v; break;
      default: p[key] = v;
    }
  }

  applyAll() { for (const k in this.values) this.set(k, this.values[k]); }
  save() { try { localStorage.setItem(this.key, JSON.stringify(this.diff())); } catch { /* sin storage */ } }
  reset() { this.values = { ...this.defaults }; this.applyAll(); this.save(); }
  preset(name) { for (const [k, v] of Object.entries(PRESETS[name])) this.set(k, v); this.save(); }

  diff() {
    const d = {};
    for (const t of this.list) {
      const v = this.values[t.key], base = this.defaults[t.key];
      if (t.type === 'bool' ? v !== base : Math.abs(v - base) > 1e-9) d[t.key] = v;
    }
    return d;
  }

  /** Código corto para compartir el ajuste: RLY2:base64 de { c: auto, d: lo que cambió }. */
  exportCode() {
    const d = this.diff();
    for (const k in d) if (typeof d[k] === 'number') d[k] = +d[k].toFixed(4);
    return 'RLY2:' + btoa(JSON.stringify({ c: this.car.model.id, d }));
  }

  /** Lee un código (RLY2, o RLY1 de la versión anterior = tracción total). Devuelve { car, diff } o null. */
  static parseCode(code) {
    const m = String(code).trim().match(/^RLY([12]):([A-Za-z0-9+/=]+)$/);
    if (!m) return null;
    try {
      const j = JSON.parse(atob(m[2]));
      if (m[1] === '1') return { car: 'awd', diff: j };
      if (!j || typeof j.d !== 'object' || !['fwd', 'rwd', 'awd'].includes(j.c)) return null;
      return { car: j.c, diff: j.d };
    } catch { return null; }
  }

  importDiff(d) {
    const known = new Map(this.list.map((t) => [t.key, t]));
    this.values = { ...this.defaults };
    for (const [k, v] of Object.entries(d || {})) {
      const t = known.get(k);
      if (!t) continue;
      if (t.type === 'bool') this.values[k] = !!v;
      else if (typeof v === 'number' && Number.isFinite(v)) this.values[k] = Math.min(t.max, Math.max(t.min, v));
    }
    this.applyAll(); this.save();
  }
}
