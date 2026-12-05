// The common patcher of every MeshStandardMaterial-based family (World, Terrain, Foliage, Decal,
// EmissiveWindow, LaneStrip, Glass) and of CharacterPatch. It keeps three's PBR lighting (sun,
// shadows, PMREM specular) and adds, per the family's options:
//   vertex    curve (§9.6) with the unbent world position vGWorld and world normal vGWorldN,
//             per-vertex fog on Low, UV2 for lightmaps
//   fragment  shadowmask (§5.3), lightmap / SH9 indirect (§5.2), specular AA (§8.3), cloud
//             shadows (§7.4), height fog (§7.1) before tone mapping, the Direct grade after the
//             colour-space conversion (§8.1)
// plus the family's own replacements of map/roughness/metalness/normal/emissive fragments.
import type * as THREE from 'three';
import { getGradeUniforms } from '../../gfx/Pipeline';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import {
  CLOUD_PARS,
  CURVE_FRAGMENT_PARS,
  CURVE_GLSL,
  CURVE_WORLD_VARYING_VERTEX,
  FOG_PARS,
  FOG_VARYING,
  FOG_VERTEX,
  GRADE_FRAGMENT,
  GRADE_PARS,
  LIGHTMAP_FRAGMENT_PARS,
  LIGHTMAP_VERTEX,
  LIGHTMAP_VERTEX_PARS,
  SHADOWMASK_PARS,
  SPECAA_PARS,
  fogFragment,
  fogFragmentAdditive,
  patchIndirect,
  patchShadowmask,
  patchSpecAA,
  varyingDecl,
} from '../chunks';
import { MaterialUniforms } from '../uniforms';
import { inlineChunk, insertAfterInclude, insertBeforeInclude, replaceInclude, replaceOnce } from '../patch';

export type Uniforms = Record<string, THREE.IUniform>;

export interface StandardPatchOptions {
  /** Family name (patch error messages). */
  where: string;
  /** World-space geometry: the curve and the world varyings (false for camera-space or UI). */
  curve: boolean;
  /** 'world' binds the shared fog scale/clamp (1/1); 'gameplay' needs uFogScale/uFogClamp in uniforms. */
  fog: 'world' | 'gameplay' | 'additive' | null;
  /** The lightmap chunk (World, Terrain). */
  lightmap: boolean;
  shadowmask: boolean;
  /** Specular AA: an expression of the normal-map UV in texels (roughness widening), null = geometric only, false = off. */
  specAA: string | null | false;
  grade: boolean;
  /** Cloud shadows multiply sunVis (Medium and up through CLOUD_SHADOWS). */
  cloud: boolean;
  /** The material's own uniforms (textures, factors). */
  uniforms: Uniforms;
  vertexPars?: string;
  /** After #include <begin_vertex> (object-space `transformed`, `objectNormal` exist). */
  vertexBegin?: string;
  /** At the end of main (after fog_vertex). */
  vertexEnd?: string;
  fragmentPars?: string;
  /** Replaces #include <map_fragment>; runs before the lights (set diffuseColor, gBakedV, gLm*). */
  mapFragment?: string;
  roughnessFragment?: string;
  metalnessFragment?: string;
  /** Replaces #include <normal_fragment_maps> (write the view-space `normal`). */
  normalFragment?: string;
  /** After #include <emissivemap_fragment> (add to totalEmissiveRadiance). */
  emissiveFragment?: string;
  /** After the inlined lights_physical_fragment (PhysicalMaterial `material` exists). */
  afterMaterial?: string;
  /** Before #include <aomap_fragment> (reflectedLight complete). */
  afterLights?: string;
  /** Before the fog (gl_FragColor = vec4( outgoingLight, alpha )). */
  beforeFog?: string;
  /** Replaces lights_physical_pars_fragment text: [find, replace] pairs (wrap lighting for foliage). */
  lightsParsEdits?: Array<[string, string]>;
}

