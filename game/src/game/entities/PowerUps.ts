// Power-up pickups on the track (FEATURES): the Shield (a periwinkle heater shield with a white
// plus) and the Maths Book (an open magenta book with + and - on its pages). Rare and readable:
// RunSim places at most three per level, one at a question's start, 18 m ahead in a free lane and
// never inside a gate row. They hover at chest height with a gentle bob and sway over a ground
// ring, and pop upwards when picked up.
//
// Look: the GameplayMaterial lit family (the obstacles' program: no new shader program), one
// instanced draw per kind, plus one additive GlowBatch (ground rings and sparkles) on the glow
// program the gates and coins already use. Colours keep clear of the reserved gate cyan, mint,
// coral, amber and coin gold (R3). Everything is bent on the CPU (bendY), never by the GPU.
import * as THREE from 'three';
import { LANE_X } from '../config';
import type { PowerUpKind } from '../events';
import { createMaterial } from '../materials/MaterialFactory';
import type { PowerUpsLike } from '../run/types';
import { EntityEnv } from './env';
import { M, Parts } from './geometry';
import { GlowBatch } from './glow';
import { GAMEPLAY_FAMILY, GLOW_SHAPE, MAT_CLASS } from './materials';

/** Pickup rules and looks (metres, seconds). */
export const POWERUP = {
  /** Hover height of the pickup's centre above the track. */
  height: 1.15,
  /** Hit box: half-width across and half-depth along the run, and the highest the feet may be. */
  halfWidth: 0.9,
  halfDepth: 0.8,
  maxFeetY: 1.6,
  /** Seconds of the pick-up pop. */
  pop: 0.35,
  /** Pickups this far behind the runner are recycled. */
  recycleBehind: 6,
} as const;

/** Signature colours (sRGB): periwinkle shield, magenta book. Not reserved (R3). */
export const POWERUP_COLORS: Readonly<Record<PowerUpKind, string>> = {
  shield: '#8ea2ff',
  book: '#ff7ad1',
};

const KINDS: readonly PowerUpKind[] = ['shield', 'book'];
const PER_KIND = 3;

interface Pickup {
  kind: PowerUpKind;
  slot: number;
  lane: number;
  z: number;
  alive: boolean;
  /** Seconds into the pick-up pop, or -1. */
  pop: number;
  sunVis: number;
  skyVis: number;
}

/** The shield: a heater-shield outline extruded with a bevel, and a raised plus. */
function shieldGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, -0.57);
  s.bezierCurveTo(-0.54, -0.3, -0.54, 0.05, -0.51, 0.42);
  s.lineTo(0, 0.58);
  s.lineTo(0.51, 0.42);
  s.bezierCurveTo(0.54, 0.05, 0.54, -0.3, 0, -0.57);
  const body = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, curveSegments: 10 });
  body.translate(0, 0, -0.06);
  const rim = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false, curveSegments: 10 });
  rim.scale(1.08, 1.08, 1);
  rim.translate(0, 0, -0.1);
  const p = new Parts();
  const plain = M(0.32, 0.15, MAT_CLASS.plain);
  p.add(body, POWERUP_COLORS.shield, plain);
  p.add(rim, '#ffffff', M(0.25, 0.4, MAT_CLASS.plain));
  p.box(0.5, 0.13, 0.08, 0, 0.02, 0.13, '#ffffff', M(0.3, 0, MAT_CLASS.accent));
  p.box(0.13, 0.5, 0.08, 0, 0.02, 0.13, '#ffffff', M(0.3, 0, MAT_CLASS.accent));
  return p.build(PER_KIND);
}

