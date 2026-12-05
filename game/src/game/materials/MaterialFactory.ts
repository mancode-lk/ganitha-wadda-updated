// MaterialFactory (DESIGN §8.1): every material of the game comes from here.
//
// A family is a three base material (MeshStandardMaterial or ShaderMaterial) plus chunk patches
// applied in onBeforeCompile, with customProgramCacheKey = family + variant + sorted defines, so
// every instance of a family with the same configuration shares one program.
//
// SESSION DEFINES are fixed for a level and come from the tier preset (gfx/Quality):
//   PIPELINE_DIRECT | PIPELINE_COMPOSER     grade in material (Direct) or in the effect pass
//   SHADOWMASK_MIN | SHADOWMASK_DIST | none  §5.3 (Medium | High, Ultra | Low)
//   FOG_PER_VERTEX | FOG_PER_PIXEL (+ FOG_NOISE on Ultra)
//   COVERAGE_A2C | COVERAGE_TEST             alpha-to-coverage (MSAA tiers) or mip-scaled test
//   CLOUD_SHADOWS (Medium+), DETAIL_NORMALS and TERRAIN_LAYERS_3 (High+), SKY_DRIFT (Ultra)
// Lite uses exactly Medium's defines (only counts differ), so it compiles the same programs.
//
// PROGRAM CAP: <= 32 programs per world (target 28), checked with renderer.info.programs after
// warm-up. NO MATERIAL MAY BE CREATED DURING A RUN: Stage locks the factory once a level is warm;
// createMaterial() while locked still works but warns (dev) and counts (stats().createdWhileLocked).
// precompileFamilies(scene) adds one hidden mesh per family variant to a scene before warm-up, for
// systems that create their materials later (streaming, effects).
//
// API (others code against this):
//   configureMaterialSession(preset | {tier})   at start-up and in every prepareLevel, before warm-up
//   registerMaterialFamily(name, def)          families of WP05 register in families/index.ts; WP09
//                                              (gameplay) and WP10 (water_*) register their own
//   createMaterial(family, params)             a new material instance of a family
//   materialForTag(tag, params)                pack material tags (world/pack/types MaterialTag)
//   precompileFamilies(scene, families?)       -> { count, dispose() }
//   programKeyFor(family, variant, defines)    the cache key (tests)
import * as THREE from 'three';
import { presetFor, type MajorTier, type PipelineKind, type QualityPreset, type TierId } from '../gfx/Quality';
import { CHUNKS_VERSION, CURVE_CACHE_KEY } from './chunks';
import { MaterialUniforms } from './uniforms';

// ---------------------------------------------------------------- session

export type SessionDefine =
  | 'PIPELINE_DIRECT'
  | 'PIPELINE_COMPOSER'
  | 'SHADOWMASK_MIN'
  | 'SHADOWMASK_DIST'
  | 'FOG_PER_VERTEX'
  | 'FOG_PER_PIXEL'
  | 'FOG_NOISE'
  | 'COVERAGE_A2C'
  | 'COVERAGE_TEST'
  | 'CLOUD_SHADOWS'
  | 'DETAIL_NORMALS'
  | 'TERRAIN_LAYERS_3'
  | 'SKY_DRIFT';

export interface MaterialSession {
  tier: TierId;
  major: MajorTier;
  pipeline: PipelineKind;
  /** The session defines as three `material.defines` entries (value ''). */
  defines: Readonly<Record<string, string>>;
  /** Sorted define names joined: the session part of every cache key. */
  key: string;
  preset: QualityPreset;
}

