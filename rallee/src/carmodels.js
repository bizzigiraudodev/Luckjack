// Carga los modelos GLB de los autos (CC0, ver assets/cars/CREDITS.md), les aplica sombreado toon,
// contornos de tinta y pinta las libreas sobre su textura.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { toon, toonTextured, addOutline } from './toon.js';
import rojaoUrl from '../assets/cars/rojao.glb?url';
import lampiaoUrl from '../assets/cars/lampiao.glb?url';
import granitoUrl from '../assets/cars/granito.glb?url';

export const GLB_URLS = { rojao: rojaoUrl, lampiao: lampiaoUrl, granito: granitoUrl };

// ------------------------------------------------------------------ libreas
// Atlas de 256×256 de estos modelos: filas 0-56 frente y cola (faros), 64-128 techo/capó (fila 96 = eje del auto),
// 128-177 costado derecho, 192-241 costado izquierdo. En x, el frente del auto está a la izquierda (≈ 0.12) y la cola a la derecha (≈ 0.88).
const S = 4; // pintamos a 1024 px para que se vea nítido
const SIDES = [128, 192], SIDE_H = 49;
const fx = (f) => (0.1 + f * 0.8) * 256 * S; // f: 0 = frente, 1 = cola

function recolor(ctx, test, rgb) {
  const d = ctx.getImageData(0, 0, 256 * S, 256 * S);
  const a = d.data;
  for (let i = 0; i < a.length; i += 4) if (test(a[i], a[i + 1], a[i + 2])) { a[i] = rgb[0]; a[i + 1] = rgb[1]; a[i + 2] = rgb[2]; }
  ctx.putImageData(d, 0, 0);
}
function sideBand(ctx, row, f0, r0, f1, r1, h, color) {
  // banda en un costado: de (f0, fila relativa r0) a (f1, r1), con alto h filas
  for (const top of SIDES) {
    ctx.fillStyle = color; ctx.beginPath();
    ctx.moveTo(fx(f0) - 40, (top + r0) * S); ctx.lineTo(fx(f1) + 40, (top + r1) * S);
    ctx.lineTo(fx(f1) + 40, (top + r1 + h) * S); ctx.lineTo(fx(f0) - 40, (top + r0 + h) * S);
    ctx.closePath(); ctx.fill();
  }
}
function number(ctx, n, f, rowRel) {
  for (const top of SIDES) {
    const x = fx(f), y = (top + rowRel) * S, r = 8 * S;
    ctx.fillStyle = '#fdf8ef'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 1.6 * S; ctx.strokeStyle = '#1b1724'; ctx.stroke();
    // el atlas está espejado en un costado: el número se dibuja normal en el izquierdo y espejado en el derecho
    ctx.save(); ctx.translate(x, y); if (top === 128) ctx.scale(-1, 1);
    ctx.fillStyle = '#1b1724'; ctx.font = `italic 900 ${11 * S}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(n), 0, S); ctx.restore();
  }
}
const fillTop = (ctx, color) => { ctx.fillStyle = color; ctx.fillRect(0, 64 * S, 256 * S, 64 * S); };
const fillSides = (ctx, color) => { ctx.fillStyle = color; for (const t of SIDES) ctx.fillRect(0, t * S, 256 * S, SIDE_H * S); };

export const LIVERIES = {
  /** Colores Martini: blanco con franjas azul oscuro, celeste y rojo (sin logos). */
  martini(ctx) {
    const W = [248, 246, 240];
    recolor(ctx, (r, g, b) => r > 170 && g > 130 && b < 110 && r - b > 90, W); // el amarillo original pasa a blanco
    fillTop(ctx, '#f8f6f0'); fillSides(ctx, '#f8f6f0');
    // costados: franjas que suben hacia la cola
    sideBand(ctx, 0, 0, 19, 1, 9, 9, '#123a8c');
    sideBand(ctx, 0, 0, 29, 1, 19, 5, '#5fb4ea');
    sideBand(ctx, 0, 0, 35, 1, 25, 4, '#d8262c');
    // techo y capó: las tres franjas de punta a punta, corridas a un lado
    ctx.fillStyle = '#123a8c'; ctx.fillRect(0, 82 * S, 256 * S, 8 * S);
    ctx.fillStyle = '#5fb4ea'; ctx.fillRect(0, 91 * S, 256 * S, 5 * S);
    ctx.fillStyle = '#d8262c'; ctx.fillRect(0, 97 * S, 256 * S, 3 * S);
    number(ctx, 4, 0.42, 24);
  },
  /** Rojo y blanco tipo "techo" (chevron), sin logos ni textos. */
  chevron(ctx) {
    recolor(ctx, (r, g, b) => r > 170 && Math.abs(r - g) < 18 && Math.abs(g - b) < 18, [250, 248, 243]); // gris claro → blanco
    fillTop(ctx, '#faf8f3'); fillSides(ctx, '#faf8f3');
    const RD = '#d61f26';
    for (const top of SIDES) {
      // mitad inferior roja con un "techo" que sube en las puertas
      ctx.fillStyle = RD; ctx.beginPath();
      ctx.moveTo(0, (top + 34) * S); ctx.lineTo(fx(0.3), (top + 34) * S); ctx.lineTo(fx(0.47), (top + 12) * S); ctx.lineTo(fx(0.64), (top + 34) * S);
      ctx.lineTo(256 * S, (top + 34) * S); ctx.lineTo(256 * S, (top + SIDE_H) * S); ctx.lineTo(0, (top + SIDE_H) * S); ctx.closePath(); ctx.fill();
    }
    // capó: chevron rojo apuntando al parabrisas; baúl rojo
    ctx.fillStyle = RD; ctx.beginPath();
    ctx.moveTo(0, 64 * S); ctx.lineTo(fx(0.12), 64 * S); ctx.lineTo(fx(0.27), 96 * S); ctx.lineTo(fx(0.12), 128 * S); ctx.lineTo(0, 128 * S); ctx.closePath(); ctx.fill();
    ctx.fillRect(fx(0.86), 64 * S, 256 * S, 64 * S);
    number(ctx, 7, 0.78, 18);
  },
};

function paintLivery(img, painter) {
  const c = document.createElement('canvas'); c.width = c.height = 256 * S;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, 256 * S, 256 * S);
  painter(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false; // UV de glTF
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ------------------------------------------------------------------ carga
const NO_OUTLINE = /^(Farol|Lanterna|Interior)/;
const GLASS = 0x2d3a55;

/**
 * Convierte la escena glTF en un modelo toon listo para clonar.
 * @returns {{ body: THREE.Group, wheelL: THREE.Object3D, wheelR: THREE.Object3D, box: THREE.Box3 }}
 */
function toonify(gltf, { livery, colors = {}, offset }) {
  const root = gltf.scene;
  const wheels = {};
  const remove = [];
  root.traverse((o) => {
    if (/^Roda_/.test(o.name) && !wheels[o.name]) wheels[o.name] = o;
    if (/^Sombra/.test(o.name)) remove.push(o);
  });
  for (const w of Object.values(wheels)) remove.push(w);
  for (const o of remove) o.parent?.remove(o);

  const mats = new Map();
  const convert = (m) => {
    if (mats.has(m)) return mats.get(m);
    let out;
    if (m.name === 'Carroceria' && m.map) out = toonTextured(livery ? paintLivery(m.map.image, LIVERIES[livery]) : m.map);
    else if (m.map) out = toonTextured(m.map);
    else if (m.name === 'Vidro') out = toon(GLASS);
    else if (colors[m.name] != null) out = toon(colors[m.name]);
    else out = toon(m.color.getHex());
    mats.set(m, out);
    return out;
  };
  const meshes = []; root.traverse((o) => { if (o.isMesh) meshes.push(o); }); // primero juntar: los contornos agregan mallas
  meshes.forEach((o) => {
    o.material = Array.isArray(o.material) ? o.material.map(convert) : convert(o.material);
    o.castShadow = true; o.receiveShadow = false; // sin auto-sombra: evita manchas (acné de sombra) en la carrocería
    let p = o, skip = false;
    while (p) { if (NO_OUTLINE.test(p.name)) skip = true; p = p.parent; }
    if (!skip && !/Vidro/.test(o.material.name || '')) addOutline(o, 0.022);
  });
  const body = new THREE.Group();
  body.add(root);
  root.position.copy(offset);
  body.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);

  const wheelOf = (node) => {
    const g = node.clone(true);
    g.position.set(0, 0, 0); g.rotation.set(0, 0, 0);
    const ms = []; g.traverse((o) => { if (o.isMesh) ms.push(o); });
    ms.forEach((o) => { o.material = convert(o.material); o.castShadow = true; addOutline(o, 0.02); });
    return g;
  };
  return { body, wheelL: wheelOf(wheels.Roda_DE), wheelR: wheelOf(wheels.Roda_DD), box };
}

const loader = new GLTFLoader();
/** Carga y prepara todos los modelos. Cada entrada de `models` tiene glb: { file, livery, colors, offset }. */
export async function loadCarModels(models) {
  await Promise.all(Object.values(models).map(async (m) => {
    if (!m.glb) return;
    const gltf = await loader.loadAsync(GLB_URLS[m.glb.file]);
    m.loaded = toonify(gltf, { ...m.glb, offset: new THREE.Vector3(...m.glb.offset) });
    const b = m.loaded.box;
    // puntos de choque a partir de la caja real del modelo
    const hw = Math.max(-b.min.x, b.max.x) * 0.98;
    m.hull = [
      [hw, b.min.y + 0.12, b.max.z - 0.1], [-hw, b.min.y + 0.12, b.max.z - 0.1], [hw, b.min.y + 0.12, b.min.z + 0.1], [-hw, b.min.y + 0.12, b.min.z + 0.1],
      [hw * 0.8, b.max.y - 0.04, 0.3], [-hw * 0.8, b.max.y - 0.04, 0.3], [hw * 0.8, b.max.y - 0.04, -0.7], [-hw * 0.8, b.max.y - 0.04, -0.7],
      [hw * 1.02, 0.2, (b.min.z + b.max.z) / 2], [-hw * 1.02, 0.2, (b.min.z + b.max.z) / 2],
    ];
  }));
}
