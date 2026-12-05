// CharacterPatch (DESIGN §14.2-14.3): the runner's lighting rig in the realistic worlds, uniforms
// only, no extra lights. Applied on top of character/materials.ts RunnerShading (which this module
// never edits): it chains each material's onBeforeCompile and customProgramCacheKey, so
// RunnerShading's skin/eye/rim/fill patches and motion.ts patchJiggle keep working.
//   Specular, clearcoat   the world PMREM at the sky's environment intensity (three, unchanged)
//   Diffuse ambient       SH9 x uSkyVis (replaces the PMREM diffuse)
//   Sun                   x uSunVis x the real-time shadow (the §5.3 shadowmask per tier),
//                         x cloud shadows and canopy dapple (Medium+, dapple only for 0.15 < sunVis < 0.85)
//   Local and bounce      uLocalLight (tunnels, dusk lamps) + uBounce (ground below)
//   Rim                   pow(1 - N.V, 3) x horizon sky colour x 0.45 (x 1.6 when backlit)
//   Cinematic fill        a camera-side directional term (0.4-0.5), intro, celebration and menus only
//   Grade                 the Direct in-material grade (the Composer grades in post)
//   Never                 fog, grain, chromatic effects
// Low tier (preset.runnerMaterials 'standard'): MeshPhysicalMaterial -> MeshStandardMaterial at load,
// clearcoat -> roughness - 0.05, sheen -> roughness + 0.08 (§14.2).
//
// WHERE THE CHARACTER OWNERS CALL IT (characters.ts, RunnerCharacter constructor, right after
// `this.shading = new RunnerShading(model)`):
//     this.lighting = applyCharacterPatch(model, { preset: getRenderHost()?.preset });
// and `this.lighting.dispose()` in RunnerCharacter.dispose(). RunScene (or WP08 Probes) then calls
// runner.lighting.setProbe(sunVis, skyVis, local, bounce) every frame, and CameraDirector calls
// setCinematicFill(0..1) / setBacklit(0..1) in the intro and celebration.
import * as THREE from 'three';
import type { QualityPreset } from '../gfx/Quality';
import { getGradeUniforms } from '../gfx/Pipeline';
import { SharedUniforms } from '../gfx/SharedUniforms';
import { CLOUD_PARS, DAPPLE_PARS, GRADE_FRAGMENT, GRADE_PARS, PROBE_PARS, RIM_PARS, SH9_PARS, SHADOWMASK_PARS, patchIndirect, patchShadowmask, uniformDecl } from './chunks';
import { getMaterialSession, onMaterialSession, type MaterialSession } from './MaterialFactory';
import { insertAfterInclude, replaceInclude } from './patch';
import { MaterialUniforms } from './uniforms';

export interface CharacterPatchUniforms {
  [key: string]: THREE.IUniform;
  uSunVis: THREE.IUniform<number>;
  uSkyVis: THREE.IUniform<number>;
  uLocalLight: THREE.IUniform<THREE.Color>;
  uBounce: THREE.IUniform<THREE.Color>;
  uRimStrength: THREE.IUniform<number>;
  uCineFill: THREE.IUniform<number>;
  uDappleAmount: THREE.IUniform<number>;
  uProbeSunVis: THREE.IUniform<number>;
}

export interface CharacterPatchHandle {
  readonly uniforms: CharacterPatchUniforms;
  /** Materials now on the model (converted ones included). */
  readonly materials: THREE.Material[];
  /** Probe strip values (§5.4): sun and sky visibility 0..1, local light and bounce (linear rgb or luminance). */
  setProbe(sunVis: number, skyVis: number, local?: THREE.Color | number | [number, number, number], bounce?: THREE.Color | number | [number, number, number]): void;
  /** Cinematic camera-side fill 0 (off) .. 1 (full, 0.5 strength): intro, celebration, menus. */
  setCinematicFill(v: number): void;
  /** Backlit rim boost 0..1 (rim x 1 .. x 1.6). */
  setBacklit(v: number): void;
  /** Canopy dapple amount 0..1 (Jungle, Tea Hills). */
  setDapple(amount: number): void;
  /**
   * Stops following session changes and releases the Standard materials made for Low (the original
   * ones stay with RunnerShading). Call it from RunnerCharacter.dispose().
   */
  dispose(): void;
}

