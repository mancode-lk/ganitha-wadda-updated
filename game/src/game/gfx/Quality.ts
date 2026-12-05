// Quality tiers as typed data: DESIGN §3.1 (feature table), §3.6 (budgets), §5.3 (shadows),
// §8.5 (mip skipping) and the Medium-Lite preset. Everything a system needs to scale itself with
// the tier is read from here; nothing else hard-codes tier differences.
//
// Tier ids: 'low' | 'lite' | 'medium' | 'high' | 'ultra'. 'lite' is Medium-Lite, a preset inside
// Medium that uses exactly the same shader programs (only counts, radii and the DRS start differ).

export type TierId = 'low' | 'lite' | 'medium' | 'high' | 'ultra';
export type MajorTier = 'low' | 'medium' | 'high' | 'ultra';
export type PipelineKind = 'direct' | 'composer';
/** Settings -> Graphics (§4.5). */
export type GraphicsPreference = 'auto' | 'battery' | 'balanced' | 'beautiful' | 'ultra';
/**
 * Runtime texture classes of the §8.5 table; loaders pick the mip skip per class and tier.
 * 'prop' and 'trim' are the same row (prop and structure trim atlases, bark); 'prop' is the name the
 * world-pack ZoneLoaders (world/pack/zone.ts) use.
 */
export type TextureClass =
  | 'terrain'
  | 'trim'
  | 'prop'
  | 'foliage'
  | 'impostor'
  | 'lightmap'
  | 'skyband'
  | 'skypano'
  | 'backdrop'
  | 'character'
  | 'gameplay'
  | 'vfx'
  | 'ui';

export const TIERS: readonly TierId[] = ['low', 'lite', 'medium', 'high', 'ultra'];
export const MAJOR_TIERS: readonly MajorTier[] = ['low', 'medium', 'high', 'ultra'];
export const TEXTURE_CLASSES: readonly TextureClass[] = [
  'terrain',
  'trim',
  'prop',
  'foliage',
  'impostor',
  'lightmap',
  'skyband',
  'skypano',
  'backdrop',
  'character',
  'gameplay',
  'vfx',
  'ui',
];

/** DRS steps scale the backing store linearly (area 1.0, 0.85, 0.72, 0.61), §3.1. */
export const DRS_STEPS: readonly number[] = [1, 0.92, 0.85, 0.78];

export interface ShadowConfig {
  /** none = blob and contact decals only; directional = DirectionalLight; csm = r187 SunLight. */
  kind: 'none' | 'directional' | 'csm';
  /** Shadow map size (per cascade for csm). */
  mapSize: number;
  cascades: 0 | 1 | 2;
  /** csm: shadow.camera.far (m). directional: frustum length (behind + ahead). */
  far: number;
  radius: number;
  bias: number;
  normalBias: number;
  /** Directional only: ortho frustum around the runner, texel-snapped (m). */
  frustum: { width: number; behind: number; ahead: number; height: number } | null;
  /** Caster layers; the main camera renders layer 0 only. */
  layers: readonly number[];
  /** §5.3 sunVis column: baked V only, min(baked, rt), or the distance shadowmask. */
  sunVis: 'baked' | 'min' | 'distance';
  /** D for the distance shadowmask (m); 0 when unused. */
  shadowmaskDistance: number;
}