/** The session defines of a tier preset (pure; tests call it for every tier). */
export function sessionDefinesFor(preset: QualityPreset): SessionDefine[] {
  const d: SessionDefine[] = [];
  d.push(preset.pipeline === 'direct' ? 'PIPELINE_DIRECT' : 'PIPELINE_COMPOSER');
  if (preset.shadow.sunVis === 'min') d.push('SHADOWMASK_MIN');
  else if (preset.shadow.sunVis === 'distance') d.push('SHADOWMASK_DIST');
  if (preset.fog === 'vertex') d.push('FOG_PER_VERTEX');
  else d.push('FOG_PER_PIXEL');
  if (preset.fog === 'pixel-noise') d.push('FOG_NOISE');
  d.push(preset.antialias.alpha === 'coverage' ? 'COVERAGE_A2C' : 'COVERAGE_TEST');
  if (preset.cloudShadows) d.push('CLOUD_SHADOWS');
  if (preset.detailNormals) d.push('DETAIL_NORMALS', 'TERRAIN_LAYERS_3');
  if (preset.major === 'ultra') d.push('SKY_DRIFT');
  return d.sort();
}

function makeSession(preset: QualityPreset): MaterialSession {
  const names = sessionDefinesFor(preset);
  const defines: Record<string, string> = {};
  for (const n of names) defines[n] = '';
  return { tier: preset.tier, major: preset.major, pipeline: preset.pipeline, defines, key: names.join(','), preset };
}

let session: MaterialSession = makeSession(presetFor('medium'));
const sessionListeners = new Set<(s: MaterialSession) => void>();

/**
 * Sets the session defines from the tier (DESIGN §8.1). Call at start-up and in every prepareLevel
 * before warm-up (Stage does both). Accepts a QualityPreset or anything with a tier id
 * (Stage.quality). When the defines change, every live factory material picks them up (needsUpdate),
 * which recompiles behind the loading card, never during a run.
 */
export function configureMaterialSession(q: QualityPreset | { tier: TierId }): MaterialSession {
  const preset = 'major' in q && 'mipSkip' in q ? (q as QualityPreset) : presetFor(q.tier);
  const next = makeSession(preset);
  const changed = next.key !== session.key;
  session = next;
  MaterialUniforms.uShadowmaskD.value = preset.shadow.shadowmaskDistance || 35;
  if (changed) {
    for (const ref of [...live]) {
      const m = ref.deref();
      if (!m) {
        live.delete(ref);
        continue;
      }
      applySessionDefines(m);
      m.needsUpdate = true;
    }
  }
  for (const fn of sessionListeners) fn(session);
  return session;
}

export function getMaterialSession(): MaterialSession {
  return session;
}

/** Listen for session changes (families that hold session-dependent state). */
export function onMaterialSession(fn: (s: MaterialSession) => void): () => void {
  sessionListeners.add(fn);
  return () => sessionListeners.delete(fn);
}

// ---------------------------------------------------------------- registry

/** What a family's create() gets besides its params. */
export interface FamilyContext {
  session: MaterialSession;
  /**
   * Family-owned defines are merged over the session defines; call it on the new material.
   * `programFamily` lets several families that build the same shader share one program key (the
   * Mist, Shaft, GlowSprite, Particle and Flare families are one 'Sprite' program).
   */
  finish<M extends THREE.Material>(material: M, variant: string, familyDefines?: Record<string, string>, programFamily?: string): M;
}

export interface PrecompileVariant {
  params: unknown;
  /** Mesh kind the material is drawn with in the game (program parameters depend on it). */
  object?: 'mesh' | 'instanced' | 'skinned';
  /** Geometry with the attributes the game's meshes have (default: a small box with uv, uv1). */
  geometry?: () => THREE.BufferGeometry;
}

export interface MaterialFamilyDef<P = Record<string, unknown>> {
  /** Pack material tags this family serves (materialForTag). */
  tags?: readonly string[];
  /** World-space geometry: must include the curve and fog chunks (tests check it). */
  worldSpace: boolean;
  /** Short description for docs and the lookdev page. */
  description?: string;
  create(params: P, ctx: FamilyContext): THREE.Material;
  /** Variants precompileFamilies() compiles (default: one with empty params). */
  precompile?(session: MaterialSession): PrecompileVariant[];
}

interface FamilyEntry {
  name: string;
  def: MaterialFamilyDef<unknown>;
}

