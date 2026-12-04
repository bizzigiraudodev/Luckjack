// Mundo: terreno procedural, tramo de rally (spline cerrada), superficies y decorado.
import * as THREE from 'three';
import { toon, inked, inkedInstanced, addOutline, INK } from './toon.js';

// ---------------------------------------------------------------- superficies
export const SURF = { GRASS: 0, GRAVEL: 1, TARMAC: 2, DIRT: 3 };
export const SURFACES = [
  // mu: agarre pico · peakSlip/peakAngle: dónde llega al pico · slide: agarre que queda deslizando
  // ripio: pico bajo pero el agarre casi no cae al deslizar → derrapes largos y controlables
  { name: 'Pasto', mu: 0.7, peakSlip: 0.17, peakAngle: 0.18, slide: 0.72, fall: 0.4, roll: 140, dust: [0.52, 0.66, 0.32] },
  { name: 'Ripio', mu: 0.86, peakSlip: 0.16, peakAngle: 0.17, slide: 0.86, fall: 0.3, roll: 70, dust: [0.86, 0.73, 0.52] },
  { name: 'Asfalto', mu: 1.12, peakSlip: 0.1, peakAngle: 0.11, slide: 0.74, fall: 0.8, roll: 18, dust: [0.96, 0.96, 0.98] },
  // tierra: blanda, menos agarre que el ripio y frena más (resistencia a la rodadura)
  { name: 'Tierra', mu: 0.78, peakSlip: 0.18, peakAngle: 0.19, slide: 0.84, fall: 0.25, roll: 115, dust: [0.62, 0.46, 0.32] },
];
export const SURF_NAMES = { 1: 'ripio', 2: 'asfalto', 3: 'tierra' };
export const DEFAULT_MIX = { gravel: 55, dirt: 15, tarmac: 30 };

// ---------------------------------------------------------------- utilidades
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise(seed) {
  const rnd = mulberry32(seed);
  const P = 256, perm = new Uint8Array(P * 2), val = new Float32Array(P);
  for (let i = 0; i < P; i++) { perm[i] = i; val[i] = rnd() * 2 - 1; }
  for (let i = P - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < P; i++) perm[i + P] = perm[i];
  const fade = (t) => t * t * (3 - 2 * t);
  const v = (x, z) => val[perm[(x & 255) + perm[z & 255]]];
  const noise = (x, z) => {
    const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
    const u = fade(xf), w = fade(zf);
    const a = v(xi, zi), b = v(xi + 1, zi), c = v(xi, zi + 1), d = v(xi + 1, zi + 1);
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  };
  return (x, z, oct = 4) => {
    let s = 0, amp = 1, f = 1, norm = 0;
    for (let o = 0; o < oct; o++) { s += noise(x * f, z * f) * amp; norm += amp; amp *= 0.5; f *= 2.03; }
    return s / norm;
  };
}

function minRadius(D) {
  const n = D.length;
  let m = Infinity;
  for (let i = 0; i < n; i++) {
    const a = D[(i - 3 + n) % n], b = D[i], c = D[(i + 3) % n];
    const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z);
    const d = Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)));
    const seg = (Math.hypot(b.x - a.x, b.z - a.z) + Math.hypot(c.x - b.x, c.z - b.z)) / 2;
    m = Math.min(m, seg / Math.max(d, 1e-6));
  }
  return m;
}

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- nombres de tramo
// sustantivo con género (f/m) + complemento que concuerda
const NAME_A = [['Sierra', 'f'], ['Quebrada', 'f'], ['Cuesta', 'f'], ['Loma', 'f'], ['Valle', 'm'], ['Paso', 'm'], ['Cerro', 'm'], ['Monte', 'm'], ['Bosque', 'm'], ['Camino', 'm'], ['Portezuelo', 'm'], ['Arroyo', 'm']];
const NAME_B = [['Alto', 'Alta'], ['Escondido', 'Escondida'], ['Viejo', 'Vieja'], ['Colorado', 'Colorada'], ['Largo', 'Larga'], ['Grande', 'Grande'],
  'del Cóndor', 'de los Pinos', 'del Viento', 'de la Niebla', 'del Zorro', 'de Piedra', 'del Sol', 'del Puma'];