/** The Maths Book: two tilted covers, cream pages, a plus on the left page and a minus on the right. */
function bookGeometry(): THREE.BufferGeometry {
  const p = new Parts();
  const cover = M(0.45, 0, MAT_CLASS.plain);
  const page = M(0.8, 0, MAT_CLASS.plain);
  const ink = M(0.5, 0, MAT_CLASS.plain);
  for (const side of [-1, 1]) {
    const ry = side * 0.2;
    const cx = side * 0.29;
    p.box(0.58, 0.82, 0.08, cx, 0, 0, POWERUP_COLORS.book, cover, ry);
    p.box(0.5, 0.74, 0.06, cx, 0, 0.055, '#fff4d6', page, ry);
  }
  // Spine.
  p.cyl(0.05, 0.05, 0.84, 8, 0, -0.42, -0.02, '#c94a9e', cover);
  // + on the left page, - on the right (violet ink, not a reserved colour).
  const inkColor = '#4b3aa8';
  p.box(0.26, 0.06, 0.03, -0.29, 0.1, 0.1, inkColor, ink, -0.2);
  p.box(0.06, 0.26, 0.03, -0.29, 0.1, 0.1, inkColor, ink, -0.2);
  p.box(0.26, 0.06, 0.03, 0.29, 0.1, 0.1, inkColor, ink, 0.2);
  // A few text lines under the signs.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 2; k++) p.box(0.3, 0.025, 0.02, side * 0.29, -0.12 - k * 0.1, 0.095, '#c7b48e', page, side * 0.2);
  }
  return p.build(PER_KIND);
}

export class PowerUps implements PowerUpsLike {
  readonly group = new THREE.Group();
  readonly meshes: Readonly<Record<PowerUpKind, THREE.InstancedMesh>>;
  readonly glow: GlowBatch;
  private readonly env: EntityEnv;
  private readonly pool: Pickup[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly colors: Record<PowerUpKind, THREE.Color> = {
    shield: new THREE.Color(POWERUP_COLORS.shield),
    book: new THREE.Color(POWERUP_COLORS.book),
  };
  private readonly white = new THREE.Color(1, 1, 1);

  constructor(env?: EntityEnv) {
    this.env = env ?? new EntityEnv(null);
    this.group.name = 'PowerUps';
    const meshes = {} as Record<PowerUpKind, THREE.InstancedMesh>;
    for (const kind of KINDS) {
      const geo = kind === 'shield' ? shieldGeometry() : bookGeometry();
      const mat = createMaterial(GAMEPLAY_FAMILY.Lit, {
        rimColor: '#ffffff',
        rimStrength: 0.18,
        accent: '#ffffff',
        accentIntensity: this.env.pipeline === 'direct' ? 0.35 : 0.8,
        name: `PowerUp:${kind}`,
      });
      this.materials.push(mat);
      const mesh = new THREE.InstancedMesh(geo, mat, PER_KIND);
      mesh.name = `PowerUps:${kind}`;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < PER_KIND; i++) {
        mesh.setMatrixAt(i, zero);
        this.pool.push({ kind, slot: i, lane: 0, z: 0, alive: false, pop: -1, sunVis: 1, skyVis: 1 });
      }
      meshes[kind] = mesh;
      this.group.add(mesh);
    }
    this.meshes = meshes;
    this.glow = new GlowBatch(PER_KIND * KINDS.length * 4, { blending: 'additive' }, 12);
    this.glow.mesh.name = 'PowerUpGlows';
    this.glow.mesh.visible = false;
    this.group.add(this.glow.mesh);
  }

  add(kind: PowerUpKind, lane: number, z: number): boolean {
    const p = this.pool.find((o) => o.kind === kind && !o.alive && o.pop < 0);
    if (!p) return false;
    p.lane = Math.max(0, Math.min(LANE_X.length - 1, lane));
    p.z = z;
    p.alive = true;
    p.pop = -1;
    p.sunVis = 1;
    p.skyVis = 1;
    return true;
  }

  collect(rx: number, ry: number, rz: number): PowerUpKind | null {
    if (ry > POWERUP.maxFeetY) return null;
    for (const p of this.pool) {
      if (!p.alive) continue;
      if (Math.abs(p.z - rz) > POWERUP.halfDepth) continue;
      if (Math.abs(LANE_X[p.lane] - rx) > POWERUP.halfWidth) continue;
      p.alive = false;
      p.pop = 0;
      return p.kind;
    }
    return null;
  }

  ahead(runnerZ: number, range: number): Array<{ lane: number; distance: number; kind: PowerUpKind }> {
    return this.pool.filter((p) => p.alive && p.z <= runnerZ + 0.5 && p.z >= runnerZ - range).map((p) => ({ lane: p.lane, distance: runnerZ - p.z, kind: p.kind }));
  }

  update(dt: number, runnerZ: number): void {
    for (const p of this.pool) {
      if (p.pop >= 0) {
        p.pop += dt;
        if (p.pop >= POWERUP.pop) p.pop = -1;
      }
      if (p.alive && p.z > runnerZ + POWERUP.recycleBehind) p.alive = false;
    }
  }