export interface QualityPreset {
  tier: TierId;
  major: MajorTier;
  label: string;
  pipeline: PipelineKind;
  fps: 30 | 60;
  gpuBudgetMs: number;
  jsBudgetMs: number;
  /** Maximum pixel budget in megapixels; DRS scales it down by DRS_STEPS. */
  pixelBudgetMP: number;
  drsSteps: readonly number[];
  /** Index into drsSteps where a level starts (Medium-Lite starts at step 2 = index 1). */
  drsStartStep: number;
  antialias: { kind: 'msaa' | 'smaa'; samples: 0 | 4; smaaPreset: 'medium' | 'high' | null; alpha: 'coverage' | 'test' };
  grade: { where: 'material' | 'effect'; lutSize: 32; vignette: number; grain: number; dither: boolean };
  bloom: { kind: 'sprites' | 'mipmap'; levels: number; streak: boolean; sunGlare: boolean; glitterLobe: boolean };
  shadow: ShadowConfig;
  ao: 'baked' | 'ssao';
  fog: 'vertex' | 'pixel' | 'pixel-noise';
  mie: boolean;
  cloudShadows: boolean;
  canopyDapple: boolean;
  lightShafts: number;
  mistSheets: number;
  godRays: boolean;
  vegetationDensity: number;
  /** Tree LOD0 radius and the distance where impostors start (m). */
  lod: { treeLod0Radius: number; impostorFrom: number };
  grass: { blades: number; reach: number } | null;
  chunks: { ahead: number; behind: number };
  /** Runner LOD index (0 = full) in gameplay and in cinematics (§14.2). */
  runnerLod: { gameplay: 0 | 1 | 2 | 3; cinematic: 0 | 1 | 2 | 3 };
  runnerMaterials: 'standard' | 'physical' | 'physical-skinwrap';
  water: { waves: number; normalMaps: number; sceneProbe: boolean; glints: boolean; foam: boolean; caustics: boolean };
  particleCap: number;
  /** Mip levels skipped at transcode time per texture class (§8.5). */
  mipSkip: Readonly<Record<TextureClass, number>>;
  detailNormals: boolean;
  cinematic: { dof: boolean; godRays: boolean; anamorphicFlare: boolean; introShots: 1 | 3 };
  /** PMREM size for the world IBL (§5.4). */
  iblSize: 128 | 256;
  /** §3.6 consolidated per-frame budgets. */
  budgets: {
    draws: number;
    tris: number;
    particles: number;
    particleOverdraw: number;
    programs: number;
    textureMB: number;
    renderTargetMB: number;
    geometryMB: number;
    totalMB: number;
    jsHeapMB: number;
    loadColdS: number;
    loadWarmS: number;
  };
}

const SKIP_LOW: Record<TextureClass, number> = {
  terrain: 1, // 1k -> 512
  trim: 1,
  prop: 1,
  foliage: 2, // 2k -> 512
  impostor: 2, // 2048x1024 -> 512x256
  lightmap: 1,
  skyband: 1, // 4096x1280 -> 2048x640
  skypano: 1, // 3072x1024 -> 1536x512
  backdrop: 1, // 4096x512 -> 2048x256
  character: 1,
  gameplay: 1,
  vfx: 1,
  ui: 0,
};
const SKIP_MEDIUM: Record<TextureClass, number> = {
  terrain: 0,
  trim: 0,
  prop: 0,
  foliage: 1, // 2k -> 1k
  impostor: 1, // -> 1024x512
  lightmap: 0,
  skyband: 1,
  skypano: 1,
  backdrop: 1,
  character: 0,
  gameplay: 0,
  vfx: 0,
  ui: 0,
};
const SKIP_NONE: Record<TextureClass, number> = {
  terrain: 0,
  trim: 0,
  prop: 0,
  foliage: 0,
  impostor: 0,
  lightmap: 0,
  skyband: 0,
  skypano: 0,
  backdrop: 0,
  character: 0,
  gameplay: 0,
  vfx: 0,
  ui: 0,
};

const NO_SHADOW: ShadowConfig = {
  kind: 'none',
  mapSize: 0,
  cascades: 0,
  far: 0,
  radius: 0,
  bias: 0,
  normalBias: 0,
  frustum: null,
  layers: [],
  sunVis: 'baked',
  shadowmaskDistance: 0,
};

