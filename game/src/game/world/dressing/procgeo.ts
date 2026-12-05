// Procedural geometry for the worlds without a chunk pack yet (WP08 interim dressing until WP12/13):
// tea-row modules (DESIGN §10.4: leaf cards around an opaque core), unit boxes for shophouses,
// towers, roofs and awnings (box-projected PBR materials tile them in world metres), crystal clusters
// and holographic arches (§10.5). Every geometry has its base at y = 0 and, for foliage, COLOR_0 wind
// data (R flex, G phase, B flutter, A AO) as the species packer writes it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function addWind(g: THREE.BufferGeometry, height: number, flutter: number, seed: number): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const r = rng(seed);
  const c = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const h = Math.max(0, Math.min(1, pos.getY(i) / height));
    c[i * 4] = h * h * 0.35;
    c[i * 4 + 1] = r();
    c[i * 4 + 2] = flutter * h;
    c[i * 4 + 3] = 0.55 + 0.45 * h;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 4));
  return g;
}

/**
 * A tea-row module (kid scale): a rounded hedge `length` m along z, `width` wide, `height` tall.
 * Returns the opaque core and the leaf cards (LeafSet024 cut-out), both with wind colours.
 */
export function teaRowGeometry(o: { length?: number; width?: number; height?: number; cards?: number; seed?: number } = {}): { core: THREE.BufferGeometry; cards: THREE.BufferGeometry } {
  const L = o.length ?? 6;
  const W = o.width ?? 1.25;
  const H = o.height ?? 1.05;
  const r = rng(o.seed ?? 11);
  // Core: a box bent into a rounded hedge profile with a little noise.
  const core = new THREE.BoxGeometry(W * 0.86, H * 0.9, L, 3, 3, 6);
  const p = core.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i) + (H * 0.9) / 2;
    const z = p.getZ(i);
    const t = y / (H * 0.9);
    const round = Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, t - 0.35) / 0.65, 2)));
    const n = 0.06 * Math.sin(z * 3.1 + x * 5.0) + 0.04 * Math.sin(z * 7.3 - y * 4.0);
    p.setXYZ(i, x * (0.7 + 0.3 * round) * (1 + n), y * (1 + n * 0.5), z);
  }
  core.deleteAttribute('uv');
  const cuv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    cuv[i * 2] = p.getZ(i) * 0.5;
    cuv[i * 2 + 1] = p.getY(i) * 0.5;
  }
  core.setAttribute('uv', new THREE.BufferAttribute(cuv, 2));
  core.computeVertexNormals();
  addWind(core, H, 0, 3);
  // Cards: leaf quads on the hedge surface, facing out.
  const n = o.cards ?? 150;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const v = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const tA = new THREE.Vector3();
  const tB = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI; // around the hedge (0 = right side, pi = left side, pi/2 = top)
    const z = (r() - 0.5) * L;
    const ry = Math.sin(a);
    nrm.set(Math.cos(a), ry * 1.2, (r() - 0.5) * 0.4).normalize();
    v.set(Math.cos(a) * W * 0.5, H * (0.25 + 0.72 * ry), z);
    const s = 0.28 + r() * 0.16;
    tA.crossVectors(nrm, up);
    if (tA.lengthSq() < 1e-3) tA.set(0, 0, 1);
    tA.normalize().applyAxisAngle(nrm, r() * Math.PI);
    tB.crossVectors(nrm, tA).normalize();
    const base = pos.length / 3;
    const cell = Math.floor(r() * 4);
    const u0 = (cell % 2) * 0.5;
    const v0 = Math.floor(cell / 2) * 0.5;
    for (const [du, dv] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      pos.push(v.x + (tA.x * du + tB.x * dv) * s, v.y + (tA.y * du + tB.y * dv) * s, v.z + (tA.z * du + tB.z * dv) * s);
      nor.push(nrm.x, nrm.y, nrm.z);
      uv.push(u0 + (du > 0 ? 0.5 : 0), v0 + (dv > 0 ? 0 : 0.5));
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const cards = new THREE.BufferGeometry();
  cards.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  cards.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  cards.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  cards.setIndex(idx);
  addWind(cards, H, 1, 5);
  core.computeBoundingSphere();
  cards.computeBoundingSphere();
  return { core, cards };
}

/** A unit box with its base at y = 0 (box-projected materials tile it in world metres). */
export function unitBoxGeometry(segmentsZ = 1): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 1, 1, segmentsZ).translate(0, 0.5, 0);
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}

/** A crystal cluster about 1.6 m tall at scale 1: tilted hexagonal prisms with pointed tips. */
export function crystalClusterGeometry(seed = 3): THREE.BufferGeometry {
  const r = rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const count = 5;
  for (let i = 0; i < count; i++) {
    const h = 0.6 + r() * 1.0;
    const rad = 0.09 + r() * 0.1;
    const prism = new THREE.CylinderGeometry(rad, rad * 1.1, h, 6, 1, false).translate(0, h / 2, 0);
    const tip = new THREE.ConeGeometry(rad, rad * 2.4, 6).translate(0, h + rad * 1.2, 0);
    const g = mergeGeometries([prism.toNonIndexed(), tip.toNonIndexed()], false)!;
    prism.dispose();
    tip.dispose();
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((r() - 0.5) * 0.9, r() * Math.PI * 2, (r() - 0.5) * 0.9));
    m.setPosition((r() - 0.5) * 0.5, 0, (r() - 0.5) * 0.5);
    g.applyMatrix4(m);
    g.deleteAttribute('uv');
    parts.push(g);
  }
  const out = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  const n = out.getAttribute('position').count;
  out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

/**
 * A holographic arch across the track (§10.5): legs at |x| = 6.8 m and an arc whose underside is at
 * least 5.5 m above the corridor edge (|x| = 5.2 m: 6.4 m) and 8.8 m at the top (R7).
 */
export function archGeometry(): THREE.BufferGeometry {
  const R = 6.8;
  const legH = 2.0;
  const tube = 0.16;
  const arc = new THREE.TorusGeometry(R, tube, 6, 40, Math.PI).translate(0, legH, 0);
  const legs = [-R, R].map((x) => new THREE.CylinderGeometry(tube, tube * 1.4, legH, 6).translate(x, legH / 2, 0));
  const g = mergeGeometries([arc.toNonIndexed(), ...legs.map((l) => l.toNonIndexed())], false)!;
  arc.dispose();
  legs.forEach((l) => l.dispose());
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Underside height of the arch at |x| (tests: R7 overhead >= 5.5 m over |x| <= 5.2 m). */
export function archUndersideAt(x: number): number {
  const R = 6.8 - 0.16;
  const ax = Math.abs(x);
  return ax >= R ? 0 : 2.0 + Math.sqrt(R * R - ax * ax);
}