const families = new Map<string, FamilyEntry>();
const tagToFamily = new Map<string, string>();

export function registerMaterialFamily<P>(name: string, def: MaterialFamilyDef<P>): void {
  families.set(name, { name, def: def as MaterialFamilyDef<unknown> });
  for (const t of def.tags ?? []) tagToFamily.set(t, name);
}

export function hasMaterialFamily(name: string): boolean {
  return families.has(name);
}

export function materialFamilies(): string[] {
  return [...families.keys()];
}

export function familyDef(name: string): MaterialFamilyDef<unknown> | undefined {
  return families.get(name)?.def;
}

/** The family serving a pack tag (water_* resolve to WP10's families once they register). */
export function familyForTag(tag: string): string | null {
  return tagToFamily.get(tag) ?? (families.has(tag) ? tag : null);
}

// ---------------------------------------------------------------- creation

const FACTORY = Symbol.for('ganitha.factory');

interface FactoryInfo {
  family: string;
  /** Family name used in the program key (shared shaders share it). */
  keyFamily: string;
  variant: string;
  familyDefines: Record<string, string>;
  baseDefines: Record<string, string>;
}

const live = new Set<WeakRef<THREE.Material>>();
let locked = false;
let lockReason = '';
const stats = { created: 0, createdWhileLocked: 0, byFamily: new Map<string, number>(), keys: new Set<string>() };

/** The cache key of a family variant under a define set (stable: sorted, no instance data). */
export function programKeyFor(family: string, variant: string, defines: Readonly<Record<string, string>>): string {
  const d = Object.keys(defines)
    .sort()
    .map((k) => (defines[k] ? `${k}=${defines[k]}` : k))
    .join(',');
  return `ganitha|${family}|${variant}|${CHUNKS_VERSION}|${CURVE_CACHE_KEY}|${d}`;
}

function infoOf(m: THREE.Material): FactoryInfo | undefined {
  return (m as unknown as Record<symbol, FactoryInfo>)[FACTORY];
}

function applySessionDefines(m: THREE.Material): void {
  const info = infoOf(m);
  if (!info) return;
  const defines = { ...info.baseDefines, ...session.defines, ...info.familyDefines };
  (m as THREE.Material & { defines?: Record<string, string> }).defines = defines;
  const key = programKeyFor(info.keyFamily, info.variant, defines);
  m.customProgramCacheKey = () => key;
  stats.keys.add(key);
}

function finish<M extends THREE.Material>(family: string, material: M, variant: string, familyDefines: Record<string, string> = {}, programFamily?: string): M {
  const base = { ...((material as M & { defines?: Record<string, string> }).defines ?? {}) };
  // Session flags never come from the base material.
  for (const k of Object.keys(base)) if (k in session.defines) delete base[k];
  (material as unknown as Record<symbol, FactoryInfo>)[FACTORY] = {
    family,
    keyFamily: programFamily ?? family,
    variant,
    familyDefines: { ...familyDefines },
    baseDefines: base,
  };
  applySessionDefines(material);
  if (!material.name) material.name = `${family}:${variant}`;
  if (typeof WeakRef !== 'undefined') live.add(new WeakRef(material));
  return material;
}

/** A new material of a family. Throws for unknown families. */
export function createMaterial<M extends THREE.Material = THREE.Material>(family: string, params: object = {}): M {
  const entry = families.get(family);
  if (!entry) throw new Error(`[materials] unknown material family '${family}'`);
  stats.created++;
  stats.byFamily.set(family, (stats.byFamily.get(family) ?? 0) + 1);
  if (locked) {
    stats.createdWhileLocked++;
    if (stats.createdWhileLocked <= 3) console.warn(`[materials] '${family}' material created during a run (${lockReason}); create it at load time`);
  }
  const ctx: FamilyContext = { session, finish: (m, variant, defs, programFamily) => finish(family, m, variant, defs, programFamily) };
  const material = entry.def.create(params, ctx) as M;
  if (!infoOf(material)) finish(family, material, 'default');
  return material;
}