const MEDIUM_SHADOW: ShadowConfig = {
  kind: 'directional',
  mapSize: 1024,
  cascades: 1,
  far: 26,
  radius: 2.5,
  bias: -0.0005,
  normalBias: 0.02,
  // 14 x 26 m from 4 m behind to 22 m ahead of the runner; 5 m tall covers the runner's jump.
  frustum: { width: 14, behind: 4, ahead: 22, height: 5 },
  layers: [1],
  sunVis: 'min',
  shadowmaskDistance: 0,
};

const MEDIUM: QualityPreset = {
  tier: 'medium',
  major: 'medium',
  label: 'Medium',
  pipeline: 'direct',
  fps: 60,
  gpuBudgetMs: 11.5,
  jsBudgetMs: 6,
  pixelBudgetMP: 0.85,
  drsSteps: DRS_STEPS,
  drsStartStep: 0,
  antialias: { kind: 'msaa', samples: 4, smaaPreset: null, alpha: 'coverage' },
  grade: { where: 'material', lutSize: 32, vignette: 0.3, grain: 0, dither: true },
  bloom: { kind: 'sprites', levels: 0, streak: false, sunGlare: true, glitterLobe: true },
  shadow: MEDIUM_SHADOW,
  ao: 'baked',
  fog: 'pixel',
  mie: true,
  cloudShadows: true,
  canopyDapple: true,
  lightShafts: 6,
  mistSheets: 4,
  godRays: false,
  vegetationDensity: 0.7,
  lod: { treeLod0Radius: 30, impostorFrom: 60 },
  grass: { blades: 8000, reach: 16 },
  chunks: { ahead: 3, behind: 1 },
  runnerLod: { gameplay: 2, cinematic: 0 },
  runnerMaterials: 'physical',
  water: { waves: 2, normalMaps: 2, sceneProbe: true, glints: true, foam: true, caustics: false },
  particleCap: 1500,
  mipSkip: SKIP_MEDIUM,
  detailNormals: false,
  cinematic: { dof: false, godRays: false, anamorphicFlare: false, introShots: 1 },
  iblSize: 128,
  budgets: {
    draws: 107,
    tris: 400_000,
    particles: 1500,
    particleOverdraw: 0.3,
    programs: 26,
    textureMB: 95,
    renderTargetMB: 40,
    geometryMB: 35,
    totalMB: 170,
    jsHeapMB: 120,
    loadColdS: 4,
    loadWarmS: 2,
  },
};

const LOW: QualityPreset = {
  ...MEDIUM,
  tier: 'low',
  major: 'low',
  label: 'Low',
  fps: 30,
  gpuBudgetMs: 24,
  jsBudgetMs: 10,
  pixelBudgetMP: 0.42,
  bloom: { kind: 'sprites', levels: 0, streak: false, sunGlare: false, glitterLobe: false },
  shadow: NO_SHADOW,
  fog: 'vertex',
  mie: false,
  cloudShadows: false,
  canopyDapple: false,
  lightShafts: 2,
  mistSheets: 2,
  vegetationDensity: 0.4,
  lod: { treeLod0Radius: 15, impostorFrom: 40 },
  grass: null,
  runnerLod: { gameplay: 3, cinematic: 2 },
  runnerMaterials: 'standard',
  water: { waves: 1, normalMaps: 1, sceneProbe: false, glints: false, foam: false, caustics: false },
  particleCap: 300,
  mipSkip: SKIP_LOW,
  budgets: {
    draws: 66,
    tris: 200_000,
    particles: 300,
    particleOverdraw: 0.15,
    programs: 22,
    textureMB: 40,
    renderTargetMB: 20,
    geometryMB: 25,
    totalMB: 85,
    jsHeapMB: 120,
    loadColdS: 6,
    loadWarmS: 3,
  },
};