/** The shared uniform objects every patched program may read. */
export function sharedFactoryUniforms(fog: StandardPatchOptions['fog']): Uniforms {
  const s = SharedUniforms;
  const m = MaterialUniforms;
  const g = getGradeUniforms();
  const u: Uniforms = {
    uTime: s.uTime,
    uResolution: s.uResolution,
    uSatPulse: s.uSatPulse,
    uWindDir: s.uWindDir,
    uWindStrength: s.uWindStrength,
    uSunDir: s.uSunDir,
    uSunColor: s.uSunColor,
    uFogDensity: s.uFogDensity,
    uFogFalloff: s.uFogFalloff,
    uFogBaseY: s.uFogBaseY,
    uFogStart: s.uFogStart,
    uFogSky: s.uFogSky as THREE.IUniform,
    uFogExposure: s.uFogExposure,
    uMieStrength: s.uMieStrength,
    uMiePow: s.uMiePow,
    uCurveK: s.uCurveK,
    uCurveOriginZ: s.uCurveOriginZ,
    uSH9: m.uSH9,
    uEnvIntensity: m.uEnvIntensity,
    uShadowmaskD: m.uShadowmaskD,
    uNoiseTex: m.uNoiseTex,
    uDetailNormal: m.uDetailNormal,
    uDappleTex: m.uDappleTex,
    uCloudStrength: m.uCloudStrength,
    uCloudScale: m.uCloudScale,
    uCloudSpeed: m.uCloudSpeed,
    uHorizonColor: m.uHorizonColor,
    uLmOpenSky: m.uLmOpenSky,
    uDusk: m.uDusk,
    uSunIrradiance: m.uSunIrradiance,
    uLut: g.uLut,
    uLutSize: g.uLutSize,
    uVignette: g.uVignette,
    uVignetteOffset: g.uVignetteOffset,
    uDither: g.uDither,
  };
  if (fog === 'world' || fog === 'additive') {
    u.uFogScale = s.uFogScale;
    u.uFogClamp = s.uFogClamp;
  }
  return u;
}

const WORLD_VARYINGS = varyingDecl('vec3', 'vGWorld') + varyingDecl('vec3', 'vGWorldN');

/** Patches a MeshStandardMaterial (or Physical) shader in onBeforeCompile. */
export function patchStandardShader(shader: THREE.WebGLProgramParametersWithUniforms, o: StandardPatchOptions): void {
  const where = o.where;
  Object.assign(shader.uniforms, sharedFactoryUniforms(o.fog), o.uniforms);

  // ---- vertex ----
  let vs = shader.vertexShader;
  const vPars = [o.curve ? CURVE_GLSL.header : '', WORLD_VARYINGS, o.fog ? FOG_PARS + FOG_VARYING : '', o.lightmap ? LIGHTMAP_VERTEX_PARS : '', o.vertexPars ?? ''].join('\n');
  vs = insertAfterInclude(vs, 'common', vPars, where);
  if (o.vertexBegin) vs = insertAfterInclude(vs, 'begin_vertex', o.vertexBegin, where);
  vs = insertAfterInclude(vs, 'defaultnormal_vertex', '\tvGWorldN = transformNormalByInverseViewMatrix( transformedNormal, viewMatrix );', where);
  if (o.curve) {
    vs = replaceInclude(vs, 'project_vertex', CURVE_GLSL.projectVertex + CURVE_WORLD_VARYING_VERTEX, where);
    vs = replaceInclude(vs, 'worldpos_vertex', CURVE_GLSL.worldposVertex, where);
  } else {
    vs = insertAfterInclude(
      vs,
      'project_vertex',
      `
	vec4 curveWorldPosition = modelMatrix * vec4( transformed, 1.0 );
	#ifdef USE_INSTANCING
		curveWorldPosition = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
	#endif
	vGWorld = curveWorldPosition.xyz;`,
      where,
    );
  }
  const vEnd = [o.fog ? FOG_VERTEX : '', o.lightmap ? LIGHTMAP_VERTEX : '', o.vertexEnd ?? ''].join('\n');
  vs = insertAfterInclude(vs, 'fog_vertex', vEnd, where);
  shader.vertexShader = vs;

  // ---- fragment ----
  let fs = shader.fragmentShader;
  const fPars = [
    o.curve ? CURVE_FRAGMENT_PARS : '',
    WORLD_VARYINGS,
    o.fog ? FOG_PARS + FOG_VARYING : '',
    SHADOWMASK_PARS,
    o.lightmap ? LIGHTMAP_FRAGMENT_PARS : 'vec3 gLmIrradiance = vec3( 0.0 );\nfloat gIblDiffuse = 1.0;\nfloat gSpecOcc = 1.0;\n',
    o.specAA !== false ? SPECAA_PARS : '',
    o.cloud ? CLOUD_PARS : '',
    o.grade ? GRADE_PARS : '',
    o.fragmentPars ?? '',
  ].join('\n');
  fs = insertAfterInclude(fs, 'common', fPars, where);

  const beforeLights = [
    o.mapFragment ?? '#include <map_fragment>',
    o.lightmap ? '\tganithaLightmap( vGWorld );' : '',
    o.cloud ? '\tgCloud = ganithaCloud( vGWorld );' : '',
  ].join('\n');
  fs = replaceInclude(fs, 'map_fragment', beforeLights, where);
  if (o.roughnessFragment) fs = replaceInclude(fs, 'roughnessmap_fragment', o.roughnessFragment, where);
  if (o.metalnessFragment) fs = replaceInclude(fs, 'metalnessmap_fragment', o.metalnessFragment, where);
  if (o.normalFragment) fs = replaceInclude(fs, 'normal_fragment_maps', o.normalFragment, where);
  if (o.emissiveFragment) fs = insertAfterInclude(fs, 'emissivemap_fragment', o.emissiveFragment, where);

  fs = inlineChunk(fs, 'lights_physical_fragment', where);
  if (o.specAA !== false) fs = patchSpecAA(fs, o.specAA, where);
  if (o.afterMaterial) fs = replaceOnce(fs, '#include <lights_fragment_begin>', `${o.afterMaterial}\n#include <lights_fragment_begin>`, where);
  if (o.shadowmask) fs = patchShadowmask(fs, where);
  fs = patchIndirect(fs, where);
  if (o.lightsParsEdits?.length) {
    fs = inlineChunk(fs, 'lights_physical_pars_fragment', where);
    for (const [find, repl] of o.lightsParsEdits) fs = replaceOnce(fs, find, repl, where);
  }
  if (o.afterLights) fs = insertBeforeInclude(fs, 'aomap_fragment', o.afterLights, where);

  const bent = o.curve ? 'ganithaBent( vGWorld )' : 'vGWorld';
  const fogCode = o.fog === 'additive' ? fogFragmentAdditive(bent) : o.fog ? fogFragment(bent) : '';
  fs = insertBeforeInclude(fs, 'tonemapping_fragment', `${o.beforeFog ?? ''}\n${fogCode}`, where);
  if (o.grade) fs = insertAfterInclude(fs, 'colorspace_fragment', GRADE_FRAGMENT, where);
  shader.fragmentShader = fs;
}

