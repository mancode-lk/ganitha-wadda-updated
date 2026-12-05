// Species for the instance pool (WP08): species GLBs (Jungle pack entries, the species packer's
// public/worlds/<zone>/species and public/common/species, the custom Jungle models) turned into
// InstancePool parts with factory materials.
//   - Geometry: the variant node's primitives with every node transform baked in (custom models carry
//     KHR_mesh_quantization dequantisation offsets on their nodes), converted to float attributes;
//     COLOR_0 is wind data (R flex, G phase, B flutter, A AO) and stays an attribute the foliage
//     family reads itself (vertexColors off).
//   - Materials: extras.ganitha (custom models: pack material ids) or the species packer's
//     extras.family: leaf-cutout -> FoliageMaterial (mip-aware alpha test / alpha-to-coverage, §8.3),
//     leaf / bark / opaque leaflets -> 'FoliageOpaqueMaterial' (the foliage shader without the
//     coverage test, so roughness-in-alpha bark maps and opaque leaflets keep early-Z, §11.2),
//     world / world-metal -> WorldMaterial (uv 'mesh', ORM for metal), glass and emissive -> flat
//     WorldMaterial. One material per source material name and species folder: LOD1 shares LOD0's.
//   - Shadow casters (species.shadow 'layer2', High/Ultra) get a DepthMaterial with wind and curve.
// Everything is created at load time (before the warm-up); nothing here runs during a run.
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { RenderHost } from '../gfx/RenderHost';
import type { TextureClass } from '../gfx/Quality';
import { createMaterial, familyDef, hasMaterialFamily, registerMaterialFamily, type MaterialFamilyDef } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import type { FoliageParams, WindClass } from '../materials/families/Foliage';
import type { WorldParams } from '../materials/families/World';
import { whiteTexture } from '../materials/uniforms';
import type { PoolPart } from './InstancePool';
import { resolvePackPath } from './pack/load';
import type { PackMaterial } from './pack/types';

/** The foliage shader without the coverage test (opaque bark and leaflets, §11.2). */
export const FOLIAGE_OPAQUE = 'FoliageOpaqueMaterial';
/** The cut-out foliage shader as the world runtime draws it. */
export const FOLIAGE_CUT = 'FoliageCutMaterial';

function wrapFoliage(name: string, opaque: boolean): void {
  if (hasMaterialFamily(name)) return;
  const base = familyDef(FAMILY.Foliage) as MaterialFamilyDef<FoliageParams> | undefined;
  if (!base) return;
  registerMaterialFamily<FoliageParams>(name, {
    tags: [],
    worldSpace: true,
    description: opaque ? 'FoliageMaterial without the alpha coverage test: opaque bark, trunks and leaflets' : 'FoliageMaterial for world instances',
    create(params, ctx) {
      const m = base.create(params, { ...ctx, finish: (material, variant, defs) => ctx.finish(material, variant, defs, FAMILY.Foliage) }) as THREE.MeshStandardMaterial;
      const prev = m.onBeforeCompile;
      m.onBeforeCompile = (shader, renderer) => {
        prev.call(m, shader, renderer);
        let fs = shader.fragmentShader;
        fs = 'uniform float uFoliageOpaque;\n' + fs;
        fs = fs.replace(/diffuseColor\.a = (ganithaCoverage\([^;]*\));/, 'diffuseColor.a = 1.0; if (uFoliageOpaque < 0.5) diffuseColor.a = $1;');
        shader.uniforms.uFoliageOpaque = { value: opaque ? 1 : 0 };
        shader.fragmentShader = fs;
      };
      return m;
    },
    precompile: () => [],
  });
}

function registerOpaqueFoliage(): void {
  wrapFoliage(FOLIAGE_OPAQUE, true);
  wrapFoliage(FOLIAGE_CUT, false);
}