/** Medium-Lite: same programs as Medium; density 0.55, grass off, LOD radii x 0.8, 1,000 particles. */
const LITE: QualityPreset = {
  ...MEDIUM,
  tier: 'lite',
  label: 'Medium-Lite',
  drsStartStep: 1,
  vegetationDensity: 0.55,
  lod: { treeLod0Radius: MEDIUM.lod.treeLod0Radius * 0.8, impostorFrom: MEDIUM.lod.impostorFrom * 0.8 },
  grass: null,
  particleCap: 1000,
  budgets: { ...MEDIUM.budgets, tris: 300_000, particles: 1000 },
};

const HIGH: QualityPreset = {
  ...MEDIUM,
  tier: 'high',
  major: 'high',
  label: 'High',
  pipeline: 'composer',
  pixelBudgetMP: 1.3,
  antialias: { kind: 'smaa', samples: 0, smaaPreset: 'medium', alpha: 'test' },
  grade: { where: 'effect', lutSize: 32, vignette: 0.3, grain: 0, dither: true },
  bloom: { kind: 'mipmap', levels: 5, streak: false, sunGlare: true, glitterLobe: false },
  shadow: {
    kind: 'csm',
    mapSize: 1024,
    cascades: 2,
    far: 35,
    radius: 2.5,
    bias: -0.0005,
    normalBias: 0.02,
    frustum: null,
    layers: [1, 2],
    sunVis: 'distance',
    shadowmaskDistance: 35,
  },
  vegetationDensity: 1.0,
  lod: { treeLod0Radius: 40, impostorFrom: 75 },
  grass: { blades: 20_000, reach: 22 },
  chunks: { ahead: 4, behind: 1 },
  runnerLod: { gameplay: 1, cinematic: 0 },
  water: { waves: 3, normalMaps: 2, sceneProbe: true, glints: true, foam: true, caustics: false },
  particleCap: 3000,
  mipSkip: SKIP_NONE,
  detailNormals: true,
  cinematic: { dof: true, godRays: false, anamorphicFlare: false, introShots: 3 },
  iblSize: 256,
  budgets: {
    draws: 167,
    tris: 800_000,
    particles: 3000,
    particleOverdraw: 0.4,
    programs: 32,
    textureMB: 150,
    renderTargetMB: 70,
    geometryMB: 40,
    totalMB: 260,
    jsHeapMB: 120,
    loadColdS: 4,
    loadWarmS: 2,
  },
};

const ULTRA: QualityPreset = {
  ...HIGH,
  tier: 'ultra',
  major: 'ultra',
  label: 'Ultra',
  pixelBudgetMP: 2.0,
  antialias: { kind: 'smaa', samples: 0, smaaPreset: 'high', alpha: 'test' },
  grade: { where: 'effect', lutSize: 32, vignette: 0.3, grain: 0.035, dither: true },
  bloom: { kind: 'mipmap', levels: 6, streak: true, sunGlare: true, glitterLobe: false },
  shadow: { ...HIGH.shadow, mapSize: 2048, far: 60, shadowmaskDistance: 60 },
  ao: 'ssao',
  fog: 'pixel-noise',
  mistSheets: 6,
  godRays: true,
  vegetationDensity: 1.25,
  lod: { treeLod0Radius: 55, impostorFrom: 90 },
  grass: { blades: 36_000, reach: 30 },
  runnerMaterials: 'physical-skinwrap',
  water: { waves: 4, normalMaps: 2, sceneProbe: true, glints: true, foam: true, caustics: true },
  particleCap: 5000,
  cinematic: { dof: true, godRays: true, anamorphicFlare: true, introShots: 3 },
  budgets: {
    draws: 205,
    tris: 1_300_000,
    particles: 5000,
    particleOverdraw: 0.5,
    programs: 32,
    textureMB: 220,
    renderTargetMB: 120,
    geometryMB: 60,
    totalMB: 400,
    jsHeapMB: 120,
    loadColdS: 5,
    loadWarmS: 2.5,
  },
};

