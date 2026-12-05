// Procedural track dressing for worlds without a chunk pack (WP08; Beach, City, Tea Hills and Space
// until WP12/WP13 build their packs, and the Jungle if its pack fails). It replaces the legacy
// low-poly props of World.ts with the worlds' processed CC0 species, the Jungle's custom plants and
// procedural structures (dressing/recipes.ts), drawn through the same InstancePool as the packs.
//
// Blocks: the track is cut into 48 m blocks on the chunk sequence grid (block b spans
// z = 100 - 48 b .. -48); each block's instances are generated from a seed (level, b) when it enters
// the window (3-4 ahead, 1-2 behind, at most one block per frame) and removed when it leaves. The
// same block always gets the same dressing, so a reverse shot sees what the runner passed.
import * as THREE from 'three';
import type { RenderHost } from '../gfx/RenderHost';
import type { QualityPreset } from '../gfx/Quality';
import { createMaterial } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import type { WorldParams } from '../materials/families/World';
import type { FoliageParams } from '../materials/families/Foliage';
import { loadMaterialSet, type MaterialSet } from '../materials/textures';
import { findMaterial, materialCatalog } from '../materials/catalog';
import { whiteTexture } from '../materials/uniforms';
import { CORRIDOR, type PackSpecies, type WorldPack, type ZoneId } from './pack/types';
import { resolvePackPath } from './pack/load';
import { positionHash, type InstancePool, type PoolPart } from './InstancePool';
import { FOLIAGE_CUT, FOLIAGE_OPAQUE, type SpeciesDescriptor, type SpeciesLibrary } from './SpeciesLibrary';
import { DRESS_RECIPES, type DressRecipe, type DressRule } from './dressing/recipes';
import { archGeometry, crystalClusterGeometry, teaRowGeometry, unitBoxGeometry } from './dressing/procgeo';
import { chunkStartZ, chunkIndexAt, windowRange } from './ChunkStreamer';

const BLOCK = 48;
/** Group keys of procedural blocks in the pool. */
export const BLOCK_GROUP_BASE = 2_000_000;

