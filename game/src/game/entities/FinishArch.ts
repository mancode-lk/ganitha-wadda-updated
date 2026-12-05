// The finish arch (DESIGN §13.7; WP09): two striped posts with flags, a catenary light garland in
// the world's accent colour and bunting, one instanced draw (GameplayMaterial, <= 4k tris). It
// spawns on the bus 'finishStart' of a win and powers up out of the track over 0.5 s.
//
// Placement: RunSim brakes the runner to a stop at 0.9 x cruise per second, so a fixed 30 m arch
// would stand far beyond where the run ends and outside the celebration shot. The arch stands just
// before the stopping point (at most 30 m ahead), so the runner runs through it and the celebrate
// camera, which looks back at the runner, frames it behind them. Confetti is WP10's (the same bus
// event; read `finishArch.z` for the position).
import * as THREE from 'three';
import { createMaterial } from '../materials/MaterialFactory';
import type { EntityEnv } from './env';
import { finishArchGeometry } from './geometry';
import { GAMEPLAY_FAMILY } from './materials';

export const ARCH_SPAWN = { maxAhead: 30, minAhead: 4, rise: 0.5 } as const;

export class FinishArch {
  readonly mesh: THREE.InstancedMesh;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly iProbe: THREE.InstancedBufferAttribute;
  /** World z of the arch (valid while `active`). */
  z = 0;
  active = false;
  private t = 0;
  private readonly dummy = new THREE.Object3D();
  private off: (() => void) | null = null;

  constructor(private readonly env: EntityEnv) {
    const look = env.look;
    const geo = finishArchGeometry(look.accent, look.accent2);
    this.material = createMaterial<THREE.MeshStandardMaterial>(GAMEPLAY_FAMILY.Lit, {
      accent: look.accent,
      accentIntensity: env.pipeline === 'direct' ? 1.8 : 3.5,
      rimColor: '#ffffff',
      rimStrength: 0.12,
      name: 'FinishArch',
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, 1);
    this.mesh.name = 'FinishArch';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = env.ctx?.shadows ?? false;
    this.mesh.receiveShadow = true;
    this.mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
    this.mesh.visible = false;
    this.iProbe = geo.getAttribute('iProbe') as THREE.InstancedBufferAttribute;
    const bus = env.ctx?.bus;
    if (bus) {
      this.off = bus.on('finishStart', (e) => {
        if (e.success) this.spawnAhead();
      });
    }
  }

  /** Places the arch where the runner will stop (from the frame's speed), clamped to 4-30 m ahead. */
  spawnAhead(): void {
    const f = this.env.ctx?.frame;
    const speed = Math.max(0, f?.speed ?? 10);
    const stop = (speed * speed) / (2 * Math.max(1, 0.9 * speed));
    const ahead = Math.min(ARCH_SPAWN.maxAhead, Math.max(ARCH_SPAWN.minAhead, stop - 1.2));
    const z = (f?.runnerPos.z ?? this.env.runnerZ) - ahead;
    this.spawnAt(z);
  }

  spawnAt(z: number): void {
    this.z = z;
    this.t = 0;
    this.active = true;
    const p = this.env.probe(0, 2, z);
    this.iProbe.setXYZW(0, p.sunVis, p.skyVis, 1, 0);
    this.iProbe.needsUpdate = true;
  }

  hide(): void {
    this.active = false;
    this.mesh.visible = false;
  }

  render(dt: number): void {
    if (!this.active) {
      this.mesh.visible = false;
      return;
    }
    this.t += dt;
    const u = Math.min(1, this.t / ARCH_SPAWN.rise);
    // Ease out with a small overshoot: the posts spring up out of the track.
    const s = 1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2);
    const d = this.dummy;
    d.position.set(0, this.env.bend(this.z), this.z);
    d.scale.set(1, Math.max(0.01, s), 1);
    d.updateMatrix();
    this.mesh.setMatrixAt(0, d.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.off?.();
    this.off = null;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