export interface SpeciesDescriptor {
  /** Pool key (unique per world). */
  key: string;
  /** LOD GLB URLs, nearest first. */
  lodUrls: string[];
  /** Node name of the variant inside the GLBs (null: the whole scene). */
  variant: string | null;
  impostorRow: number | null;
  wind: WindClass;
  shadow: 'none' | 'layer2';
  radius: number;
  height: number;
  kind: string;
  lodDistances?: { lod0?: [number, number]; lod1?: [number, number] } | null;
  /** Custom models: extras.ganitha.material resolves here (paths against packBaseUrl). */
  packMaterials?: Record<string, PackMaterial>;
  packBaseUrl?: string;
  /** Texture class of the GLB's embedded maps. */
  textureClass: TextureClass;
  /** Light emissive parts (dusk skies); otherwise they glow only faintly. */
  emissiveOn?: boolean;
}

export interface LoadedSpecies {
  desc: SpeciesDescriptor;
  /** Parts per LOD (nearest first). */
  lods: PoolPart[][];
}

interface PartSource {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

const ATTRS = ['position', 'normal', 'uv', 'uv1', 'color'] as const;

/** A float copy of a (possibly quantised, interleaved) geometry with `matrix` baked in. */
export function bakedFloatGeometry(src: THREE.BufferGeometry, matrix: THREE.Matrix4, windColor: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of ATTRS) {
    const a = src.getAttribute(name) as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
    if (!a) continue;
    const size = name === 'color' ? 4 : a.itemSize;
    const out = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++) {
      out[i * size] = a.getX(i);
      if (size > 1) out[i * size + 1] = a.getY(i);
      if (size > 2) out[i * size + 2] = a.getZ(i);
      if (size > 3) out[i * size + 3] = a.itemSize > 3 ? a.getW(i) : 1;
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  if (src.index) {
    const idx = src.index;
    const arr = idx.count > 65535 ? new Uint32Array(idx.count) : new Uint16Array(idx.count);
    for (let i = 0; i < idx.count; i++) arr[i] = idx.getX(i);
    g.setIndex(new THREE.BufferAttribute(arr, 1));
  }
  g.applyMatrix4(matrix);
  if (windColor && !g.getAttribute('color')) {
    // No wind data: rigid (flex 0, flutter 0), AO 1.
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      c[i * 4 + 1] = 0.5;
      c[i * 4 + 3] = 1;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 4));
  }
  g.computeBoundingSphere();
  return g;
}

/** The primitives under a variant node (or the whole scene), transforms relative to the scene root. */
export function variantParts(gltf: GLTF, variant: string | null): PartSource[] {
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  let node: THREE.Object3D | undefined = root;
  if (variant) {
    node = undefined;
    // Prefer a non-mesh node of that name (multi-primitive meshes are a Group of Meshes).
    root.traverse((o) => {
      if (!node && o.name === variant) node = o;
    });
    node ??= root;
  }
  const out: PartSource[] = [];
  node.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    out.push({ geometry: bakedFloatGeometry(m.geometry, m.matrixWorld, false), material: mat });
  });
  return out;
}

type Kind = 'foliage' | 'foliageOpaque' | 'world' | 'glass' | 'emissive';

interface MaterialPick {
  kind: Kind;
  albedo: THREE.Texture | null;
  normal: THREE.Texture | null;
  normalMode: 0 | 1;
  orm: THREE.Texture | null;
}

export class SpeciesLibrary {
  private readonly gltfs = new Map<string, Promise<GLTF>>();
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly depth = new Map<string, THREE.Material>();
  /** Every object this library made (released by dispose). */
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly loadedTextures: THREE.Texture[] = [];
  private readonly sourceTextures = new Set<THREE.Texture>();
  private disposed = false;

  constructor(
    private readonly host: RenderHost,
    private readonly shadows: boolean,
  ) {
    registerOpaqueFoliage();
  }

  private anisotropy(): number {
    const major = this.host.preset.major;
    return Math.min(this.host.renderer.capabilities.getMaxAnisotropy(), major === 'low' ? 2 : major === 'medium' ? 4 : 8);
  }

  private gltf(url: string, cls: TextureClass): Promise<GLTF> {
    let p = this.gltfs.get(url);
    if (!p) {
      p = this.host.loaders.loadGLTF(url, cls).then((g) => {
        this.loadedGltfs.push(g);
        return g;
      });
      this.gltfs.set(url, p);
    }
    return p;
  }

  /** The source GLBs (their geometry was copied into baked float geometry; released at dispose). */
  private readonly loadedGltfs: GLTF[] = [];