export function stageName(seed) {
  const r = mulberry32(seed * 7919 + 17);
  const [noun, g] = NAME_A[Math.floor(r() * NAME_A.length)];
  const adj = NAME_B[Math.floor(r() * NAME_B.length)];
  return `${noun} ${Array.isArray(adj) ? adj[g === 'f' ? 1 : 0] : adj}`;
}
export const randomSeed = () => 1 + Math.floor(Math.random() * 999999);

// ---------------------------------------------------------------- mundo
export class World {
  constructor(scene, seed = 11) {
    // todo lo del mundo cuelga de un grupo propio: así se puede tirar y generar otro tramo sin recargar
    this.parentScene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.scene = this.root;
    this.seed = seed;
    this.SIZE = 1400;
    this.N = 400;
    this.cell = this.SIZE / this.N;
    this.halfW = 4.6; // media calzada
    this.rng = mulberry32(seed);
    this.fbm = makeNoise(seed * 7 + 3);

    this._buildTrack();
    this.stage = { start: 0, finish: this.track.count - 70, length: this.track.count - 70, name: stageName(seed) };
    this._assignSurfaces(DEFAULT_MIX);
    this._bakeTerrain();
    this._buildTerrainMesh();
    this._buildRoadMesh();
    this._buildProps();
    this._buildSky();
  }

