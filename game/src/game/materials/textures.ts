// Texture inputs of the factory: material.json sets (public/common/materials, public/worlds/<zone>/
// materials), LUT strips (public/common/luts), HDR (ibl.hdr, fogsky.hdr) and the noise set
// (public/common/noise). KTX2 files load through gfx Loaders with the file's own per-tier skip from
// material.json / sky.json (WAVE1 gap G1), never the class table alone.
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { Loaders } from '../gfx/Loaders';
import type { MajorTier, TextureClass } from '../gfx/Quality';
import { decodePNG } from '../world/pack/png';

// ---------------------------------------------------------------- material.json

export interface MaterialMapJson {
  file: string;
  width: number;
  height: number;
  levels?: number;
  colorSpace?: string;
  skipLevels?: Partial<Record<MajorTier, number>>;
}

export interface MaterialJson {
  schema?: string;
  id: string;
  world?: string;
  class: string;
  family?: string;
  use?: string;
  priority?: number;
  trackLayer?: boolean;
  alphaMode?: string;
  tiling?: { metres?: [number, number] | null } | null;
  maps: Record<string, MaterialMapJson>;
  factors?: { normalStrength?: number; roughness?: number; metalness?: number; alphaCutoff?: number | null; heightRangeMetres?: number; aoInAlbedo?: number };
  stats?: { albedoMeanSrgb?: string; roughnessMean?: number };
}

export interface MaterialIndexJson {
  pack?: string;
  materials: Array<{ id: string; class?: string; family?: string; dir: string }>;
}

/** A loaded material set: the maps a family needs, already configured (wrap, anisotropy). */
export interface MaterialSet {
  json: MaterialJson;
  /** Folder URL (ends with '/'). */
  url: string;
  /** albedo_rough (A = roughness) or albedo_alpha (A = opacity). */
  albedo: THREE.Texture | null;
  /** normal.ktx2 (mode 0) or normal_height / normal_thickness (mode 1). */
  normal: THREE.Texture | null;
  normalMode: 0 | 1;
  orm: THREE.Texture | null;
  /** Mean albedo (linear) for placeholders and flat stand-ins. */
  meanColor: THREE.Color;
  tileMetres: [number, number];
  roughness: number;
  metalness: number;
  heightRange: number;
}

/** material.json class -> gfx texture class (ledger and fallback skip). */
export function textureClassOf(cls: string): TextureClass {
  if (cls === 'terrain') return 'terrain';
  if (cls === 'foliage') return 'foliage';
  return 'trim';
}

/** The per-tier skip a material.json map asks for (G1), clamped to what the file has. */
export function skipForMap(map: MaterialMapJson, major: MajorTier, fallback: number): number {
  const s = map.skipLevels?.[major];
  const want = typeof s === 'number' && Number.isFinite(s) ? Math.max(0, Math.round(s)) : fallback;
  const levels = map.levels ?? 1;
  return Math.min(want, Math.max(0, levels - 1));
}

export async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export interface LoadSetOptions {
  loaders: Loaders;
  major: MajorTier;
  /** Max anisotropy to request (clamped by the renderer). */
  anisotropy: number;
  /** Repeat wrapping (tiling sets) or clamp (atlases). */
  repeat?: boolean;
}

function configure(t: THREE.Texture, o: LoadSetOptions): void {
  // Before the first upload (the tiered loader drops mip data after it, so never re-upload).
  const wrap = o.repeat === false ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.wrapS = wrap;
  t.wrapT = wrap;
  t.anisotropy = Math.max(1, o.anisotropy);
}

/** Loads the maps of one material set (folder URL ending in '/'). Missing maps stay null. */
export async function loadMaterialSet(url: string, json: MaterialJson, o: LoadSetOptions): Promise<MaterialSet> {
  const cls = textureClassOf(json.class);
  const fallback = o.loaders.skipFor(cls);
  const load = async (key: string): Promise<THREE.Texture | null> => {
    const map = json.maps[key];
    if (!map) return null;
    try {
      const t = await o.loaders.loadKTX2(`${url}${map.file}`, cls, skipForMap(map, o.major, fallback));
      configure(t, { ...o, repeat: o.repeat ?? cls !== 'foliage' });
      t.name = `${json.id}/${map.file}`;
      return t;
    } catch (e) {
      console.warn('[materials] texture failed', `${url}${map.file}`, e);
      return null;
    }
  };
  const [albedo, normal, nh, nt, orm] = await Promise.all([
    load(json.maps.albedoRough ? 'albedoRough' : 'albedoAlpha'),
    load('normal'),
    load('normalHeight'),
    load('normalThickness'),
    load('orm'),
  ]);
  const mean = new THREE.Color(json.stats?.albedoMeanSrgb ?? '#777777');
  const tile = json.tiling?.metres ?? [2, 2];
  return {
    json,
    url,
    albedo,
    normal: normal ?? nh ?? nt,
    normalMode: normal ? 0 : 1,
    orm,
    meanColor: mean,
    tileMetres: [tile[0] || 2, tile[1] || 2],
    roughness: json.factors?.roughness ?? 1,
    metalness: json.factors?.metalness ?? 0,
    heightRange: json.factors?.heightRangeMetres ?? 0.05,
  };
}

