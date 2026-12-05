// Water (DESIGN §12): families and the per-run water system.
//   registerWaterFamilies()   water_river, waterfall, puddle (one surface program) and water_ocean;
//                             pack meshes resolve through materialForTag(tag, { water: pack.water[i] })
//   new WaterRun(ctx)         per run (extensions/water.ts): normal maps, the ocean when the world has
//                             a sea (world.json water 'shore' entries or an 'ocean' block; the legacy
//                             Beach gets one on its sea side), waterfall mist and splash, puddle
//                             registry (footstep splashes), City-dusk lamp streaks on the wet road.
import type * as THREE from 'three';
import { activeEffects } from '../../fx/Effects';
import { EFFECTS } from '../../fx/defs';
import { hasMaterialFamily, registerMaterialFamily } from '../../materials/MaterialFactory';
import { registerSceneLoad } from '../../materials/sceneLoads';
import type { RunContext, RunExtension, RunFrame } from '../../run/types';
import { Ocean, registerOceanFamily, type OceanOptions } from './Ocean';
import { LampStreaks, PUDDLE_FAMILY, PuddleFamily, PuddleRegistry, packStreakSource } from './Puddles';
import { START_DISTANCE, chunkIndexAt, chunkStartZ, loopIndexOf, loopOffsetForLevel } from '../ChunkStreamer';
import { RIVER_FAMILY, RiverFamily } from './River';
import { loadWaterMaps, WaterUniforms } from './shared';
import { setSurfaceDrawnHook } from './surface';
import { WATERFALL_FAMILY, WaterfallFamily, WaterfallFx } from './Waterfall';

export { Ocean, OCEAN_FAMILY, oceanGridAxes, oceanGridSpec, gridTris } from './Ocean';
export { RIVER_FAMILY } from './River';
export { WATERFALL_FAMILY, WaterfallFx } from './Waterfall';
export { PUDDLE_FAMILY, PuddleRegistry, LampStreaks } from './Puddles';
export { WaterUniforms, loadWaterMaps } from './shared';
export { prepareWaterGeometry, waterTestGeometry, type WaterSurfaceParams } from './surface';

/** Registers every water family with the material factory (idempotent). */
export function registerWaterFamilies(): void {
  if (!hasMaterialFamily(RIVER_FAMILY)) registerMaterialFamily(RIVER_FAMILY, RiverFamily);
  if (!hasMaterialFamily(WATERFALL_FAMILY)) registerMaterialFamily(WATERFALL_FAMILY, WaterfallFamily);
  if (!hasMaterialFamily(PUDDLE_FAMILY)) registerMaterialFamily(PUDDLE_FAMILY, PuddleFamily);
  registerOceanFamily();
}

/** The legacy Beach (today's World.ts): props reach x ~ 31 m on both sides, the flat ground is at y = 0. */
export const LEGACY_BEACH_SHORE: Omit<OceanOptions, 'preset'> = { shoreX: 34, side: 1, level: [0.05, 0.55] };

interface PackWaterLite {
  tag?: string;
  outline?: Array<[number, number, number]>;
  level?: number | null;
}

interface ShoreSamples {
  chunk: string;
  d: number[];
  x: number[];
}

/** Compile the surveyed cross-sections in the same chunk order and coordinate frame as the track. */
function shorelineSampler(loop: unknown, shore: { chunkLength: number; samples: ShoreSamples[] } | undefined, offset: number): OceanOptions['shoreAtZ'] {
  if (!Array.isArray(loop) || !loop.length || !shore || !(shore.chunkLength > 0) || !Array.isArray(shore.samples)) return;
  const length = shore.chunkLength;
  const rows = new Map<string, ShoreSamples>();
  for (const row of shore.samples) {
    if (!row || !Array.isArray(row.d) || !Array.isArray(row.x) || row.d.length !== row.x.length || row.d.length < 2 ||
        row.d[0] !== 0 || row.d.at(-1) !== length || !row.x.every(Number.isFinite) ||
        !row.d.every((d, i) => Number.isFinite(d) && (i === 0 || d > row.d[i - 1]))) return;
    rows.set(row.chunk, row);
  }
  if (!loop.every(id => rows.has(id))) return;
  const ordered = loop.map(id => rows.get(id)!);
  return (z: number) => {
    const k = chunkIndexAt(z, length);
    const d = chunkStartZ(k, length) - z;
    const row = ordered[loopIndexOf(k, offset, ordered.length)];
    let i = 1;
    while (i < row.d.length - 1 && d > row.d[i]) i++;
    const t = (d - row.d[i - 1]) / (row.d[i] - row.d[i - 1]);
    return row.x[i - 1] + t * (row.x[i] - row.x[i - 1]);
  };
}

