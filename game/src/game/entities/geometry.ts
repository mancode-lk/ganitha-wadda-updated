// Procedural meshes of the gameplay entities (DESIGN §13.3-13.7), built once at level load from
// three primitives: every part carries its albedo (vertex colour, linear) and aMat (roughness,
// metalness, class, detail; see materials.ts MAT_CLASS). One BufferGeometry per entity class, drawn
// as an InstancedMesh with GameplayMaterial, so the frames, each obstacle class, the coins and the
// arch are one draw each and share one program.
//
// Budgets: gate frame about 1.1k tris (pads included), coin 256 tris, every obstacle <= 1.5k tris,
// finish arch <= 4k tris. Obstacle tops stay under OBSTACLE_HEIGHT (barrier 0.80, cone 0.85) and
// blockers are >= 2.1 m tall (tests/entities checks both).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAT_CLASS, withGameplayAttributes } from './materials';
import type { GateSkin, ObstacleSkinId } from './skins';

export type MatTuple = readonly [roughness: number, metalness: number, cls: number, detail: number];

export function M(roughness: number, metalness = 0, cls = 0, detail = 0): MatTuple {
  return [roughness, metalness, cls, detail];
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();

/** Collects coloured parts and merges them into one geometry (position, normal, color, aMat[, uv]). */
export class Parts {
  private readonly list: THREE.BufferGeometry[] = [];

  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, mat: MatTuple, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const geo = g.index ? g.toNonIndexed() : g;
    if (g.index) g.dispose();
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k);
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s);
    geo.applyMatrix4(_m);
    const n = geo.getAttribute('position').count;
    const c = new THREE.Color(color);
    const col = new Float32Array(n * 3);
    const am = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      am[i * 4] = mat[0];
      am[i * 4 + 1] = mat[1];
      am[i * 4 + 2] = mat[2];
      am[i * 4 + 3] = mat[3];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aMat', new THREE.BufferAttribute(am, 4));
    this.list.push(geo);
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, mat: MatTuple, ry = 0, rx = 0, rz = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, mat, x, y, z, rx, ry, rz);
  }

  /** A cylinder standing on y (bottom at y0, height h). */
  cyl(rTop: number, rBottom: number, h: number, seg: number, x: number, y0: number, z: number, color: THREE.ColorRepresentation, mat: MatTuple, rx = 0, ry = 0, rz = 0): this {
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, false);
    if (rx || rz) {
      // Rotated cylinders are placed by their centre.
      return this.add(g, color, mat, x, y0, z, rx, ry, rz);
    }
    return this.add(g, color, mat, x, y0 + h / 2, z, 0, ry, 0);
  }

  get count(): number {
    return this.list.length;
  }

  build(instances = 1): THREE.BufferGeometry {
    const g = mergeGeometries(this.list, false)!;
    for (const p of this.list) p.dispose();
    this.list.length = 0;
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return withGameplayAttributes(g, instances);
  }
}

export function triangleCount(g: THREE.BufferGeometry): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}

// ---------------------------------------------------------------- gate frame (§13.3)

/** Gate dimensions (metres). The plate centre is 2.30 m above the track with the 0.25 m hover. */
export const GATE_DIM = {
  width: 1.86,
  /** Top of the frame above the track, hover included. */
  height: 3.1,
  hover: 0.25,
  bar: 0.14,
  depth: 0.2,
  plateCentreY: 2.3,
  /** The card plate sits this far in front of the frame centre (towards the camera, +z). */
  plateZ: 0.16,
  /** Plate tilt back (radians, 6 degrees). */
  plateTilt: (6 * Math.PI) / 180,
  padHeight: 0.16,
} as const;

