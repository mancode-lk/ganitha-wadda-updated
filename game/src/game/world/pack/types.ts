// World pack format: public/worlds/<pack>/world.json and the files it points to (DESIGN §5.2, §5.4,
// §9.3-9.5, §11.3, §11.5, §19). Written by scripts/assets/pack-world.mjs (WP04), checked by
// scripts/assets/validate-pack.mjs, read by the world runtime (WP08), water and life (WP10) and the
// gameplay skins (WP09). Bump PACK_VERSION on any breaking change and say so in the pack README.
//
// FRAMES
// - Chunk frame (everything shipped: GLB vertices, scatter positions, mover paths): metres, three.js
//   axes. The origin is on the track centre line at the chunk start; +x right, +y up, the run goes
//   towards -z, so a chunk spans z = 0 .. -length. Place chunk k of the loop with
//   group.position.z = -(start distance of k). Lanes are at x = -3, -1, 1, 3.
// - Distance d = -z along a chunk (0 .. length). JSON ranges along a chunk (overhead, water, emissive)
//   are given in d, never in z.
// - Layouts (art/layouts) use x, y and d too: a layout position [x, y, d] ships as (x, y, -d).
//
// FILES PER CHUNK (paths in world.json are relative to the folder that holds world.json)
// - chunks/<id>.glb: EXT_meshopt_compression + KHR_mesh_quantization, no textures. Scene:
//     <id> -> LOD0 -> terrain | track | structures (<= 3 merged meshes), LOD1 -> the same, WATER -> water
//   meshes (LOD0 only). Each primitive's material.userData.ganitha is a ChunkMaterialExtras. The
//   lightmap UV (UV2) is glTF TEXCOORD_1 = three attribute 'uv1'. Terrain COLOR_0 holds the layer
//   weights (TERRAIN_COLOR). Node userData.ganitha = { lod, group }.
// - chunks/<id>.scatter.bin: little-endian Float32, SCATTER.STRIDE floats per instance (SCATTER).
// - chunks/<id>.mask.png: MASK_GRID RGBA8 (R grass density, G flowers, B debris, A unused).
// - lm/<sky>/<id>.ktx2: lightmap atlas (LIGHTMAP_LAYOUT), lm/<sky>/<id>.probes.png: PROBE_GRID strip.
//   Neutral packs share lm/<sky>/_neutral.ktx2 (4x4 of one value since WP07; older packs 1x1) and
//   lm/<sky>/_neutral.probes.png (flat).
// - far/<id>.glb + far/<id>.scatter.bin: L3 strips (FAR_STRIP), backdrop/<sky>_<layer>.ktx2: L4 strips.
// - tex/<material>/*.ktx2: world materials the packer encoded itself (layouts with source 'maps').
// Never written by the packer: sky/ and lut/ (WP01), species/ and materials/ (species and texture
// packers). world.json only points at them.
//
// LIGHTMAP UNITS: E is three.js irradiance (diffuse = albedo / PI * E, what a lightMap feeds into
// RE_IndirectDiffuse) in calibrated sky units with the sky's environment.intensity applied. Baked maps
// hold the indirect part only (sky + every bounce, with AO); the sun is added in real time with
// sunVis = A. The neutral 1x1 map holds environment.intensity x sky.json irradiance.upDirect (it is
// NOT sky.json lightmapFallback, which omits environment.intensity) and A = 1.

/** Folder names under public/worlds/ of the five game worlds. */
export type ZoneId = 'jungle' | 'beach' | 'city' | 'tea-hills' | 'space';
/** Every pack folder under public/worlds/ (the testbed proves the tool chain). */
export type PackId = ZoneId | 'testbed';
export type SkySlot = 'main' | 'finale';

export const PACK_VERSION = 1;
export const SKY_SLOTS: readonly SkySlot[] = ['main', 'finale'];
export const ZONE_IDS: readonly ZoneId[] = ['jungle', 'beach', 'city', 'tea-hills', 'space'];

/** Chunk length in metres (DESIGN §9.3); the loop of a game world is 11 chunks = 528 m. */
export const CHUNK_LENGTH = 48;
/** Half width of a chunk's terrain (layers L0-L2). */
export const CHUNK_HALF_WIDTH = 60;
export const LOOP_CHUNKS = 11;