/** Ocean placement from a world.json (an 'ocean' block, or its 'shore' water entries), or null. Pure (tests). */
export function oceanFromPack(pack: { ocean?: unknown; water?: unknown; loop?: unknown } | null, offset = 0): Omit<OceanOptions, 'preset'> | null {
  if (!pack) return null;
  const o = pack.ocean as { shoreX?: number; side?: number; level?: [number, number] | number; shore?: { chunkLength: number; samples: ShoreSamples[] } } | undefined;
  if (o && typeof o === 'object' && typeof o.shoreX === 'number') {
    const level: [number, number] = Array.isArray(o.level) ? [o.level[0], o.level[1]] : [Number(o.level ?? 0), Number(o.level ?? 0)];
    const shoreAtZ = shorelineSampler(pack.loop, o.shore, offset);
    return { shoreX: o.shoreX, side: o.side === -1 ? -1 : 1, level, ...(shoreAtZ && { shoreAtZ }) };
  }
  const shore = (Array.isArray(pack.water) ? (pack.water as PackWaterLite[]) : []).filter((w) => w.tag === 'shore' && Array.isArray(w.outline) && w.outline.length);
  if (!shore.length) return null;
  const xs = shore.flatMap((w) => w.outline!.map((p) => p[0]));
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const side: 1 | -1 = mean >= 0 ? 1 : -1;
  const shoreX = side > 0 ? Math.min(...xs.filter((x) => x > 0)) : Math.max(...xs.filter((x) => x < 0));
  const lv = Number(shore[0].level ?? 0);
  return { shoreX, side, level: [lv, lv] };
}

let currentWater: WaterRun | null = null;

/** The running WaterRun (dev hooks, evidence), or null. */
export function activeWater(): WaterRun | null {
  return currentWater;
}

export class WaterRun implements RunExtension {
  ocean: Ocean | null = null;
  readonly waterfalls = new WaterfallFx();
  readonly puddles = new PuddleRegistry();
  private readonly streaks: LampStreaks | null;
  private wired = false;
  private disposed = false;
  private readonly seenObjects = new WeakSet<THREE.Object3D>();

  constructor(private readonly ctx: RunContext) {
    registerWaterFamilies();
    setSurfaceDrawnHook((kind, object, geometry) => {
      if (!this.seenObjects.has(object)) {
        this.seenObjects.add(object);
        this.seenKinds[kind] = (this.seenKinds[kind] ?? 0) + 1;
      }
      if (kind === 'waterfall') this.waterfalls.seen(object, geometry);
      else if (kind === 'puddle') this.puddles.seen(object, geometry);
    });
    const dusk = ctx.zoneId === 'city' && ((ctx.level.number - 1) % 10) + 1 >= 8;
    this.streaks = dusk ? new LampStreaks() : null;
    registerSceneLoad(ctx.scene, Promise.all([loadWaterMaps(ctx.host), this.buildOcean()]));
    currentWater = this;
  }

  /** Counts for the dev hook window.__ganithaWater() and the evidence probe. */
  debug(): { ocean: { tris: number; draws: number; probeMs: number } | null; waterfallsVisible: number; waterfallsFitted: number; puddles: number; seen: Record<string, number> } {
    return {
      ocean: this.ocean ? { tris: this.ocean.tris, draws: this.ocean.draws, probeMs: +this.ocean.captureMs.toFixed(1) } : null,
      waterfallsVisible: this.waterfalls.count,
      waterfallsFitted: this.waterfalls.fittedCount,
      puddles: this.puddles.count,
      seen: { ...this.seenKinds },
    };
  }

  private readonly seenKinds: Record<string, number> = {};

  private async buildOcean(): Promise<void> {
    const preset = this.ctx.quality;
    if (!preset) return;
    let placement: Omit<OceanOptions, 'preset'> | null = null;
    if (typeof fetch === 'function') {
      try {
        const res = await fetch(`./worlds/${this.ctx.zoneId}/world.json`);
        if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
          const json = (await res.json()) as { ocean?: unknown; water?: unknown; loop?: unknown; lamps?: unknown };
          const n = Array.isArray(json.loop) ? json.loop.length : 0;
          const offset = n ? loopOffsetForLevel(this.ctx.level.number, n) : 0;
          placement = oceanFromPack(json, offset);
          if (this.streaks && n) this.streaks.usePack(packStreakSource(json, offset, START_DISTANCE));
        } else if (this.ctx.zoneId === 'beach') placement = LEGACY_BEACH_SHORE;
      } catch {
        if (this.ctx.zoneId === 'beach') placement = LEGACY_BEACH_SHORE;
      }
    } else if (this.ctx.zoneId === 'beach') {
      placement = LEGACY_BEACH_SHORE;
    }
    if (!placement || this.disposed) return;
    this.ocean = new Ocean(this.ctx.scene, { ...placement, preset });
    this.ocean.update(this.ctx.camera);
    // compile the probe's program variants now (parallel), so the warm-up capture only renders;
    // give the world's own loads a moment to add their meshes first
    const host = this.ctx.host;
    if (host && preset.water.sceneProbe && preset.pipeline === 'composer') {
      await new Promise((r) => setTimeout(r, 0));
      await this.ocean.precompileProbe(host.renderer, this.ctx.scene);
    }
  }

  update(frame: RunFrame): void {
    WaterUniforms.uWaterTime.value = frame.time;
    this.ocean?.update(this.ctx.camera);
    const fx = activeEffects();
    if (fx && !this.wired) {
      fx.setWetQuery(this.puddles);
      this.wired = true;
    }
    this.puddles.setTime(frame.time);
    this.waterfalls.update(frame.time, frame.dt, fx?.particles ?? null, fx?.effectsData ?? EFFECTS, this.ctx.camera.position as THREE.Vector3);
    this.streaks?.update(frame.runnerPos.z, frame.speed, fx?.particles ?? null);
  }

  dispose(): void {
    this.disposed = true;
    if (currentWater === this) currentWater = null;
    setSurfaceDrawnHook(null);
    this.ocean?.dispose();
    this.ocean = null;
    this.waterfalls.clear();
    activeEffects()?.setWetQuery(null);
  }
}