/** The inverted-U outline of the frame (outer edge) as a closed shape with the bar thickness. */
function frameShape(w: number, y0: number, y1: number, t: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const x = w / 2;
  s.moveTo(-x, y0);
  s.lineTo(-x, y1 - r);
  s.quadraticCurveTo(-x, y1, -x + r, y1);
  s.lineTo(x - r, y1);
  s.quadraticCurveTo(x, y1, x, y1 - r);
  s.lineTo(x, y0);
  s.lineTo(x - t, y0);
  s.lineTo(x - t, y1 - r);
  s.quadraticCurveTo(x - t, y1 - t, x - r, y1 - t);
  s.lineTo(-x + r, y1 - t);
  s.quadraticCurveTo(-x + t, y1 - t, -x + t, y1 - r);
  s.lineTo(-x + t, y0);
  s.lineTo(-x, y0);
  return s;
}

/**
 * One gate in local space: y = 0 is the underside of the light pads (the instance adds the hover),
 * z = 0 the frame's centre plane, the card side faces +z (the camera).
 */
export function gateFrameGeometry(skin: GateSkin, instances = 4): THREE.BufferGeometry {
  const P = new Parts();
  const D = GATE_DIM;
  const top = D.height - D.hover;
  const y0 = D.padHeight;
  // The bevel grows the outline by BEVEL on every side, so the shape is that much smaller.
  const BEVEL = 0.022;
  const bar = new THREE.ExtrudeGeometry(frameShape(D.width - 2 * BEVEL, y0, top - BEVEL, D.bar - 2 * BEVEL, 0.3), {
    depth: D.depth - 0.05,
    bevelEnabled: true,
    bevelSize: BEVEL,
    bevelThickness: 0.025,
    bevelSegments: 2,
    curveSegments: 5,
  });
  bar.translate(0, 0, -(D.depth - 0.05) / 2);
  P.add(bar, skin.bar.color, M(skin.bar.roughness, skin.bar.metalness, MAT_CLASS.plain, skin.bar.detail));
  // Inner light strip on the flat front face of the bar, along its inner edge (the state colour).
  const capInnerX = D.width / 2 - D.bar + BEVEL;
  const capInnerTop = top - D.bar + BEVEL;
  const strip = new THREE.ExtrudeGeometry(frameShape(2 * (capInnerX + 0.038), y0 + 0.12, capInnerTop + 0.038, 0.035, 0.24), {
    depth: 0.012,
    bevelEnabled: false,
    curveSegments: 5,
  });
  strip.translate(0, 0, D.depth / 2 + 0.002);
  P.add(strip, '#ffffff', M(0.3, 0, MAT_CLASS.stateGlow));
  // Light pads: housing, trim band, emissive underside. Narrow across the lane (the neighbour's
  // pad is 2.0 m away) and long along it.
  for (const sx of [-1, 1]) {
    const x = sx * (D.width / 2 - D.bar / 2);
    P.box(0.22, D.padHeight - 0.03, 0.5, x, 0.03 + (D.padHeight - 0.03) / 2, 0, skin.pad.color, M(skin.pad.roughness, skin.pad.metalness));
    P.box(0.24, 0.035, 0.52, x, D.padHeight - 0.01, 0, skin.trim.color, M(skin.trim.roughness, skin.trim.metalness));
    P.box(0.18, 0.03, 0.44, x, 0.015, 0, '#ffffff', M(0.4, 0, MAT_CLASS.pad));
    // Foot collar where the post meets the pad.
    P.box(D.bar + 0.06, 0.09, D.depth + 0.06, x, D.padHeight + 0.06, 0, skin.trim.color, M(skin.trim.roughness, skin.trim.metalness));
  }
  // Keystone at the top centre.
  P.box(0.3, 0.12, D.depth + 0.05, 0, top - D.bar / 2, 0, skin.trim.color, M(skin.trim.roughness, skin.trim.metalness));
  return P.build(instances);
}

/** Inner strip rectangles in gate-local space for the Direct glow halos: [x, y, w, h] each. */
export function gateStripRects(): Array<[number, number, number, number]> {
  const D = GATE_DIM;
  const top = D.height - D.hover;
  const ix = D.width / 2 - D.bar + 0.04;
  const y0 = D.padHeight + 0.12;
  const yTop = top - D.bar + 0.04;
  const postH = yTop - y0;
  return [
    [-ix, y0 + postH / 2, 0.2, postH],
    [ix, y0 + postH / 2, 0.2, postH],
    [0, yTop, 2 * ix, 0.2],
  ];
}

