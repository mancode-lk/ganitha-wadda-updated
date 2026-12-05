// Puddles (DESIGN §12.3): decals with darkened ground, roughness 0.05, a mirror of the sky and a wet rim
// (surface program, alpha-blended over the ground, polygon offset). The run also learns where puddles
// are (isWet: footsteps splash in them), and at City dusk (levels 28-30) lamp streaks lie on the wet
// road: elongated additive quads below every street lamp (the legacy City puts a lamp pair every 7 m at
// x = +/-5.2 m; a pack world lists its lamp heads and neon signs in world.json 'lamps', WP12: usePack).
import * as THREE from 'three';
import type { MaterialFamilyDef } from '../../materials/MaterialFactory';
import { CELL } from '../../fx/defs';
import { blankRecord, linearColor, type Particles } from '../../fx/Particles';
import { createSurfaceMaterial, waterTestGeometry, type WaterSurfaceParams } from './surface';

export const PUDDLE_FAMILY = 'WaterPuddleMaterial';

export const PuddleFamily: MaterialFamilyDef<WaterSurfaceParams> = {
  tags: ['puddle'],
  worldSpace: true,
  description: 'Puddles: darkened ground, sky mirror, wet rim (§12.3)',
  create: (p, ctx) => createSurfaceMaterial('puddle', p ?? {}, ctx),
  precompile: () => [{ params: {}, geometry: () => waterTestGeometry('puddle') }],
};

interface PuddleArea {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  seen: number;
}

/** Where the puddles drawn recently are (world xz ellipses). */
export class PuddleRegistry {
  private readonly areas = new Map<THREE.Object3D, PuddleArea>();
  private readonly box = new THREE.Box3();
  private now = 0;

  seen(object: THREE.Object3D, geometry: THREE.BufferGeometry): void {
    let a = this.areas.get(object);
    if (!a) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      this.box.copy(geometry.boundingBox!).applyMatrix4(object.matrixWorld);
      a = {
        cx: (this.box.min.x + this.box.max.x) / 2,
        cz: (this.box.min.z + this.box.max.z) / 2,
        rx: Math.max(0.05, (this.box.max.x - this.box.min.x) / 2),
        rz: Math.max(0.05, (this.box.max.z - this.box.min.z) / 2),
        seen: this.now,
      };
      this.areas.set(object, a);
    }
    a.seen = this.now;
  }

  setTime(t: number): void {
    this.now = t;
    for (const [o, a] of this.areas) if (t - a.seen > 30) this.areas.delete(o);
  }

  isWet(x: number, z: number): boolean {
    for (const a of this.areas.values()) {
      const dx = (x - a.cx) / a.rx;
      const dz = (z - a.cz) / a.rz;
      if (dx * dx + dz * dz <= 1) return true;
    }
    return false;
  }

  get count(): number {
    return this.areas.size;
  }
}

/** A light of a pack's world.json 'lamps' block (WP12): a lamp head or neon sign in chunk coordinates. */
export interface PackStreakLight {
  chunk: string;
  kind?: string;
  x: number;
  d: number;
  color?: string;
}

/** Where a pack's lights are along the level's chunk sequence (chunk k starts at z = startDistance - k * length). */
export interface PackStreakSource {
  loop: readonly string[];
  offset: number;
  chunkLength: number;
  startDistance: number;
  lights: readonly PackStreakLight[];
}

/** The pack source from a world.json ({loop, lamps: {lights}}), or null when it lists no lights. Pure (tests). */
export function packStreakSource(pack: { loop?: unknown; lamps?: unknown } | null, offset: number, startDistance: number): PackStreakSource | null {
  const lamps = pack?.lamps as { lights?: PackStreakLight[]; chunkLength?: number } | undefined;
  const loop = Array.isArray(pack?.loop) ? (pack!.loop as string[]) : null;
  if (!loop?.length || !Array.isArray(lamps?.lights) || !lamps!.lights!.length) return null;
  // only lights over or beside the road reflect in it (not the roundabout or the back lots)
  const lights = lamps!.lights!.filter((l) => Number.isFinite(l.x) && Number.isFinite(l.d) && Math.abs(l.x) <= 9.5);
  return { loop, offset, chunkLength: lamps!.chunkLength ?? 48, startDistance, lights };
}