/** Clearance corridor (DESIGN §9.2, R7), unbent metres. Gameplay objects are exempt. */
export const CORRIDOR = {
  /** |x| <= innerHalf: nothing taller than innerMaxHeight. */
  innerHalf: 4.6,
  innerMaxHeight: 0.35,
  /** innerHalf < |x| <= edgeHalf: low edges only (rails, rope, walls). */
  edgeHalf: 5.2,
  edgeMaxHeight: 1.0,
  /** Anything above |x| <= edgeHalf must be at least this high, inside a declared overhead range. */
  overheadMin: 5.5,
} as const;

/** Per-chunk caps (DESIGN §9.3, §19.5). */
export const CHUNK_CAPS = { lod0Tris: 45000, lod1Tris: 15000, meshes: 3, scatter: 400 } as const;

/** Planar lightmap region: a top-down projection of xMin <= x <= xMax over the whole chunk. */
export interface PlanarRegion {
  xMin: number;
  xMax: number;
  u0: number;
  u1: number;
}

export interface LightmapLayout {
  width: number;
  height: number;
  planar: PlanarRegion;
  islands: { u0: number; u1: number };
  /** Texels per metre: planar ~22, far terrain bands ~4, structures and rocks ~16. */
  density: { planar: number; terrain: number; structures: number };
  marginPx: number;
}

/**
 * Lightmap atlas (DESIGN §5.2): 1024x1024 (set pieces may use 2048x1024, see PackChunk.atlas).
 * Left 640 px = the planar region, a top-down projection of |x| <= 14 m over the whole chunk; right
 * 384 px = UV2 islands. UVs use the glTF/three convention (v = 0 is the first image row, flipY
 * false). Planar lookup for a chunk-frame position: u = u0 + (x - xMin) / (xMax - xMin) * (u1 - u0),
 * v = d / length = -z / length. The terrain mesh's UV2 equals this mapping inside the band, so the
 * terrain may use either mode. Decode: E = 2 * c^2 * scale (c = texel RGB in 0..1, linear), sun
 * visibility V = A. E is the final irradiance in calibrated sky units with the sky's
 * environment.intensity already applied: do not multiply it by environmentIntensity again.
 */
export const LIGHTMAP_LAYOUT: LightmapLayout = {
  width: 1024,
  height: 1024,
  planar: { xMin: -14, xMax: 14, u0: 0, u1: 0.625 },
  islands: { u0: 0.625, u1: 1 },
  density: { planar: 22, terrain: 4, structures: 16 },
  marginPx: 4,
};

export interface ProbeGrid {
  width: number;
  height: number;
  x0: number;
  dx: number;
  d0: number;
  dd: number;
  y: number;
}

/**
 * Track probe strip (DESIGN §5.4): 9 x 96 RGBA8 PNG, read on the CPU. Column c samples
 * x = x0 + c * dx; row r samples d = d0 + r * dd (row 0 = chunk start, top of the image); all at
 * height y. R sun visibility (16 rays in the sun cone), G sky visibility (64 cosine rays), B local
 * light intensity (colour per chunk in PackChunk.localLight), A bounce luminance / bounceScale.
 */
export const PROBE_GRID: ProbeGrid = { width: 9, height: 96, x0: -8, dx: 2, d0: 0.25, dd: 0.5, y: 1.2 };

export interface MaskGrid {
  width: number;
  height: number;
  xMin: number;
  xMax: number;
}

/**
 * Chunk mask (DESIGN §9.3, §11.5): 64 x 128 RGBA8 PNG. Column c covers x in
 * [xMin + c * cell, xMin + (c + 1) * cell] (cell = (xMax - xMin) / 64 = 0.75 m), row r covers
 * d in [r * 0.375, (r + 1) * 0.375] (row 0 = chunk start). R grass density, G flowers, B debris.
 */
export const MASK_GRID: MaskGrid = { width: 64, height: 128, xMin: -24, xMax: 24 };

/**
 * Scatter records (chunks/<id>.scatter.bin, far/<id>.scatter.bin): Float32 little-endian, 12 per
 * instance. species indexes WorldPack.species. lodClass is the band: 1 = L1 (near, <= 12 m),
 * 2 = L2 (mid, 12-40 m), 3 = L3 (far strip). Position in the chunk (or strip) frame, the instance
 * origin is the base of the plant. yaw rotates about +y (three convention), scale is uniform, tint
 * and windPhase are 0..1 seeds. sunVis is for the 'main' sky, skyVis is sky independent, and the
 * slot the design calls 'reserved' carries the 'finale' sky's sun visibility (sunVisFinale).
 */
