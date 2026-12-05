// The world runtime (DESIGN §9.4-9.6, §11.3-11.7, §5.2, §5.4; WP08): the run's WorldAdapter.
//
// All five worlds stream validated packs. Dev builds accept ?zone=<id>, ?sky=main|finale
// and ?curve=1|0. A missing pack is a level-load error, surfaced by the app's retry screen.
//
// LEVEL LOAD (before the warm-up): everything is created in load(): materials, meshes, the first 6
// chunks or blocks and their lightmaps; then a private warm-up pass shows every pooled mesh once (so
// every program and shadow-depth variant compiles behind the loading card). No material is created
// during a run.
//
// FRAME: update(frame) <= 0.6 ms of main thread: streaming (one chunk or one lightmap upload per frame),
// pool culling (every 4th frame per species, staggered), grass slots, backdrop and landmarks, movers,
// atmosphere (with the camera: god rays and flare occlusion), R4 (question volume), tunnel exposure dip,
// probes for the runner.
//
// CURVE (§9.6): the GPU families bend as soon as uCurveK > 0, but gates, coins and obstacles must be bent
// on the CPU at the same time. uCurveK = CURVE_K while world/Curve.ts cpuBendingDeclared() (WP09 calls
// declareCpuBending('entities', true)) or ?curve=1; otherwise 0, as today.
import * as THREE from 'three';
import { LANE_X } from '../config';
import type { RenderHost } from '../gfx/RenderHost';
import type { QualityPreset } from '../gfx/Quality';
import { SharedUniforms } from '../gfx/SharedUniforms';
import { devOverridesAllowed } from '../gfx/TierDetect';
import { configureMaterialSession, createMaterial } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import { impostorQuadGeometry, setImpostorRows, type ImpostorRow } from '../materials/families/Impostor';
import { skySlotForLevel, type SkySlot } from '../materials/skyData';
import type { ProbeSample, RunContext, RunFrame, WorldAdapter } from '../run/types';
import { Atmosphere } from './Atmosphere';
import { Backdrop, HorizonSkirt } from './Backdrop';
import { ChunkStreamer, loopOffsetForLevel } from './ChunkStreamer';
import { CURVE_K, cpuBendingDeclared } from './Curve';
import { FarStrips } from './FarStrips';
import type { OccluderProxy } from './Flares';
import { GrassField } from './GrassField';
import { InstancePool, REC, type PoolPart, type PoolSpeciesDef } from './InstancePool';
import { Movers } from './Movers';
import { Probes } from './Probes';
import { SpeciesLibrary, type SpeciesDescriptor } from './SpeciesLibrary';
import { loadWorldPack, resolvePackPath } from './pack/load';
import { ZONE_IDS, type PackSpecies, type WorldPack, type ZoneId } from './pack/types';
import type { ZoneModule } from './pack/zone';
import { createZoneModule } from './zones';

export type WorldMode = 'pack';

/** All five shipped worlds use the same packed runtime. */
export const PACKED_ZONES: readonly ZoneId[] = ['jungle', 'beach', 'city', 'tea-hills', 'space'];

const GATE_PLATE_Y = 2.3;
/** Rough length of a level (m) for the landmark approach. */
const LEVEL_LENGTH_ESTIMATE = 1800;

function devParam(name: string): string | null {
  if (typeof location === 'undefined' || !devOverridesAllowed()) return null;
  return new URLSearchParams(location.search).get(name);
}

/** The zone a run shows (?zone= in dev and play-test builds). */
export function effectiveZone(ctx: Pick<RunContext, 'zoneId'>): ZoneId {
  const forced = devParam('zone');
  return forced && (ZONE_IDS as readonly string[]).includes(forced) ? (forced as ZoneId) : ctx.zoneId;
}

