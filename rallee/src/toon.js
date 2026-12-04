// Estética cartoon: sombreado por bandas (cel shading) + contornos de tinta.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const INK = 0x1b1724;

function makeGradient(steps) {
  const data = new Uint8Array(steps.map((s) => Math.round(s * 255)));
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const gradient3 = makeGradient([0.42, 0.72, 1.0]);

const matCache = new Map();
/** Material cel-shaded. Cacheado por color para no duplicar programas. */
export function toon(color, opts = {}) {
  const key = `${color}|${opts.vertexColors ? 1 : 0}|${opts.side || 0}|${opts.emissive || 0}`;
  if (!opts.noCache && matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshToonMaterial({
    color,
    gradientMap: gradient3,
    vertexColors: !!opts.vertexColors,
    side: opts.side ?? THREE.FrontSide,
    emissive: opts.emissive ?? 0x000000,
  });
  if (!opts.noCache) matCache.set(key, m);
  return m;
}

const outlineMats = new Map();
/** Material de contorno por "casco invertido": empuja vértices por la normal y dibuja la cara trasera. */
export function outlineMaterial(thickness = 0.035) {
  if (outlineMats.has(thickness)) return outlineMats.get(thickness);
  const m = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `vec3 transformed = position + normal * ${thickness.toFixed(4)};`
    );
  };
  m.customProgramCacheKey = () => 'outline' + thickness;
  outlineMats.set(thickness, m);
  return m;
}

const smoothCache = new WeakMap();
/** Geometría con normales suavizadas (evita cortes del contorno en las esquinas de las cajas). */
export function smoothNormalsGeometry(geo) {
  if (smoothCache.has(geo)) return smoothCache.get(geo);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', geo.getAttribute('position').clone());
  if (geo.index) g.setIndex(geo.index.clone());
  const merged = mergeVertices(g, 1e-3);
  merged.computeVertexNormals();
  smoothCache.set(geo, merged);
  return merged;
}

/** Agrega un contorno como hijo de la malla. */
export function addOutline(mesh, thickness = 0.035) {
  const o = new THREE.Mesh(smoothNormalsGeometry(mesh.geometry), outlineMaterial(thickness));
  o.raycast = () => {};
  mesh.add(o);
  return mesh;
}

/** Crea una malla cel-shaded con contorno, sombras incluidas. */
export function inked(geo, color, thickness = 0.035, opts = {}) {
  const m = new THREE.Mesh(geo, toon(color, opts));
  m.castShadow = opts.castShadow ?? true;
  m.receiveShadow = opts.receiveShadow ?? true;
  if (thickness > 0) addOutline(m, thickness);
  return m;
}

/** Versión instanciada: devuelve [malla, contorno] que comparten matrices. */
export function inkedInstanced(geo, color, count, thickness = 0.06, opts = {}) {
  const mesh = new THREE.InstancedMesh(geo, toon(color, opts), count);
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? false;
  const line = new THREE.InstancedMesh(smoothNormalsGeometry(geo), outlineMaterial(thickness), count);
  line.instanceMatrix = mesh.instanceMatrix; // misma matriz compartida
  return [mesh, line];
}

/** Material cel-shaded con textura (libreas pintadas). */
export function toonTextured(map, opts = {}) {
  return new THREE.MeshToonMaterial({ color: 0xffffff, map, gradientMap: gradient3, side: opts.side ?? THREE.FrontSide });
}