export function blockRng(level: number, block: number, salt: number): () => number {
  let s = (Math.imul(level + 1, 0x9e3779b1) ^ Math.imul(block + 7919, 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35)) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

interface SpeciesJson {
  id: string;
  kind: string;
  lods: Array<{ file: string }>;
  variants: Array<{ name: string; bounds: { radius: number; radiusXZ?: number; height: number } }>;
  materials?: Array<{ shaderFamily?: string }>;
  wind?: unknown;
  lodDistances?: { lod0?: [number, number]; lod1?: [number, number] } | null;
}

/** A resolved candidate a rule can place. */
interface Candidate {
  key: string;
  radius: number;
  height: number;
  tree: boolean;
}

export interface ProceduralDressingOptions {
  host: RenderHost;
  scene: THREE.Scene;
  zone: ZoneId;
  level: number;
  preset: QualityPreset;
  pool: InstancePool;
  library: SpeciesLibrary;
  /** The Jungle pack (custom models and their materials), or null. */
  junglePack: { pack: WorldPack; baseUrl: string } | null;
  /** Dusk skies light emissive parts. */
  dusk: boolean;
  /** Pool species defs are added through this (WorldRuntime applies the tier policy). */
  addSpecies(desc: SpeciesDescriptor, parts: PoolPart[][], capacity: number): string | null;
}

export class ProceduralDressing {
  readonly recipe: DressRecipe;
  private readonly cands = new Map<string, Candidate[]>();
  private readonly placed = new Set<number>();
  private ahead: number;
  private behind = 1;
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly sets: MaterialSet[] = [];
  private procKeys = new Map<string, string>();

  constructor(private readonly o: ProceduralDressingOptions) {
    this.recipe = DRESS_RECIPES[o.zone];
    this.ahead = o.preset.chunks.ahead;
  }

  setKeepBehind(n: number): void {
    this.behind = Math.max(1, Math.min(2, n | 0));
  }

  /** Instances a rule makes per block (both sides), for buffer capacities. */
  private perBlock(rule: DressRule): number {
    const sides = rule.side === 0 ? 2 : 1;
    return Math.ceil((BLOCK / Math.max(0.5, rule.every)) * sides * 1.35) + 2;
  }

  async load(): Promise<void> {
    const windowBlocks = this.ahead + 3 + 1;
    // Capacity per reference: every rule that can pick it, at most one block window.
    const capacity = new Map<string, number>();
    for (const rule of this.recipe.rules) for (const ref of rule.use) capacity.set(ref, (capacity.get(ref) ?? 0) + this.perBlock(rule) * windowBlocks);
    const refs = [...capacity.keys()];
    await Promise.all(refs.map((ref) => this.resolve(ref, this.recipe.rules.find((r) => r.use.includes(ref))!, capacity.get(ref) ?? 64)));
    await this.loadStructures(windowBlocks);
    const sea = this.recipe.sea;
    if (sea) {
      // A glossy flat sea stand-in (WP10's ocean replaces it): it follows the runner along z.
      const g = new THREE.PlaneGeometry(420, 640, 1, 40).rotateX(-Math.PI / 2).translate(sea.side * (sea.xMin + 210), 0.03, 0);
      const m = createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(...sea.color), roughness: 0.05, metalness: 0, name: 'sea stand-in' } satisfies WorldParams);
      this.sea = new THREE.Mesh(g, m);
      this.sea.frustumCulled = false;
      this.sea.receiveShadow = false;
      this.sea.name = 'sea stand-in';
      this.o.scene.add(this.sea);
      this.owned.push(g, m);
    }
  }

  private sea: THREE.Mesh | null = null;

  private async resolve(ref: string, rule: DressRule, capacity: number): Promise<void> {
    const [src, id] = ref.split(':') as [string, string];
    try {
      if (src === 'proc') return await this.resolveProc(ref, id, capacity);
      if (src === 'model') return await this.resolveModel(ref, id, capacity);
      const folder = src === 'zone' ? `./worlds/${this.o.zone}/species/${id}/` : src === 'common' ? `./common/species/${id}/` : `./worlds/jungle/species/${id}/`;
      const res = await fetch(`${folder}species.json`);
      if (!res.ok) return;
      const sj = (await res.json()) as SpeciesJson;
      const plant = sj.kind === 'plant' || sj.kind === 'tree' || sj.kind === 'grass';
      const wind = sj.kind === 'tree' ? 'tree' : sj.kind === 'grass' ? 'grass' : plant ? 'shrub' : 'none';
      let variants = sj.variants.filter((v) => !rule.variants || rule.variants.includes(v.name));
      variants = this.fold(variants);
      const out: Candidate[] = [];
      const per = Math.ceil(capacity / Math.max(1, variants.length) + 8);
      await Promise.all(
        variants.map(async (v) => {
          const desc: SpeciesDescriptor = {
            key: `${ref}/${v.name}`,
            lodUrls: sj.lods.map((l) => `${folder}${l.file}`),
            variant: v.name,
            impostorRow: null,
            wind: wind as SpeciesDescriptor['wind'],
            shadow: sj.kind === 'tree' || (sj.kind === 'rock' && v.bounds.height > 1.5) || sj.kind === 'kit' ? 'layer2' : 'none',
            radius: v.bounds.radius,
            height: v.bounds.height,
            kind: sj.kind,
            lodDistances: sj.lodDistances ?? null,
            textureClass: plant ? 'foliage' : 'prop',
            emissiveOn: this.o.dusk,
          };
          const loaded = await this.o.library.load(desc);
          if (!loaded) return;
          const key = this.o.addSpecies(desc, loaded.lods, per);
          if (key) out.push({ key, radius: v.bounds.radiusXZ ?? v.bounds.radius, height: v.bounds.height, tree: sj.kind === 'tree' });
        }),
      );
      if (out.length) this.cands.set(ref, out);
    } catch (e) {
      console.warn('[world] dressing species', ref, e);
    }
  }

  /** Tier variant folding: Low keeps 1 variant, Medium 2, High 3, Ultra all (fewer draws on small GPUs). */
  private fold<T>(variants: T[]): T[] {
    const keep = { low: 1, medium: 2, high: 3, ultra: 99 }[this.o.preset.major] ?? 2;
    return variants.slice(0, Math.max(1, Math.min(variants.length, keep)));
  }

  private async resolveModel(ref: string, id: string, capacity: number): Promise<void> {
    const jp = this.o.junglePack;
    const sp: PackSpecies | undefined = jp?.pack.species.find((s) => s.id === id || s.species === id);
    if (!jp || !sp) return;
    const desc: SpeciesDescriptor = {
      key: ref,
      lodUrls: sp.lods.map((l) => resolvePackPath(jp.baseUrl, l.url)),
      variant: sp.variant,
      impostorRow: sp.impostorFrame,
      wind: sp.wind,
      shadow: sp.shadow,
      radius: sp.radius,
      height: sp.height,
      kind: sp.wind === 'palm' || sp.wind === 'tree' ? 'tree' : 'plant',
      packMaterials: jp.pack.materials,
      packBaseUrl: jp.baseUrl,
      textureClass: 'foliage',
    };
    const loaded = await this.o.library.load(desc);
    if (!loaded) return;
    const key = this.o.addSpecies(desc, loaded.lods, capacity);
    if (key) this.cands.set(ref, [{ key, radius: sp.radius * 0.35, height: sp.height, tree: true }]);
  }

  // ------------------------------------------------------------ procedural species

  private async materialSet(id: string): Promise<MaterialSet | null> {
    const host = this.o.host;
    const cat = await materialCatalog(this.o.zone);
    const e = findMaterial(cat, id) ?? (await materialCatalog('jungle').then((c) => findMaterial(c, id)));
    if (!e) return null;
    const major = this.o.preset.major;
    const aniso = Math.min(host.renderer.capabilities.getMaxAnisotropy(), major === 'low' ? 2 : major === 'medium' ? 4 : 8);
    const set = await loadMaterialSet(e.url, e.json, { loaders: host.loaders, major, anisotropy: aniso });
    this.sets.push(set);
    return set;
  }

  /** A box-projected WorldMaterial from a catalog material set (tiles in world metres). */
  private async boxMaterial(setId: string, gain = 1, name = setId): Promise<THREE.Material> {
    const set = await this.materialSet(setId).catch(() => null);
    const m = createMaterial<THREE.MeshStandardMaterial>(FAMILY.World, {
      uv: 'box',
      flat: !set?.albedo,
      // material.json tiling already includes the 1.3x kid scale.
      tile: set ? [set.tileMetres[0], set.tileMetres[1]] : 2,
      maps: set?.albedo ? { albedo: set.albedo, normal: set.normal, normalMode: set.normalMode, orm: set.orm } : undefined,
      color: set?.albedo ? new THREE.Color(gain, gain, gain) : (set?.meanColor ?? 0xb0a490),
      roughness: set?.roughness ?? 0.9,
      metalness: set?.metalness ?? 0,
      name: `proc ${name}`,
    } satisfies WorldParams);
    this.owned.push(m);
    return m;
  }

  private addProc(key: string, parts: PoolPart[][], capacity: number, radius: number, height: number): string | null {
    for (const lod of parts) for (const p of lod) this.owned.push(p.geometry);
    const desc: SpeciesDescriptor = { key, lodUrls: [], variant: null, impostorRow: null, wind: 'none', shadow: 'none', radius, height, kind: 'proc', textureClass: 'prop' };
    return this.o.addSpecies(desc, parts, capacity);
  }

  private async resolveProc(ref: string, id: string, capacity: number): Promise<void> {
    if (id === 'crystal') {
      const m = createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(0.55, 0.42, 0.95), emissive: new THREE.Color(0.42, 0.22, 1.0), emissiveIntensity: 0.9, roughness: 0.12, metalness: 0.1, name: 'proc crystal' } satisfies WorldParams);
      this.owned.push(m);
      const key = this.addProc(ref, [[{ geometry: crystalClusterGeometry(5), material: m }]], capacity, 1.0, 1.6);
      if (key) this.cands.set(ref, [{ key, radius: 0.6, height: 1.6, tree: false }]);
    } else if (id === 'arch') {
      // Violet, never cyan (R3).
      const m = createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(0.2, 0.12, 0.35), emissive: new THREE.Color(0.54, 0.36, 1.0), emissiveIntensity: 2.2, roughness: 0.3, name: 'proc arch' } satisfies WorldParams);
      this.owned.push(m);
      const key = this.addProc(ref, [[{ geometry: archGeometry(), material: m }]], capacity, 7.5, 8.8);
      if (key) this.cands.set(ref, [{ key, radius: 0, height: 8.8, tree: true }]);
    }
  }

  private async loadStructures(windowBlocks: number): Promise<void> {
    for (const s of this.recipe.structures) {
      try {
        if (s.kind === 'shophouses') await this.loadShophouses(windowBlocks);
        else if (s.kind === 'towers') await this.loadTowers(windowBlocks);
        else if (s.kind === 'teaRows') await this.loadTeaRows(windowBlocks);
      } catch (e) {
        console.warn('[world] structures', s.kind, e);
      }
    }
  }

  private async loadShophouses(windowBlocks: number): Promise<void> {
    const walls = ['painted_plaster_wall', 'white_stucco_02', 'yellow_plaster_02', 'blue_plaster_weathered', 'red_plaster_weathered', 'red_brick_03'];
    const keep = this.o.preset.major === 'low' ? 3 : this.o.preset.major === 'medium' ? 4 : 6;
    const box = unitBoxGeometry(2);
    this.owned.push(box);
    const perBlock = 16; // buildings per block, both sides
    const mats = await Promise.all(walls.slice(0, keep).map((w) => this.boxMaterial(w, 1.15)));
    const bodies: string[] = [];
    mats.forEach((m, i) => {
      const key = this.o.addSpecies({ key: `proc:body:${i}`, lodUrls: [], variant: null, impostorRow: null, wind: 'none', shadow: 'layer2', radius: 0.87, height: 1, kind: 'proc', textureClass: 'prop' }, [[{ geometry: box, material: m }]], Math.ceil((perBlock * windowBlocks) / mats.length) + 8);
      if (key) bodies.push(key);
    });
    this.procKeys.set('bodies', bodies.join('|'));
    const [roof, awning] = await Promise.all([this.boxMaterial('clay_roof_tiles_02', 1.1), this.boxMaterial('corrugated_iron_02', 1.0)]);
    const roofKey = this.o.addSpecies({ key: 'proc:roof', lodUrls: [], variant: null, impostorRow: null, wind: 'none', shadow: 'none', radius: 0.87, height: 1, kind: 'proc', textureClass: 'prop' }, [[{ geometry: box, material: roof }]], perBlock * windowBlocks + 8);
    const awnKey = this.o.addSpecies({ key: 'proc:awning', lodUrls: [], variant: null, impostorRow: null, wind: 'none', shadow: 'none', radius: 0.87, height: 1, kind: 'proc', textureClass: 'prop' }, [[{ geometry: box, material: awning }]], perBlock * windowBlocks + 8);
    if (roofKey) this.procKeys.set('roof', roofKey);
    if (awnKey) this.procKeys.set('awning', awnKey);
    // Shop fronts from the species packer.
    for (const [name, slot] of [
      ['rollershutter_door', 'door'],
      ['rollershutter_window_01', 'window'],
    ] as const) {
      const ref = `zone:${name}`;
      await this.resolve(ref, { use: [ref], side: 0, x: [9, 9], every: 2, scale: [1.3, 1.3] }, perBlock * windowBlocks * 4);
      const c = this.cands.get(ref);
      if (c?.length) this.procKeys.set(slot, c[0].key);
    }
  }

  private async loadTowers(windowBlocks: number): Promise<void> {
    const box = unitBoxGeometry(1);
    this.owned.push(box);
    const m = await this.boxMaterial('concrete_tile_facade', 1.05);
    const key = this.o.addSpecies({ key: 'proc:tower', lodUrls: [], variant: null, impostorRow: null, wind: 'none', shadow: 'none', radius: 0.87, height: 1, kind: 'proc', textureClass: 'prop' }, [[{ geometry: box, material: m }]], 8 * windowBlocks + 8);
    if (key) this.procKeys.set('tower', key);
  }

  private async loadTeaRows(windowBlocks: number): Promise<void> {
    const set = await this.materialSet('LeafSet024').catch(() => null);
    const lods: PoolPart[][] = [];
    for (const [cards, seed] of [
      [this.o.preset.major === 'low' ? 60 : 150, 11],
      [50, 12],
    ] as const) {
      const g = teaRowGeometry({ cards, seed });
      const core = createMaterial(FOLIAGE_OPAQUE, { albedo: whiteTexture(), roughness: 0.7, wind: 'shrub', name: 'tea core' } satisfies FoliageParams) as THREE.MeshStandardMaterial;
      core.color.setRGB(0.05, 0.12, 0.03);
      const leaf = createMaterial(FOLIAGE_CUT, { albedo: set?.albedo ?? null, normal: set?.normal ?? null, roughness: 0.55, wind: 'shrub', translucency: 0.9, name: 'tea leaves' } satisfies FoliageParams);
      this.owned.push(core, leaf, g.core, g.cards);
      lods.push([
        { geometry: g.core, material: core },
        { geometry: g.cards, material: leaf },
      ]);
    }
    const rows = this.teaRowCount();
    const key = this.o.addSpecies({ key: 'proc:teaRow', lodUrls: [], variant: null, impostorRow: null, wind: 'shrub', shadow: 'none', radius: 3.2, height: 1.05, kind: 'proc-plant', lodDistances: { lod0: [0, 30], lod1: [30, 130] }, textureClass: 'foliage' }, lods, rows * 2 * 9 * windowBlocks + 8);
    if (key) this.procKeys.set('teaRow', key);
  }

  private teaRowCount(): number {
    return { low: 5, medium: 8, high: 12, ultra: 16 }[this.o.preset.major] ?? 8;
  }

  // ------------------------------------------------------------ blocks

  primeAround(z: number): void {
    const b = chunkIndexAt(z, BLOCK);
    for (let k = b - this.behind; k <= b + this.ahead; k++) this.place(k);
  }

  update(runnerZ: number): void {
    if (this.sea) this.sea.position.z = Math.round(runnerZ / 12) * 12 - 200;
    const b = chunkIndexAt(runnerZ, BLOCK);
    const [bMin, bMax] = windowRange(b, this.ahead, this.behind);
    for (const k of this.placed) {
      if (k < bMin || k > bMax) {
        this.o.pool.removeGroup(BLOCK_GROUP_BASE + k);
        this.placed.delete(k);
      }
    }
    for (let k = b; k <= bMax; k++) {
      if (!this.placed.has(k)) {
        this.place(k);
        return;
      }
    }
    for (let k = b - 1; k >= bMin; k--) {
      if (!this.placed.has(k)) {
        this.place(k);
        return;
      }
    }
  }

  private place(b: number): void {
    if (this.placed.has(b)) return;
    this.placed.add(b);
    const z0 = chunkStartZ(b, BLOCK);
    const lists = new Map<string, number[]>();
    const push = (key: string, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, tint: number, phase: number): void => {
      let l = lists.get(key);
      if (!l) lists.set(key, (l = []));
      l.push(x, y, z, yaw, sx, sy, sz, 1, 0.92, tint, phase, positionHash(x, z, 31));
    };
    this.recipe.rules.forEach((rule, ri) => {
      const r = blockRng(this.o.level, b, ri);
      const cands = rule.use.flatMap((ref) => this.cands.get(ref) ?? []);
      if (!cands.length) return;
      const sides: Array<-1 | 1> = rule.side === 0 ? [-1, 1] : [rule.side];
      if (rule.regular) {
        const n = Math.max(1, Math.round(BLOCK / rule.every));
        for (let i = 0; i < n; i++) {
          const side = rule.side === 0 ? (((b * n + i) & 1) === 0 ? -1 : 1) : rule.side;
          const c = cands[Math.floor(r() * cands.length)];
          const s = rule.scale[0] + r() * (rule.scale[1] - rule.scale[0]);
          const x = rule.x[0] === 0 && rule.x[1] === 0 ? 0 : side * rule.x[0];
          const z = z0 - (i + 0.5) * (BLOCK / n);
          push(c.key, x, 0, z, this.yaw(rule, side, r), s, s, s, r(), r());
        }
        return;
      }
      for (const side of sides) {
        const n = Math.round((BLOCK / rule.every) * (0.75 + r() * 0.5));
        for (let i = 0; i < n; i++) {
          const c = cands[Math.floor(r() * cands.length)];
          const s = rule.scale[0] + r() * (rule.scale[1] - rule.scale[0]);
          let ax = rule.x[0] + Math.pow(r(), rule.bias ?? 1) * (rule.x[1] - rule.x[0]);
          const h = c.height * s;
          // R7: keep the footprint of anything taller than 0.35 m outside the corridor (tree crowns
          // are high overhead, so only their trunk position counts).
          if (!c.tree && h > CORRIDOR.innerMaxHeight) ax = Math.max(ax, (h > CORRIDOR.edgeMaxHeight ? CORRIDOR.edgeHalf : CORRIDOR.innerHalf) + c.radius * s * 0.9);
          const z = z0 - r() * BLOCK;
          const y = rule.y ? rule.y[0] + r() * (rule.y[1] - rule.y[0]) : 0;
          push(c.key, side * ax, y, z, this.yaw(rule, side, r), s, s, s, r(), r());
        }
      }
    });
    for (const s of this.recipe.structures) {
      if (s.kind === 'shophouses') this.placeShophouses(b, z0, push);
      else if (s.kind === 'towers') this.placeTowers(b, z0, push);
      else if (s.kind === 'teaRows') this.placeTeaRows(b, z0, push);
    }
    // Records in the InstancePool REC layout.
    for (const [key, list] of lists) this.o.pool.addGroup(BLOCK_GROUP_BASE + b, key, new Float32Array(list));
  }

  private yaw(rule: DressRule, side: number, r: () => number): number {
    if (rule.facing === 'track') return side < 0 ? Math.PI / 2 : -Math.PI / 2;
    if (rule.facing === 'along') return (r() < 0.5 ? 0 : Math.PI) + (r() - 0.5) * 0.08;
    return r() * Math.PI * 2;
  }

  private placeShophouses(b: number, z0: number, push: (key: string, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, tint: number, phase: number) => void): void {
    const bodies = (this.procKeys.get('bodies') ?? '').split('|').filter(Boolean);
    if (!bodies.length) return;
    const roof = this.procKeys.get('roof');
    const awning = this.procKeys.get('awning');
    const door = this.procKeys.get('door');
    const win = this.procKeys.get('window');
    const FX = 9.6;
    const FLOOR = 4.2;
    for (const side of [-1, 1] as const) {
      const r = blockRng(this.o.level, b, 900 + side);
      let z = z0 - r() * 1.5;
      while (z > z0 - BLOCK + 3) {
        const w = 6 + r() * 4;
        const zc = z - w / 2;
        if (zc - w / 2 < z0 - BLOCK) break;
        const floors = 2 + Math.floor(r() * 2);
        const h = floors * FLOOR + 0.6;
        const d = 9 + r() * 3;
        const setback = r() * 0.8;
        const fx = FX + setback;
        const cx = side * (fx + d / 2);
        push(bodies[Math.floor(r() * bodies.length)], cx, 0, zc, 0, d, h, w, r(), 0);
        if (roof) push(roof, cx, h, zc, 0, d + 0.5, 0.55, w + 0.4, r(), 0);
        if (awning) push(awning, side * (fx - 0.75), 3.3, zc, 0, 1.5, 0.08, w - 0.5, r(), 0);
        const yaw = side < 0 ? Math.PI / 2 : -Math.PI / 2;
        if (door) {
          const nd = Math.max(1, Math.floor((w - 1) / 1.9));
          for (let i = 0; i < nd; i++) push(door, side * fx, 0, zc - w / 2 + (i + 0.5) * (w / nd), yaw, 1.3, 1.3, 1.3, r(), 0);
        }
        if (win) {
          for (let f = 1; f < floors; f++) {
            const nw = Math.max(1, Math.floor(w / 3.1));
            for (let i = 0; i < nw; i++) push(win, side * fx, f * FLOOR + 0.9, zc - w / 2 + (i + 0.5) * (w / nw), yaw, 1.25, 1.25, 1.25, r(), 0);
          }
        }
        z -= w + r() * 0.6;
      }
    }
  }

  private placeTowers(b: number, z0: number, push: (key: string, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, tint: number, phase: number) => void): void {
    const key = this.procKeys.get('tower');
    if (!key) return;
    for (const side of [-1, 1] as const) {
      const r = blockRng(this.o.level, b, 700 + side);
      const n = 2 + Math.floor(r() * 2);
      for (let i = 0; i < n; i++) {
        const w = 12 + r() * 10;
        push(key, side * (40 + r() * 70), 0, z0 - r() * BLOCK, (r() - 0.5) * 0.3, w, 28 + r() * 55, 12 + r() * 10, r(), 0);
      }
    }
  }

  private placeTeaRows(b: number, z0: number, push: (key: string, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, tint: number, phase: number) => void): void {
    const key = this.procKeys.get('teaRow');
    if (!key) return;
    const rows = this.teaRowCount();
    for (const side of [-1, 1] as const) {
      const r = blockRng(this.o.level, b, 500 + side);
      for (let n = 0; n < rows; n++) {
        const x = side * (6.2 + n * 1.75 + (r() - 0.5) * 0.2);
        // The legacy ground is flat: rows stand on it (terraced slopes come with the WP13 pack).
        const y = 0;
        for (let m = 0; m < 8; m++) {
          if (r() < 0.06) continue; // gaps (pluckers' paths)
          const z = z0 - (m + 0.5) * 6 + (r() - 0.5) * 0.4;
          const s = 0.9 + r() * 0.2;
          push(key, x, y, z, r() < 0.5 ? 0 : Math.PI, s, 0.85 + r() * 0.3, 1, r(), r());
        }
      }
    }
  }

  dispose(): void {
    this.sea?.removeFromParent();
    for (const b of this.placed) this.o.pool.removeGroup(BLOCK_GROUP_BASE + b);
    this.placed.clear();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    for (const s of this.sets) {
      s.albedo?.dispose();
      s.normal?.dispose();
      s.orm?.dispose();
    }
    this.sets.length = 0;
  }
}

export { BLOCK as DRESS_BLOCK };