/** A material for a pack material tag (world/pack/types MaterialTag). */
export function materialForTag<M extends THREE.Material = THREE.Material>(tag: string, params: object = {}): M {
  const family = familyForTag(tag);
  if (!family) throw new Error(`[materials] no family registered for tag '${tag}' (water_* tags belong to WP10, gameplay families to WP09)`);
  return createMaterial<M>(family, params);
}

/** The factory family and variant of a material, or null when it did not come from the factory. */
export function factoryInfo(m: THREE.Material): { family: string; variant: string; key: string } | null {
  const info = infoOf(m);
  if (!info) return null;
  const defines = (m as THREE.Material & { defines?: Record<string, string> }).defines ?? {};
  return { family: info.family, variant: info.variant, key: programKeyFor(info.keyFamily, info.variant, defines) };
}

/**
 * Stage locks the factory once a level is warm (no material may be created during a run) and
 * unlocks it when the level ends. Creation still works while locked but is counted and warned.
 */
export function lockMaterialCreation(on: boolean, reason = 'run'): void {
  locked = on;
  lockReason = reason;
}

export function isMaterialCreationLocked(): boolean {
  return locked;
}

export function factoryStats(): { created: number; createdWhileLocked: number; byFamily: Record<string, number>; programKeys: number; locked: boolean } {
  return {
    created: stats.created,
    createdWhileLocked: stats.createdWhileLocked,
    byFamily: Object.fromEntries(stats.byFamily),
    programKeys: stats.keys.size,
    locked,
  };
}

// ---------------------------------------------------------------- precompile

function defaultGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  g.setAttribute('uv1', g.getAttribute('uv').clone());
  return g;
}

export interface PrecompileHandle {
  /** Meshes added (one per family variant). */
  count: number;
  /** Their program cache keys. */
  keys: string[];
  /**
   * Removes the meshes but keeps their materials alive, so three keeps the compiled programs
   * cached for the materials the level creates later (a disposed material releases its program).
   */
  detach(): void;
  /** Removes the meshes and releases materials and geometry (level end). */
  dispose(): void;
}

/**
 * Adds one mesh per registered family variant (or the given families) to `scene`, far below the
 * world so the warm-up frame culls them, so host.warmUp() compiles every program the session can
 * need. Call before warmUp; detach() after it, dispose() when the level ends.
 */
export function precompileFamilies(scene: THREE.Object3D, only?: readonly string[]): PrecompileHandle {
  const group = new THREE.Group();
  group.name = 'precompileFamilies';
  group.position.set(0, -100000, 0);
  const owned: Array<{ dispose(): void }> = [];
  const keys: string[] = [];
  const wasLocked = locked;
  locked = false;
  for (const [name, entry] of families) {
    if (only && !only.includes(name)) continue;
    const variants = entry.def.precompile?.(session) ?? [{ params: {} }];
    for (const v of variants) {
      let material: THREE.Material;
      try {
        material = createMaterial(name, (v.params ?? {}) as object);
      } catch (e) {
        console.warn('[materials] precompile of', name, 'failed:', e);
        continue;
      }
      const geometry = (v.geometry ?? defaultGeometry)();
      let mesh: THREE.Mesh;
      if (v.object === 'instanced') {
        const im = new THREE.InstancedMesh(geometry, material, 1);
        im.setMatrixAt(0, new THREE.Matrix4());
        mesh = im;
      } else {
        mesh = new THREE.Mesh(geometry, material);
      }
      mesh.frustumCulled = true;
      group.add(mesh);
      owned.push(geometry, material);
      const info = factoryInfo(material);
      if (info) keys.push(info.key);
    }
  }
  locked = wasLocked;
  scene.add(group);
  return {
    count: group.children.length,
    keys,
    detach() {
      group.removeFromParent();
    },
    dispose() {
      group.removeFromParent();
      for (const o of owned) o.dispose();
      owned.length = 0;
    },
  };
}
