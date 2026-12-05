// Track obstacles (DESIGN §13.6; WP09): a jump barrier, a traffic cone (jump or dodge) and a crate
// stack (too tall: change lane). One shape language everywhere with the world's skin
// (world.json obstacleSkin): 3 InstancedMesh draws by class (GameplayMaterial), an amber rim on the
// jumpables and a white one on the blockers, gameplay fog, a contact shadow under each (one more
// draw), probe light per instance every 4th frame, the curve drop on the CPU, and a soft dissolve
// "poof" for the §9.1 window. Hit boxes and OBSTACLE_HEIGHT are unchanged.
import * as THREE from 'three';
import { LANE_X, OBSTACLE } from '../config';
import { createMaterial } from '../materials/MaterialFactory';
import type { ObstaclesLike } from '../run/types';
import { EntityEnv } from './env';
import { obstacleGeometry } from './geometry';
import { GlowBatch } from './glow';
import { GAMEPLAY_FAMILY, gameplayUniformsOf, GLOW_SHAPE } from './materials';
import { STATE_COLORS } from './skins';

export type ObstacleKind = 'barrier' | 'cone' | 'crate';

/** Height the runner's feet must clear; Infinity means it cannot be jumped. */
export const OBSTACLE_HEIGHT: Record<ObstacleKind, number> = {
  barrier: 0.8,
  cone: 0.85,
  crate: Infinity,
};

const KINDS: readonly ObstacleKind[] = ['barrier', 'cone', 'crate'];
/** Pool size per class (unchanged). */
const PER_KIND = 8;
/** Seconds of the soft dissolve "poof" (§9.1 window). */
export const POOF_SECONDS = 0.45;

interface Obstacle {
  kind: ObstacleKind;
  /** Instance index in its class mesh. */
  slot: number;
  lane: number;
  z: number;
  active: boolean;
  hit: boolean;
  knock: number;
  /** Seconds into the dissolve, or -1. A dissolving obstacle is no longer active. */
  poof: number;
  sunVis: number;
  skyVis: number;
}

export interface ObstaclesOptions {
  env?: EntityEnv;
}

