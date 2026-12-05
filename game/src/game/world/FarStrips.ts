// L3 far strips (DESIGN §9.4; WP08): 3 variants of a 64 m far-terrain strip (|x| = 40..160 m, both
// sides), recycled in slots: 4 ahead (to 256 m) and 1 behind, 2 behind during the intro and the
// finish. Slot j spans world z = zStart(j) .. zStart(j) - 64 with zStart(j) = 100 - 64 j (the chunk
// sequence origin); its variant is a seeded pick (level, j), never the same as slot j - 1. One mesh
// per slot (one draw each), TerrainMaterial with the strip's single material and vertex AO, no
// lightmap. The strips' scatter (lodClass 3) goes to the instance pool, where it draws as impostors
// (or the species' last LOD).
import * as THREE from 'three';
import type { RenderHost } from '../gfx/RenderHost';
import { createMaterial } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import type { TerrainParams } from '../materials/families/Terrain';
import { SCATTER, type PackFarStrip, type WorldPack } from './pack/types';
import { decodeScatter } from './pack/decoders';
import { resolvePackPath } from './pack/load';
import { bakedFloatGeometry } from './SpeciesLibrary';
import { START_DISTANCE } from './ChunkStreamer';
import { positionHash, type InstancePool } from './InstancePool';
import { StaticMeshBatch } from './StaticMeshBatch';

/** Group keys of far-strip scatter in the instance pool (chunks use their sequence index). */
export const FAR_GROUP_BASE = 1_000_000;

export function farSlotAt(z: number, length: number): number {
  return Math.floor((START_DISTANCE - z) / length);
}

export function farSlotStart(j: number, length: number): number {
  return START_DISTANCE - j * length;
}

/**
 * Seeded variant of far slot j, never equal to its neighbours': even slots pick freely, odd slots pick
 * among the variants their two even neighbours do not use (always one left with 3 variants).
 */
export function farVariantFor(level: number, j: number, n: number): number {
  if (n <= 1) return 0;
  const pick = (jj: number): number => Math.floor(positionHash(jj * 64.5, level * 13.25, 7) * n) % n;
  if ((((j % 2) + 2) % 2) === 0) return pick(j);
  const a = pick(j - 1);
  const b = pick(j + 1);
  const free: number[] = [];
  for (let v = 0; v < n; v++) if (v !== a && v !== b) free.push(v);
  if (!free.length) return (a + 1) % n;
  return free[Math.floor(positionHash(j * 31.5, level * 7.75, 3) * free.length) % free.length];
}

interface Variant {
  def: PackFarStrip;
  geometry: THREE.BufferGeometry;
  scatter: Float32Array;
}

export class FarStrips {
  private readonly variants: Variant[] = [];
  private material: THREE.Material | null = null;
  private batch: StaticMeshBatch | null = null;
  private readonly meshes: THREE.Mesh[] = [];
  private readonly slots = new Map<number, THREE.Mesh>();
  private length = 64;
  private behind = 1;
  /** Slots ahead: 4 (to 256 m); Low uses 2 (its vertex fog closes in sooner, and draws are scarce). */
  readonly ahead: number;

  constructor(
    private readonly o: {
      host: RenderHost;
      scene: THREE.Scene;
      pack: WorldPack;
      baseUrl: string;
      pool: InstancePool;
      level: number;
      ahead?: number;
      speciesKey(index: number): string | null;
      texture(url: string, cls: 'terrain'): Promise<THREE.Texture | null>;
    },
  ) {
    this.ahead = o.ahead ?? 4;
  }