  /** Libera el tramo actual (geometrías y texturas) y lo saca de la escena. */
  dispose() {
    this.parentScene.remove(this.root);
    this.root.traverse((o) => {
      o.geometry?.dispose?.();
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of ms) m.map?.dispose?.();
    });
  }

  baseHeight(x, z) {
    const f = this.fbm;
    let h = f(x * 0.0022, z * 0.0022, 5) * 70 + f(x * 0.011 + 40, z * 0.011, 3) * 7;
    const d = Math.max(Math.abs(x), Math.abs(z));
    if (d > 560) h += (d - 560) * (d - 560) * 0.012; // montañas que cierran el mapa
    return h;
  }

  // -------------------------------------------------------------- tramo
  _buildTrack() {
    // tramo técnico: lazo grande + ondulaciones laterales, validado (sin cruces, radios jugables)
    let pts = null;
    for (let attempt = 0; attempt < 60 && !pts; attempt++) {
      const cand = this._candidateTrack(mulberry32(this.seed * 131 + attempt * 7919));
      if (this._validTrack(cand)) { pts = cand; this.trackAttempt = attempt; }
    }
    if (!pts) pts = this._candidateTrack(mulberry32(this.seed), true);
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const len = curve.getLength();
    const M = Math.round(len / 1.0);
    const P = curve.getSpacedPoints(M).slice(0, M);
    // altura de la ruta: terreno suavizado a lo largo del recorrido
    let hs = P.map((p) => this.baseHeight(p.x, p.z));
    for (let pass = 0; pass < 3; pass++) {
      const W = 12, out = new Float32Array(M);
      for (let i = 0; i < M; i++) {
        let s = 0;
        for (let k = -W; k <= W; k++) s += hs[(i + k + M) % M];
        out[i] = s / (2 * W + 1);
      }
      hs = Array.from(out);
    }
    const tangents = [];
    for (let i = 0; i < M; i++) {
      P[i].y = hs[i];
      const a = P[(i - 2 + M) % M], b = P[(i + 2) % M];
      tangents.push(new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize());
    }
    const surf = new Uint8Array(M).fill(SURF.GRAVEL); // se define con setSurfaceMix
    this.track = { points: P, tangents, surf, length: len, count: M };
  }

  _candidateTrack(rng, safe = false) {
    // forma general aleatoria: cantidad de puntos, giro, achatamiento, tamaño y cuánto serpentea
    const K = 12 + Math.floor(rng() * 7);
    const rot = rng() * Math.PI * 2, aspect = 0.72 + rng() * 0.28;
    const rBase = 250 + rng() * 80, rVar = 140 + rng() * 90;
    this._wiggle = 55 + rng() * 30;
    const base = [];
    for (let i = 0; i < K; i++) {
      const a = (i / K) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      const r = rBase + rng() * rVar * (rng() < 0.3 ? 0.55 : 1);
      const x = Math.cos(a) * r, z = Math.sin(a) * r * aspect;
      base.push(new THREE.Vector3(x * Math.cos(rot) - z * Math.sin(rot), 0, x * Math.sin(rot) + z * Math.cos(rot)));
    }
    if (safe) return base;
    // subdividir cada tramo y desplazar de costado → curvas encadenadas
    const pts = [];
    for (let i = 0; i < K; i++) {
      const a = base[i], b = base[(i + 1) % K];
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
      const nx = -dz / len, nz = dx / len;
      pts.push(a);
      const subs = 2 + (rng() < 0.5 ? 1 : 0);
      for (let k = 1; k <= subs; k++) {
        const t = k / (subs + 1);
        const off = (rng() - 0.5) * 2 * Math.min(this._wiggle, len * 0.38);
        pts.push(new THREE.Vector3(a.x + dx * t + nx * off, 0, a.z + dz * t + nz * off));
      }
    }
    // suavizar el trazado denso hasta que no queden quiebres imposibles
    const c0 = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const n = Math.round(c0.getLength() / 3);
    let D = c0.getSpacedPoints(n).slice(0, n);
    for (let pass = 0; pass < 40; pass++) {
      const W = 4, out = D.map((_, i) => {
        let x = 0, z = 0;
        for (let k = -W; k <= W; k++) { const q = D[(i + k + n) % n]; x += q.x; z += q.z; }
        return new THREE.Vector3(x / (2 * W + 1), 0, z / (2 * W + 1));
      });
      D = out;
      if (pass >= 6 && minRadius(D) >= 13) break;
    }
    return D.filter((_, i) => i % 2 === 0);
  }

  _validTrack(pts) {
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    const len = curve.getLength();
    const n = Math.round(len / 4);
    const P = curve.getSpacedPoints(n).slice(0, n);
    // dentro del mapa
    for (const p of P) if (Math.abs(p.x) > 540 || Math.abs(p.z) > 540) return false;
    // radios mínimos (ventana de ~12 m)
    let tight = 0;
    for (let i = 0; i < n; i++) {
      const a = P[(i - 2 + n) % n], b = P[i], c = P[(i + 2) % n];
      const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z);
      const d = Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)));
      const R = 8 / Math.max(d, 1e-6);
      if (R < 12) return false;
      if (R < 22) tight++;
    }
    if (tight > 40) return false; // a lo sumo unas pocas horquillas
    // sin acercarse a otra parte del propio tramo
    const grid = new Map(), cs = 40;
    P.forEach((p, i) => { const k = `${Math.floor(p.x / cs)},${Math.floor(p.z / cs)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    for (let i = 0; i < n; i++) {
      const p = P[i], cx = Math.floor(p.x / cs), cz = Math.floor(p.z / cs);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        for (const j of grid.get(`${cx + dx},${cz + dz}`) || []) {
          const di = Math.min(Math.abs(i - j), n - Math.abs(i - j));
          if (di > 20 && Math.hypot(P[j].x - p.x, P[j].z - p.z) < 36) return false;
        }
      }
    }
    return len > 2600 && len < 4200;
  }

  // -------------------------------------------------------------- terreno
  _bakeTerrain() {
    const { N, cell, SIZE } = this;
    const S2 = SIZE / 2, n1 = N + 1;
    const h = new Float32Array(n1 * n1);
    const roadD = new Float32Array(n1 * n1).fill(1e9);
    const roadH = new Float32Array(n1 * n1);
    const roadI = new Int32Array(n1 * n1).fill(-1);
    const { points } = this.track;
    const R = 26, rc = Math.ceil(R / cell);
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const cx = Math.round((p.x + S2) / cell), cz = Math.round((p.z + S2) / cell);
      for (let dz = -rc; dz <= rc; dz++) {
        const iz = cz + dz; if (iz < 0 || iz > N) continue;
        for (let dx = -rc; dx <= rc; dx++) {
          const ix = cx + dx; if (ix < 0 || ix > N) continue;
          const wx = ix * cell - S2, wz = iz * cell - S2;
          const d = Math.hypot(wx - p.x, wz - p.z);
          const k = iz * n1 + ix;
          if (d < roadD[k]) { roadD[k] = d; roadH[k] = p.y; roadI[k] = i; }
        }
      }
    }
    const surf = new Uint8Array(n1 * n1);
    for (let iz = 0; iz <= N; iz++) {
      for (let ix = 0; ix <= N; ix++) {
        const k = iz * n1 + ix;
        const wx = ix * cell - S2, wz = iz * cell - S2;
        const base = this.baseHeight(wx, wz);
        const d = roadD[k];
        if (d < 1e8) {
          const w = 1 - smooth(this.halfW + 1.5, 24, d);
          h[k] = base + (roadH[k] - 0.05 - base) * w;
          // banquina levemente hundida → "zanja" de rally
          if (d > this.halfW + 1.2 && d < this.halfW + 4) h[k] -= 0.25 * Math.sin(((d - this.halfW - 1.2) / 2.8) * Math.PI);
          surf[k] = d <= this.halfW + 0.6 ? this.track.surf[roadI[k]] : SURF.GRASS;
        } else {
          h[k] = base;
        }
      }
    }
    this.heights = h; this.roadDist = roadD; this.roadIdx = roadI; this.surfGrid = surf;
  }

  /** Muestra el terreno: altura, normal y superficie. Reutiliza `out`. */
  sample(x, z, out) {
    const { N, cell, SIZE, heights: H } = this;
    const n1 = N + 1;
    let fx = (x + SIZE / 2) / cell, fz = (z + SIZE / 2) / cell;
    fx = Math.min(N - 1e-4, Math.max(0, fx)); fz = Math.min(N - 1e-4, Math.max(0, fz));
    const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz;
    const k = iz * n1 + ix;
    const h00 = H[k], h10 = H[k + 1], h01 = H[k + n1], h11 = H[k + n1 + 1];
    out.h = h00 * (1 - tx) * (1 - tz) + h10 * tx * (1 - tz) + h01 * (1 - tx) * tz + h11 * tx * tz;
    const dhdx = ((h10 - h00) * (1 - tz) + (h11 - h01) * tz) / cell;
    const dhdz = ((h01 - h00) * (1 - tx) + (h11 - h10) * tx) / cell;
    const il = 1 / Math.hypot(dhdx, 1, dhdz);
    out.nx = -dhdx * il; out.ny = il; out.nz = -dhdz * il;
    out.surf = this.surfGrid[Math.round(fz) * n1 + Math.round(fx)];
    return out;
  }

  heightAt(x, z) { return this.sample(x, z, this._tmp || (this._tmp = {})).h; }

  _buildTerrainMesh() {
    const { N, cell, SIZE, heights } = this;
    const n1 = N + 1, S2 = SIZE / 2;
    const pos = new Float32Array(n1 * n1 * 3), col = new Float32Array(n1 * n1 * 3);
    const cGrass = new THREE.Color(0x7cc35a), cGrass2 = new THREE.Color(0x5fae4a), cDirt = new THREE.Color(0xc79a62);
    const cRock = new THREE.Color(0x9a8f88), cSnow = new THREE.Color(0xf4f2ff), c = new THREE.Color();
    const tmp = {};
    for (let iz = 0; iz <= N; iz++) {
      for (let ix = 0; ix <= N; ix++) {
        const k = iz * n1 + ix, x = ix * cell - S2, z = iz * cell - S2, y = heights[k];
        pos.set([x, y, z], k * 3);
        this.sample(x, z, tmp);
        const v = this.fbm(x * 0.03, z * 0.03, 2) * 0.5 + 0.5;
        c.copy(cGrass).lerp(cGrass2, v);
        if (tmp.ny < 0.82) c.lerp(cRock, smooth(0.82, 0.68, tmp.ny));
        if (y > 95) c.lerp(cSnow, smooth(95, 120, y));
        const d = this.roadDist[k];
        if (d < this.halfW + 4.5) c.lerp(cDirt, 1 - smooth(this.halfW + 1, this.halfW + 4.5, d));
        col.set([c.r, c.g, c.b], k * 3);
      }
    }
    const idx = new Uint32Array(N * N * 6);
    let p = 0;
    for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) {
      const a = iz * n1 + ix, b = a + 1, d = a + n1, e = d + 1;
      idx[p++] = a; idx[p++] = d; idx[p++] = b; idx[p++] = b; idx[p++] = d; idx[p++] = e;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, toon(0xffffff, { vertexColors: true }));
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  // -------------------------------------------------------------- calzada
  _buildRoadMesh() {
    const { points, tangents, surf, count: M } = this.track;
    const across = 6, hw = this.halfW;
    const pos = [], idx = [];
    for (let i = 0; i <= M; i++) {
      const ii = i % M, p = points[ii], t = tangents[ii];
      const sx = -t.z, sz = t.x; // lateral
      for (let j = 0; j <= across; j++) {
        const u = j / across * 2 - 1;
        const x = p.x + sx * u * hw, z = p.z + sz * u * hw;
        pos.push(x, this.heightAt(x, z) + 0.06, z);
      }
    }
    const row = across + 1;
    for (let i = 0; i < M; i++) for (let j = 0; j < across; j++) {
      const a = i * row + j, b = a + 1, d = a + row, e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.roadGeo = geo;
    this._colorRoad();
    const mat = toon(0xffffff, { vertexColors: true, noCache: true });
    mat.polygonOffset = true; mat.polygonOffsetFactor = -2; mat.polygonOffsetUnits = -2;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  _colorRoad() {
    const { surf, count: M } = this.track;
    const across = 6;
    const col = this.roadGeo.attributes.color;
    const cTar = new THREE.Color(0x55535f), cTar2 = new THREE.Color(0x4a4854), cGrav = new THREE.Color(0xd4ae74), cGrav2 = new THREE.Color(0xc59d63);
    const cDirt = new THREE.Color(0x9c6a42), cDirt2 = new THREE.Color(0x8a5a36), cRut = new THREE.Color(0x6e4529), cEdge = new THREE.Color(0xb88a52);
    const cLine = new THREE.Color(0xfaf6ea), c = new THREE.Color();
    let k = 0;
    for (let i = 0; i <= M; i++) {
      const ii = i % M;
      for (let j = 0; j <= across; j++) {
        const u = j / across * 2 - 1;
        const s = surf[ii];
        if (s === SURF.TARMAC) {
          c.copy((i >> 3) & 1 ? cTar : cTar2);
          if (Math.abs(u) > 0.88) c.copy(cLine); // líneas de borde
          if (j === across / 2 && ((i >> 2) & 3) === 0) c.copy(cLine); // eje discontinuo
        } else if (s === SURF.DIRT) {
          c.copy(cDirt).lerp(cDirt2, (Math.sin(i * 0.45 + j * 1.7) * 0.5 + 0.5));
          if (Math.abs(Math.abs(u) - 0.45) < 0.2) c.lerp(cRut, 0.55); // huellas
        } else {
          c.copy(cGrav).lerp(cGrav2, (Math.sin(i * 0.7 + j * 2.1) * 0.5 + 0.5));
          if (Math.abs(u) > 0.8) c.lerp(cEdge, 0.6);
        }
        col.setXYZ(k++, c.r, c.g, c.b);
      }
    }
    col.needsUpdate = true;
  }

  /** Reparte el tramo en tramos de ripio / tierra / asfalto según porcentajes. */
  _assignSurfaces(mix) {
    const { surf, count: M } = this.track;
    const L = this.stage.length;
    const parts = [[SURF.GRAVEL, mix.gravel || 0], [SURF.DIRT, mix.dirt || 0], [SURF.TARMAC, mix.tarmac || 0]].filter(([, v]) => v > 0);
    const total = parts.reduce((a, [, v]) => a + v, 0) || 1;
    // cantidad de sectores: ~1 cada 450 m, al menos uno por superficie usada
    const K = Math.max(parts.length, Math.round(L / 450));
    const counts = parts.map(([s, v]) => ({ s, v, n: Math.max(1, Math.floor((v / total) * K)) }));
    let left = K - counts.reduce((a, c) => a + c.n, 0);
    counts.slice().sort((a, b) => ((b.v / total) * K % 1) - ((a.v / total) * K % 1)).forEach((c) => { if (left-- > 0) c.n++; });
    // orden mezclado (determinista) evitando dos sectores iguales seguidos cuando se puede
    const rng = mulberry32(this.seed * 977 + Math.round(mix.gravel) * 31 + Math.round(mix.dirt) * 7);
    const order = [];
    const pool = counts.map((c) => ({ ...c }));
    while (order.length < K) {
      const prev = order[order.length - 1];
      let cand = pool.filter((c) => c.n > 0 && c.s !== prev);
      if (!cand.length) cand = pool.filter((c) => c.n > 0);
      const w = cand.reduce((a, c) => a + c.n, 0);
      let r = rng() * w, pick = cand[0];
      for (const c of cand) { r -= c.n; if (r <= 0) { pick = c; break; } }
      pick.n--; order.push(pick.s);
    }
    // largo exacto: cada superficie reparte su total entre sus sectores
    const nOf = {}; for (const s of order) nOf[s] = (nOf[s] || 0) + 1;
    const lenOf = {}; for (const [s, v] of parts) lenOf[s] = (v / total) * L / nOf[s];
    let j = 0;
    for (const s of order) {
      const end = Math.min(L, j + lenOf[s]);
      for (; j < end; j++) surf[(this.stage.start + Math.floor(j)) % M] = s;
    }
    for (; j < M; j++) surf[(this.stage.start + j) % M] = order[order.length - 1];
    this.mix = { ...mix };
  }

  setSurfaceMix(mix) {
    this._assignSurfaces(mix);
    const { N } = this, n1 = N + 1;
    for (let k = 0; k < n1 * n1; k++) {
      if (this.roadDist[k] <= this.halfW + 0.6 && this.roadIdx[k] >= 0) this.surfGrid[k] = this.track.surf[this.roadIdx[k]];
    }
    this._colorRoad();
  }

  /** Piedras en la cuerda interna de las curvas que no se pueden cortar (con colisión). */
  addCutMarkers(spots) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const max = spots.length * 3;
    if (!max) return;
    const [rock, rockL] = inkedInstanced(new THREE.DodecahedronGeometry(1, 0), 0x8f8780, max, 0.06);
    const rng = mulberry32(this.seed * 53);
    let n = 0;
    const { points, tangents, count: M } = this.track;
    for (const sp of spots) {
      for (const dj of [-6, 0, 6]) {
        const i = (sp.index + dj + M) % M, pt = points[i], t = tangents[i];
        const off = (this.halfW + 1.9) * sp.side; // + = izquierda
        const x = pt.x + t.z * off, z = pt.z - t.x * off; // (t.z, -t.x) = izquierda
        const sc = 0.65 + rng() * 0.3;
        q.setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3));
        m4.compose(p.set(x, this.heightAt(x, z) + sc * 0.25, z), q, s.set(sc * 1.2, sc * 0.9, sc));
        rock.setMatrixAt(n++, m4);
        this.trees.push({ x, z, r: sc * 0.9 });
      }
    }
    rock.count = rockL.count = n;
    this.scene.add(rock, rockL);
    this._indexTrees();
  }

  // -------------------------------------------------------------- decorado
  _buildProps() {
    const rng = this.rng, S2 = this.SIZE / 2;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    // árboles (pinos low-poly)
    const TREES = 1100;
    const crownGeo = new THREE.ConeGeometry(2.3, 6.5, 7); crownGeo.translate(0, 5.2, 0);
    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.42, 2.4, 6); trunkGeo.translate(0, 1.2, 0);
    const [crown, crownL] = inkedInstanced(crownGeo, 0x3f9a4f, TREES, 0.09);
    const [trunk, trunkL] = inkedInstanced(trunkGeo, 0x8a5a3b, TREES, 0.07);
    crown.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(TREES * 3), 3);
    this.trees = []; // para colisiones
    const tc = new THREE.Color();
    let n = 0, guard = 0;
    while (n < TREES && guard++ < 40000) {
      const x = (rng() * 2 - 1) * (S2 - 60), z = (rng() * 2 - 1) * (S2 - 60);
      const k = this._cellIndex(x, z);
      const d = this.roadDist[k];
      if (d < this.halfW + 7) continue;
      const clump = this.fbm(x * 0.008 + 9, z * 0.008, 2);
      if (clump < -0.05 && d > 40 && rng() > 0.15) continue; // bosquecitos, claros
      const y = this.heightAt(x, z);
      if (y > 100) continue;
      const sc = 0.75 + rng() * 0.6;
      q.setFromAxisAngle(up, rng() * Math.PI * 2);
      m4.compose(p.set(x, y - 0.2, z), q, s.set(sc, sc * (0.85 + rng() * 0.4), sc));
      crown.setMatrixAt(n, m4); trunk.setMatrixAt(n, m4);
      tc.setHSL(0.3 + rng() * 0.07, 0.45 + rng() * 0.15, 0.36 + rng() * 0.1);
      crown.setColorAt(n, tc);
      this.trees.push({ x, z, r: 0.55 * sc });
      n++;
    }
    for (const m of [crown, crownL, trunk, trunkL]) { m.count = n; this.scene.add(m); }
    this._indexTrees();

    // piedras
    const ROCKS = 220;
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const [rock, rockL] = inkedInstanced(rockGeo, 0xa39a92, ROCKS, 0.06);
    n = 0; guard = 0;
    while (n < ROCKS && guard++ < 5000) {
      const x = (rng() * 2 - 1) * (S2 - 40), z = (rng() * 2 - 1) * (S2 - 40);
      const d = this.roadDist[this._cellIndex(x, z)];
      if (d < this.halfW + 5) continue;
      const sc = 0.5 + rng() * 1.8;
      q.setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3));
      m4.compose(p.set(x, this.heightAt(x, z) + sc * 0.2, z), q, s.set(sc * 1.3, sc * 0.8, sc));
      rock.setMatrixAt(n++, m4);
    }
    rock.count = rockL.count = n; this.scene.add(rock, rockL);

    // estacas de borde rojo/blanco
    const { points, tangents, count: M } = this.track;
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.1, 6); poleGeo.translate(0, 0.55, 0);
    const nPoles = Math.floor(M / 24) * 2;
    const [pole, poleL] = inkedInstanced(poleGeo, 0xffffff, nPoles, 0.04, { castShadow: false });
    pole.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(nPoles * 3), 3);
    n = 0;
    for (let i = 0; i < M - 12; i += 24) for (const side of [-1, 1]) {
      const pt = points[i], t = tangents[i];
      const x = pt.x - t.z * side * (this.halfW + 1.6), z = pt.z + t.x * side * (this.halfW + 1.6);
      m4.compose(p.set(x, this.heightAt(x, z), z), q.identity(), s.set(1, 1, 1));
      pole.setMatrixAt(n, m4);
      pole.setColorAt(n, tc.set((i / 24) % 2 ? 0xff4b3e : 0xffffff));
      n++;
    }
    pole.count = poleL.count = n; this.scene.add(pole, poleL);

    // público en algunas curvas
    const FANS = 260;
    const fanGeo = new THREE.CapsuleGeometry(0.28, 0.7, 2, 6); fanGeo.translate(0, 0.65, 0);
    const [fan, fanL] = inkedInstanced(fanGeo, 0xffffff, FANS, 0.04, { castShadow: false });
    fan.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(FANS * 3), 3);
    const palette = [0xff5d5d, 0xffc93c, 0x4fb3ff, 0xffffff, 0x9b6bff, 0x3ccf91, 0xff8a3d];
    n = 0;
    const spots = [0.06, 0.17, 0.31, 0.44, 0.52, 0.66, 0.83, 0.93];
    for (const sp of spots) {
      const base = Math.floor(sp * M);
      const side = rng() > 0.5 ? 1 : -1;
      for (let f = 0; f < FANS / spots.length && n < FANS; f++) {
        const i = (base + Math.floor((rng() - 0.5) * 40) + M) % M;
        const pt = points[i], t = tangents[i];
        const off = this.halfW + 6 + rng() * 6;
        const x = pt.x - t.z * side * off + (rng() - 0.5), z = pt.z + t.x * side * off + (rng() - 0.5);
        const sc = 0.85 + rng() * 0.3;
        m4.compose(p.set(x, this.heightAt(x, z), z), q.identity(), s.set(sc, sc, sc));
        fan.setMatrixAt(n, m4);
        fan.setColorAt(n, tc.set(palette[(rng() * palette.length) | 0]));
        n++;
      }
    }
    fan.count = fanL.count = n; this.scene.add(fan, fanL);
    this.fans = fan;

    // tramo de punta a punta: largada y meta separadas sobre el circuito
    this._buildStartArch(this.stage.start, 'LARGADA', '#ffd23f', 0xff4b3e);
    this._buildStartArch(this.stage.finish, 'META', '#ffffff', 0x2f6bff);
  }

  _buildStartArch(idx = 0, text = 'RALLEE', bg = '#ffd23f', pillar = 0xff4b3e) {
    const { points, tangents } = this.track;
    const p = points[idx], t = tangents[idx];
    const g = new THREE.Group();
    const w = this.halfW + 2.2;
    for (const side of [-1, 1]) {
      const pil = inked(new THREE.BoxGeometry(0.7, 6.2, 0.7), pillar, 0.05);
      pil.position.set(side * w, 3.1, 0);
      g.add(pil);
    }
    const c = document.createElement('canvas'); c.width = 1024; c.height = 160;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, 1024, 160);
    for (let i = 0; i < 32; i++) { ctx.fillStyle = i % 2 ? '#1b1724' : '#ffffff'; ctx.fillRect(i * 32, 0, 32, 22); ctx.fillRect(i * 32 + (i % 2 ? -32 : 32), 138, 32, 22); }
    ctx.fillStyle = '#1b1724'; ctx.font = 'italic 900 96px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 512, 82);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const banner = new THREE.Mesh(new THREE.BoxGeometry(w * 2 + 0.7, 1.4, 0.3), [
      toon(bg), toon(bg), toon(bg), toon(bg),
      new THREE.MeshToonMaterial({ map: tex }), new THREE.MeshToonMaterial({ map: tex }),
    ]);
    banner.position.y = 5.6; banner.castShadow = true;
    addOutline(banner, 0.05);
    g.add(banner);
    g.position.set(p.x, this.heightAt(p.x, p.z), p.z);
    g.rotation.y = Math.atan2(t.x, t.z);
    this.scene.add(g);
  }

  _buildSky() {
    // cúpula con degradé
    const geo = new THREE.SphereGeometry(2500, 24, 12);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x4fa8ff) }, bottom: { value: new THREE.Color(0xcdeeff) } },
      vertexShader: 'varying float vY; void main(){ vY = normalize(position).y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying float vY; void main(){ float t = smoothstep(-0.05, 0.45, vY); gl_FragColor = vec4(mix(bottom, top, floor(t*5.0)/5.0), 1.); }',
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);

    // nubes de "algodón"
    const rng = this.rng;
    const puff = new THREE.IcosahedronGeometry(1, 1);
    const cloudMat = toon(0xffffff, { emissive: 0x556677 });
    for (let i = 0; i < 26; i++) {
      const g = new THREE.Group();
      const parts = 4 + ((rng() * 4) | 0);
      for (let j = 0; j < parts; j++) {
        const m = new THREE.Mesh(puff, cloudMat);
        const r = 14 + rng() * 16;
        m.scale.set(r, r * 0.7, r);
        m.position.set((j - parts / 2) * 18 + rng() * 8, rng() * 8, rng() * 14);
        g.add(m);
      }
      const a = rng() * Math.PI * 2, d = 500 + rng() * 900;
      g.position.set(Math.cos(a) * d, 180 + rng() * 120, Math.sin(a) * d);
      g.rotation.y = rng() * Math.PI;
      this.scene.add(g);
    }
  }

  _cellIndex(x, z) {
    const S2 = this.SIZE / 2, n1 = this.N + 1;
    const ix = Math.min(this.N, Math.max(0, Math.round((x + S2) / this.cell)));
    const iz = Math.min(this.N, Math.max(0, Math.round((z + S2) / this.cell)));
    return iz * n1 + ix;
  }

  _indexTrees() {
    this.treeGrid = new Map();
    for (const t of this.trees) {
      const key = `${Math.floor(t.x / 16)},${Math.floor(t.z / 16)}`;
      if (!this.treeGrid.has(key)) this.treeGrid.set(key, []);
      this.treeGrid.get(key).push(t);
    }
  }

  treesNear(x, z) {
    const out = [];
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const l = this.treeGrid.get(`${cx + dx},${cz + dz}`);
      if (l) out.push(...l);
    }
    return out;
  }

  /** Índice del punto del tramo más cercano, buscando cerca de `hint`. */
  nearestTrackIndex(x, z, hint = -1, window = 80) {
    const { points, count: M } = this.track;
    let best = -1, bd = Infinity;
    if (hint < 0) {
      for (let i = 0; i < M; i += 2) { const d = (points[i].x - x) ** 2 + (points[i].z - z) ** 2; if (d < bd) { bd = d; best = i; } }
    } else {
      for (let k = -window; k <= window; k++) {
        const i = (hint + k + M) % M;
        const d = (points[i].x - x) ** 2 + (points[i].z - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    }
    return { index: best, dist: Math.sqrt(bd) };
  }
}

export { INK };