export const SCATTER = {
  STRIDE: 12,
  SPECIES: 0,
  LOD_CLASS: 1,
  X: 2,
  Y: 3,
  Z: 4,
  YAW: 5,
  SCALE: 6,
  TINT: 7,
  WIND_PHASE: 8,
  SUN_VIS: 9,
  SKY_VIS: 10,
  /** DESIGN 'reserved': the finale sky's sunVis. */
  SUN_VIS_FINALE: 11,
} as const;

/**
 * Terrain COLOR_0 channels (linear, 0..1); layers come from ChunkMaterialExtras.layers.
 * r = weight of layers[1] over the base layers[0]; g = weight of layers[2] over that result (the
 * third layer, High and up); b = wetness (darker, glossier); a = 1 (unused).
 */
export const TERRAIN_COLOR = { layer1: 'r', layer2: 'g', wetness: 'b', reserved: 'a' } as const;

/**
 * L3 far strips (DESIGN §9.4): 3 variants of 64 m, both sides from |x| = 40 to 160 m, in the chunk frame
 * (z = 0 .. -64). Any variant follows any other: heights at z = 0 and z = -64 are the shared profile.
 * One mesh (one draw): material tag 'terrain' with a single `material`, no lightmap, COLOR_0.a = vertex AO
 * (rgb unused, 0). Scatter records use lodClass 3 (impostor when the species has an impostor row, else
 * its last LOD).
 */
export const FAR_STRIP = { length: 64, xInner: 40, xOuter: 160, variants: 3 } as const;

/** L4 backdrop cylinders (DESIGN §9.4): layer 0 at 700 m, layer 1 at 900 m, following the camera. */
export const BACKDROP_RADII = [700, 900] as const;

// ---------------------------------------------------------------- material tags

/** Pack material tags (WP05 materialForTag); water_* are WP10's, gameplay families WP09's. */
export type MaterialTag =
  | 'terrain'
  | 'track'
  | 'structure'
  | 'foliage'
  | 'impostor'
  | 'grass'
  | 'decal'
  | 'backdrop'
  | 'sky'
  | 'emissiveWindow'
  | 'laneStrip'
  | 'glass'
  | 'mist'
  | 'shaft'
  | 'glowSprite'
  | 'particleBase'
  | 'water_river'
  | 'water_ocean'
  | 'waterfall'
  | 'puddle';

export type LightmapMode = 'planar' | 'uv2' | 'none';

/** material.userData.ganitha on every chunk and far-strip primitive. */
export interface ChunkMaterialExtras {
  tag: MaterialTag;
  /** WorldPack.materials key (absent on terrain: see layers). */
  material?: string;
  /** Terrain only: WorldPack.materials keys of layers 0..2 (see TERRAIN_COLOR). */
  layers?: string[];
  lightmap: LightmapMode;
  /** Dusk emissive group (PackChunk.emissive[].group). */
  emissiveGroup?: string;
  /** Water only: PackChunk.water index. */
  water?: number;
  /** Far strips: vertex AO in COLOR_0.a, no lightmap. */
  vertexAO?: boolean;
}

/** node.userData.ganitha on the LOD0 / LOD1 / WATER group nodes and their meshes. */
export interface ChunkNodeExtras {
  lod: 0 | 1;
  group: 'terrain' | 'track' | 'structures' | 'water' | 'lod';
}

// ---------------------------------------------------------------- world.json