export class Obstacles implements ObstaclesLike {
  readonly group = new THREE.Group();
  /** One InstancedMesh per class (barrier, cone, crate). */
  readonly meshes: Readonly<Record<ObstacleKind, THREE.InstancedMesh>>;
  /** Contact shadows under every obstacle (alpha blended, one draw). */
  readonly decals: GlowBatch;
  private readonly env: EntityEnv;
  private readonly pool: Obstacle[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly shadowColor = new THREE.Color(0, 0, 0);
  private time = 0;

  constructor(shadows: boolean, opts: ObstaclesOptions = {}) {
    this.env = opts.env ?? new EntityEnv(null);
    this.group.name = 'Obstacles';
    const skin = this.env.look.obstacleSkin;
    const meshes = {} as Record<ObstacleKind, THREE.InstancedMesh>;
    for (const kind of KINDS) {
      const geo = obstacleGeometry(kind, skin, PER_KIND);
      const blocker = OBSTACLE_HEIGHT[kind] === Infinity;
      const mat = createMaterial(GAMEPLAY_FAMILY.Lit, {
        rimColor: blocker ? '#ffffff' : STATE_COLORS.amber,
        rimStrength: 0.15,
        name: `Obstacle:${kind}:${skin}`,
      });
      this.materials.push(mat);
      const mesh = new THREE.InstancedMesh(geo, mat, PER_KIND);
      mesh.name = `Obstacles:${kind}`;
      mesh.frustumCulled = false;
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.count = PER_KIND;
      mesh.visible = false;
      meshes[kind] = mesh;
      this.group.add(mesh);
      for (let i = 0; i < PER_KIND; i++) {
        this.pool.push({ kind, slot: i, lane: 0, z: 0, active: false, hit: false, knock: 0, poof: -1, sunVis: 1, skyVis: 1 });
        mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      }
    }
    this.meshes = meshes;
    this.decals = new GlowBatch(PER_KIND * KINDS.length, { blending: 'alpha' }, 5);
    this.decals.mesh.name = 'ObstacleContactShadows';
    this.decals.mesh.visible = false;
    this.group.add(this.decals.mesh);
  }

  clear(): void {
    for (const o of this.pool) {
      o.active = false;
      o.poof = -1;
    }
  }

  add(kind: ObstacleKind, lane: number, z: number): boolean {
    const o = this.pool.find((p) => !p.active && p.poof < 0 && p.kind === kind);
    if (!o) return false;
    o.active = true;
    o.hit = false;
    o.knock = 0;
    o.poof = -1;
    o.lane = lane;
    o.z = z;
    o.sunVis = 1;
    o.skyVis = 1;
    return true;
  }

  /** Returns the obstacle the runner ran into this frame, if any. */
  checkHit(rx: number, feetY: number, rz: number): ObstacleKind | null {
    for (const o of this.pool) {
      if (!o.active || o.hit) continue;
      if (Math.abs(o.z - rz) > OBSTACLE.depth) continue;
      if (Math.abs(LANE_X[o.lane] - rx) > 0.62) continue;
      if (feetY > OBSTACLE_HEIGHT[o.kind]) continue;
      o.hit = true;
      return o.kind;
    }
    return null;
  }

  /**
   * Removes active obstacles not yet hit between the two depths (the §9.1 window after a stumble,
   * RunSim). Returns how many. WP09 adds the soft "poof" here.
   */
  dissolveBetween(zFar: number, zNear: number): number {
    let n = 0;
    for (const o of this.pool) {
      if (!o.active || o.hit || o.z < zFar || o.z > zNear) continue;
      o.active = false;
      o.poof = 0;
      n++;
    }
    return n;
  }

  /** Is there an obstacle in this lane between the two depths? (keeps coins from overlapping) */
  occupied(lane: number, zFar: number, zNear: number): boolean {
    return this.pool.some((o) => o.active && o.lane === lane && o.z >= zFar && o.z <= zNear);
  }

  /** Obstacles within `range` metres ahead of the runner (for play-testing). */
  ahead(runnerZ: number, range: number): Array<{ lane: number; distance: number; kind: ObstacleKind }> {
    return this.pool
      .filter((o) => o.active && !o.hit && o.z <= runnerZ + 0.5 && o.z >= runnerZ - range)
      .map((o) => ({ lane: o.lane, distance: runnerZ - o.z, kind: o.kind }));
  }

  /** Simulation step: recycling behind the runner, the knock-aside and the dissolve timers. */
  update(dt: number, runnerZ: number): void {
    this.env.runnerZ = runnerZ;
    for (const o of this.pool) {
      if (o.poof >= 0) {
        o.poof += dt;
        if (o.poof >= POOF_SECONDS) o.poof = -1;
        continue;
      }
      if (!o.active) continue;
      if (o.z > runnerZ + 8) {
        o.active = false;
        continue;
      }
      // Knocked aside when hit.
      if (o.hit && o.knock < 1) o.knock = Math.min(1, o.knock + dt * 2.5);
    }
  }

  /** Per rendered frame (entities/index.ts drives it): instance matrices, probes, contact shadows. */
  render(dt: number): void {
    const env = this.env;
    this.time += dt;
    const probe = env.probeFrame;
    const d = this.dummy;
    const used: Record<ObstacleKind, boolean> = { barrier: false, cone: false, crate: false };
    const iProbes = {} as Record<ObstacleKind, THREE.InstancedBufferAttribute>;
    for (const k of KINDS) iProbes[k] = this.meshes[k].geometry.getAttribute('iProbe') as THREE.InstancedBufferAttribute;
    this.decals.begin();
    for (const o of this.pool) {
      const mesh = this.meshes[o.kind];
      const shown = o.active || o.poof >= 0;
      if (!shown) {
        d.position.set(0, -1000, 0);
        d.rotation.set(0, 0, 0);
        d.scale.setScalar(0);
        d.updateMatrix();
        mesh.setMatrixAt(o.slot, d.matrix);
        continue;
      }
      used[o.kind] = true;
      const x = LANE_X[o.lane];
      const bend = env.bend(o.z);
      let y = bend;
      let rz = 0;
      if (o.hit) {
        rz = o.knock * 1.2 * (o.lane < 2 ? 1 : -1);
        y += Math.sin(o.knock * Math.PI) * 0.5;
      }
      const poof = o.poof >= 0 ? Math.min(1, o.poof / POOF_SECONDS) : 0;
      d.position.set(x, y + poof * 0.25, o.z);
      d.rotation.set(0, 0, rz);
      d.scale.setScalar(1 + poof * 0.12);
      d.updateMatrix();
      mesh.setMatrixAt(o.slot, d.matrix);
      if (probe) {
        const p = env.probe(x, 0.6, o.z);
        o.sunVis = p.sunVis;
        o.skyVis = p.skyVis;
      }
      iProbes[o.kind].setXYZW(o.slot, o.sunVis, o.skyVis, 1, poof);
      // Contact shadow: a soft dark disc, wider under the blockers; it fades as the obstacle tips.
      const blocker = o.kind === 'crate';
      const a = (blocker ? 0.55 : 0.45) * (1 - poof) * (1 - 0.7 * o.knock);
      this.decals.ground(x, 0.025 + bend, o.z, blocker ? 0.95 : 0.9, blocker ? 0.85 : 0.5, this.shadowColor, a, GLOW_SHAPE.disc);
    }
    this.decals.end();
    // Crate beacons blink at 1.5 Hz (<= 2 Hz, §13.6); a soft sine, never a hard flash.
    const blink = 0.5 + 0.5 * Math.sin(this.time * Math.PI * 2 * 1.5);
    for (const k of KINDS) {
      const mesh = this.meshes[k];
      mesh.visible = used[k];
      mesh.instanceMatrix.needsUpdate = true;
      iProbes[k].needsUpdate = true;
      const u = gameplayUniformsOf(mesh.material as THREE.Material);
      if (u) u.uAmberPulse.value = blink;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const k of KINDS) {
      this.meshes[k].geometry.dispose();
      this.meshes[k].dispose();
    }
    for (const m of this.materials) m.dispose();
    this.decals.dispose();
  }
}