// ---------------------------------------------------------------- LUT strips

/**
 * A 32^3 LUT from the PNG strip of public/common/luts (1024 x 32 RGBA: pixel (x, y) is input
 * r = (x mod 32)/31, g = y/31, b = floor(x/32)/31; row 0 is green 0) as the Data3DTexture three's
 * LUTImageLoader (flip false) makes: data[((b * 32 + g) * 32 + r) * 4]. NoColorSpace (sRGB codes).
 */
export function lutStripToData3D(rgba: Uint8Array, width: number, height: number): THREE.Data3DTexture {
  const size = height;
  if (width !== size * size) throw new Error(`LUT strip must be ${size * size} x ${size}, got ${width} x ${height}`);
  const data = new Uint8Array(size * size * size * 4);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const src = (g * width + b * size + r) * 4;
        const dst = ((b * size + g) * size + r) * 4;
        data[dst] = rgba[src];
        data[dst + 1] = rgba[src + 1];
        data[dst + 2] = rgba[src + 2];
        data[dst + 3] = 255;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export async function loadLutStrip(url: string): Promise<THREE.Data3DTexture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const img = decodePNG(await res.arrayBuffer());
  const tex = lutStripToData3D(img.data, img.width, img.height);
  tex.name = url.split('/').pop() ?? 'lut';
  return tex;
}

/** public/common/luts/<id>.png for a sky.json grade id. */
export function lutUrl(gradeId: string, base = './'): string {
  return `${base}common/luts/${gradeId || 'neutral'}.png`;
}

// ---------------------------------------------------------------- HDR

let hdrLoader: HDRLoader | null = null;

/** RGBE .hdr as a HalfFloat DataTexture (equirect, flipY, linear). */
export async function loadHdr(url: string): Promise<THREE.DataTexture> {
  hdrLoader ??= new HDRLoader().setDataType(THREE.HalfFloatType);
  const t = (await hdrLoader.loadAsync(url)) as THREE.DataTexture;
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.name = url.split('/').slice(-3).join('/');
  return t;
}

// ---------------------------------------------------------------- noise set

export interface NoiseSet {
  /** tile.png: R clouds, G gusts, B macro, A fine noise. */
  tile: THREE.DataTexture;
  /** detail_normal.png: RG tangent normal. */
  detailNormal: THREE.DataTexture;
  /** dapple.png: canopy leaf cookie. */
  dapple: THREE.DataTexture;
  /** shaft.png: light-shaft gradient x streaks. */
  shaft: THREE.DataTexture;
  /** flares.png: glare + ghost sprites (4 x 1 atlas). */
  flares: THREE.DataTexture;
}

/** Exact PNG pixels as a linear RGBA8 DataTexture (no canvas colour management). */
export async function loadDataPng(url: string, opts: { repeat?: boolean; mipmaps?: boolean; srgb?: boolean } = {}): Promise<THREE.DataTexture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const img = decodePNG(await res.arrayBuffer());
  const t = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  const wrap = opts.repeat === false ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.wrapS = t.wrapT = wrap;
  t.flipY = false;
  t.generateMipmaps = opts.mipmaps !== false;
  t.minFilter = t.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  t.name = url.split('/').pop() ?? 'png';
  return t;
}

let noisePromise: Promise<NoiseSet> | null = null;

/** public/common/noise (made by scripts/assets/noise.mjs); loaded once per session. */
export function loadNoiseSet(base = './'): Promise<NoiseSet> {
  noisePromise ??= (async () => {
    const dir = `${base}common/noise/`;
    const [tile, detailNormal, dapple, shaft, flares] = await Promise.all([
      loadDataPng(`${dir}tile.png`),
      loadDataPng(`${dir}detail_normal.png`),
      loadDataPng(`${dir}dapple.png`),
      loadDataPng(`${dir}shaft.png`, { repeat: false }),
      loadDataPng(`${dir}flares.png`, { repeat: false, srgb: true }),
    ]);
    return { tile, detailNormal, dapple, shaft, flares };
  })();
  noisePromise.catch(() => {
    noisePromise = null;
  });
  return noisePromise;
}