// ---------------------------------------------------------------- coin (§13.5)

export const COIN_RADIUS = 0.36;
const COIN_SEGMENTS = 16;

interface Ring {
  r: number;
  z: number;
}

/**
 * A minted coin, lying in the xy plane (faces along +-z), 0.72 m across: recessed field with the
 * emblem (normal map), raised rim, bevelled edge. 16 segments, 256 tris. UV0 maps the face planar
 * (the back mirrored so the emblem reads the right way round).
 */
export function coinGeometry(color: THREE.ColorRepresentation, mat: MatTuple): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const seg = COIN_SEGMENTS;
  const R = COIN_RADIUS;
  const faceUv = (x: number, y: number, back: boolean): [number, number] => [(back ? -x : x) / (2 * R) + 0.5, y / (2 * R) + 0.5];
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): void => {
    pos.push(x, y, z);
    nor.push(nx, ny, nz);
    uv.push(u, v);
  };
  for (const side of [1, -1]) {
    const back = side < 0;
    const rings: Ring[] = [
      { r: 0.285, z: 0.03 },
      { r: 0.305, z: 0.047 },
      { r: 0.338, z: 0.044 },
      { r: R, z: 0.024 },
    ];
    // Field fan.
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const r = rings[0].r;
      const z = rings[0].z * side;
      const tri: Array<[number, number]> = [
        [0, 0],
        [Math.cos(a0) * r, Math.sin(a0) * r],
        [Math.cos(a1) * r, Math.sin(a1) * r],
      ];
      const order = back ? [0, 2, 1] : [0, 1, 2];
      for (const k of order) {
        const [x, y] = tri[k];
        const [u, v] = faceUv(x, y, back);
        push(x, y, z, 0, 0, side, u, v);
      }
    }
    // Bands between rings (hard edges between bands, smooth around).
    for (let b = 0; b < rings.length - 1; b++) {
      const A = rings[b];
      const B = rings[b + 1];
      const dr = B.r - A.r;
      const dz = (B.z - A.z) * side;
      // Outward normal of the profile segment (perpendicular to (dr, dz), pointing away from the axis
      // plane): n = (dz', -dr') rotated so its z sign matches the face.
      let nr = -dz;
      let nz = dr;
      if (nz * side < 0) {
        nr = -nr;
        nz = -nz;
      }
      const len = Math.hypot(nr, nz) || 1;
      nr /= len;
      nz /= len;
      const uvBand = b === 0 || b === 1; // rim top keeps the face uv (flat area of the map)
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2;
        const a1 = ((i + 1) / seg) * Math.PI * 2;
        const c0 = Math.cos(a0);
        const s0 = Math.sin(a0);
        const c1 = Math.cos(a1);
        const s1 = Math.sin(a1);
        const v00: [number, number, number] = [c0 * A.r, s0 * A.r, A.z * side];
        const v01: [number, number, number] = [c1 * A.r, s1 * A.r, A.z * side];
        const v10: [number, number, number] = [c0 * B.r, s0 * B.r, B.z * side];
        const v11: [number, number, number] = [c1 * B.r, s1 * B.r, B.z * side];
        const quad = back ? [v00, v11, v10, v00, v01, v11] : [v00, v10, v11, v00, v11, v01];
        for (const v of quad) {
          const ang = Math.atan2(v[1], v[0]);
          const [u, w] = uvBand ? faceUv(v[0], v[1], back) : [0.02, 0.02];
          push(v[0], v[1], v[2], Math.cos(ang) * nr, Math.sin(ang) * nr, nz, u, w);
        }
      }
    }
  }
  // Edge (cylinder between the two bevels).
  const ez = 0.024;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const p = (a: number, z: number): [number, number, number] => [Math.cos(a) * R, Math.sin(a) * R, z];
    for (const [v, a] of [
      [p(a0, ez), a0],
      [p(a0, -ez), a0],
      [p(a1, -ez), a1],
      [p(a0, ez), a0],
      [p(a1, -ez), a1],
      [p(a1, ez), a1],
    ] as Array<[[number, number, number], number]>) {
      push(v[0], v[1], v[2], Math.cos(a), Math.sin(a), 0, 0.02, 0.02);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const n = pos.length / 3;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  const am = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    col.set([c.r, c.g, c.b], i * 3);
    am.set(mat, i * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aMat', new THREE.BufferAttribute(am, 4));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------- obstacles (§13.6)

const AMBER_EDGE = M(0.35, 0, MAT_CLASS.amber);
const CHEVRON = M(0.45, 0, MAT_CLASS.chevron);
const BANDS = M(0.5, 0, MAT_CLASS.bands);
const BEACON = M(0.25, 0, MAT_CLASS.beacon);

/** The universal orange/white traffic cone (top 0.80 m), or the Space energy cone. */
function cone(P: Parts, energy: boolean): void {
  const r = (y: number) => 0.215 - (y - 0.05) * (0.18 / 0.74);
  P.box(0.56, 0.05, 0.56, 0, 0.025, 0, energy ? '#2a2d3a' : '#15161a', M(0.85, energy ? 0.6 : 0));
  const bands: Array<[number, number, boolean]> = [
    [0.05, 0.3, false],
    [0.3, 0.42, true],
    [0.42, 0.53, false],
    [0.53, 0.62, true],
    [0.62, 0.79, false],
  ];
  for (const [a, b, white] of bands) {
    const color = white ? (energy ? '#ffffff' : '#f4f4f0') : energy ? '#ff7a1a' : '#ff5a12';
    const mat = white ? (energy ? AMBER_EDGE : M(0.25, 0)) : M(energy ? 0.3 : 0.55, energy ? 0.4 : 0);
    P.cyl(r(b), r(a), b - a, 16, 0, a, 0, color, mat);
  }
  P.cyl(0.02, r(0.79), 0.01, 16, 0, 0.79, 0, energy ? '#ff7a1a' : '#ff5a12', M(0.55));
}

function beacon(P: Parts, y: number): number {
  P.cyl(0.13, 0.15, 0.06, 12, 0, y, 0, '#1b1c20', M(0.5, 0.6));
  P.cyl(0.08, 0.1, 0.16, 12, 0, y + 0.06, 0, '#ffffff', BEACON);
  P.cyl(0.11, 0.11, 0.02, 12, 0, y + 0.22, 0, '#1b1c20', M(0.5, 0.6));
  return y + 0.24;
}

/** Hazard strap (red/white vertical bands) around a box of size w x d at height y. */
function strap(P: Parts, w: number, d: number, y: number, h = 0.2): void {
  P.box(w + 0.02, h, d + 0.02, 0, y, 0, '#ffffff', BANDS);
}

function crateBox(P: Parts, s: number, y0: number, ry: number, wood: string, trim: string, detail = 0.8): void {
  P.box(s, s, s, 0, y0 + s / 2, 0, wood, M(0.75, 0, MAT_CLASS.plain, detail), ry);
  // Edge battens on the four vertical edges and the top rim (darker boards).
  const e = s / 2;
  const t = 0.07;
  const c = Math.cos(ry);
  const sn = Math.sin(ry);
  for (const [lx, lz] of [
    [-e, -e],
    [e, -e],
    [-e, e],
    [e, e],
  ]) {
    P.box(t, s + 0.01, t, lx * c + lz * sn, y0 + s / 2, -lx * sn + lz * c, trim, M(0.8, 0, MAT_CLASS.plain, detail), ry);
  }
  P.box(s + 0.02, t, t, sn * e, y0 + s - t / 2, c * e, trim, M(0.8, 0, 0, detail), ry);
  P.box(s + 0.02, t, t, -sn * e, y0 + s - t / 2, -c * e, trim, M(0.8, 0, 0, detail), ry);
  // Diagonal brace on the front face.
  P.box(s * 1.2, t * 0.9, 0.03, sn * (e + 0.015), y0 + s / 2, c * (e + 0.015), trim, M(0.8, 0, 0, detail), ry, 0, Math.PI / 4);
}

function barrel(P: Parts, x: number, y0: number, z: number, color: string, h = 0.9): void {
  P.cyl(0.29, 0.29, h, 16, x, y0, z, color, M(0.42, 0.7, 0, 0.3));
  for (const f of [0.15, 0.5, 0.85]) P.cyl(0.305, 0.305, 0.035, 16, x, y0 + h * f - 0.017, z, '#3a3d44', M(0.35, 0.9));
}

export type ObstacleKindName = 'barrier' | 'cone' | 'crate';

/** Obstacle geometry of a class in a world's skin (local: y = 0 on the track, the lane centre at x = 0). */
export function obstacleGeometry(kind: ObstacleKindName, skin: ObstacleSkinId, instances = 8): THREE.BufferGeometry {
  const P = new Parts();
  if (kind === 'cone') {
    cone(P, skin === 'space');
    return P.build(instances);
  }
  if (kind === 'barrier') {
    switch (skin) {
      case 'jungle': {
        // Fallen log on chocks with a chevron wrap and an amber top edge.
        P.cyl(0.24, 0.26, 1.72, 14, 0, 0.5, 0, '#5d4330', M(0.9, 0, 0, 1), 0, 0, Math.PI / 2);
        P.cyl(0.18, 0.18, 0.04, 14, -0.86, 0.5, 0, '#a07b52', M(0.85, 0, 0, 1), 0, 0, Math.PI / 2);
        P.cyl(0.2, 0.2, 0.04, 14, 0.86, 0.5, 0, '#a07b52', M(0.85, 0, 0, 1), 0, 0, Math.PI / 2);
        P.cyl(0.268, 0.268, 0.56, 14, 0, 0.5, 0, '#ffffff', CHEVRON, 0, 0, Math.PI / 2);
        for (const x of [-0.58, 0.58]) P.box(0.3, 0.26, 0.56, x, 0.13, 0, '#6b4b2e', M(0.85, 0, 0, 0.8));
        P.box(1.5, 0.028, 0.06, 0, 0.765, 0, '#ffffff', AMBER_EDGE);
        break;
      }
      case 'beach': {
        // Driftwood rail on rope-wrapped posts.
        for (const x of [-0.72, 0.72]) {
          P.cyl(0.075, 0.085, 0.74, 10, x, 0, 0, '#cfc6b4', M(0.9, 0, 0, 1));
          P.add(new THREE.TorusGeometry(0.095, 0.028, 6, 12), '#b48c5a', M(0.95, 0, 0, 0.6), x, 0.6, 0, Math.PI / 2);
          P.add(new THREE.TorusGeometry(0.095, 0.028, 6, 12), '#b48c5a', M(0.95, 0, 0, 0.6), x, 0.66, 0, Math.PI / 2);
        }
        P.cyl(0.11, 0.12, 1.72, 12, 0, 0.62, 0, '#ddd5c4', M(0.88, 0, 0, 1), 0, 0, Math.PI / 2);
        P.box(1.3, 0.24, 0.04, 0, 0.34, 0.03, '#ffffff', CHEVRON);
        P.box(1.4, 0.026, 0.05, 0, 0.752, 0, '#ffffff', AMBER_EDGE);
        break;
      }
      case 'city': {
        // Sawhorse barricade: chevron board on A-frame legs.
        P.box(1.62, 0.26, 0.05, 0, 0.6, 0.05, '#ffffff', CHEVRON);
        P.box(1.62, 0.12, 0.05, 0, 0.3, 0.05, '#ffffff', CHEVRON);
        for (const x of [-0.68, 0.68]) {
          for (const s of [-1, 1]) P.box(0.06, 0.8, 0.06, x, 0.38, s * 0.14, '#d8d9dc', M(0.4, 0.8), 0, s * 0.36, 0);
          P.box(0.08, 0.06, 0.4, x, 0.06, 0, '#2c2f35', M(0.6, 0.4));
        }
        P.box(1.62, 0.028, 0.06, 0, 0.75, 0.05, '#ffffff', AMBER_EDGE);
        break;
      }
      case 'tea-hills': {
        // Low dry-stone wall with striped marker posts.
        P.box(1.5, 0.5, 0.42, 0, 0.25, 0, '#7f8173', M(0.92, 0, 0, 1));
        for (let i = 0; i < 4; i++) P.box(0.38, 0.09, 0.46, -0.57 + i * 0.38, 0.54, 0, i % 2 ? '#8e8f80' : '#73766a', M(0.9, 0, 0, 1), 0.05 * (i - 1.5));
        P.box(0.9, 0.04, 0.48, 0, 0.5, 0, '#4f6b33', M(0.95, 0, 0, 1));
        for (const x of [-0.82, 0.82]) {
          P.box(0.1, 0.74, 0.1, x, 0.37, 0, '#ffffff', CHEVRON);
          P.box(0.12, 0.04, 0.12, x, 0.76, 0, '#ffffff', AMBER_EDGE);
        }
        P.box(1.2, 0.024, 0.05, 0, 0.6, 0.22, '#ffffff', AMBER_EDGE);
        break;
      }
      case 'space': {
        // Energy hurdle between two pylons.
        for (const x of [-0.74, 0.74]) {
          P.box(0.2, 0.74, 0.3, x, 0.37, 0, '#c9ced8', M(0.25, 1, 0, 0.2));
          P.box(0.22, 0.06, 0.32, x, 0.74, 0, '#ffffff', AMBER_EDGE);
          P.box(0.26, 0.08, 0.36, x, 0.04, 0, '#2a2d3a', M(0.4, 0.8));
        }
        P.box(1.3, 0.09, 0.05, 0, 0.62, 0, '#ffffff', M(0.2, 0, MAT_CLASS.amber));
        P.box(1.3, 0.16, 0.03, 0, 0.36, 0, '#ffffff', CHEVRON);
        break;
      }
    }
    return P.build(instances);
  }
  // crate: a blocker >= 2.1 m tall with red/white bands and an amber beacon on top.
  switch (skin) {
    case 'jungle': {
      crateBox(P, 1.0, 0, 0, '#9a6a3c', '#6b4526');
      crateBox(P, 0.9, 1.0, 0.22, '#a5753f', '#6e4828');
      strap(P, 1.0, 1.0, 0.5, 0.22);
      beacon(P, 1.9);
      break;
    }
    case 'beach': {
      const blues = ['#2f7fa6', '#2aa39a', '#2f7fa6'];
      for (let i = 0; i < 3; i++) {
        P.box(1.0, 0.5, 0.8, 0, 0.25 + i * 0.52, 0, blues[i], M(0.65, 0, 0, 0.5), (i - 1) * 0.06);
        for (const z of [-0.41, 0.41]) P.box(1.02, 0.07, 0.02, 0, 0.12 + i * 0.52, z, '#e8e6df', M(0.7));
      }
      barrel(P, 0, 1.56, 0, '#3f6f8f', 0.56);
      strap(P, 1.0, 0.8, 0.8, 0.2);
      beacon(P, 2.12);
      break;
    }
    case 'city': {
      P.box(1.0, 0.8, 0.9, 0, 0.4, 0, '#b88a5a', M(0.85, 0, 0, 0.5));
      P.box(0.86, 0.66, 0.78, 0, 1.13, 0, '#c29464', M(0.85, 0, 0, 0.5), 0.12);
      P.box(0.66, 0.42, 0.6, 0, 1.67, 0, '#b88a5a', M(0.85, 0, 0, 0.5), -0.1);
      for (const [y, s] of [
        [0.4, 1.0],
        [1.13, 0.86],
      ] as const) P.box(0.1, s * 0.82, s * 0.92, 0, y, 0, '#d9c8a6', M(0.6));
      strap(P, 1.0, 0.9, 0.42, 0.18);
      beacon(P, 1.88);
      break;
    }
    case 'tea-hills': {
      crateBox(P, 1.0, 0, 0, '#c9a36f', '#8a6a3f', 0.5);
      crateBox(P, 0.92, 1.0, -0.15, '#d1ab76', '#8a6a3f', 0.5);
      strap(P, 1.0, 1.0, 0.5, 0.22);
      beacon(P, 1.92);
      break;
    }
    case 'space': {
      P.box(1.3, 1.96, 1.1, 0, 0.98, 0, '#d7dbe3', M(0.32, 0.9, 0, 0.25));
      for (let i = 0; i < 7; i++) P.box(0.05, 1.86, 1.14, -0.6 + i * 0.2, 0.98, 0, '#aeb4c0', M(0.3, 1));
      P.box(1.34, 0.24, 1.14, 0, 1.0, 0, '#ffffff', BANDS);
      P.box(1.36, 0.06, 1.16, 0, 1.96, 0, '#3a3f4a', M(0.4, 0.8));
      beacon(P, 1.99);
      break;
    }
  }
  return P.build(instances);
}

// ---------------------------------------------------------------- finish arch (§13.7)

export const ARCH_POST_X = 4.9;

/** Two striped posts with flags, a catenary garland of accent bulbs and bunting; >= 5.5 m clear (R7). */
export function finishArchGeometry(accent: string, accent2: string): THREE.BufferGeometry {
  const P = new Parts();
  const H = 6.6;
  for (const sx of [-1, 1]) {
    const x = sx * ARCH_POST_X;
    P.box(0.7, 0.3, 0.7, x, 0.15, 0, '#2b2e36', M(0.5, 0.6));
    P.box(0.5, 0.08, 0.5, x, 0.34, 0, '#d9b25a', M(0.3, 1));
    for (let i = 0; i < 10; i++) {
      const y0 = 0.38 + i * ((H - 0.38) / 10);
      P.cyl(0.15, 0.15, (H - 0.38) / 10, 14, x, y0, 0, i % 2 ? '#f4f1ea' : accent, M(0.45, 0.1));
    }
    P.add(new THREE.IcosahedronGeometry(0.22, 1), '#d9b25a', M(0.3, 1), x, H + 0.16, 0);
    // Flag on a short spar, waving out of the track.
    const flag = new THREE.Shape();
    flag.moveTo(0, 0);
    flag.bezierCurveTo(0.45, 0.12, 0.85, -0.12, 1.3, 0.05);
    flag.lineTo(1.25, -0.85);
    flag.bezierCurveTo(0.8, -0.95, 0.4, -0.75, 0, -0.85);
    flag.lineTo(0, 0);
    const fg = new THREE.ExtrudeGeometry(flag, { depth: 0.02, bevelEnabled: false, curveSegments: 6 });
    P.add(fg, accent2, M(0.8, 0, MAT_CLASS.plain, 0.2), x + sx * 0.12, H - 0.1, 0, 0, sx > 0 ? 0 : Math.PI, 0);
  }
  // Garland: a wire along a catenary from post top to post top, sagging to 6.0 m (the bunting
  // hangs to 5.6 m, above the 5.5 m overhead line of R7).
  const yTop = H - 0.15;
  const sag = yTop - 6.0;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const x = -ARCH_POST_X + t * 2 * ARCH_POST_X;
    pts.push(new THREE.Vector3(x, yTop - sag * (1 - Math.pow(2 * t - 1, 2)), 0.05));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  P.add(new THREE.TubeGeometry(curve, 24, 0.022, 4, false), '#25262b', M(0.6, 0.5));
  for (let i = 1; i < 16; i++) {
    const p = curve.getPointAt(i / 16);
    P.add(new THREE.IcosahedronGeometry(0.075, 0), '#ffffff', M(0.2, 0, MAT_CLASS.accent), p.x, p.y - 0.07, p.z);
    if (i % 2 === 0) {
      const tri = new THREE.Shape();
      tri.moveTo(-0.17, 0);
      tri.lineTo(0.17, 0);
      tri.lineTo(0, -0.36);
      tri.lineTo(-0.17, 0);
      P.add(new THREE.ExtrudeGeometry(tri, { depth: 0.01, bevelEnabled: false }), (i / 2) % 2 ? accent : accent2, M(0.8), p.x, p.y - 0.02, p.z + 0.04);
    }
  }
  return P.build(1);
}
