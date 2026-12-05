// What the gameplay entities read from the run (WP06 RunContext), behind one small object so
// GateRow, Coins and Obstacles also work without a run (tests build them with no context).
import * as THREE from 'three';
import { bendY } from '../world/Curve';
import type { RunContext, ProbeSample } from '../run/types';
import { settings as appSettings } from '../settings';
import { zoneLook, type ZoneLook } from './skins';

export type EntityContext = Pick<RunContext, 'scene' | 'overlay' | 'shadows'> & Partial<RunContext>;

export class EntityEnv {
  readonly look: ZoneLook;
  /** Runner z of the current rendered frame (the curve origin). */
  runnerZ = 0;
  time = 0;
  /** Rendered frames since the run started (probe sampling every 4th). */
  frameNo = 0;
  readonly camPos = new THREE.Vector3();
  readonly camRight = new THREE.Vector3(1, 0, 0);
  readonly camUp = new THREE.Vector3(0, 1, 0);
  private readonly probeOut: ProbeSample = { sunVis: 1, skyVis: 1, local: new THREE.Color(), bounce: new THREE.Color() };

  constructor(readonly ctx: EntityContext | null) {
    this.look = zoneLook(ctx?.zoneId ?? 'jungle');
  }

  get camera(): THREE.PerspectiveCamera | null {
    return this.ctx?.camera ?? null;
  }

  get pipeline(): 'direct' | 'composer' {
    return this.ctx?.quality?.pipeline ?? 'direct';
  }

  get lowTier(): boolean {
    return this.ctx?.quality?.major === 'low';
  }

  get colorAssist(): boolean {
    return (this.ctx?.settings ?? appSettings).get().colorAssist;
  }

  get reduceMotion(): boolean {
    return this.ctx?.frame?.reduceMotion ?? false;
  }

  /** Composer pipelines need the card's manual depth test (gfx/CardOverlay). */
  get manualCardDepth(): boolean {
    const host = this.ctx?.host;
    if (host) {
      try {
        return host.cardOverlay.manualDepth;
      } catch {
        return this.pipeline === 'composer';
      }
    }
    return this.pipeline === 'composer';
  }

  /** CPU curve (world/Curve.ts): the y offset of a point at z this frame. */
  bend(z: number): number {
    return bendY(z, this.runnerZ);
  }

  /** Probe light (sunVis, skyVis) at a point from the world (neutral without one). */
  probe(x: number, y: number, z: number): ProbeSample {
    const w = this.ctx?.world;
    const out = this.probeOut;
    if (!w) {
      out.sunVis = 1;
      out.skyVis = 1;
      return out;
    }
    try {
      return w.sampleProbe(x, y, z, out);
    } catch {
      out.sunVis = 1;
      out.skyVis = 1;
      return out;
    }
  }

  /** Height of an overhead structure at z (beacons fade under it). */
  overheadAt(z: number): number | null {
    try {
      return this.ctx?.world?.overheadAt(z) ?? null;
    } catch {
      return null;
    }
  }

  /** Per rendered frame, before the entities draw. */
  tick(dt: number, time: number, runnerZ: number): void {
    this.runnerZ = runnerZ;
    this.time = time;
    this.frameNo++;
    void dt;
    const cam = this.camera;
    if (cam) {
      cam.updateMatrixWorld();
      const e = cam.matrixWorld.elements;
      this.camRight.set(e[0], e[1], e[2]).normalize();
      this.camUp.set(e[4], e[5], e[6]).normalize();
      this.camPos.set(e[12], e[13], e[14]);
    }
  }

  /** True on the frames that refresh per-instance probes (every 4th). */
  get probeFrame(): boolean {
    return (this.frameNo & 3) === 0;
  }
}