  clear(): void {
    for (const p of this.pool) {
      p.alive = false;
      p.pop = -1;
    }
  }

  /** Per rendered frame (entities/index.ts drives it): matrices, probes, rings and sparkles. */
  render(dt: number, time: number): void {
    const env = this.env;
    const d = this.dummy;
    const probe = env.probeFrame;
    const reduce = env.reduceMotion;
    const used: Record<PowerUpKind, boolean> = { shield: false, book: false };
    const direct = env.pipeline === 'direct';
    const g = this.glow;
    g.begin();
    for (const p of this.pool) {
      const mesh = this.meshes[p.kind];
      const shown = p.alive || p.pop >= 0;
      if (!shown) {
        d.position.set(0, -1000, 0);
        d.scale.setScalar(0);
        d.rotation.set(0, 0, 0);
        d.updateMatrix();
        mesh.setMatrixAt(p.slot, d.matrix);
        continue;
      }
      used[p.kind] = true;
      const x = LANE_X[p.lane];
      const bend = env.bend(p.z);
      const phase = p.slot * 1.7 + (p.kind === 'book' ? 0.9 : 0);
      const bob = reduce ? 0 : Math.sin(time * 3 + phase) * 0.12;
      let y = POWERUP.height + bob + bend;
      let s = 1;
      const sway = reduce ? 0 : Math.sin(time * 2 + phase) * 0.35;
      let spin = sway;
      if (p.pop >= 0) {
        // Pick-up pop: up, a quick spin and shrink.
        const t = Math.min(1, p.pop / POWERUP.pop);
        y += t * 1.1;
        s = 1 + 0.35 * Math.sin(Math.PI * t) - t;
        spin += t * Math.PI * 2;
      }
      d.position.set(x, y, p.z);
      d.rotation.set(0, spin, 0);
      d.scale.setScalar(Math.max(0.001, s));
      d.updateMatrix();
      mesh.setMatrixAt(p.slot, d.matrix);
      if (probe) {
        const pr = env.probe(x, y, p.z);
        p.sunVis = pr.sunVis;
        p.skyVis = pr.skyVis;
      }
      const iProbe = mesh.geometry.getAttribute('iProbe') as THREE.InstancedBufferAttribute;
      iProbe.setXYZW(p.slot, p.sunVis, p.skyVis, 1, 0);
      if (p.alive) {
        // A soft ground ring in the kind's colour (slow 0.8 Hz breathing, R4) and a halo.
        const breathe = reduce ? 1 : 0.8 + 0.2 * Math.sin(time * Math.PI * 2 * 0.8 + phase);
        g.ground(x, 0.2 + bend, p.z, 0.75, 0.75, this.colors[p.kind], 1, GLOW_SHAPE.ring, (direct ? 1.2 : 2.2) * breathe);
        g.ground(x, 0.19 + bend, p.z, 0.9, 0.9, this.colors[p.kind], 1, GLOW_SHAPE.disc, (direct ? 0.35 : 0.6) * breathe);
        if (env.camera) {
          g.billboard(x, y, p.z, 0.95, 0.95, env.camRight, env.camUp, this.colors[p.kind], 1, GLOW_SHAPE.disc, (direct ? 0.35 : 0.7) * breathe);
          // One twinkle, about 0.4 Hz.
          const tw = Math.pow(Math.max(0, Math.sin(time * 2.4 + phase)), 12);
          if (tw > 0.05) g.billboard(x + 0.42, y + 0.38, p.z + 0.1, 0.2 * tw + 0.05, 0.2 * tw + 0.05, env.camRight, env.camUp, this.white, 1, GLOW_SHAPE.star, (direct ? 1.6 : 3) * tw);
        }
      }
    }
    g.end();
    for (const k of KINDS) {
      const mesh = this.meshes[k];
      mesh.visible = used[k];
      mesh.instanceMatrix.needsUpdate = true;
      (mesh.geometry.getAttribute('iProbe') as THREE.BufferAttribute).needsUpdate = true;
    }
    void dt;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const k of KINDS) {
      this.meshes[k].geometry.dispose();
      this.meshes[k].dispose();
    }
    for (const m of this.materials) m.dispose();
    this.glow.dispose();
  }
}
