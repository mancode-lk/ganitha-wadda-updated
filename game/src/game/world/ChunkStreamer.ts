// Chunk streaming for packed worlds (DESIGN §9.3-9.5, §5.2; WP08).
//
// SEQUENCE. A level plays a seeded rotation of the pack's closed loop: sequence chunk k (k = 0, 1, ...
// and negative behind) is loop[(offset + k) mod n] and spans world z = zStart(k) .. zStart(k) - 48, with
// zStart(k) = startDistance - 48 k. startDistance = 100: the runner (world z = 0) starts 100 m into the
// sequence. offset = loopOffsetForLevel(level) (seed = level number). A loop id therefore appears at
// most once inside any window shorter than the loop (no chunk repeats within 480 m).
//
// WINDOW. ahead = preset.chunks.ahead (3 Low/Medium, 4 High/Ultra), behind = setKeepBehind(1 | 2).
// Lightmaps are prefetched 2 chunks before a chunk enters the window. The level load makes the first 6
// chunks resident before the warm-up.
//
// RESOURCES. Every chunk GLB, scatter, probe strip and mask of the loop is small (Jungle: 1.75 MB of
// meshopt GLBs for 11 chunks), so they are fetched and decoded (meshopt and KTX2 in workers) at the
// level load, and their materials are made then (no material is created during a run). What streams
// is GPU residency: a chunk's geometry uploads when it first becomes visible (chunks enter one at a
// time), its lightmap is fetched when it is prefetched and uploaded through a queue of one texture per
// frame (renderer.initTexture), and both are released (geometry.dispose() keeps the CPU arrays; the
// lightmap is dropped) when the chunk is more than one chunk outside the window. Until its lightmap is
// in, a chunk shades with the neutral fallback (§5.2).
//
// VISIBILITY. Each placed chunk's bent z-range (the curve drop at its near and far edge applied to the
// chunk's y bounds) is tested against the camera frustum every frame and sets `visible`; three's own
// frustum culling is off. LOD0 within lod0Range of the camera, LOD1 beyond.
import * as THREE from 'three';
import type { RenderHost } from '../gfx/RenderHost';
import type { QualityPreset } from '../gfx/Quality';
import { SharedUniforms } from '../gfx/SharedUniforms';
import { createMaterial, familyForTag, materialForTag } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import { setWorldLightmap, type LightmapBinding, type WorldParams } from '../materials/families/World';
import type { TerrainParams } from '../materials/families/Terrain';
import { CORRIDOR, SCATTER, type ChunkMaterialExtras, type PackChunk, type SkySlot, type WorldPack } from './pack/types';
import { decodeMask, decodeProbes, decodeScatter, type MaskData } from './pack/decoders';
import { resolvePackPath } from './pack/load';
import { positionHash, type InstancePool } from './InstancePool';
import { batchChunkSurfaces } from './batchChunkSurfaces';

// ---------------------------------------------------------------- sequence maths (pure)

export const START_DISTANCE = 100;

