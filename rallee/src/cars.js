// Autos del juego: uno por tipo de tracción. Formas cartoon originales (sin marcas ni logos).
// Cada modelo define geometría de ruedas (reparto de peso), parámetros físicos y su carrocería.
import * as THREE from 'three';
import { inked } from './toon.js';

const DARK = 0x2a2633, GLASS = 0x2d3a55;

function box(parent, [w, h, l], color, [x, y, z], { rx = 0, ry = 0, rz = 0, ink = 0.03, shadow = true } = {}) {
  const m = inked(new THREE.BoxGeometry(w, h, l), color, ink, { castShadow: shadow });
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

function numberDecal(parent, num, bg, fg, x, y, z, size = 0.5) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(64, 64, 60, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 8; ctx.strokeStyle = fg; ctx.stroke();
  ctx.fillStyle = fg; ctx.font = 'italic 900 70px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(num), 64, 68);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    m.position.set(sx * x, y, z); m.rotation.y = sx * Math.PI / 2;
    parent.add(m);
  }
}

function rallyLights(parent, z, y, xs) {
  for (const sx of xs) {
    const l = inked(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), 0xfff2a8, 0.02, { emissive: 0x665a10 });
    l.rotation.x = Math.PI / 2; l.position.set(sx, y, z);
    parent.add(l);
  }
}

/** Puntos de choque de la carrocería a partir de sus medidas. */
function hull(hw, zF, zB, yLow, yTop, cabF, cabB) {
  return [
    [hw, yLow, zF], [-hw, yLow, zF], [hw, yLow, zB], [-hw, yLow, zB],
    [hw * 0.82, yTop, cabF], [-hw * 0.82, yTop, cabF], [hw * 0.82, yTop, cabB], [-hw * 0.82, yTop, cabB],
    [hw * 1.04, 0.3, (zF + zB) / 2], [-hw * 1.04, 0.3, (zF + zB) / 2],
  ];
}