const RIM_BASE = 0.45;
const FILL_MAX = 0.5;
const PATCHED = new WeakSet<THREE.Material>();
const KEY = 'gcp1';

const FRAGMENT_PARS =
  SHADOWMASK_PARS +
  SH9_PARS +
  PROBE_PARS +
  RIM_PARS +
  CLOUD_PARS +
  DAPPLE_PARS +
  GRADE_PARS +
  uniformDecl('float', 'uCineFill') +
  /* glsl */ `
vec3 gLmIrradiance = vec3( 0.0 );
float gIblDiffuse = 0.0;
float gSpecOcc = 1.0;
vec3 ganithaCharWorld() {
	return ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz + cameraPosition;
}
`;

const AFTER_MAP = /* glsl */ `
	gBakedV = uSunVis;
	{
		vec3 gW = ganithaCharWorld();
		gCloud = ganithaCloud( gW ) * ganithaDapple( gW );
	}
`;

const AFTER_NORMAL = /* glsl */ `
	{
		vec3 gNW = transformNormalByInverseViewMatrix( normal, viewMatrix );
		gLmIrradiance = ganithaSH9( gNW ) * uSkyVis + uLocalLight + uBounce * PI * saturate( 0.5 - 0.5 * gNW.y );
		gSpecOcc = mix( 0.35, 1.0, uSkyVis );
	}
`;

// The sky rim comes from the horizon, so faces turned to the ground (a chin's underside, a jaw seen
// from the low finish camera) take little of it, and it takes the surface's own hue: on skin it reads
// as warm light instead of the grey "beard" band the face panel review found on the result screen.
const RIM = /* glsl */ `
	{
		vec3 gRimNW = inverseTransformDirection( normal, viewMatrix );
		float gRimUp = smoothstep( -0.55, 0.25, gRimNW.y );
		vec3 gRimHue = diffuseColor.rgb / max( max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) ), 0.04 );
		totalEmissiveRadiance += ganithaRim( normal, normalize( vViewPosition ) ) * gRimUp * mix( vec3( 1.0 ), gRimHue, 0.7 );
	}
`;

const CINE_FILL = /* glsl */ `
	reflectedLight.directDiffuse += vec3( 1.0, 0.97, 0.92 ) * ( uCineFill * PI ) * saturate( dot( geometryNormal, vec3( 0.0, 0.0995, 0.995 ) ) ) * BRDF_Lambert( material.diffuseContribution );
`;

function patchFragment(fs: string): string {
  const where = 'CharacterPatch';
  fs = insertAfterInclude(fs, 'common', FRAGMENT_PARS, where);
  fs = insertAfterInclude(fs, 'map_fragment', AFTER_MAP, where);
  fs = insertAfterInclude(fs, 'normal_fragment_maps', AFTER_NORMAL, where);
  fs = insertAfterInclude(fs, 'emissivemap_fragment', RIM, where);
  fs = patchShadowmask(fs, where);
  fs = patchIndirect(fs, where);
  fs = insertAfterInclude(fs, 'lights_fragment_end', CINE_FILL, where);
  fs = insertAfterInclude(fs, 'colorspace_fragment', GRADE_FRAGMENT, where);
  return fs;
}

function sharedUniforms(): Record<string, THREE.IUniform> {
  const s = SharedUniforms;
  const m = MaterialUniforms;
  const g = getGradeUniforms();
  return {
    uSH9: m.uSH9,
    uEnvIntensity: m.uEnvIntensity,
    uShadowmaskD: m.uShadowmaskD,
    uHorizonColor: m.uHorizonColor,
    uNoiseTex: m.uNoiseTex,
    uDappleTex: m.uDappleTex,
    uCloudStrength: m.uCloudStrength,
    uCloudScale: m.uCloudScale,
    uCloudSpeed: m.uCloudSpeed,
    uWindDir: s.uWindDir,
    uTime: s.uTime,
    uResolution: s.uResolution,
    uSatPulse: s.uSatPulse,
    uLut: g.uLut,
    uLutSize: g.uLutSize,
    uVignette: g.uVignette,
    uVignetteOffset: g.uVignetteOffset,
    uDither: g.uDither,
  };
}

