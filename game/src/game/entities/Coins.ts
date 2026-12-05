// Minted gold coins (DESIGN §13.5; WP09): one InstancedMesh of 256-tri coins with the lotus-star
// emblem normal map, gold PBR (metalness 1, roughness 0.22, PMREM reflections, emissive lift 0.12,
// gameplay fog and rim), one sparkle sprite per coin with a random phase (one more draw), and the
// curve drop on the CPU. Low uses a baked gold matcap. Pickup logic, the pool of 160 and the pickup
// radius are unchanged; pickup sparkles and the ring flash are WP10's, on the bus 'coin' event.
import * as THREE from 'three';
import { COINS } from '../config';
import { createMaterial } from '../materials/MaterialFactory';
import type { CoinsLike } from '../run/types';
import { EntityEnv } from './env';
import { coinGeometry, M } from './geometry';
import { GlowBatch } from './glow';
import { addInstanceAttributes, GAMEPLAY_FAMILY, GLOW_SHAPE, MAT_CLASS } from './materials';
import { STATE_COLORS } from './skins';
import { coinNormalMap, goldMatcap } from './textures';

const CAPACITY = 160;
/** Linear albedo of polished gold (F0 of gold). */
const GOLD = new THREE.Color().setRGB(1.0, 0.74, 0.3);

export interface CoinsOptions {
  env?: EntityEnv;
}

export class Coins implements CoinsLike {
  readonly mesh: THREE.InstancedMesh;
  /** Twinkling sparkle sprites, one per live coin (a child of mesh). */
  readonly sparkles: GlowBatch;
  /** Called first in every rendered frame's update (entities/index.ts drives the other entities). */
  onFrame: ((dt: number, time: number, runnerZ: number) => void) | null = null;
  private readonly env: EntityEnv;
  private readonly x = new Float32Array(CAPACITY);
  private readonly y = new Float32Array(CAPACITY);
  private readonly z = new Float32Array(CAPACITY);
  private readonly alive = new Uint8Array(CAPACITY);
  /** Collected coins fly up and shrink for a moment. */
  private readonly pop = new Float32Array(CAPACITY);
  private readonly phase = new Float32Array(CAPACITY);
  private readonly dummy = new THREE.Object3D();
  private readonly material: THREE.Material;
  private readonly iProbe: THREE.InstancedBufferAttribute;
  private readonly sparkleColor = new THREE.Color(1.0, 0.86, 0.55);
  private cursor = 0;

  constructor(opts: CoinsOptions = {}) {
    this.env = opts.env ?? new EntityEnv(null);
    const geo = coinGeometry(GOLD, M(0.22, 1, MAT_CLASS.accent, 0));
    addInstanceAttributes(geo, CAPACITY);
    this.iProbe = geo.getAttribute('iProbe') as THREE.InstancedBufferAttribute;
    this.material = this.env.lowTier
      ? createMaterial(GAMEPLAY_FAMILY.Matcap, { matcap: goldMatcap(), normalMap: coinNormalMap() })
      : createMaterial(GAMEPLAY_FAMILY.Lit, {
          normalMap: coinNormalMap(),
          normalScale: 1,
          accent: STATE_COLORS.coin,
          accentIntensity: 0.12,
          rimColor: '#ffe3a3',
          rimStrength: 0.15,
          name: 'Coin',
        });
    this.mesh = new THREE.InstancedMesh(geo, this.material, CAPACITY);
    this.mesh.name = 'Coins';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.sparkles = new GlowBatch(CAPACITY, { blending: 'additive' }, 12);
    this.sparkles.mesh.name = 'CoinSparkles';
    this.sparkles.mesh.visible = false;
    this.mesh.add(this.sparkles.mesh);
    for (let i = 0; i < CAPACITY; i++) this.phase[i] = Math.random() * Math.PI * 2;
    this.clear();
  }