  async load(): Promise<void> {
    const { pack } = this.o;
    if (!pack.farStrips?.length) return;
    const R = (p: string): string => resolvePackPath(this.o.baseUrl, p);
    let layerId: string | null = null;
    const loaded = await Promise.all(
      pack.farStrips.map(async (def) => {
        try {
          const [gltf, bin] = await Promise.all([
            this.o.host.loaders.loadGLTF(R(def.glb), 'terrain'),
            fetch(R(def.scatter)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
          ]);
          gltf.scene.updateMatrixWorld(true);
          const geos: THREE.BufferGeometry[] = [];
          gltf.scene.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh) return;
            const ex = (mesh.material as THREE.Material).userData?.ganitha as { material?: string } | undefined;
            layerId ??= ex?.material ?? null;
            geos.push(bakedFloatGeometry(mesh.geometry, mesh.matrixWorld, false));
            mesh.geometry.dispose();
            (mesh.material as THREE.Material).dispose();
          });
          if (!geos.length) return null;
          const geometry = geos[0];
          for (const g of geos.slice(1)) g.dispose();
          return { def, geometry, scatter: bin ? decodeScatter(bin).data : new Float32Array(0) } as Variant;
        } catch (e) {
          console.warn('[world] far strip', def.id, e);
          return null;
        }
      }),
    );
    for (const v of loaded) if (v) this.variants.push(v);
    if (!this.variants.length) return;
    this.length = this.variants[0].def.length || 64;
    const m = layerId ? pack.materials[layerId] : undefined;
    const t = m?.textures ?? {};
    const [albedo, nh] = await Promise.all([
      t.albedo ? this.o.texture(R(t.albedo), 'terrain') : Promise.resolve(null),
      t.nh ? this.o.texture(R(t.nh), 'terrain') : t.normal ? this.o.texture(R(t.normal), 'terrain') : Promise.resolve(null),
    ]);
    const layer = { albedo, nh, tile: m?.tile ?? 6, color: m ? new THREE.Color(...m.color) : 0x3a4a2a };
    this.material = createMaterial(FAMILY.Terrain, { layers: [layer, layer, layer], procedural: 0, macro: 0.7, name: 'far strips' } satisfies TerrainParams);
    this.batch=new StaticMeshBatch(this.o.scene,this.material,'far terrain batch',2,['position','normal','uv','uv1','color']);
    for (let i = 0; i < this.ahead + 3; i++) {
      const mesh = new THREE.Mesh(this.variants[0].geometry, this.material);
      // three culls the strips by their bounding spheres (the slot behind the camera is not drawn);
      // the curve only lowers them, which the generous spheres cover.
      mesh.frustumCulled = true;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      mesh.name = `farStrip#${i}`;
      mesh.renderOrder = 2;
      this.o.scene.add(mesh);
      this.meshes.push(mesh);
      this.batch.add(mesh);
    }
  }

  setKeepBehind(n: number): void {
    this.behind = Math.max(1, Math.min(2, n | 0));
  }

  update(runnerZ: number, camera?: THREE.Camera): void {
    if (!this.variants.length) return;
    const jr = farSlotAt(runnerZ, this.length);
    const jMin = jr - this.behind;
    const jMax = jr + this.ahead;
    for (const [j, mesh] of this.slots) {
      if (j >= jMin && j <= jMax) continue;
      mesh.visible = false;
      this.slots.delete(j);
      this.o.pool.removeGroup(FAR_GROUP_BASE + j);
    }
    for (let j = jMin; j <= jMax; j++) {
      if (this.slots.has(j)) continue;
      const mesh = this.meshes.find((m) => !m.visible);
      if (!mesh) break;
      const v = this.variants[farVariantFor(this.o.level, j, this.variants.length)];
      const z0 = farSlotStart(j, this.length);
      mesh.geometry = v.geometry;
      mesh.position.set(0, 0, z0);
      mesh.updateMatrix();
      mesh.updateMatrixWorld(true);
      mesh.visible = true;
      this.slots.set(j, mesh);
      this.addScatter(j, v, z0);
    }
    this.batch?.sync(camera);
  }

  private addScatter(j: number, v: Variant, z0: number): void {
    const src = v.scatter;
    const S = SCATTER.STRIDE;
    const by = new Map<string, number[]>();
    for (let o = 0; o < src.length; o += S) {
      const si = src[o + SCATTER.SPECIES];
      const key = this.o.speciesKey(si);
      if (!key) continue;
      const s = src[o + SCATTER.SCALE];
      let list = by.get(key);
      if (!list) by.set(key, (list = []));
      const x = src[o + SCATTER.X];
      list.push(x, src[o + SCATTER.Y], z0 + src[o + SCATTER.Z], src[o + SCATTER.YAW], s, s, s, src[o + SCATTER.SUN_VIS], src[o + SCATTER.SKY_VIS], src[o + SCATTER.TINT], src[o + SCATTER.WIND_PHASE], positionHash(x, src[o + SCATTER.Z], si + 101));
    }
    for (const [key, list] of by) this.o.pool.addGroup(FAR_GROUP_BASE + j, key, new Float32Array(list));
  }

  /** All slot meshes visible for the warm-up. */
  showAllForWarmUp(): () => void {
    const prev = this.meshes.map((m) => m.visible);
    for (const m of this.meshes) m.visible = true;
    this.batch?.sync();
    return () => {this.meshes.forEach((m, i) => (m.visible = prev[i]));this.batch?.sync();};
  }

  dispose(): void {
    this.batch?.dispose();
    for (const m of this.meshes) m.removeFromParent();
    for (const v of this.variants) v.geometry.dispose();
    this.material?.dispose();
    this.slots.clear();
  }
}