export interface WorldPack {
  version: typeof PACK_VERSION;
  zone: PackId;
  /** Paths of sky/<slot>/sky.json written by WP01 (another world's for the testbed). */
  skies: Record<SkySlot, string>;
  /** LUT PNG strips (asset processing writes them to public/common/luts/); null = public/common/luts/neutral.png. */
  lut: Record<SkySlot, string | null>;
  /** Chunk ids in loop order (11 for a game world). */
  loop: string[];
  chunkLength: number;
  chunks: Record<string, PackChunk>;
  /** Surface definitions referenced by ChunkMaterialExtras.material / layers. */
  materials: Record<string, PackMaterial>;
  /** Scatter 'species' indexes this array. One entry per variant mesh. */
  species: PackSpecies[];
  /** The world's impostor atlas pair (DESIGN §11.3), null when the world has none yet. */
  impostors: PackImpostors | null;
  farStrips: PackFarStrip[];
  backdrop: Record<SkySlot, PackBackdrop> | null;
  landmarks: PackLandmark[];
  movers: PackMover[];
  /** Every water shape of every chunk, for WP10 (chunk meshes carry the same index). */
  water: PackWater[];
  /** World 'Life' block for WP10, passed through unchanged. */
  life: unknown;
  windStrength: number;
  grassPalette: GrassPalette;
  gateSkin: string;
  obstacleSkin: string;
  /** Default atlas layout; each chunk states its own in PackChunk.atlas. */
  lightmapLayout: LightmapLayout;
  probeGrid: ProbeGrid;
  maskGrid: MaskGrid;
  /** Per sky: lum(E) of an open, up-facing surface (uLmOpenSky, DESIGN §5.2). */
  lightmapOpenSky: Record<SkySlot, number>;
  /** Probe A channel scale: bounce radiance luminance (ground below) = A * probeBounceScale. */
  probeBounceScale: number;
  /** Probe B channel scale: local-light irradiance luminance = B * probeLocalScale (colour: PackChunk.localLight). */
  probeLocalScale: number;
  budgets: PackBudgets;
  /** Ledger ids (CC0 sources) used by this pack, plus 'custom'. */
  sources: string[];
  generator: { script: string; version: number; date: string; neutral: boolean };
}

export interface PackChunk {
  id: string;
  theme: string;
  setPiece: boolean;
  length: number;
  glb: string;
  scatter: string;
  scatterCount: number;
  mask: string;
  probes: Record<SkySlot, string>;
  lightmaps: Record<SkySlot, PackLightmap>;
  /** Atlas size and planar region the chunk's UV2 was laid out for (neutral 1x1 maps fit any). */
  atlas: { width: number; height: number; planar: PlanarRegion };
  /** Overhead geometry (tunnels, truss bridges, canopy) above |x| <= 5.2 m: beacons fade under it. */
  overhead: OverheadRange[];
  emissive: EmissiveGroup[];
  /** Indices into WorldPack.water. */
  water: number[];
  /** Colour of probe channel B for this chunk (linear RGB). */
  localLight: [number, number, number];
  tris: { lod0: number; lod1: number };
  /** Merged meshes per LOD (<= 3). */
  meshes: number;
  /**
   * Primitives (draw calls) per LOD. The DESIGN §3.6 target is one per merged mesh (3 per chunk), which
   * needs one material (a trim atlas) per mesh; validate-pack warns above `meshes`.
   */
  draws: { lod0: number; lod1: number };
  /** Vertical extent in the chunk frame (unbent), for culling. */
  bounds: { yMin: number; yMax: number; xMin: number; xMax: number };
}

export interface PackLightmap {
  url: string;
  width: number;
  height: number;
  /** uLmScale: E = 2 * c^2 * scale. */
  scale: number;
  /** true: neutral fallback (DESIGN §5.2): one value in a 4x4 map (1x1 in older packs), flat probes. */
  neutral: boolean;
  codec: 'uastc' | 'etc1s';
}

export interface OverheadRange {
  d0: number;
  d1: number;
  /** Lowest point of the overhead geometry above the track (>= CORRIDOR.overheadMin). */
  minHeight: number;
  kind: 'tunnel' | 'bridge' | 'arch' | 'canopy' | 'other';
  /** Exposure dip (DESIGN §7.6) under this range. */
  dipExposure: boolean;
}

export interface EmissiveGroup {
  group: string;
  color: [number, number, number];
  intensity: number;
  /** Sky slots where the group is lit (and baked into the lightmap). */
  skies: SkySlot[];
}

export interface PackMaterial {
  /** Linear albedo used when a texture is missing (and for the bake). */
  color: [number, number, number];
  roughness: number;
  metalness: number;
  /**
   * Metres per texture repeat. Terrain and track use world-space tiling (uv = position.xz / tile);
   * kit pieces carry authored UV0 (TEXCOORD_0, float) already in repeats.
   */
  tile: number;
  /**
   * KTX2 files, pack-relative; absent maps fall back to the factors. albedo: RGB sRGB base colour, A =
   * roughness (texture-packer albedo_rough) or opacity (albedo_alpha); normal: tangent normal (OpenGL);
   * nh: RG normal XY + B height; orm: AO, roughness, metalness.
   */
  textures: { albedo?: string; normal?: string; nh?: string; orm?: string };
  /** The texture packer's material.json (packing, factors, skip levels), pack-relative, or null. */
  set: string | null;
  emissive?: [number, number, number];
  emissiveIntensity?: number;
  opacity?: number;
  source: string[];
}