  clear(): void {
    this.alive.fill(0);
    this.pop.fill(-1);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < CAPACITY; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  add(x: number, z: number, y: number = COINS.height): void {
    // Reuse slots in a ring; the oldest coins are long behind the runner by then.
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % CAPACITY;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.alive[i] = 1;
    this.pop[i] = -1;
  }

  /** Collect coins near the runner; returns how many were picked up. */
  collect(rx: number, ry: number, rz: number): number {
    let n = 0;
    const r2 = COINS.pickupRadius * COINS.pickupRadius;
    for (let i = 0; i < CAPACITY; i++) {
      if (!this.alive[i]) continue;
      const dz = this.z[i] - rz;
      if (dz > 2 || dz < -2) continue;
      const dx = this.x[i] - rx;
      const dy = this.y[i] - (ry + 0.8);
      if (dx * dx + dz * dz < r2 && Math.abs(dy) < 1.1) {
        this.alive[i] = 0;
        this.pop[i] = 0;
        n++;
      }
    }
    return n;
  }

  /** Remove coins inside a z-range (used to clear space around obstacles). */
  removeBetween(zFar: number, zNear: number, lane: number | null, laneX: number[]): void {
    for (let i = 0; i < CAPACITY; i++) {
      if (!this.alive[i] || this.z[i] < zFar || this.z[i] > zNear) continue;
      if (lane === null || Math.abs(this.x[i] - laneX[lane]) < 0.3) this.alive[i] = 0;
    }
  }

  update(dt: number, time: number, runnerZ: number): void {
    this.onFrame?.(dt, time, runnerZ);
    const env = this.env;
    env.runnerZ = runnerZ;
    const d = this.dummy;
    const probe = env.probeFrame;
    const sp = this.sparkles;
    const cam = env.camera !== null;
    const sparkleK = env.pipeline === 'direct' ? 1.5 : 3.2;
    sp.begin();
    for (let i = 0; i < CAPACITY; i++) {
      if (this.alive[i]) {
        if (this.z[i] > runnerZ + 6) {
          this.alive[i] = 0;
        } else {
          const bend = env.bend(this.z[i]);
          const y = this.y[i] + Math.sin(time * 3 + this.z[i]) * 0.06 + bend;
          d.position.set(this.x[i], y, this.z[i]);
          d.rotation.set(0, time * 3.2 + this.z[i] * 0.4, 0);
          d.scale.setScalar(1);
          d.updateMatrix();
          this.mesh.setMatrixAt(i, d.matrix);
          if (probe) {
            const p = env.probe(this.x[i], y, this.z[i]);
            this.iProbe.setXYZW(i, p.sunVis, p.skyVis, 1, 0);
          }
          if (cam) {
            // A slow twinkle (about 0.3 Hz per coin, random phase): a star glint on the rim.
            const tw = Math.pow(Math.max(0, Math.sin(time * 1.9 + this.phase[i])), 14);
            if (tw > 0.03) {
              const side = Math.sin(this.phase[i] * 3.1) > 0 ? 1 : -1;
              const r = env.camRight;
              sp.billboard(this.x[i] + r.x * 0.22 * side, y + 0.24, this.z[i] + r.z * 0.22 * side, 0.26 * tw + 0.05, 0.26 * tw + 0.05, env.camRight, env.camUp, this.sparkleColor, 1, GLOW_SHAPE.star, sparkleK * tw);
            }
          }
          continue;
        }
      }
      if (this.pop[i] >= 0) {
        this.pop[i] += dt;
        const t = this.pop[i] / 0.3;
        if (t >= 1) {
          this.pop[i] = -1;
        } else {
          d.position.set(this.x[i], this.y[i] + t * 1.4 + env.bend(this.z[i]), this.z[i]);
          d.rotation.set(0, time * 12, 0);
          d.scale.setScalar(1 - t * 0.8);
          d.updateMatrix();
          this.mesh.setMatrixAt(i, d.matrix);
          continue;
        }
      }
      d.scale.setScalar(0);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    sp.end();
    this.mesh.instanceMatrix.needsUpdate = true;
    if (probe) this.iProbe.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.sparkles.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