/** Tier policy for a species (pure; tests). */
export function lodPolicy(
  d: Pick<SpeciesDescriptor, 'impostorRow' | 'lodDistances' | 'height' | 'radius' | 'kind'>,
  lodCount: number,
  major: QualityPreset['major'],
): { ends: number[]; maxDistance: number; thin: boolean; scaleEnds: boolean; useLods: number[] } {
  const thin = (d.kind === 'plant' || d.kind === 'grass' || d.kind === 'litter' || d.kind === 'proc-plant') && d.height < 1.0;
  let ends: number[];
  let maxDistance: number;
  let scaleEnds = false;
  if (d.impostorRow !== null) {
    ends = lodCount > 1 ? [40, 75] : [75];
    maxDistance = 420;
  } else if (d.lodDistances?.lod0 || d.lodDistances?.lod1) {
    const e0 = d.lodDistances.lod0?.[1] ?? 10;
    const e1 = d.lodDistances.lod1?.[1] ?? e0 * 3;
    ends = lodCount > 1 ? [e0, e1] : [Math.max(e0, e1)];
    maxDistance = ends[ends.length - 1];
    scaleEnds = true;
  } else if (d.height > 3 || d.radius > 2) {
    ends = lodCount > 1 ? [35, 150] : [150];
    maxDistance = 150;
  } else {
    ends = lodCount > 1 ? [14, 45] : [45];
    maxDistance = 45;
  }
  let useLods = ends.map((_, i) => i);
  // Low uses the authored reduced mesh at every near distance, then the same far impostor.
  // One mesh bucket avoids drawing two copies of every species at phone resolution.
  // Medium folds only small undergrowth; its large silhouettes keep the close mesh.
  if ((major === 'low' || (major === 'medium' && thin)) && lodCount > 1) {
    useLods = [lodCount - 1];
    ends = [ends[ends.length - 1]];
  }
  return { ends, maxDistance, thin, scaleEnds, useLods };
}

export class WorldRuntime implements WorldAdapter {
  readonly mode: WorldMode = 'pack';
  readonly zone: ZoneId;
  readonly sky: SkySlot;
  private host: RenderHost | null;
  private preset: QualityPreset | null = null;
  private atmosphere: Atmosphere | null = null;
  private pack: WorldPack | null = null;
  private library: SpeciesLibrary | null = null;
  private pool: InstancePool | null = null;
  private streamer: ChunkStreamer | null = null;
  private far: FarStrips | null = null;
  private backdrop: Backdrop | null = null;
  private skirt: HorizonSkirt | null = null;
  private movers: Movers | null = null;
  private grass: GrassField | null = null;
  private probes: Probes | null = null;
  private zoneModule: ZoneModule | null = null;
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>();
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly speciesKeys: Array<string | null> = [];
  private readonly speciesHeights: number[] = [];
  private readonly gatePos = LANE_X.map((x) => new THREE.Vector3(x, GATE_PLATE_Y, 0));
  private questionOn = false;
  private dipOn = false;
  private keepBehind = 1;
  private priorCurveK: number;
  private disposed = false;
  private grassSlotK: Array<number | null> = [null, null];
  private grassSlotLm: Array<THREE.Texture | null> = [null, null];
  private readonly frameStats = { ms: 0, maxMs: 0, frames: 0 };
  private devCurve: boolean | null = null;
  private readonly runnerPos = new THREE.Vector3();
  private occluderTimer = 0;
  private readonly occluders: OccluderProxy[] = [];

  constructor(private readonly ctx: RunContext) {
    this.host = ctx.host;
    this.zone = effectiveZone(ctx);
    const forcedSky = devParam('sky');
    this.sky = forcedSky === 'main' || forcedSky === 'finale' ? forcedSky : skySlotForLevel(ctx.level.number);
    this.priorCurveK = SharedUniforms.uCurveK.value;
    const c = devParam('curve');
    this.devCurve = c === '1' ? true : c === '0' ? false : null;
  }

  /** Dev and tests: what is drawn and how much it costs. */
  info(): Record<string, unknown> {
    return {
      mode: this.mode,
      zone: this.zone,
      sky: this.sky,
      curveK: SharedUniforms.uCurveK.value,
      pool: this.pool ? { ...this.pool.stats, drawn: [...this.pool.stats.drawn] } : null,
      chunks: this.streamer ? { ...this.streamer.stats } : null,
      grass: this.grass ? { columns: this.grass.columns, slots: [...this.grassSlotK] } : null,
      updateMs: { avg: this.frameStats.frames ? this.frameStats.ms / this.frameStats.frames : 0, max: this.frameStats.maxMs },
    };
  }