/** §14.2 Low: Physical -> Standard, keeping RunnerShading's hooks and uniforms. */
function toStandard(p: THREE.MeshPhysicalMaterial): THREE.MeshStandardMaterial {
  const s = new THREE.MeshStandardMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(s, p);
  s.defines = { STANDARD: '' };
  let r = p.roughness;
  if ((p.userData.runnerSurface?.clearcoat ?? p.clearcoat) > 0) r -= 0.05;
  if ((p.userData.runnerSurface?.sheen ?? p.sheen) > 0) r += 0.08;
  s.roughness = THREE.MathUtils.clamp(r, 0.04, 1);
  s.onBeforeCompile = p.onBeforeCompile;
  s.userData.runnerJiggle = p.userData.runnerJiggle;
  s.customProgramCacheKey = p.customProgramCacheKey;
  s.name = p.name;
  s.userData = p.userData;
  return s;
}

function setColor(target: THREE.Color, v: THREE.Color | number | [number, number, number] | undefined): void {
  if (v === undefined) return;
  if (typeof v === 'number') target.setScalar(v);
  else if (Array.isArray(v)) target.setRGB(v[0], v[1], v[2]);
  else target.copy(v);
}

/** The session defines the patch reads; the rest of the session is irrelevant to these programs. */
const SESSION_KEYS = ['PIPELINE_DIRECT', 'PIPELINE_COMPOSER', 'SHADOWMASK_MIN', 'SHADOWMASK_DIST', 'CLOUD_SHADOWS'] as const;

function sessionDefines(session: MaterialSession): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of SESSION_KEYS) {
    if (k in session.defines) out[k] = '';
  }
  return out;
}

/** Replaces the session part of a material's defines (other defines, e.g. STANDARD, stay). */
function setSessionDefines(m: THREE.Material, defines: Record<string, string>): void {
  const mm = m as THREE.Material & { defines?: Record<string, string> };
  const next: Record<string, string> = { ...(mm.defines ?? {}) };
  for (const k of SESSION_KEYS) delete next[k];
  mm.defines = Object.assign(next, defines);
}

/**
 * Applies the CharacterPatch to every MeshStandard/Physical material under `root` (a runner model
 * after RunnerShading tuned it). Idempotent per material.
 */