export const CAR_MODELS = {
  // ---------------------------------------------------------------- FWD: hatch chico y ágil
  fwd: {
    id: 'fwd', drive: 'FWD', name: 'Colibrí R2', kind: 'Hatch · tracción delantera',
    blurb: 'Liviano y nervioso. Empuja de trompa: soltá el gas o usá el freno de mano para que gire la cola.',
    wheels: { x: 0.79, zf: 1.0, zr: -1.42, r: 0.32 },
    params: {
      mass: 1090, inertia: [1300, 1180, 420], wheelRadius: 0.32,
      frontSplit: 1, lsdFront: 28, lsdRear: 0, lsdCenter: 0,
      power: 0.82, gears: [3.25, 2.25, 1.7, 1.36, 1.12, 0.95], finalDrive: 4.4,
      brakeBias: 0.64, handbrake: 4300, antiRollFront: 6500, antiRollRear: 10500,
      rearGrip: 0.98, springK: 34000, dragC: 0.6,
    },
    hull: hull(0.86, 1.68, -2.0, -0.28, 0.98, 0.5, -1.6),
    build(body) {
      const C = 0xfdf8ef, B = 0x3fa9f5, Y = 0xffcf3f, zc = -0.21;
      box(body, [1.62, 0.52, 3.72], C, [0, 0, zc]);
      box(body, [1.54, 0.15, 0.95], C, [0, 0.31, zc + 1.38], { rx: 0.1 });
      box(body, [1.46, 0.74, 2.15], B, [0, 0.61, zc - 0.48]); // cabina alta tipo hatch
      box(body, [1.32, 0.56, 0.08], GLASS, [0, 0.64, zc + 0.66], { rx: -0.5, ink: 0.02, shadow: false });
      for (const sx of [-1, 1]) box(body, [0.06, 0.4, 1.6], GLASS, [sx * 0.74, 0.68, zc - 0.42], { ink: 0.015, shadow: false });
      box(body, [1.3, 0.44, 0.06], GLASS, [0, 0.68, zc - 1.57], { ink: 0.015, shadow: false });
      for (const sx of [-1, 1]) for (const z of [1.0, -1.42]) box(body, [0.18, 0.3, 0.9], C, [sx * 0.84, 0.1, z]);
      box(body, [0.36, 0.02, 3.3], Y, [0, 0.4, zc + 0.5], { ink: 0, shadow: false });
      for (const sx of [-1, 1]) box(body, [0.02, 0.12, 3.6], B, [sx * 0.815, 0.06, zc], { ink: 0, shadow: false });
      box(body, [1.4, 0.06, 0.32], DARK, [0, 1.0, zc - 1.5], { rx: 0.15 }); // alerón de techo
      box(body, [1.66, 0.2, 0.24], DARK, [0, -0.18, zc + 1.86]);
      box(body, [1.66, 0.2, 0.24], DARK, [0, -0.18, zc - 1.86]);
      box(body, [0.8, 0.08, 0.45], DARK, [0, 1.0, zc - 0.3]);
      rallyLights(body, zc + 1.9, 0.16, [-0.4, 0, 0.4]);
      numberDecal(body, 21, '#fdf8ef', '#1b1724', 0.815, 0.02, zc - 0.25, 0.46);
    },
  },

  // ---------------------------------------------------------------- RWD: coupé Grupo B de motor central
  rwd: {
    id: 'rwd', drive: 'RWD', name: 'Furia 037', kind: 'Coupé motor central · tracción trasera',
    blurb: 'Bajo, ancho y con el motor atrás. Rota con el acelerador: dosificá el gas en la salida.',
    wheels: { x: 0.86, zf: 1.38, zr: -1.07, r: 0.34 },
    params: {
      mass: 1170, inertia: [1500, 1280, 450],
      frontSplit: 0, lsdFront: 0, lsdRear: 18, lsdCenter: 0,
      power: 1.0, brakeBias: 0.56, handbrake: 4400,
      antiRollFront: 10000, antiRollRear: 5000, rearGrip: 1.1, springK: 38000,
    },
    hull: hull(0.92, 2.2, -1.9, -0.26, 0.78, 0.7, -0.5),
    build(body) {
      const R = 0xe8392f, W = 0xfdf8ef, zc = 0.16;
      box(body, [1.76, 0.44, 4.05], R, [0, -0.02, zc]);
      box(body, [1.66, 0.12, 1.25], R, [0, 0.2, zc + 1.4], { rx: 0.14 }); // trompa en cuña
      box(body, [1.36, 0.5, 1.45], W, [0, 0.45, zc - 0.05]); // cabina chica y baja
      box(body, [1.26, 0.46, 0.08], GLASS, [0, 0.45, zc + 0.72], { rx: -0.75, ink: 0.02, shadow: false });
      for (const sx of [-1, 1]) box(body, [0.06, 0.3, 1.05], GLASS, [sx * 0.69, 0.5, zc + 0.02], { ink: 0.015, shadow: false });
      box(body, [1.6, 0.2, 1.55], R, [0, 0.3, zc - 1.25], { rx: -0.06 }); // tapa de motor
      for (let k = 0; k < 4; k++) box(body, [1.2, 0.02, 0.1], DARK, [0, 0.42 - k * 0.02, zc - 0.75 - k * 0.28], { ink: 0, shadow: false });
      for (const sx of [-1, 1]) {
        box(body, [0.24, 0.36, 1.1], R, [sx * 0.9, 0.08, 1.38]);
        box(body, [0.3, 0.42, 1.2], R, [sx * 0.9, 0.1, -1.07]); // guardabarros traseros anchos
        box(body, [0.02, 0.14, 3.8], W, [sx * 0.885, 0.1, zc], { ink: 0, shadow: false });
      }
      box(body, [1.72, 0.07, 0.36], DARK, [0, 0.62, zc - 1.95]); // alerón bajo y ancho
      for (const sx of [-0.6, 0.6]) box(body, [0.07, 0.2, 0.16], DARK, [sx, 0.5, zc - 1.92]);
      box(body, [1.8, 0.18, 0.22], DARK, [0, -0.2, zc + 2.02]);
      box(body, [1.8, 0.2, 0.22], DARK, [0, -0.18, zc - 2.02]);
      rallyLights(body, zc + 2.06, 0.08, [-0.5, -0.17, 0.17, 0.5]);
      numberDecal(body, 4, '#fdf8ef', '#1b1724', 0.885, 0.04, zc + 0.05, 0.42);
    },
  },

  // ---------------------------------------------------------------- AWD: sedán turbo de 4 puertas
  awd: {
    id: 'awd', drive: 'AWD', name: 'Tifón Evo', kind: 'Sedán turbo · tracción total',
    blurb: 'El más fácil de llevar rápido. Podés mover el reparto de tracción en el Taller.',
    wheels: { x: 0.83, zf: 1.22, zr: -1.42, r: 0.34 },
    params: {
      mass: 1300, inertia: [1700, 1520, 490],
      frontSplit: 0.4, lsdFront: 16, lsdRear: 22, lsdCenter: 20, power: 1.08,
    },
    hull: hull(0.88, 2.0, -2.3, -0.28, 0.9, 0.7, -1.2),
    build(body) {
      const Bl = 0x2453c9, Y = 0xffcf3f, W = 0xfdf8ef, zc = -0.1;
      box(body, [1.7, 0.5, 4.3], Bl, [0, 0, zc]);
      box(body, [1.6, 0.15, 1.35], Bl, [0, 0.3, zc + 1.42], { rx: 0.06 }); // capó largo
      box(body, [0.6, 0.1, 0.4], DARK, [0, 0.41, zc + 1.3]); // toma de aire
      box(body, [1.48, 0.62, 1.95], W, [0, 0.55, zc - 0.2]);
      box(body, [1.34, 0.52, 0.08], GLASS, [0, 0.56, zc + 0.86], { rx: -0.6, ink: 0.02, shadow: false });
      for (const sx of [-1, 1]) box(body, [0.06, 0.36, 1.5], GLASS, [sx * 0.75, 0.6, zc - 0.2], { ink: 0.015, shadow: false });
      box(body, [1.3, 0.4, 0.08], GLASS, [0, 0.55, zc - 1.25], { rx: 0.55, ink: 0.015, shadow: false });
      box(body, [1.6, 0.14, 0.85], Bl, [0, 0.3, zc - 1.65]); // baúl
      for (const sx of [-1, 1]) for (const z of [1.22, -1.42]) box(body, [0.2, 0.32, 1.0], Bl, [sx * 0.87, 0.12, z]);
      box(body, [0.4, 0.02, 4.0], Y, [0.32, 0.39, zc + 0.2], { ink: 0, shadow: false });
      for (const sx of [-1, 1]) box(body, [0.02, 0.16, 4.1], Y, [sx * 0.855, 0.05, zc], { ink: 0, shadow: false });
      box(body, [1.6, 0.07, 0.42], DARK, [0, 0.92, zc - 1.85]); // alerón alto
      for (const sx of [-0.55, 0.55]) box(body, [0.07, 0.48, 0.16], DARK, [sx, 0.62, zc - 1.85]);
      box(body, [1.74, 0.2, 0.25], DARK, [0, -0.18, zc + 2.15]);
      box(body, [1.74, 0.2, 0.25], DARK, [0, -0.18, zc - 2.15]);
      box(body, [0.9, 0.08, 0.5], DARK, [0, 0.89, zc - 0.1]);
      rallyLights(body, zc + 2.2, 0.17, [-0.45, -0.15, 0.15, 0.45]);
      numberDecal(body, 7, '#fdf8ef', '#1b1724', 0.855, 0.02, zc - 0.2, 0.48);
    },
  },
};