  async load(): Promise<void> {
    const host = this.host;
    if (!host) throw new Error('A render host is required to load a world pack');
    host.prepareLevel();
    configureMaterialSession(host.preset);
    this.preset = host.preset;
    SharedUniforms.uCurveK.value = 0;
    try {
      await this.loadPack(host);
    } catch (error) {
      this.disposeParts();
      throw error;
    }
    if (this.disposed) return;
    await this.privateWarmUp(host).catch((e) => console.warn('[world] warm-up pass failed', e));
  }

  // ------------------------------------------------------------ shared helpers

  private anisotropy(): number {
    const host = this.host!;
    const major = host.preset.major;
    return Math.min(host.renderer.capabilities.getMaxAnisotropy(), major === 'low' ? 2 : major === 'medium' ? 4 : 8);
  }

  /** A KTX2 through the tiered loader, repeat-wrapped with the tier anisotropy, cached per URL. */
  private texture = (url: string, cls: 'terrain' | 'prop' | 'backdrop' | 'impostor' | 'foliage'): Promise<THREE.Texture | null> => {
    const key = `${url}|${cls}`;
    let p = this.textures.get(key);
    if (!p) {
      p = this.host!.loaders.loadKTX2(url, cls).then(
        (t) => {
          if (cls !== 'backdrop' && cls !== 'impostor') {
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.anisotropy = this.anisotropy();
          }
          t.needsUpdate = true;
          this.ownedTextures.push(t);
          return t as THREE.Texture;
        },
        (e: unknown) => {
          console.warn('[world] texture failed', url, e);
          return null;
        },
      );
      this.textures.set(key, p);
    }
    return p;
  };

  /** Adds a loaded species to the pool with the tier policy; returns its pool key. */
  private addPoolSpecies = (desc: SpeciesDescriptor, lods: PoolPart[][], capacity: number): string | null => {
    const pool = this.pool;
    if (!pool || !lods.length) return null;
    if (pool.hasSpecies(desc.key)) return desc.key;
    const pol = lodPolicy(desc, lods.length, this.preset?.major ?? 'medium');
    const def: PoolSpeciesDef = {
      key: desc.key,
      lods: pol.useLods.map((i) => lods[Math.min(i, lods.length - 1)]),
      lodEnds: pol.ends,
      impostorRow: desc.impostorRow,
      maxDistance: pol.maxDistance,
      radius: desc.radius,
      height: desc.height,
      thin: pol.thin,
      scaleEnds: pol.scaleEnds,
      capacity,
    };
    pool.addSpecies(def);
    return desc.key;
  };

  private async loadImpostors(pack: WorldPack, baseUrl: string): Promise<THREE.Material | null> {
    if (!pack.impostors) return null;
    const R = (p: string): string => resolvePackPath(baseUrl, p);
    const [albedo, normalDepth, meta] = await Promise.all([
      this.texture(R(pack.impostors.albedo), 'impostor'),
      this.texture(R(pack.impostors.normalDepth), 'impostor'),
      pack.impostors.meta ? fetch(R(pack.impostors.meta)).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
    ]);
    if (!albedo) return null;
    const layout = ((meta as { rowsLayout?: Array<{ row: number; quad: ImpostorRow }> } | null)?.rowsLayout ?? []).slice().sort((a, b) => a.row - b.row);
    const m = createMaterial(FAMILY.Impostor, { albedo, normalDepth, frames: (meta as { columns?: number } | null)?.columns ?? 16 });
    setImpostorRows(m, layout.map((r) => r.quad));
    this.owned.push(m);
    return m;
  }

  private makePool(impostor: THREE.Material | null, impostorCapacity: number): InstancePool {
    const geo = impostor ? impostorQuadGeometry() : null;
    if (geo) this.owned.push(geo);
    return new InstancePool({
      scene: this.ctx.scene,
      shadows: this.ctx.shadows && (this.preset?.shadow.layers.includes(2) ?? false),
      impostor: impostor && geo ? { material: impostor, geometry: geo, capacity: Math.min(4096, Math.max(16, impostorCapacity)) } : null,
    });
  }

  // ------------------------------------------------------------ pack mode