// ---------------------------------------------------------------- shared GLSL for the families

/** Box projection by the dominant axis of the world normal: UV in metres and a world TBN. */
export const BOX_FRAME_GLSL = /* glsl */ `
#ifndef G_F_BOXFRAME
#define G_F_BOXFRAME
void ganithaBoxFrame( vec3 p, vec3 nW, out vec2 uv, out mat3 tbn ) {
	vec3 a = abs( nW );
	if ( a.y >= a.x && a.y >= a.z ) {
		float s = nW.y >= 0.0 ? 1.0 : -1.0;
		uv = vec2( p.x, p.z * s );
		tbn = mat3( vec3( 1.0, 0.0, 0.0 ), vec3( 0.0, 0.0, -s ), vec3( 0.0, s, 0.0 ) );
	} else if ( a.x >= a.z ) {
		float s = nW.x >= 0.0 ? 1.0 : -1.0;
		uv = vec2( -p.z * s, -p.y );
		tbn = mat3( vec3( 0.0, 0.0, -s ), vec3( 0.0, 1.0, 0.0 ), vec3( s, 0.0, 0.0 ) );
	} else {
		float s = nW.z >= 0.0 ? 1.0 : -1.0;
		uv = vec2( p.x * s, -p.y );
		tbn = mat3( vec3( s, 0.0, 0.0 ), vec3( 0.0, 1.0, 0.0 ), vec3( 0.0, 0.0, s ) );
	}
}
#endif
`;

/** Derivative tangent frame in view space (three's getTangentFrame), for mesh-UV normal maps. */
export const COTANGENT_GLSL = /* glsl */ `
#ifndef G_F_COTANGENT
#define G_F_COTANGENT
mat3 ganithaTangentFrame( vec3 eyePos, vec3 n, vec2 uv ) {
	vec3 q0 = dFdx( eyePos );
	vec3 q1 = dFdy( eyePos );
	vec2 st0 = dFdx( uv );
	vec2 st1 = dFdy( uv );
	vec3 q1perp = cross( q1, n );
	vec3 q0perp = cross( n, q0 );
	vec3 T = q1perp * st0.x + q0perp * st1.x;
	vec3 B = q1perp * st0.y + q0perp * st1.y;
	float det = max( dot( T, T ), dot( B, B ) );
	float scale = det == 0.0 ? 0.0 : inversesqrt( det );
	return mat3( T * scale, B * scale, n );
}
#endif
`;

/**
 * Tangent normal from a map: mode 0 = RGB normal (normal.ktx2), 1 = RG + rebuilt z (normal_height,
 * normal_thickness). OpenGL convention (+Y = image up).
 */
export const NORMAL_DECODE_GLSL = /* glsl */ `
#ifndef G_F_NORMALDECODE
#define G_F_NORMALDECODE
vec3 ganithaDecodeNormal( vec4 t, float mode, float strength ) {
	vec3 n;
	n.xy = t.xy * 2.0 - 1.0;
	n.z = mode > 0.5 ? sqrt( saturate( 1.0 - dot( n.xy, n.xy ) ) ) : t.z * 2.0 - 1.0;
	n.xy *= strength;
	return normalize( n );
}
#endif
`;

/** World-space normal -> view space (the `normal` three's lighting reads). */
export const WORLD_TO_VIEW_NORMAL = 'normalize( ( viewMatrix * vec4( gNW, 0.0 ) ).xyz )';