export function applyCharacterPatch(root: THREE.Object3D, opts: { preset?: QualityPreset | null } = {}): CharacterPatchHandle {
  const session = getMaterialSession();
  const preset = opts.preset ?? session.preset;
  const toStd = preset.runnerMaterials === 'standard';
  const uniforms: CharacterPatchUniforms = {
    uSunVis: { value: 1 },
    uSkyVis: { value: 1 },
    uLocalLight: { value: new THREE.Color(0, 0, 0) },
    uBounce: { value: new THREE.Color(0, 0, 0) },
    uRimStrength: { value: RIM_BASE },
    uCineFill: { value: 0 },
    uDappleAmount: { value: 0 },
    uProbeSunVis: { value: 1 },
  };
  const shared = sharedUniforms();
  const defines = sessionDefines(session);
  const converted: THREE.Material[] = [];
  const all = new Set<THREE.Material>();

  const patch = (m: THREE.Material): THREE.Material => {
    let mat = m;
    const std = mat as THREE.MeshStandardMaterial;
    if (!std.isMeshStandardMaterial) return mat;
    if (toStd && (mat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
      mat = toStandard(mat as THREE.MeshPhysicalMaterial);
      converted.push(mat);
    }
    if (PATCHED.has(mat)) return mat;
    PATCHED.add(mat);
    const prevCompile = mat.onBeforeCompile;
    const prevKey = mat.customProgramCacheKey;
    const owner = mat;
    mat.onBeforeCompile = (shader, renderer) => {
      prevCompile.call(owner, shader, renderer);
      Object.assign(shader.uniforms, shared, uniforms);
      shader.fragmentShader = patchFragment(shader.fragmentShader);
    };
    mat.customProgramCacheKey = () => `${prevKey.call(owner)}|${KEY}`;
    setSessionDefines(mat, defines);
    (mat as THREE.MeshStandardMaterial).fog = false;
    mat.needsUpdate = true;
    return mat;
  };

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => patch(m));
      for (const m of mesh.material) all.add(m);
    } else if (mesh.material) {
      mesh.material = patch(mesh.material);
      all.add(mesh.material);
    }
  });

  // A runner can outlive a session change (a menu runner kept into a level on another tier): follow
  // the pipeline and shadowmask defines until dispose(), recompiling only when they change (that
  // happens at a level load, behind the loading card). The Low Standard conversion stays as made.
  let defineKey = Object.keys(defines).sort().join(',');
  const offSession = onMaterialSession((s) => {
    const next = sessionDefines(s);
    const key = Object.keys(next).sort().join(',');
    if (key === defineKey) return;
    defineKey = key;
    for (const m of all) {
      if (!PATCHED.has(m)) continue;
      setSessionDefines(m, next);
      m.needsUpdate = true;
    }
  });

  return {
    uniforms,
    materials: [...all],
    setProbe(sunVis, skyVis, local, bounce) {
      uniforms.uSunVis.value = THREE.MathUtils.clamp(sunVis, 0, 1);
      uniforms.uProbeSunVis.value = uniforms.uSunVis.value;
      uniforms.uSkyVis.value = THREE.MathUtils.clamp(skyVis, 0, 1);
      setColor(uniforms.uLocalLight.value, local);
      setColor(uniforms.uBounce.value, bounce);
    },
    setCinematicFill(v) {
      uniforms.uCineFill.value = THREE.MathUtils.clamp(v, 0, 1) * FILL_MAX;
    },
    setBacklit(v) {
      uniforms.uRimStrength.value = RIM_BASE * (1 + 0.6 * THREE.MathUtils.clamp(v, 0, 1));
    },
    setDapple(amount) {
      uniforms.uDappleAmount.value = THREE.MathUtils.clamp(amount, 0, 1);
    },
    dispose() {
      offSession();
      for (const m of converted) m.dispose();
      converted.length = 0;
    },
  };
}

/** A fragment of every CharacterPatch program (tests and the lookdev page check for it). */
export const CHARACTER_PATCH_MARKER = 'ganithaCharWorld(';

/**
 * The grade chunk for built-in materials that do not come from the factory (gate frames, coins,
 * obstacles until WP09 moves them into factory families): on Direct tiers they are otherwise
 * ungraded next to a graded world. Chains onBeforeCompile and the cache key like the patch above.
 */
export function applyGradeToMaterial(m: THREE.Material): void {
  if (PATCHED.has(m)) return;
  PATCHED.add(m);
  const prevCompile = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey;
  const g = getGradeUniforms();
  m.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(m, shader, renderer);
    Object.assign(shader.uniforms, {
      uLut: g.uLut,
      uLutSize: g.uLutSize,
      uVignette: g.uVignette,
      uVignetteOffset: g.uVignetteOffset,
      uDither: g.uDither,
      uResolution: SharedUniforms.uResolution,
      uSatPulse: SharedUniforms.uSatPulse,
    });
    let fs = insertAfterInclude(shader.fragmentShader, 'common', GRADE_PARS, 'applyGrade');
    fs = replaceInclude(fs, 'colorspace_fragment', `#include <colorspace_fragment>\n${GRADE_FRAGMENT}`, 'applyGrade');
    shader.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => `${prevKey.call(m)}|ggrade1`;
  const d = (m as THREE.Material & { defines?: Record<string, string> }).defines ?? {};
  const s = getMaterialSession();
  (m as THREE.Material & { defines?: Record<string, string> }).defines = { ...d, ...(s.pipeline === 'direct' ? { PIPELINE_DIRECT: '' } : { PIPELINE_COMPOSER: '' }) };
  m.needsUpdate = true;
}
