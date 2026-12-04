// Autos del juego: uno por tipo de tracción.
// Carrocerías hechas con perfiles laterales extruidos (silueta real de cada auto) y libreas pintadas en textura.
// Las libreas evocan los colores clásicos de rally, sin logos ni marcas.
import * as THREE from 'three';
import { inked, toonTextured, addOutline } from './toon.js';

const DARK = 0x2a2633;
const WHEEL_Y = -0.23; // altura visual del centro de rueda en reposo

// ------------------------------------------------------------------ geometría
/** Polilínea de un paso de rueda (semicírculo) sobre la línea inferior de la carrocería. */
function arch(zc, r, yBottom, dir) {
  const pts = [];
  const dy = yBottom - WHEEL_Y;
  const a0 = Math.asin(Math.max(-1, Math.min(1, dy / r))); // ángulo donde corta la línea inferior
  const n = 10;
  for (let k = 0; k <= n; k++) {
    // de atrás hacia adelante (dir=+1) o al revés
    const t = k / n;
    const a = dir > 0 ? Math.PI - a0 - t * (Math.PI - 2 * a0) : a0 + t * (Math.PI - 2 * a0);
    pts.push([zc + Math.cos(a) * r, WHEEL_Y + Math.sin(a) * r]);
  }
  return pts;
}

/**
 * Extruye un perfil lateral (z, y) a lo ancho del auto, con biselado para que se vea redondeado.
 * UV: tapas (costados) → mitad superior de la textura con (z, y); techo/capó → mitad inferior con (z, ancho).
 */
function profileMesh(profile, width, tex, { bevel = 0.07, ink = 0.03 } = {}) {
  const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
  let zMin = Infinity, zMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const [z, y] of profile) { zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); yMin = Math.min(yMin, y); yMax = Math.max(yMax, y); }
  zMin -= bevel; zMax += bevel; yMin -= bevel; yMax += bevel;
  const depth = width - 2 * bevel;
  const U = (x) => (x - zMin) / (zMax - zMin);
  const uvGen = {
    generateTopUV(g, v, a, b, c) {
      return [a, b, c].map((i) => new THREE.Vector2(U(v[i * 3]), 0.5 + 0.5 * (v[i * 3 + 1] - yMin) / (yMax - yMin)));
    },
    generateSideWallUV(g, v, a, b, c, d) {
      return [a, b, c, d].map((i) => new THREE.Vector2(U(v[i * 3]), Math.min(0.499, Math.max(0.001, 0.5 * (v[i * 3 + 2] + bevel) / width))));
    },
  };
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 4, UVGenerator: uvGen,
  });
  geo.rotateY(-Math.PI / 2); // forma (x → z del auto), extrusión → -x
  geo.translate(depth / 2, 0, 0);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, toonTextured(tex));
  m.castShadow = true; m.receiveShadow = true;
  if (ink > 0) addOutline(m, ink);
  m.userData.box = { zMin, zMax, yMin, yMax, width };
  return m;
}

/**
 * Textura de librea 1024×512. paint(ctx, P) dibuja usando coordenadas del auto:
 * P.sx(z), P.sy(y) para el costado (mitad de arriba) y P.sx(z), P.tx(x) para la vista de arriba (mitad de abajo).
 */
function livery(profile, width, bevel, paint) {
  let zMin = Infinity, zMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const [z, y] of profile) { zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); yMin = Math.min(yMin, y); yMax = Math.max(yMax, y); }
  zMin -= bevel; zMax += bevel; yMin -= bevel; yMax += bevel;
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const ctx = c.getContext('2d');
  const P = {
    sx: (z) => ((z - zMin) / (zMax - zMin)) * 1024,
    sy: (y) => ((yMax - y) / (yMax - yMin)) * 256,
    tx: (x) => 256 + (0.5 + x / width) * 256, // x a lo ancho (simétrico)
    side: [0, 0, 1024, 256], top: [0, 256, 1024, 256],
  };
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, 1024, 256); ctx.clip(); paint.side(ctx, P); ctx.restore();
  ctx.save(); ctx.beginPath(); ctx.rect(0, 256, 1024, 256); ctx.clip(); paint.top(ctx, P); ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Banda que sigue una polilínea (z, y) con grosor en y, pintada en el costado. */