export type WindClass = 'none' | 'grass' | 'shrub' | 'tree' | 'palm';

export interface PackSpecies {
  /** Unique entry id: '<species>' or '<species>/<variant>'. */
  id: string;
  species: string;
  /** Node name of this variant inside the LOD GLBs (null: use the whole scene). */
  variant: string | null;
  lods: { url: string; tris: number }[];
  /** Row in the world impostor atlas, or null (no impostor). */
  impostorFrame: number | null;
  wind: WindClass;
  shadow: 'none' | 'layer2';
  /** Bounding radius and height at scale 1 (metres). */
  radius: number;
  height: number;
  /** true when the pack shipped a primitive stand-in because the real species was missing. */
  placeholder: boolean;
  /** The species packer's species.json (materials, textures, wind scales, LOD distances), pack-relative. */
  speciesJson: string | null;
  source: string;
}

export interface PackImpostors {
  albedo: string;
  normalDepth: string;
  /** The atlas description (impostors.json of the species packer), if any. */
  meta: string | null;
}

export interface PackFarStrip {
  id: string;
  glb: string;
  scatter: string;
  scatterCount: number;
  length: number;
  xInner: number;
  xOuter: number;
  tris: number;
}

/** One sky's L4 backdrop: a strip per cylinder, nearest first (drawn back to front: last layer first). */
export interface PackBackdrop {
  layers: PackBackdropLayer[];
}

/**
 * A 360 degree strip on a camera-centred cylinder (DESIGN §9.4, §19.3), rendered in Blender under the
 * sky's IBL and sun at 2x and box-downsampled. RGB = linear radiance in calibrated sky units, sRGB
 * transfer (KTX2 ETC1S, sRGB flag), with the aerial haze baked in; A = coverage (straight alpha, colour
 * dilated under transparent texels). Draw it like the sky (exposure and tone mapping apply, fog does
 * not, never bent). Row r (0 = top) is at elevation atan(tanMax - (r + 0.5) / height * (tanMax - tanMin))
 * (central cylindrical: rows linear in tan(elevation)); column c is at azimuth
 * azimuthStart + (c + 0.5) / width * 360 (degrees from the run direction -z, + to the right).
 */
export interface PackBackdropLayer {
  url: string;
  width: number;
  height: number;
  /** Elevation of the bottom and top edges (degrees); elMin <= -6 so no gap opens behind the crest. */
  elMin: number;
  elMax: number;
  azimuthStart: number;
  /** Cylinder radius of this layer (BACKDROP_RADII) and the camera height the strip was rendered from. */
  radius: number;
  cameraY: number;
  /** Haze is baked in: do not fog the strip again. */
  hazeBaked: true;
  projection: 'central-cylindrical';
}

export interface PackLandmark {
  id: string;
  /** Model URL (pack-relative) or null when only drawn in the backdrop strip. */
  url: string | null;
  /** Distance from the camera at the start of a level, metres; approach speed as a fraction. */
  distance: number;
  azimuth: number;
  height: number;
  approach: number;
}

export interface PackMover {
  chunk: string;
  asset: string;
  url: string | null;
  /** Chunk-frame polyline the asset follows. */
  path: [number, number, number][];
  period: number;
  phase: number;
}

export interface PackWater {
  chunk: string;
  tag: 'river' | 'waterfall' | 'puddle' | 'shore';
  /** Chunk-frame outline (x, y, z) of the surface, or the polyline of a waterfall lip. */
  outline: [number, number, number][];
  /** Flow direction (unit, chunk frame) for rivers and waterfalls. */
  flow: [number, number, number] | null;
  /** Surface height (y) for flat water. */
  level: number | null;
  params: Record<string, number | string | boolean>;
}

export interface GrassPalette {
  base: [number, number, number];
  tip: [number, number, number];
  dry: [number, number, number];
}

export interface PackBudgets {
  limitBytes: number;
  totalBytes: number;
  /** Bytes per DESIGN §3.8 line (only the files this pack folder holds). */
  items: Record<string, number>;
}

/** manifest.json next to world.json: every file of the pack folder and where it came from. */
export interface PackManifest {
  version: 1;
  zone: PackId;
  generated: string;
  files: { path: string; bytes: number; sources: string[] }[];
  /** path -> ledger ids or ['custom'] (what budget-check traces). */
  sources: Record<string, string[]>;
  totalBytes: number;
}