  /** A pack-relative KTX2 (custom models' materials), repeat-wrapped with the tier anisotropy. */
  texture(url: string, cls: TextureClass): Promise<THREE.Texture | null> {
    let p = this.textures.get(url);
    if (!p) {
      p = this.host.loaders.loadKTX2(url, cls).then(
        (t) => {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = this.anisotropy();
          t.needsUpdate = true;
          this.loadedTextures.push(t);
          return t as THREE.Texture;
        },
        (e: unknown) => {
          console.warn('[world] texture failed', url, e);
          return null;
        },
      );
      this.textures.set(url, p);
    }
    return p;
  }

  async load(desc: SpeciesDescriptor): Promise<LoadedSpecies | null> {
    const gltfs = await Promise.all(desc.lodUrls.map((u) => this.gltf(u, desc.textureClass).catch((e) => (console.warn('[world] species GLB failed', u, e), null))));
    if (this.disposed) return null;
    const lods: PoolPart[][] = [];
    const folder = desc.lodUrls[0]?.replace(/[^/]*$/, '') ?? '';
    for (const g of gltfs) {
      if (!g) continue;
      const parts = variantParts(g, desc.variant);
      if (!parts.length) continue;
      g.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m) for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.emissiveMap]) if (t) this.sourceTextures.add(t);
      });
      const out: PoolPart[] = [];
      for (const p of parts) {
        // Tiny transparent lantern panes add a separate program and draw on budget phones.
        // The opaque frame and emissive bulb remain in the scene.
        if (this.host.preset.major === 'low' && p.material.userData?.family === 'glass') {
          p.geometry.dispose();
          continue;
        }
        const { material, depth, foliage } = await this.materialFor(p.material, desc, folder);
        const geometry = foliage ? bakedFloatGeometry(p.geometry, new THREE.Matrix4(), true) : p.geometry;
        if (geometry !== p.geometry) p.geometry.dispose();
        this.owned.push(geometry);
        out.push({ geometry, material, depthMaterial: depth, castShadow: !!depth });
      }
      lods.push(out);
    }
    if (!lods.length) return null;
    return { desc, lods };
  }

  private async pick(src: THREE.MeshStandardMaterial, desc: SpeciesDescriptor): Promise<MaterialPick> {
    const ud = (src.userData ?? {}) as { ganitha?: { tag?: string; material?: string; alpha?: string }; family?: string };
    const ex = ud.ganitha;
    const fam = ud.family;
    if (ex && desc.packMaterials) {
      const pm = ex.material ? desc.packMaterials[ex.material] : undefined;
      const R = (p: string): string => resolvePackPath(desc.packBaseUrl ?? './', p);
      const t = pm?.textures ?? {};
      const foliage = ex.tag === 'foliage';
      const cls: TextureClass = foliage ? 'foliage' : 'prop';
      const [albedo, normal, orm] = await Promise.all([
        t.albedo ? this.texture(R(t.albedo), cls) : Promise.resolve(null),
        t.nh ? this.texture(R(t.nh), cls) : t.normal ? this.texture(R(t.normal), cls) : Promise.resolve(null),
        t.orm ? this.texture(R(t.orm), cls) : Promise.resolve(null),
      ]);
      const kind: Kind = foliage ? (ex.alpha === 'mask' ? 'foliage' : 'foliageOpaque') : 'world';
      return { kind, albedo, normal, normalMode: t.nh ? 1 : 0, orm };
    }
    let kind: Kind;
    if (fam === 'leaf-cutout') kind = 'foliage';
    else if (fam === 'leaf' || fam === 'bark') kind = 'foliageOpaque';
    else if (fam === 'glass') kind = 'glass';
    else if (fam === 'emissive') kind = 'emissive';
    else if (fam === 'world' || fam === 'world-metal') kind = 'world';
    else kind = src.alphaTest > 0 || src.transparent ? 'foliage' : desc.wind !== 'none' ? 'foliageOpaque' : 'world';
    const orm = fam === 'world-metal' ? (src.roughnessMap ?? src.metalnessMap ?? null) : null;
    return { kind, albedo: src.map ?? null, normal: src.normalMap ?? null, normalMode: 0, orm };
  }

  private async materialFor(src: THREE.MeshStandardMaterial, desc: SpeciesDescriptor, folder: string): Promise<{ material: THREE.Material; depth: THREE.Material | null; foliage: boolean }> {
    const pick = await this.pick(src, desc);
    const foliage = pick.kind === 'foliage' || pick.kind === 'foliageOpaque';
    const key = `${folder}|${src.name}|${pick.kind}|${desc.wind}`;
    let material = this.materials.get(key);
    if (!material) {
      material = this.create(pick, src, desc);
      this.materials.set(key, material);
      this.owned.push(material);
    }
    let depth: THREE.Material | null = null;
    if (this.shadows && desc.shadow === 'layer2' && (pick.kind !== 'glass' && pick.kind !== 'emissive')) {
      const cut = pick.kind === 'foliage' ? pick.albedo : null;
      const dkey = `${desc.wind}|${cut?.uuid ?? 'solid'}`;
      depth = this.depth.get(dkey) ?? null;
      if (!depth) {
        depth = createMaterial(FAMILY.Depth, { wind: foliage ? desc.wind : 'none', alphaMap: cut });
        this.depth.set(dkey, depth);
        this.owned.push(depth);
      }
    }
    return { material, depth, foliage };
  }

  private create(pick: MaterialPick, src: THREE.MeshStandardMaterial, desc: SpeciesDescriptor): THREE.Material {
    const name = `${desc.key.split('/')[0]}:${src.name || pick.kind}`;
    switch (pick.kind) {
      case 'foliage':
      case 'foliageOpaque': {
        const m = createMaterial<THREE.MeshStandardMaterial>(pick.kind === 'foliage' ? FOLIAGE_CUT : FOLIAGE_OPAQUE, {
          albedo: pick.albedo ?? whiteTexture(),
          normal: pick.normal,
          roughness: src.roughness ?? 0.6,
          wind: desc.wind,
          doubleSided: src.side === THREE.DoubleSide || pick.kind === 'foliage',
          translucency: pick.kind === 'foliage' ? 0.8 : 0.35,
          name,
        } satisfies FoliageParams);
        // Without an albedo map the source colour tints the white placeholder.
        if (!pick.albedo && src.color) m.color.copy(src.color);
        return m;
      }
      case 'glass': {
        const m = createMaterial<THREE.MeshStandardMaterial>(FAMILY.World, { flat: true, color: src.color ?? 0xffffff, roughness: 0.08, metalness: 0, name } satisfies WorldParams);
        m.transparent = true;
        m.forceSinglePass = true;
        m.opacity = Math.min(0.6, src.opacity ?? 0.35);
        m.depthWrite = false;
        return m;
      }
      case 'emissive': {
        const lit = desc.emissiveOn === true;
        const c = src.emissive && src.emissive.getHex() !== 0 ? src.emissive : (src.color ?? new THREE.Color(1, 0.8, 0.5));
        return createMaterial(FAMILY.World, { flat: true, color: src.color ?? 0xffffff, emissive: c, emissiveIntensity: lit ? 2.5 : 0.15, roughness: 0.5, name } satisfies WorldParams);
      }
      default: {
        const flat = !pick.albedo;
        return createMaterial(FAMILY.World, {
          uv: 'mesh',
          flat,
          tile: 1,
          maps: flat ? undefined : { albedo: pick.albedo, normal: pick.normal, normalMode: pick.normalMode, orm: pick.orm },
          color: src.color ?? 0xffffff,
          roughness: src.roughness ?? 0.8,
          metalness: src.metalness ?? 0,
          side: src.side === THREE.DoubleSide ? THREE.DoubleSide : THREE.FrontSide,
          name,
        } satisfies WorldParams);
      }
    }
  }

  /** Releases every material, geometry and texture the library made or loaded. */
  dispose(): void {
    this.disposed = true;
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    for (const t of this.loadedTextures) t.dispose();
    for (const t of this.sourceTextures) t.dispose();
    this.sourceTextures.clear();
    for (const g of this.loadedGltfs) {
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry?.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat?.dispose();
      });
    }
    this.loadedGltfs.length = 0;
    this.loadedTextures.length = 0;
    this.materials.clear();
    this.depth.clear();
    this.gltfs.clear();
    this.textures.clear();
  }
}