  private async loadPack(host: RenderHost): Promise<void> {
    const preset = host.preset;
    const { scene, camera } = this.ctx;
    // Low (<= 70 draws): no light shafts or motes (two sprite draws); mist and the sky stay.
    this.atmosphere = Atmosphere.create(this.zone, this.sky, scene, camera, { attachShadowRig: true, config: preset.major === 'low' ? { shafts: null } : {} });
    const loaded = await loadWorldPack(this.zone);
    if (this.disposed) return;
    const { pack, baseUrl } = loaded;
    this.pack = pack;
    if (pack.windStrength > 0) SharedUniforms.uWindStrength.value = pack.windStrength;
    this.library = new SpeciesLibrary(host, this.ctx.shadows);

    // Instance counts per pack species (loop scatter + far strips in every slot).
    const counts = new Array(pack.species.length).fill(0) as number[];
    const scatterOf = async (url: string): Promise<Float32Array | null> => {
      try {
        const r = await fetch(resolvePackPath(baseUrl, url));
        return r.ok ? new Float32Array(await r.arrayBuffer()) : null;
      } catch {
        return null;
      }
    };
    const chunkScatter = await Promise.all(pack.loop.map((id) => scatterOf(pack.chunks[id]?.scatter ?? '')));
    for (const d of chunkScatter) if (d) for (let o = 0; o < d.length; o += 12) counts[d[o]] = (counts[d[o]] ?? 0) + 1;
    const farScatter = await Promise.all(pack.farStrips.map((f) => scatterOf(f.scatter)));
    for (const d of farScatter) if (d) for (let o = 0; o < d.length; o += 12) counts[d[o]] = (counts[d[o]] ?? 0) + 7;

    // Variant folding per tier, then the species loads.
    const keep = { low: 1, medium: 2, high: 3, ultra: 99 }[preset.major] ?? 2;
    const groups = new Map<string, number[]>();
    pack.species.forEach((s, i) => {
      const g = groups.get(s.species) ?? [];
      g.push(i);
      groups.set(s.species, g);
    });
    const target = new Array<number>(pack.species.length);
    for (const idx of groups.values()) {
      const kept = idx.slice(0, Math.max(1, Math.min(idx.length, keep)));
      idx.forEach((i, n) => (target[i] = kept[n % kept.length]));
    }
    const capacity = new Map<number, number>();
    pack.species.forEach((_, i) => capacity.set(target[i], (capacity.get(target[i]) ?? 0) + counts[i]));
    const json = new Map<string, Promise<{ lodDistances?: SpeciesDescriptor['lodDistances']; kind?: string } | null>>();
    const sjOf = (p: string | null): Promise<{ lodDistances?: SpeciesDescriptor['lodDistances']; kind?: string } | null> => {
      if (!p) return Promise.resolve(null);
      let q = json.get(p);
      if (!q) {
        q = fetch(resolvePackPath(baseUrl, p)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        json.set(p, q);
      }
      return q;
    };
    let impostorCapacity = 0;
    pack.species.forEach((s, i) => {
      if (target[i] === i && s.impostorFrame !== null) impostorCapacity += capacity.get(i) ?? 0;
    });
    const impostor = await this.loadImpostors(pack, baseUrl);
    this.pool = this.makePool(impostor, impostorCapacity);
    const descs = await Promise.all(
      pack.species.map(async (s: PackSpecies, i) => {
        if (target[i] !== i || !(capacity.get(i) ?? 0)) return null;
        const sj = await sjOf(s.speciesJson);
        const kind = sj?.kind ?? (s.wind === 'palm' || s.wind === 'tree' ? 'tree' : s.wind === 'none' ? 'rock' : 'plant');
        if (preset.major === 'low' && s.height < 0.6 && (kind === 'plant' || kind === 'grass' || kind === 'litter')) return null;
        const desc: SpeciesDescriptor = {
          key: s.id,
          lodUrls: s.lods.map((l) => resolvePackPath(baseUrl, l.url)),
          variant: s.variant,
          impostorRow: impostor ? s.impostorFrame : null,
          wind: s.wind,
          shadow: s.shadow,
          radius: s.radius,
          height: s.height,
          kind,
          lodDistances: sj?.lodDistances ?? null,
          packMaterials: pack.materials,
          packBaseUrl: baseUrl,
          textureClass: s.wind === 'none' ? 'prop' : 'foliage',
        };
        return desc;
      }),
    );
    await Promise.all(
      descs.map(async (desc, i) => {
        if (!desc) return;
        const ls = await this.library!.load(desc);
        if (ls) this.addPoolSpecies(desc, ls.lods, (capacity.get(i) ?? 0) + 4);
      }),
    );
    pack.species.forEach((s, i) => {
      const t = target[i];
      this.speciesKeys[i] = this.pool!.hasSpecies(pack.species[t].id) ? pack.species[t].id : null;
      this.speciesHeights[i] = s.height;
    });

    // Chunks, far strips, backdrop, movers.
    const offset = loopOffsetForLevel(this.ctx.level.number, pack.loop.length);
    this.streamer = new ChunkStreamer({
      host,
      scene,
      pack,
      baseUrl,
      sky: this.sky,
      pool: this.pool,
      preset,
      shadows: this.ctx.shadows,
      loopOffset: offset,
      speciesKey: (i) => this.speciesKeys[i] ?? null,
      speciesHeight: (i) => this.speciesHeights[i] ?? 0,
      texture: (url, cls) => this.texture(url, cls),
    });
    // Low (<= 70 draws, §3.6): 2 far-strip slots, no landmark models (the backdrop strips keep the
    // skyline) and no movers.
    const low = preset.major === 'low';
    this.far = new FarStrips({ host, scene, pack, baseUrl, pool: this.pool, level: this.ctx.level.number, ahead: low ? 2 : 4, speciesKey: (i) => this.speciesKeys[i] ?? null, texture: (u) => this.texture(u, 'terrain') });
    this.backdrop = new Backdrop({ host, scene, camera, pack: low ? { ...pack, landmarks: [] } : pack, baseUrl, sky: this.sky, texture: (u, c) => this.texture(u, c) });
    this.movers = new Movers({
      host,
      scene,
      pack: low ? { ...pack, movers: [] } : pack,
      baseUrl,
      texture: (u) => this.texture(u, 'prop'),
      chunkStartNear: (id, z) => this.chunkStartNear(id, z),
    });
    await Promise.all([this.streamer.loadAll(), this.far.load(), this.backdrop.load(), this.movers.load()]);
    if (this.disposed) return;
    this.skirt = new HorizonSkirt(scene, camera.far || 260);
    this.streamer.setKeepBehind(this.keepBehind);
    // The first 6 chunks (1 behind, the runner's, 4 ahead) are resident before the warm-up.
    this.streamer.primeAround(0, 4);
    this.far.update(0);
    if (preset.grass) this.grass = new GrassField(scene, { blades: preset.grass.blades, reach: preset.grass.reach, palette: pack.grassPalette, length: pack.chunkLength });
    const s = this.streamer;
    this.probes = new Probes(
      {
        stripAt: (z) => {
          const hit = s.dataAt(z);
          return hit?.data.probes ? { strip: hit.data.probes, localLight: hit.data.def.localLight, z0: hit.z0 } : null;
        },
      },
      {
        grid: pack.probeGrid,
        bounceScale: pack.probeBounceScale,
        localScale: pack.probeLocalScale,
        csmRange: preset.shadow.kind === 'csm' ? preset.shadow.far * 0.8 : 0,
      },
    );
    this.zoneModule = createZoneModule(this.zone);
    await Promise.all([
      this.streamer.lightmapsReady(),
      this.atmosphere.ready,
      Promise.resolve(
        this.zoneModule.init({ scene, camera, pack, packUrl: baseUrl, sky: this.sky, sharedUniforms: SharedUniforms, loaders: host.loaders }),
      ).catch((e) => console.warn('[world] zone module init', e)),
    ]);
  }

  /** World z of the start of the occurrence of loop chunk `id` nearest to z. */
  private chunkStartNear(id: string, z: number): number | null {
    const s = this.streamer;
    const pack = this.pack;
    if (!s || !pack) return null;
    const kr = s.indexAt(z);
    const n = pack.loop.length;
    for (let d = 0; d <= n; d++) {
      for (const k of d === 0 ? [kr] : [kr + d, kr - d]) if (s.idAt(k) === id) return s.zStart(k);
    }
    return null;
  }

  // ------------------------------------------------------------ warm-up

  /** Shows every pooled, chunk, strip and mover mesh once and compiles (behind the loading card). */
  private async privateWarmUp(host: RenderHost): Promise<void> {
    const restores: Array<() => void> = [];
    if (this.pool) restores.push(this.pool.showAllForWarmUp());
    if (this.streamer) restores.push(this.streamer.showAllForWarmUp());
    if (this.far) restores.push(this.far.showAllForWarmUp());
    if (this.movers) restores.push(this.movers.showAllForWarmUp());
    const grassVis = this.grass?.meshes.map((m) => m.visible) ?? [];
    this.grass?.meshes.forEach((m) => (m.visible = true));
    try {
      await host.warmUp(this.ctx.scene, this.ctx.camera, null);
    } finally {
      for (const r of restores) r();
      this.grass?.meshes.forEach((m, i) => (m.visible = grassVis[i] ?? false));
    }
    // First real placement so the countdown starts on a dressed world.
    this.runnerPos.set(0, 0, 0);
    this.updateCurve();
    this.pool?.update(this.ctx.camera, true);
  }

  // ------------------------------------------------------------ frame

  private updateCurve(): void {
    const on = this.devCurve ?? cpuBendingDeclared();
    SharedUniforms.uCurveK.value = on ? CURVE_K : 0;
  }

  update(frame: RunFrame): void {
    if (this.disposed) return;
    const t0 = performance.now();
    const camera = this.ctx.camera;
    const p = frame.runnerPos;
    const rz = p.z;
    this.runnerPos.copy(p);
    this.updateCurve();
    const host = this.host;
    const ladder = host?.dynres.state;
    const preset = this.preset;
    this.atmosphere?.update(frame.dt, camera, this.runnerPos);
    this.streamer?.update(rz, camera);
    this.far?.update(rz, this.ctx.camera);
    if (this.pool && preset) {
      const tierScale = preset.lod.treeLod0Radius / 40;
      this.pool.density = Math.min(1, preset.vegetationDensity * (ladder?.vegetationScale ?? 1));
      this.pool.radiusScale = tierScale * (ladder?.lodRadiusScale ?? 1);
      this.pool.curveOriginZ = rz;
      this.pool.update(camera);
    }
    this.updateGrass(rz, ladder?.grassScale ?? 1);
    if (this.backdrop) {
      this.backdrop.progress = Math.max(0, Math.min(1, -rz / LEVEL_LENGTH_ESTIMATE));
      this.backdrop.update(camera, rz);
    }
    if (this.skirt) {
      this.skirt.update(camera);
      // Low keeps its draw for the bent horizon only.
      this.skirt.mesh.visible = preset?.major !== 'low' || SharedUniforms.uCurveK.value > 0;
    }
    this.movers?.update(frame.time, rz);
    this.updateAtmosphereRules(frame, rz);
    if (this.probes) this.probes.runnerZ = rz;
    this.zoneModule?.update(frame.dt, { runnerPos: p, speed: frame.speed, time: frame.time, questionActive: frame.questionActive, reduceMotion: frame.reduceMotion });
    if (--this.occluderTimer <= 0) {
      this.occluderTimer = 30;
      this.updateOccluders(rz);
    }
    const ms = performance.now() - t0;
    this.frameStats.ms += ms;
    this.frameStats.frames++;
    this.frameStats.maxMs = Math.max(this.frameStats.maxMs * 0.995, ms);
  }

  private updateAtmosphereRules(frame: RunFrame, rz: number): void {
    const atmosphere = this.atmosphere;
    if (!atmosphere) return;
    // R4: while a question is active, no mist in the camera-to-gate volume and no flare ghosts near
    // the gates. The row glides toward the runner, so the volume follows it every frame.
    if (frame.questionActive && frame.gateRowZ !== null) {
      for (const g of this.gatePos) g.z = frame.gateRowZ;
      atmosphere.setQuestionActive(true, this.gatePos);
      this.questionOn = true;
    } else if (this.questionOn) {
      atmosphere.setQuestionActive(false);
      this.questionOn = false;
    }
    // Tunnels (§7.6): the exposure dip from the chunk overhead ranges, entered 2 m early.
    const dip = this.dipExposureAt(rz - 2) || this.dipExposureAt(rz);
    if (dip !== this.dipOn) {
      this.dipOn = dip;
      atmosphere.dipExposure(dip);
    }
  }

  private dipExposureAt(z: number): boolean {
    const hit = this.streamer?.dataAt(z);
    if (!hit) return false;
    const d = hit.z0 - z;
    return hit.data.def.overhead.some((o) => o.dipExposure && d >= o.d0 && d <= o.d1);
  }

  private updateGrass(rz: number, grassScale: number): void {
    const g = this.grass;
    if (!g) return;
    if (this.streamer) {
      const s = this.streamer;
      const kr = s.indexAt(rz);
      for (let slot = 0; slot < 2; slot++) {
        const k = kr + slot;
        const hit = s.placedAt(s.zStart(k) - 1);
        const lm = hit?.data.lightmap ?? null;
        if (this.grassSlotK[slot] === k && this.grassSlotLm[slot] === lm) continue;
        this.grassSlotK[slot] = k;
        this.grassSlotLm[slot] = lm;
        const data = hit?.data;
        if (!data?.maskTexture) {
          g.setSlot(slot, null, null);
          continue;
        }
        const lmDef = data.def.lightmaps?.[this.sky];
        g.setSlot(slot, s.zStart(k), {
          mask: data.maskTexture,
          maskX: [this.pack!.maskGrid.xMin, this.pack!.maskGrid.xMax],
          length: data.def.length,
          lightmap: lm && lmDef ? { texture: lm, mode: 'planar', scale: lmDef.scale, planar: data.def.atlas?.planar, chunkZ: s.zStart(k), length: data.def.length } : null,
        });
      }
    }
    g.update(this.runnerPos, grassScale);
  }

  /** Flare occluders (§7.5): crowns of the tall plants within 120 m ahead. */
  private updateOccluders(rz: number): void {
    const atmosphere = this.atmosphere;
    const pool = this.pool;
    if (!atmosphere || !pool) return;
    // Reused spheres: no allocation after the first pass.
    let n = 0;
    pool.forEachInstance((def, r, o) => {
      if (def.height < 6 || n >= 48) return;
      const z = r[o + REC.Z];
      const d = rz - z;
      if (d < -10 || d > 120) return;
      const s = r[o + REC.SY];
      const sp = (this.spherePool[n] ??= new THREE.Sphere());
      sp.center.set(r[o + REC.X], r[o + REC.Y] + def.height * s * 0.78, z);
      sp.radius = def.radius * s * 0.55;
      n++;
    });
    this.occluders.length = 0;
    for (let i = 0; i < n; i++) this.occluders.push(this.spherePool[i]);
    atmosphere.setOccluders(this.occluders);
  }

  private readonly spherePool: THREE.Sphere[] = [];

  sampleProbe(x: number, y: number, z: number, out: ProbeSample): ProbeSample {
    if (this.probes) return this.probes.sample(x, y, z, out);
    out.sunVis = 1;
    out.skyVis = 1;
    out.local.setRGB(0, 0, 0);
    out.bounce.setRGB(0.04, 0.035, 0.03);
    return out;
  }

  overheadAt(z: number): number | null {
    const hit = this.streamer?.dataAt(z);
    if (!hit) return null;
    const d = hit.z0 - z;
    let h: number | null = null;
    for (const o of hit.data.def.overhead) if (d >= o.d0 && d <= o.d1) h = h === null ? o.minHeight : Math.min(h, o.minHeight);
    return h;
  }

  setKeepBehind(n: number): void {
    this.keepBehind = n;
    this.streamer?.setKeepBehind(n);
    this.far?.setKeepBehind(n);
  }

  private disposeParts(): void {
    this.zoneModule?.dispose();
    this.zoneModule = null;
    this.grass?.dispose();
    this.grass = null;
    this.movers?.dispose();
    this.movers = null;
    this.backdrop?.dispose();
    this.backdrop = null;
    this.skirt?.dispose();
    this.skirt = null;
    this.far?.dispose();
    this.far = null;
    this.streamer?.dispose();
    this.streamer = null;
    this.pool?.dispose();
    this.pool = null;
    this.library?.dispose();
    this.library = null;
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    for (const t of this.ownedTextures) t.dispose();
    this.ownedTextures.length = 0;
    this.textures.clear();
    this.atmosphere?.dispose();
    this.atmosphere = null;
    this.probes = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeParts();
    SharedUniforms.uCurveK.value = this.priorCurveK;
  }
}

/** True when the zone ships a chunk pack (pack mode). */
export function zoneHasPack(zone: ZoneId): boolean {
  return PACKED_ZONES.includes(zone);
}