export const QUALITY_PRESETS: Readonly<Record<TierId, QualityPreset>> = {
  low: LOW,
  lite: LITE,
  medium: MEDIUM,
  high: HIGH,
  ultra: ULTRA,
};

export function presetFor(tier: TierId): QualityPreset {
  return QUALITY_PRESETS[tier];
}

export function isTierId(value: unknown): value is TierId {
  return typeof value === 'string' && (TIERS as readonly string[]).includes(value);
}

/** 0 (low) .. 4 (ultra). */
export function tierRank(tier: TierId): number {
  return TIERS.indexOf(tier);
}

export function majorOf(tier: TierId): MajorTier {
  return tier === 'lite' ? 'medium' : tier;
}

export function majorRank(major: MajorTier): number {
  return MAJOR_TIERS.indexOf(major);
}

/** The full-strength tier of a major tier (medium -> 'medium', never 'lite'). */
export function tierOfMajor(major: MajorTier): TierId {
  return major;
}

/** The lower of two tiers (a cap). */
export function capTier(tier: TierId, cap: TierId | null | undefined): TierId {
  if (!cap) return tier;
  return tierRank(cap) < tierRank(tier) ? cap : tier;
}

/** One tier down (ladder step 8, context loss, thermal at launch): ultra -> high -> medium -> low. */
export function lowerTier(tier: TierId): TierId {
  switch (tier) {
    case 'ultra':
      return 'high';
    case 'high':
      return 'medium';
    default:
      return 'low';
  }
}

export function pipelineFor(tier: TierId): PipelineKind {
  return QUALITY_PRESETS[tier].pipeline;
}

/** Settings -> Graphics (§4.5); null for 'auto' (use the detected tier). */
export function preferenceTier(pref: GraphicsPreference): TierId | null {
  switch (pref) {
    case 'battery':
      return 'low';
    case 'balanced':
      return 'medium';
    case 'beautiful':
      return 'high';
    case 'ultra':
      return 'ultra';
    default:
      return null;
  }
}

export interface TextureCaps {
  /** A compressed RGBA transcode target exists (ASTC, ETC2, BC7 or S3TC). Without one, Basis
   *  transcodes to RGBA32 (4 bytes per pixel), so the Low skip levels apply (§4.2). */
  compressed: boolean;
  maxTextureSize: number;
}

/** Shipped widths of the classes whose size can exceed MAX_TEXTURE_SIZE on weak GPUs. */
const SHIPPED_WIDTH: Partial<Record<TextureClass, number>> = { skyband: 4096, skypano: 3072, backdrop: 4096, impostor: 2048, foliage: 2048 };

/** Mip levels to skip for a texture class on this tier and device (§8.5 + §4.2 caps). */
export function mipSkipFor(preset: QualityPreset, cls: TextureClass, caps: TextureCaps): number {
  let skip = caps.compressed ? preset.mipSkip[cls] : Math.max(preset.mipSkip[cls], SKIP_LOW[cls]);
  const shipped = SHIPPED_WIDTH[cls];
  if (shipped && caps.maxTextureSize > 0) {
    while (shipped >> skip > caps.maxTextureSize) skip++;
  }
  return skip;
}

/**
 * Effective device pixel ratio (§3.1): min(devicePixelRatio, sqrt(pixelBudget / cssPixels)) x step.
 * The browser compositor upscales the canvas; the DOM HUD stays at native resolution.
 */
export function effectivePixelRatio(o: {
  devicePixelRatio: number;
  cssWidth: number;
  cssHeight: number;
  pixelBudgetMP: number;
  drsScale: number;
}): number {
  const css = Math.max(1, o.cssWidth * o.cssHeight);
  const budget = Math.sqrt((o.pixelBudgetMP * 1e6) / css);
  const dpr = Math.min(Math.max(0.25, o.devicePixelRatio || 1), budget) * o.drsScale;
  return Math.max(0.25, Math.round(dpr * 1000) / 1000);
}