/** City dusk: lamp reflection streaks on the wet road, spawned as lamps come into range. */
export class LampStreaks {
  private nextZ: number | null = null;
  private pack: { src: PackStreakSource; byChunk: Map<string, PackStreakLight[]>; nextK: number | null } | null = null;
  private readonly rec = blankRecord();

  /** Pack mode (WP12): streaks under the pack's own lamp heads and neon signs instead of the legacy lattice. */
  usePack(src: PackStreakSource | null): void {
    if (!src) return;
    const byChunk = new Map<string, PackStreakLight[]>();
    for (const l of src.lights) byChunk.set(l.chunk, [...(byChunk.get(l.chunk) ?? []), l]);
    this.pack = { src, byChunk, nextK: null };
  }

  constructor(
    private readonly lampSpacing = 7,
    private readonly lampX = 5.2,
    private readonly phase = 18,
    private readonly color = '#FFB866',
  ) {}

  update(runnerZ: number, speed: number, particles: Particles | null): void {
    if (!particles) return;
    const ahead = runnerZ - 110;
    if (this.pack) {
      // chunk k spans z = zStart(k) .. zStart(k) - length; spawn a chunk's lights when its start comes into range
      const { src, byChunk } = this.pack;
      const zStart = (k: number): number => src.startDistance - k * src.chunkLength;
      if (this.pack.nextK === null) this.pack.nextK = Math.floor((src.startDistance - (runnerZ + 6)) / src.chunkLength);
      const n = src.loop.length;
      while (zStart(this.pack.nextK) > ahead) {
        const k = this.pack.nextK++;
        const id = src.loop[(((src.offset + k) % n) + n) % n];
        for (const l of byChunk.get(id) ?? []) {
          const z = zStart(k) - l.d;
          if (z > runnerZ + 6) continue;
          this.spawn(particles, l.x * 0.82, z, runnerZ, speed, linearColor(l.color ?? this.color));
        }
      }
      return;
    }
    // lamps sit at z = phase - k * spacing (the legacy City border)
    if (this.nextZ === null) this.nextZ = this.phase - Math.ceil((this.phase - (runnerZ + 6)) / this.lampSpacing) * this.lampSpacing;
    const c = linearColor(this.color);
    while (this.nextZ > ahead) {
      const z = this.nextZ;
      this.nextZ -= this.lampSpacing;
      for (const side of [-1, 1]) this.spawn(particles, side * this.lampX * 0.82, z, runnerZ, speed, c);
    }
  }

  private spawn(particles: Particles, x: number, z: number, runnerZ: number, speed: number, c: { r: number; g: number; b: number }): void {
    const r = this.rec;
    r.x = x;
    r.y = 0.03;
    r.z = z + 2.6;
    r.t0 = undefined;
    r.vx = r.vy = r.vz = 0;
    // alive until well behind the camera at the current speed (fades in at the far end)
    r.life = Math.min(30, (runnerZ - z + 20) / Math.max(4, speed) + 2);
    r.size = 0.55;
    r.sizeEnd = 1;
    r.rot = 0;
    r.spin = 0;
    r.gravity = r.drag = r.sway = r.flutterHz = 0;
    r.r0 = r.r1 = c.r * 1.6;
    r.g0 = r.g1 = c.g * 1.6;
    r.b0 = r.b1 = c.b * 1.6;
    r.a0 = 0.55;
    r.a1 = 0.55;
    r.cell = CELL.streak;
    r.frames = 1;
    r.seed = Math.random();
    r.mode = 1; // ground-flat
    r.fadeIn = 0.04;
    r.fadeOut = 0.96;
    r.stretch = 9;
    r.anchor = 0;
    r.soft = false;
    particles.spawn(r, 'add');
  }
}