/** Seeded loop offset for a level (seed = level number), 0 .. n-1. */
export function loopOffsetForLevel(level: number, n: number): number {
  let h = Math.imul((level | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return n > 0 ? (h >>> 0) % n : 0;
}

/** Sequence index of the chunk containing world z. */
export function chunkIndexAt(z: number, length: number, startDistance = START_DISTANCE): number {
  return Math.floor((startDistance - z) / length);
}

/** World z where sequence chunk k starts (its z = 0 in the chunk frame). */
export function chunkStartZ(k: number, length: number, startDistance = START_DISTANCE): number {
  return startDistance - k * length;
}

/** Loop position of sequence chunk k. */
export function loopIndexOf(k: number, offset: number, n: number): number {
  return (((offset + k) % n) + n) % n;
}

/** Sequence indices of the window around the runner's chunk. */
export function windowRange(kRunner: number, ahead: number, behind: number): [number, number] {
  return [kRunner - behind, kRunner + ahead];
}

// ---------------------------------------------------------------- chunks

interface LmMaterial {
  material: THREE.Material;
  mode: 'planar' | 'uv2';
}

export interface ChunkData {
  id: string;
  def: PackChunk;
  root: THREE.Group;
  lod0: THREE.Object3D[];
  lod1: THREE.Object3D[];
  materials: THREE.Material[];
  lmMaterials: LmMaterial[];
  meshBounds: Array<{ mesh: THREE.Mesh; box: THREE.Box3 }>;
  /** Grass and the probe strip for the active sky. */
  probes: Float32Array | null;
  mask: MaskData | null;
  maskTexture: THREE.DataTexture | null;
  scatter: Float32Array;
  lightmap: THREE.Texture | null;
  lightmapLoading: Promise<void> | null;
  /** Sequence index while placed, else null. */
  k: number | null;
  lod: 0 | 1;
  resident: boolean;
}

export interface ChunkStreamerOptions {
  host: RenderHost;
  scene: THREE.Scene;
  pack: WorldPack;
  baseUrl: string;
  sky: SkySlot;
  pool: InstancePool;
  preset: QualityPreset;
  shadows: boolean;
  loopOffset: number;
  /** Pool key of a pack species index, or null (unknown or folded away). */
  speciesKey(index: number): string | null;
  /** Height at scale 1 of a pack species (corridor check). */
  speciesHeight(index: number): number;
  /** Texture loader shared with the rest of the world (repeat wrap + anisotropy). */
  texture(url: string, cls: 'terrain' | 'prop'): Promise<THREE.Texture | null>;
}

/** Camera distance (m) to a chunk's near edge below which it draws LOD0 (LOD1 has one draw less). */
const LOD0_RANGE: Record<string, number> = { low: 30, medium: 100, high: 140, ultra: 190 };

export class ChunkStreamer {
  readonly group = new THREE.Group();
  readonly chunks = new Map<string, ChunkData>();
  private readonly n: number;
  private readonly L: number;
  private ahead: number;
  private behind = 1;
  private readonly placed = new Map<number, ChunkData>();
  private readonly leaving: number[] = [];
  private readonly uploads: THREE.Texture[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly projView = new THREE.Matrix4();
  private readonly box = new THREE.Box3();
  private readonly camPos = new THREE.Vector3();
  private disposed = false;
  /** Placement changed since the last call of takeChanged() (grass, occluders). */
  private changed = true;
  readonly stats = { placed: 0, visible: 0, lod0: 0, uploadsPending: 0, lightmapsResident: 0 };

  constructor(private readonly o: ChunkStreamerOptions) {
    this.n = o.pack.loop.length;
    this.L = o.pack.chunkLength;
    this.ahead = o.preset.chunks.ahead;
    this.group.name = 'ChunkStreamer';
    // Chunks move only when placed (place() updates their matrices): keep the whole subtree out of
    // the per-frame updateMatrixWorld walk.
    this.group.matrixAutoUpdate = false;
    this.group.matrixWorldAutoUpdate = false;
    o.scene.add(this.group);
  }

  get length(): number {
    return this.L;
  }

  idAt(k: number): string {
    return this.o.pack.loop[loopIndexOf(k, this.o.loopOffset, this.n)];
  }

  zStart(k: number): number {
    return chunkStartZ(k, this.L);
  }

  indexAt(z: number): number {
    return chunkIndexAt(z, this.L);
  }

  /** The placed chunk containing world z (null outside the window). */
  placedAt(z: number): { data: ChunkData; z0: number } | null {
    const k = this.indexAt(z);
    const data = this.placed.get(k);
    return data ? { data, z0: this.zStart(k) } : null;
  }

  /** Data of the chunk at world z (placed or not; every chunk's CPU data is loaded). */
  dataAt(z: number): { data: ChunkData; z0: number } | null {
    const k = this.indexAt(z);
    const data = this.chunks.get(this.idAt(k));
    return data ? { data, z0: this.zStart(k) } : null;
  }

  setKeepBehind(n: number): void {
    this.behind = Math.max(1, Math.min(2, n | 0));
  }

  takeChanged(): boolean {
    const c = this.changed;
    this.changed = false;
    return c;
  }

  placedChunks(): IterableIterator<[number, ChunkData]> {
    return this.placed.entries();
  }

  /** Fetches and decodes every chunk of the loop and makes their materials (level load). */
  async loadAll(): Promise<void> {
    const { pack } = this.o;
    await Promise.all(pack.loop.map((id) => this.loadChunk(id)));
  }

  private R(p: string): string {
    return resolvePackPath(this.o.baseUrl, p);
  }

  private async loadChunk(id: string): Promise<void> {
    const def = this.o.pack.chunks[id];
    if (!def || this.chunks.has(id)) return;
    const sky = this.o.sky;
    const [gltf, scatterBuf, probeBuf, maskBuf] = await Promise.all([
      this.o.host.loaders.loadGLTF(this.R(def.glb), 'prop'),
      fetch(this.R(def.scatter)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
      def.probes?.[sky] ? fetch(this.R(def.probes[sky])).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null) : Promise.resolve(null),
      def.mask ? fetch(this.R(def.mask)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null) : Promise.resolve(null),
    ]);
    if (this.disposed) return;
    const root = new THREE.Group();
    root.name = `chunk:${id}`;
    root.matrixAutoUpdate = false;
    root.add(gltf.scene);
    gltf.scene.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
    const data: ChunkData = {
      id,
      def,
      root,
      lod0: [],
      lod1: [],
      materials: [],
      lmMaterials: [],
      meshBounds: [],
      probes: null,
      mask: null,
      maskTexture: null,
      scatter: new Float32Array(0),
      lightmap: null,
      lightmapLoading: null,
      k: null,
      lod: 0,
      resident: false,
    };
    try {
      if (scatterBuf) data.scatter = decodeScatter(scatterBuf).data;
    } catch (e) {
      console.warn('[world] scatter', id, e);
    }
    try {
      if (probeBuf) data.probes = decodeProbes(probeBuf, this.o.pack.probeGrid);
    } catch (e) {
      console.warn('[world] probes', id, e);
    }
    try {
      if (maskBuf) {
        data.mask = decodeMask(maskBuf, def.length, this.o.pack.maskGrid);
        const t = new THREE.DataTexture(data.mask.data, data.mask.width, data.mask.height, THREE.RGBAFormat, THREE.UnsignedByteType);
        t.flipY = false;
        t.generateMipmaps = false;
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.colorSpace = THREE.NoColorSpace;
        t.needsUpdate = true;
        t.name = `mask:${id}`;
        data.maskTexture = t;
      }
    } catch (e) {
      console.warn('[world] mask', id, e);
    }
    // LOD groups and materials.
    const jobs: Promise<void>[] = [];
    const byKey = new Map<string, Promise<THREE.Material>>();
    gltf.scene.traverse((obj) => {
      const ud = obj.userData?.ganitha as { lod?: number; group?: string } | undefined;
      const mesh = obj as THREE.Mesh;
      if (ud && !mesh.isMesh && ud.group === 'lod') {
        (ud.lod === 1 ? data.lod1 : data.lod0).push(obj);
      }
      // Water (puddles, river, waterfall) is LOD0-only detail: it hides with LOD0 beyond lod0Range.
      if (ud && !mesh.isMesh && ud.group === 'water') data.lod0.push(obj);
      if (!mesh.isMesh) return;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.receiveShadow = this.o.shadows;
      const src = mesh.material as THREE.Material;
      const ex = src.userData?.ganitha as ChunkMaterialExtras | undefined;
      const key = ex ? `${ex.tag}|${ex.material ?? ''}|${(ex.layers ?? []).join(',')}|${ex.lightmap}|${ex.emissiveGroup ?? ''}|${ex.water ?? ''}` : 'none';
      let p = byKey.get(key);
      if (!p) {
        p = this.makeMaterial(data, ex);
        byKey.set(key, p);
      }
      jobs.push(
        p.then((m) => {
          src.dispose();
          mesh.material = m;
        }),
      );
    });
    // Packs without explicit LOD group nodes: treat everything as LOD0.
    if (!data.lod0.length && !data.lod1.length) data.lod0.push(gltf.scene);
    await Promise.all(jobs);
    batchChunkSurfaces(data);
    root.updateMatrixWorld(true);
    const inverse = root.matrixWorld.clone().invert();
    root.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      data.meshBounds.push({ mesh, box: mesh.geometry.boundingBox!.clone().applyMatrix4(inverse.clone().multiply(mesh.matrixWorld)) });
    });
    for (const o of data.lod1) o.visible = false;
    this.chunks.set(id, data);
  }

  private async surface(id: string | undefined): Promise<{ def: WorldPack['materials'][string]; albedo: THREE.Texture | null; normal: THREE.Texture | null; normalMode: 0 | 1; orm: THREE.Texture | null } | null> {
    const m = id ? this.o.pack.materials[id] : undefined;
    if (!m) return null;
    const t = m.textures ?? {};
    const [albedo, normal, orm] = await Promise.all([
      t.albedo ? this.o.texture(this.R(t.albedo), 'terrain') : Promise.resolve(null),
      t.nh ? this.o.texture(this.R(t.nh), 'terrain') : t.normal ? this.o.texture(this.R(t.normal), 'terrain') : Promise.resolve(null),
      t.orm ? this.o.texture(this.R(t.orm), 'terrain') : Promise.resolve(null),
    ]);
    return { def: m, albedo, normal, normalMode: t.nh ? 1 : 0, orm };
  }

  private async makeMaterial(data: ChunkData, ex: ChunkMaterialExtras | undefined): Promise<THREE.Material> {
    const { def } = data;
    let m: THREE.Material;
    if (!ex) {
      m = createMaterial(FAMILY.World, { flat: true, color: 0x6a5a45, name: `chunk ${data.id} (no extras)` } satisfies WorldParams);
    } else if (ex.tag === 'terrain') {
      const layers = await Promise.all((ex.layers ?? []).slice(0, 3).map((l) => this.surface(l)));
      while (layers.length < 3) layers.push(layers[layers.length - 1] ?? null);
      m = createMaterial(FAMILY.Terrain, {
        layers: layers.map((s) => ({ albedo: s?.albedo, nh: s?.normal, tile: s?.def.tile ?? 2, color: s ? new THREE.Color(...s.def.color) : 0x6a5a45 })),
        procedural: 0,
        macro: 0.4,
        name: `terrain ${data.id}`,
      } satisfies TerrainParams);
    } else if (ex.tag === 'track' || ex.tag === 'structure') {
      const s = await this.surface(ex.material);
      const flat = !s?.albedo;
      const em = s?.def.emissive;
      let emissiveIntensity = s?.def.emissiveIntensity ?? 1;
      if (ex.emissiveGroup) {
        const g = def.emissive.find((e) => e.group === ex.emissiveGroup);
        const lit = g ? g.skies.includes(this.o.sky) : true;
        emissiveIntensity = (g?.intensity ?? emissiveIntensity) * (lit ? 1 : 0.04);
      }
      m = createMaterial(FAMILY.World, {
        uv: 'mesh',
        flat,
        tile: 1,
        maps: s && !flat ? { albedo: s.albedo, normal: s.normal, normalMode: s.normalMode, orm: s.orm } : undefined,
        color: flat && s ? new THREE.Color(...s.def.color) : 0xffffff,
        roughness: s?.def.roughness ?? 0.8,
        metalness: s?.def.metalness ?? 0,
        roughWiden: ex.tag === 'track',
        emissive: em ? new THREE.Color(...em) : 0x000000,
        emissiveIntensity,
        name: `${ex.tag} ${ex.material ?? ''}`,
      } satisfies WorldParams);
    } else if (familyForTag(ex.tag)) {
      // water_* (WP10) and any other registered family serve their own tags.
      try {
        const w = ex.water !== undefined ? this.o.pack.water[ex.water] : null;
        m = materialForTag(ex.tag, { tag: ex.tag, water: w, waterIndex: ex.water, chunk: data.id, sky: this.o.sky, pack: this.o.pack });
      } catch (e) {
        console.warn('[world] material for tag', ex.tag, e);
        m = createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(0.05, 0.07, 0.06), roughness: 0.08, name: `stand-in ${ex.tag}` } satisfies WorldParams);
      }
    } else {
      // Water and decals without their owner's family yet: a dark glossy stand-in so the chunk reads.
      m = createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(0.05, 0.07, 0.06), roughness: 0.08, name: `stand-in ${ex.tag}` } satisfies WorldParams);
    }
    data.materials.push(m);
    if (ex && ex.lightmap !== 'none' && (ex.tag === 'terrain' || ex.tag === 'track' || ex.tag === 'structure')) data.lmMaterials.push({ material: m, mode: ex.lightmap });
    return m;
  }

  private bindLightmaps(data: ChunkData, z0: number): void {
    const lmDef = data.def.lightmaps?.[this.o.sky];
    for (const { material, mode } of data.lmMaterials) {
      const lm: LightmapBinding | null =
        data.lightmap && lmDef ? { texture: data.lightmap, mode, scale: lmDef.scale, planar: data.def.atlas?.planar, chunkZ: z0, length: data.def.length } : null;
      setWorldLightmap(material, lm);
    }
  }

  private requestLightmap(data: ChunkData): void {
    if (data.lightmap || data.lightmapLoading) return;
    const lmDef = data.def.lightmaps?.[this.o.sky];
    if (!lmDef) return;
    // Lightmaps ship at 512 px: always skip 0 (WAVE2 G1).
    data.lightmapLoading = this.o.host.loaders
      .loadKTX2(this.R(lmDef.url), 'lightmap', 0)
      .then((t) => {
        if (this.disposed) {
          t.dispose();
          return;
        }
        data.lightmap = t;
        this.uploads.push(t);
        if (data.k !== null) this.bindLightmaps(data, this.zStart(data.k));
      })
      .catch((e) => console.warn('[world] lightmap', data.id, e))
      .finally(() => {
        data.lightmapLoading = null;
      });
  }

  private releaseLightmap(data: ChunkData): void {
    if (!data.lightmap) return;
    const t = data.lightmap;
    data.lightmap = null;
    const i = this.uploads.indexOf(t);
    if (i >= 0) this.uploads.splice(i, 1);
    if (data.k !== null) this.bindLightmaps(data, this.zStart(data.k));
    else for (const { material } of data.lmMaterials) setWorldLightmap(material, null);
    t.dispose();
  }

  /** Places sequence chunk k: transform, lightmap binding, scatter into the pool. */
  private place(k: number, data: ChunkData): void {
    const z0 = this.zStart(k);
    data.k = k;
    data.root.position.set(0, 0, z0);
    this.group.add(data.root);
    data.root.updateMatrix();
    data.root.updateMatrixWorld(true);
    data.resident = true;
    this.bindLightmaps(data, z0);
    this.requestLightmap(data);
    this.addScatter(k, data, z0);
    this.placed.set(k, data);
    this.changed = true;
  }

  private unplace(k: number, data: ChunkData): void {
    this.o.pool.removeGroup(k);
    data.root.removeFromParent();
    data.k = null;
    this.placed.delete(k);
    this.changed = true;
  }

  private addScatter(k: number, data: ChunkData, z0: number): void {
    const src = data.scatter;
    const S = SCATTER.STRIDE;
    const sunField = this.o.sky === 'finale' ? SCATTER.SUN_VIS_FINALE : SCATTER.SUN_VIS;
    const bySpecies = new Map<string, number[]>();
    for (let o = 0; o < src.length; o += S) {
      const si = src[o + SCATTER.SPECIES];
      const key = this.o.speciesKey(si);
      if (!key) continue;
      const x = src[o + SCATTER.X];
      const scale = src[o + SCATTER.SCALE];
      // R7 safety net: nothing above 0.35 m inside |x| <= 4.6 m, nothing above 1 m out to 5.2 m.
      const h = this.o.speciesHeight(si) * scale;
      const ax = Math.abs(x);
      if ((ax <= CORRIDOR.innerHalf && h > CORRIDOR.innerMaxHeight) || (ax <= CORRIDOR.edgeHalf && h > CORRIDOR.edgeMaxHeight)) continue;
      const z = z0 + src[o + SCATTER.Z];
      let list = bySpecies.get(key);
      if (!list) bySpecies.set(key, (list = []));
      list.push(
        x,
        src[o + SCATTER.Y],
        z,
        src[o + SCATTER.YAW],
        scale,
        scale,
        scale,
        src[o + sunField],
        src[o + SCATTER.SKY_VIS],
        src[o + SCATTER.TINT],
        src[o + SCATTER.WIND_PHASE],
        positionHash(x, src[o + SCATTER.Z], si),
      );
    }
    // Records in the InstancePool REC layout (x, y, z, yaw, sx, sy, sz, sun, sky, tint, phase, hash).
    for (const [key, list] of bySpecies) this.o.pool.addGroup(k, key, new Float32Array(list));
  }

  /** Makes the window around world z resident now (level load: the first chunks before warm-up). */
  primeAround(z: number, ahead: number): void {
    const kr = this.indexAt(z);
    for (let k = kr - this.behind; k <= kr + ahead; k++) this.ensurePlaced(k);
  }

  private ensurePlaced(k: number): void {
    if (this.placed.has(k)) return;
    const data = this.chunks.get(this.idAt(k));
    if (!data) return;
    if (data.k !== null && data.k !== k) this.unplace(data.k, data);
    this.place(k, data);
  }

  /** Lightmaps of the placed chunks (warm-up waits for them). */
  async lightmapsReady(): Promise<void> {
    await Promise.all([...this.placed.values()].map((d) => d.lightmapLoading ?? Promise.resolve()));
  }

  update(runnerZ: number, camera: THREE.Camera): void {
    const kr = this.indexAt(runnerZ);
    const [kMin, kMax] = windowRange(kr, this.ahead, this.behind);
    // Leave: chunks outside the window.
    this.leaving.length = 0;
    for (const k of this.placed.keys()) if (k < kMin || k > kMax) this.leaving.push(k);
    for (const k of this.leaving) this.unplace(k, this.placed.get(k)!);
    // Enter: at most one new chunk per frame (geometry upload pacing), nearest first.
    for (let k = kr; k <= kMax; k++) {
      if (!this.placed.has(k)) {
        this.ensurePlaced(k);
        break;
      }
    }
    for (let k = kr - 1; k >= kMin; k--) {
      if (!this.placed.has(k)) {
        this.ensurePlaced(k);
        break;
      }
    }
    // Prefetch lightmaps 2 chunks ahead of the window; release GPU data well outside it.
    for (let k = kMax + 1; k <= kMax + 2; k++) {
      const d = this.chunks.get(this.idAt(k));
      if (d) this.requestLightmap(d);
    }
    for (const d of this.chunks.values()) {
      if (d.k !== null) continue;
      // Keep only the current window and its two forward prefetches, not another two chunks behind.
      const nearWindow = this.distanceToWindow(d.id, kMin, kMax + 2) === 0;
      if (!nearWindow) {
        if (d.lightmap) this.releaseLightmap(d);
        if (d.resident) {
          d.resident = false;
          d.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
        }
      }
    }
    // Upload pacing: one lightmap per frame.
    const t = this.uploads.shift();
    if (t) {
      try {
        this.o.host.renderer.initTexture(t);
      } catch {
        // uploads at first use instead
      }
    }
    this.cull(runnerZ, camera);
    let lm = 0;
    for (const d of this.chunks.values()) if (d.lightmap) lm++;
    this.stats.uploadsPending = this.uploads.length;
    this.stats.lightmapsResident = lm;
  }

  private distanceToWindow(id: string, kMin: number, kMax: number): number {
    let best = Infinity;
    for (let k = kMin - 3; k <= kMax + 3; k++) {
      if (this.idAt(k) !== id) continue;
      const d = k < kMin ? kMin - k : k > kMax ? k - kMax : 0;
      best = Math.min(best, d);
    }
    return best;
  }

  private cull(runnerZ: number, camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    this.camPos.setFromMatrixPosition(camera.matrixWorld);
    const k = SharedUniforms.uCurveK.value;
    const range = LOD0_RANGE[this.o.preset.major] ?? 100;
    let visible = 0;
    let lod0 = 0;
    for (const [kk, data] of this.placed) {
      const z0 = this.zStart(kk);
      const z1 = z0 - data.def.length;
      const dNear = Math.max(0, runnerZ - z0);
      const dFar = Math.max(0, runnerZ - z1);
      const b = data.def.bounds;
      this.box.min.set(b.xMin, b.yMin - k * dFar * dFar, z1);
      this.box.max.set(b.xMax, b.yMax - k * dNear * dNear, z0);
      const vis = this.frustum.intersectsBox(this.box);
      data.root.visible = vis;
      if (!vis) continue;
      visible++;
      data.resident = true;
      const camD = this.camPos.z > z0 ? this.camPos.z - z0 : this.camPos.z < z1 ? z1 - this.camPos.z : 0;
      const want: 0 | 1 = camD < range || !data.lod1.length ? 0 : 1;
      if (want !== data.lod) {
        data.lod = want;
        for (const o of data.lod0) o.visible = want === 0;
        for (const o of data.lod1) o.visible = want === 1;
      }
      if (data.lod === 0) lod0++;
      for (const {mesh, box} of data.meshBounds) {
        this.box.copy(box);
        this.box.min.z += z0; this.box.max.z += z0;
        const near = Math.max(0, runnerZ - this.box.max.z), far = Math.max(0, runnerZ - this.box.min.z);
        this.box.min.y -= k * far * far; this.box.max.y -= k * near * near;
        mesh.visible = this.frustum.intersectsBox(this.box);
      }
    }
    this.stats.placed = this.placed.size;
    this.stats.visible = visible;
    this.stats.lod0 = lod0;
  }

  /** Every LOD0 and LOD1 mesh visible (the warm-up compiles both and uploads the window). */
  showAllForWarmUp(): () => void {
    const prev: Array<[THREE.Object3D, boolean]> = [];
    for (const d of this.placed.values()) {
      for (const o of [d.root, ...d.lod0, ...d.lod1]) {
        prev.push([o, o.visible]);
        o.visible = true;
      }
    }
    return () => {
      for (const [o, v] of prev) o.visible = v;
    };
  }

  dispose(): void {
    this.disposed = true;
    this.group.removeFromParent();
    const geos = new Set<THREE.BufferGeometry>();
    for (const d of this.chunks.values()) {
      d.root.traverse((o) => {
        const g = (o as THREE.Mesh).geometry;
        if (g) geos.add(g);
      });
      for (const m of d.materials) m.dispose();
      d.lightmap?.dispose();
      d.maskTexture?.dispose();
    }
    for (const g of geos) g.dispose();
    this.chunks.clear();
    this.placed.clear();
    this.uploads.length = 0;
  }
}