function band(ctx, P, pts, h, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  pts.forEach(([z, y], i) => (i ? ctx.lineTo(P.sx(z), P.sy(y + h / 2)) : ctx.moveTo(P.sx(z), P.sy(y + h / 2))));
  for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(P.sx(pts[i][0]), P.sy(pts[i][1] - h / 2));
  ctx.closePath(); ctx.fill();
}
const poly = (ctx, P, pts, color, top = false) => {
  ctx.fillStyle = color; ctx.beginPath();
  pts.forEach(([a, b], i) => { const X = P.sx(a), Y = top ? P.tx(b) : P.sy(b); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
  ctx.closePath(); ctx.fill();
};
/** Franja longitudinal en la vista de arriba: de z0 a z1, centrada en x con ancho w. */
const topStripe = (ctx, P, z0, z1, x, w, color) => { ctx.fillStyle = color; ctx.fillRect(P.sx(z0), P.tx(x - w / 2), P.sx(z1) - P.sx(z0), P.tx(x + w / 2) - P.tx(x - w / 2)); };

/** Cabina con vidrios pintados: laterales (polígono) y parabrisas / luneta (rango de z en el techo). */
function cabin(body, profile, width, colors, glass) {
  const bevel = 0.06;
  const tex = livery(profile, width, bevel, {
    side(ctx, P) {
      ctx.fillStyle = colors.body; ctx.fillRect(...P.side);
      if (colors.sideBand) colors.sideBand(ctx, P);
      poly(ctx, P, glass.side, '#2d3a55');
      ctx.fillStyle = 'rgba(255,255,255,.18)'; // reflejo
      const [z0, y0] = glass.side[0];
      ctx.fillRect(P.sx(z0) - 4, P.sy(y0) + 6, 10, 40);
    },
    top(ctx, P) {
      ctx.fillStyle = colors.roof || colors.body; ctx.fillRect(...P.top);
      if (colors.roofPaint) colors.roofPaint(ctx, P);
      for (const [z0, z1] of [glass.front, glass.rear]) {
        ctx.fillStyle = '#2d3a55';
        ctx.fillRect(P.sx(z0), P.tx(-width * 0.42), P.sx(z1) - P.sx(z0), P.tx(width * 0.42) - P.tx(-width * 0.42));
      }
    },
  });
  const m = profileMesh(profile, width, tex, { bevel, ink: 0.025 });
  body.add(m);
  return m;
}

function box(parent, [w, h, l], color, [x, y, z], { rx = 0, ry = 0, rz = 0, ink = 0.03, shadow = true } = {}) {
  const m = inked(new THREE.BoxGeometry(w, h, l), color, ink, { castShadow: shadow });
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

function numberDecal(parent, num, x, y, z, size = 0.5) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fdf8ef'; ctx.beginPath(); ctx.arc(64, 64, 60, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 8; ctx.strokeStyle = '#1b1724'; ctx.stroke();
  ctx.fillStyle = '#1b1724'; ctx.font = 'italic 900 70px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 64, 68);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    m.position.set(sx * x, y, z); m.rotation.y = sx * Math.PI / 2;
    parent.add(m);
  }
}

/** Panel trasero con luces (tapa el estiramiento de la textura en la cara de atrás). */
function rearPanel(parent, z, y, w, h, color) {
  box(parent, [w, h, 0.05], color, [0, y, z], { ink: 0.015, shadow: false });
  for (const sx of [-1, 1]) box(parent, [0.32, 0.11, 0.06], 0xe8262c, [sx * (w / 2 - 0.2), y + h * 0.18, z - 0.01], { ink: 0.01, shadow: false });
}

function lamp(parent, x, y, z, r = 0.1, color = 0xfff2a8, rx = Math.PI / 2) {
  const l = inked(new THREE.CylinderGeometry(r, r, 0.07, 12), color, 0.018, { emissive: 0x665a10, castShadow: false });
  l.rotation.x = rx; l.position.set(x, y, z);
  parent.add(l);
}

function wing(parent, { z, y, w, chord, strutH, color = DARK, endplates = true }) {
  box(parent, [w, 0.06, chord], color, [0, y, z], { rx: -0.08 });
  if (endplates) for (const sx of [-1, 1]) box(parent, [0.04, 0.16, chord + 0.06], color, [sx * w / 2, y + 0.02, z], { ink: 0.015 });
  if (strutH > 0) for (const sx of [-0.5, 0.5]) box(parent, [0.05, strutH, 0.12], color, [sx * w * 0.8, y - strutH / 2, z], { ink: 0.015 });
}

/** Puntos de choque de la carrocería a partir de sus medidas. */
function hull(hw, zF, zB, yLow, yTop, cabF, cabB) {
  return [
    [hw, yLow, zF], [-hw, yLow, zF], [hw, yLow, zB], [-hw, yLow, zB],
    [hw * 0.82, yTop, cabF], [-hw * 0.82, yTop, cabF], [hw * 0.82, yTop, cabB], [-hw * 0.82, yTop, cabB],
    [hw * 1.04, 0.2, (zF + zB) / 2], [-hw * 1.04, 0.2, (zF + zB) / 2],
  ];
}

/** Línea inferior con los dos pasos de rueda, de atrás hacia adelante. */
function underside(zTail, zNose, zr, zf, r, yb) {
  return [[zTail, yb], ...arch(zr, r, yb, +1), ...arch(zf, r, yb, +1), [zNose, yb]];
}

// ------------------------------------------------------------------ modelos
export const CAR_MODELS = {
  // ---------------------------------------------------------------- FWD: hatch de rally (estilo Polo R)
  fwd: {
    id: 'fwd', drive: 'FWD', name: 'Colibrí R2', kind: 'Hatch · tracción delantera',
    blurb: 'Liviano y nervioso. Empuja de trompa: soltá el gas o usá el freno de mano para que gire la cola.',
    wheels: { x: 0.78, zf: 1.0, zr: -1.56, r: 0.3 },
    glb: { file: 'rojao', offset: [0, -0.53, -0.28] },
    params: {
      mass: 1090, inertia: [1300, 1180, 420], wheelRadius: 0.3,
      frontSplit: 1, lsdFront: 28, lsdRear: 0, lsdCenter: 0,
      power: 0.82, gears: [3.25, 2.25, 1.7, 1.36, 1.12, 0.95], finalDrive: 4.4,
      brakeBias: 0.64, handbrake: 4300, antiRollFront: 6500, antiRollRear: 10500,
      rearGrip: 0.98, springK: 34000, dragC: 0.6,
    },
    hull: hull(0.86, 1.78, -2.0, -0.3, 0.8, 0.4, -1.6),
    build(body) {
      if (this.loaded) { body.add(this.loaded.body.clone(true)); return; }
      const W = 1.74, yb = -0.36, r = 0.42;
      const prof = [
        ...underside(-2.0, 1.75, -1.42, 1.0, r, yb),
        [1.82, -0.22], [1.8, 0.02], [1.62, 0.14], [0.85, 0.24], // trompa corta y capó
        [-1.55, 0.3], [-1.92, 0.3], [-2.02, 0.12], [-2.02, -0.2],
      ];
      const C = '#f7f3ea', B = '#1f4fbf', T = '#22c7d6';
      const tex = livery(prof, W, 0.07, {
        side(ctx, P) {
          ctx.fillStyle = C; ctx.fillRect(...P.side);
          poly(ctx, P, [[1.9, -0.45], [1.9, -0.08], [0.2, -0.02], [-0.9, 0.22], [-2.1, 0.32], [-2.1, -0.45]], B); // ola azul
          band(ctx, P, [[1.9, 0.0], [0.2, 0.05], [-0.9, 0.28], [-2.1, 0.38]], 0.07, T);
          ctx.fillStyle = '#1b1724'; ctx.fillRect(P.sx(-2.1), P.sy(-0.2), P.sx(2) - P.sx(-2.1), P.sy(-0.4) - P.sy(-0.2)); // zócalo
        },
        top(ctx, P) {
          ctx.fillStyle = C; ctx.fillRect(...P.top);
          topStripe(ctx, P, -2.1, 1.9, 0.25, 0.12, B); topStripe(ctx, P, -2.1, 1.9, 0.12, 0.06, T);
        },
      });
      body.add(profileMesh(prof, W, tex));
      cabin(body, [[0.86, 0.22], [0.12, 0.78], [-1.55, 0.8], [-1.9, 0.32], [-1.9, 0.22]], 1.5, {
        body: C, roof: B, roofPaint: (ctx, P) => topStripe(ctx, P, -2, 1, 0.2, 0.08, T),
      }, { side: [[0.68, 0.3], [0.12, 0.7], [-1.45, 0.72], [-1.68, 0.32]], front: [0.15, 0.82], rear: [-1.88, -1.58] });
      wing(body, { z: -1.72, y: 0.86, w: 1.42, chord: 0.36, strutH: 0, endplates: true });
      box(body, [1.7, 0.18, 0.2], 0x1b1724, [0, -0.28, 1.86]);
      lamp(body, 0.6, 0.06, 1.8, 0.09, 0xfff8e0, Math.PI / 2 - 0.25); lamp(body, -0.6, 0.06, 1.8, 0.09, 0xfff8e0, Math.PI / 2 - 0.25);
      for (const x of [-0.36, 0, 0.36]) lamp(body, x, -0.08, 1.92, 0.1);
      box(body, [0.8, 0.07, 0.4], DARK, [0, 0.83, -0.4]);
      rearPanel(body, -2.1, -0.02, 1.5, 0.3, 0xf7f3ea);
      numberDecal(body, 21, 0.88, 0.0, -0.25, 0.42);
    },
  },

  // ---------------------------------------------------------------- RWD: coupé Grupo B de motor central (estilo 037, colores Martini)
  rwd: {
    id: 'rwd', drive: 'RWD', name: 'Furia 037', kind: 'Coupé motor central · tracción trasera',
    blurb: 'Bajo, ancho y con el motor atrás. Rota con el acelerador: dosificá el gas en la salida.',
    wheels: { x: 0.71, zf: 1.4, zr: -1.02, r: 0.3 },
    glb: { file: 'lampiao', livery: 'martini', colors: { Pintura: 0xf6f3ec, Secundaria: 0x123a8c }, offset: [0, -0.555, 0.19] },
    params: {
      mass: 1170, inertia: [1500, 1280, 450], wheelRadius: 0.3,
      frontSplit: 0, lsdFront: 0, lsdRear: 18, lsdCenter: 0,
      power: 1.0, brakeBias: 0.56, handbrake: 4400,
      antiRollFront: 10000, antiRollRear: 5000, rearGrip: 1.1, springK: 38000,
    },
    hull: hull(0.92, 2.3, -1.8, -0.3, 0.66, 0.4, -0.6),
    build(body) {
      if (this.loaded) { body.add(this.loaded.body.clone(true)); return; }
      const W = 1.86, yb = -0.38, r = 0.44;
      const prof = [
        ...underside(-1.78, 2.22, -1.07, 1.38, r, yb),
        [2.32, -0.26], [2.3, -0.12], [1.9, 0.02], [1.2, 0.12], [0.62, 0.18], // trompa larga en cuña
        [-0.55, 0.24], [-0.85, 0.3], [-1.55, 0.33], [-1.74, 0.42], [-1.8, 0.3], [-1.82, -0.1],
      ];
      const Wt = '#fbf8f1', DB = '#123a8c', LB = '#5fb4ea', RD = '#d8262c';
      // franjas Martini: azul oscuro, celeste y rojo, que barren el costado y suben sobre el guardabarros trasero
      const line = [[2.4, -0.06], [0.9, 0.0], [-0.2, 0.02], [-0.8, 0.12], [-1.9, 0.22]];
      const off = (d) => line.map(([z, y]) => [z, y + d]);
      const tex = livery(prof, W, 0.07, {
        side(ctx, P) {
          ctx.fillStyle = Wt; ctx.fillRect(...P.side);
          band(ctx, P, off(0.0), 0.11, DB);
          band(ctx, P, off(-0.1), 0.07, LB);
          band(ctx, P, off(-0.175), 0.05, RD);
          ctx.fillStyle = '#1b1724'; ctx.fillRect(P.sx(-1.9), P.sy(-0.3), P.sx(2.4) - P.sx(-1.9), P.sy(-0.45) - P.sy(-0.3));
        },
        top(ctx, P) {
          ctx.fillStyle = Wt; ctx.fillRect(...P.top);
          // franjas que suben por la trompa y siguen por el techo y la tapa de motor, corridas a un lado
          topStripe(ctx, P, -1.9, 2.4, -0.22, 0.2, DB);
          topStripe(ctx, P, -1.9, 2.4, -0.04, 0.12, LB);
          topStripe(ctx, P, -1.9, 2.4, 0.08, 0.07, RD);
          ctx.fillStyle = '#1b1724';
          for (let k = 0; k < 5; k++) ctx.fillRect(P.sx(-0.95 - k * 0.15), P.tx(0.3), 6, P.tx(0.7) - P.tx(0.3)); // rejillas de motor
        },
      });
      body.add(profileMesh(prof, W, tex));
      cabin(body, [[0.66, 0.16], [0.02, 0.64], [-0.5, 0.66], [-0.72, 0.28], [-0.72, 0.16]], 1.4, {
        body: Wt, roofPaint: (ctx, P) => { topStripe(ctx, P, -1, 1, -0.22, 0.2, DB); topStripe(ctx, P, -1, 1, -0.04, 0.12, LB); topStripe(ctx, P, -1, 1, 0.08, 0.07, RD); },
      }, { side: [[0.5, 0.24], [0.02, 0.58], [-0.42, 0.6], [-0.6, 0.26]], front: [0.05, 0.64], rear: [-0.72, -0.52] });
      rearPanel(body, -1.9, 0.08, 1.6, 0.34, 0x1b1724);
      wing(body, { z: -1.66, y: 0.56, w: 1.7, chord: 0.32, strutH: 0.14 });
      box(body, [1.86, 0.16, 0.18], 0x1b1724, [0, -0.3, 2.26]);
      for (const x of [-0.62, -0.38, 0.38, 0.62]) lamp(body, x, -0.08, 2.3, 0.085, 0xfff8e0, Math.PI / 2 - 0.35); // cuatro faros redondos
      for (const x of [-0.42, -0.14, 0.14, 0.42]) lamp(body, x, 0.12, 2.12, 0.1); // auxiliares sobre la trompa
      numberDecal(body, 4, 0.94, 0.06, 0.15, 0.42);
    },
  },

  // ---------------------------------------------------------------- AWD: sedán turbo (estilo Evo, rojo y blanco)
  awd: {
    id: 'awd', drive: 'AWD', name: 'Tifón Evo', kind: 'Sedán turbo · tracción total',
    blurb: 'El más fácil de llevar rápido. Podés mover el reparto de tracción en el Taller.',
    wheels: { x: 0.745, zf: 1.14, zr: -1.46, r: 0.31 },
    glb: { file: 'granito', livery: 'chevron', colors: { Pintura: 0xfaf8f3, Secundaria: 0xd61f26 }, offset: [0, -0.54, -0.16] },
    params: {
      mass: 1300, inertia: [1700, 1520, 490], wheelRadius: 0.31,
      frontSplit: 0.4, lsdFront: 16, lsdRear: 22, lsdCenter: 20, power: 1.08,
    },
    hull: hull(0.88, 2.1, -2.3, -0.3, 0.7, 0.3, -1.0),
    build(body) {
      if (this.loaded) { body.add(this.loaded.body.clone(true)); return; }
      const W = 1.78, yb = -0.36, r = 0.44;
      const prof = [
        ...underside(-2.22, 2.02, -1.42, 1.22, r, yb),
        [2.1, -0.2], [2.08, 0.04], [1.85, 0.14], [0.9, 0.22], // capó
        [-1.38, 0.26], [-2.12, 0.27], [-2.26, 0.16], [-2.26, -0.18], // baúl
      ];
      const Wt = '#fbf8f1', RD = '#d61f26', BK = '#1b1724';
      const tex = livery(prof, W, 0.07, {
        side(ctx, P) {
          ctx.fillStyle = Wt; ctx.fillRect(...P.side);
          // mitad inferior roja con un "techo" (chevron) que sube en las puertas
          poly(ctx, P, [[2.3, -0.5], [2.3, -0.02], [0.75, -0.02], [0.05, 0.2], [-0.65, -0.02], [-2.4, -0.02], [-2.4, -0.5]], RD);
          ctx.fillStyle = BK; ctx.fillRect(P.sx(-2.4), P.sy(-0.24), P.sx(2.3) - P.sx(-2.4), P.sy(-0.45) - P.sy(-0.24));
        },
        top(ctx, P) {
          ctx.fillStyle = Wt; ctx.fillRect(...P.top);
          // chevron rojo en el capó apuntando hacia el parabrisas
          poly(ctx, P, [[2.3, -0.95], [2.3, 0.95], [1.75, 0.95], [1.1, 0], [1.75, -0.95]], RD, true);
          topStripe(ctx, P, -2.4, -1.75, -0.95, 1.9, RD); // baúl rojo
        },
      });
      body.add(profileMesh(prof, W, tex));
      cabin(body, [[0.92, 0.2], [0.18, 0.7], [-0.8, 0.7], [-1.42, 0.26], [-1.42, 0.2]], 1.5, {
        body: Wt,
      }, { side: [[0.72, 0.28], [0.18, 0.62], [-0.72, 0.62], [-1.2, 0.3]], front: [0.22, 0.88], rear: [-1.38, -0.82] });
      wing(body, { z: -1.95, y: 0.68, w: 1.6, chord: 0.4, strutH: 0.38, color: 0xfbf8f1 });
      box(body, [0.55, 0.06, 0.36], BK, [0, 0.27, 1.45], { rx: 0.08 }); // toma de aire del capó
      box(body, [1.78, 0.2, 0.22], BK, [0, -0.28, 2.1]);
      for (const x of [-0.62, 0.62]) lamp(body, x, 0.02, 2.06, 0.09, 0xfff8e0, Math.PI / 2 - 0.3);
      for (const x of [-0.5, -0.17, 0.17, 0.5]) lamp(body, x, 0.12, 2.12, 0.11); // pod de faros de rally
      box(body, [1.3, 0.05, 0.06], BK, [0, 0.12, 2.06], { ink: 0 });
      box(body, [0.9, 0.07, 0.45], DARK, [0, 0.73, -0.3]);
      rearPanel(body, -2.34, 0.04, 1.56, 0.3, 0xfbf8f1);
      numberDecal(body, 7, 0.92, 0.16, -0.2, 0.44);
    },
  },
};
