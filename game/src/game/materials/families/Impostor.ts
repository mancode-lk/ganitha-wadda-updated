// ImpostorMaterial (DESIGN §8.2, §11.3): far trees, one InstancedMesh (one draw) per world.
// ShaderMaterial, mediump fragment. Atlas pair of the species packer (species/impostors/):
// 4 rows (species variants) x 16 yaw frames; albedo + coverage (2048x1024) and object-space
// normal + depth (half size). Frame k = round(atan2(v.x, v.z) / 22.5 deg) mod 16 with a crossfade
// to the neighbour across 4 deg; vertical camera-facing (Y-axis) quads sized per row; relit by the
// sun (instance sunVis) and SH9 (instance skyVis), fogged, bent by the curve. <= 35 ALU, 4 fetches.
//
// CONTRACT (WP08): InstancedMesh(impostorQuadGeometry(), material, n). instanceMatrix = translation
// (base of the tree), yaw about +y and uniform scale. instanceParams (vec4) = sunVis, skyVis,
// tint 0..1, atlas row 0..3. setImpostorRows(material, rows) with the per-row quad from
// impostors.json (width, height, bottom in metres at scale 1).
import * as THREE from 'three';
import { getGradeUniforms } from '../../gfx/Pipeline';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { COVERAGE_PARS, CURVE_GLSL, FOG_PARS, FOG_VARYING, GRADE_FRAGMENT, GRADE_PARS, SH9_PARS, fogFragment } from '../chunks';
import { MaterialUniforms, whiteTexture, flatNormalTexture } from '../uniforms';
import { foliageInstanceAttribute } from './Foliage';

export interface ImpostorRow {
  width: number;
  height: number;
  bottom: number;
}

export interface ImpostorParams {
  albedo?: THREE.Texture | null;
  normalDepth?: THREE.Texture | null;
  rows?: ImpostorRow[];
  frames?: number;
}

const VERTEX = /* glsl */ `
#include <common>
${CURVE_GLSL.header}
${FOG_PARS}
${FOG_VARYING}
attribute vec4 instanceParams;
uniform vec4 uRowQuad[ 4 ];
uniform float uFrames;
uniform float uRows;
varying vec2 vUvA;
varying vec2 vUvB;
varying float vMix;
varying vec4 vInst;
varying float vYaw;
varying vec3 vWorld;
void main() {
	#ifdef USE_INSTANCING
		mat4 im = instanceMatrix;
	#else
		mat4 im = mat4( 1.0 );
	#endif
	vec3 base = ( modelMatrix * im * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	vec3 ax = ( modelMatrix * im * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz;
	float scale = length( ax );
	float yaw = atan( -ax.z, ax.x );
	int row = int( clamp( instanceParams.w, 0.0, 3.0 ) );
	vec4 quad = uRowQuad[ row ];
	// View direction in instance space (yaw only) picks the frame.
	vec3 toCam = cameraPosition - base;
	float c = cos( -yaw );
	float s = sin( -yaw );
	vec2 local = vec2( c * toCam.x + s * toCam.z, -s * toCam.x + c * toCam.z );
	float ang = atan( local.x, local.y ) / ( PI2 / uFrames );
	float k0 = floor( ang );
	float t = ang - k0;
	float blend = smoothstep( 0.5 - 0.089, 0.5 + 0.089, t );
	float fa = mod( k0, uFrames );
	float fb = mod( k0 + 1.0, uFrames );
	vec2 cellUv = vec2( position.x + 0.5, 0.5 - position.y );
	float rowV = instanceParams.w;
	vUvA = vec2( ( fa + cellUv.x ) / uFrames, ( rowV + cellUv.y ) / uRows );
	vUvB = vec2( ( fb + cellUv.x ) / uFrames, ( rowV + cellUv.y ) / uRows );
	vMix = blend;
	vInst = instanceParams;
	vYaw = yaw;
	// Camera-facing about +y.
	vec3 fwd = normalize( vec3( toCam.x, 0.0, toCam.z ) + vec3( 0.0, 0.0, 1e-4 ) );
	vec3 right = vec3( fwd.z, 0.0, -fwd.x );
	vec3 w = base + right * position.x * quad.x * scale + vec3( 0.0, ( position.y + 0.5 ) * quad.y + quad.z, 0.0 ) * scale;
	w.y -= ganithaCurveDrop( base.z );
	vWorld = w;
	#ifdef FOG_PER_VERTEX
		vGFog = ganithaFog( w );
	#endif
	gl_Position = projectionMatrix * viewMatrix * vec4( w, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
uniform sampler2D uImpAlbedo;
uniform sampler2D uImpNormal;
uniform vec2 uImpTexSize;
uniform vec3 uSunIrradiance;
${FOG_PARS}
${FOG_VARYING}
${SH9_PARS}
${GRADE_PARS}
${COVERAGE_PARS}
precision mediump float;
varying vec2 vUvA;
varying vec2 vUvB;
varying float vMix;
varying vec4 vInst;
varying float vYaw;
varying highp vec3 vWorld;
void main() {
	vec4 a = mix( texture2D( uImpAlbedo, vUvA ), texture2D( uImpAlbedo, vUvB ), vMix );
	float alpha = ganithaCoverage( a.a, vUvA * uImpTexSize );
	vec4 nd = mix( texture2D( uImpNormal, vUvA ), texture2D( uImpNormal, vUvB ), vMix );
	vec3 nObj = normalize( nd.rgb * 2.0 - 1.0 );
	float c = cos( vYaw );
	float s = sin( vYaw );
	vec3 n = normalize( vec3( c * nObj.x + s * nObj.z, nObj.y, -s * nObj.x + c * nObj.z ) );
	vec3 tint = mix( vec3( 0.86, 0.94, 0.8 ), vec3( 1.08, 1.04, 0.92 ), vInst.z );
	vec3 albedo = a.rgb * tint;
	float ndl = saturate( ( dot( n, uSunDir ) + 0.3 ) / 1.3 );
	vec3 E = uSunIrradiance * ndl * vInst.x + ganithaSH9( n ) * vInst.y;
	gl_FragColor = vec4( albedo * E * RECIPROCAL_PI, alpha );
	${fogFragment('vWorld')}
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

export function setImpostorRows(m: THREE.Material, rows: ImpostorRow[]): void {
  const u = (m as THREE.ShaderMaterial).uniforms?.uRowQuad as THREE.IUniform<THREE.Vector4[]> | undefined;
  if (!u) return;
  for (let i = 0; i < 4; i++) {
    const r = rows[i] ?? rows[rows.length - 1] ?? { width: 6, height: 4, bottom: 0 };
    u.value[i].set(r.width, r.height, r.bottom, 0);
  }
}

function createImpostor(p: ImpostorParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const mu = MaterialUniforms;
  const img = p.albedo?.image as { width?: number; height?: number } | undefined;
  const m = new THREE.ShaderMaterial({
    name: 'ImpostorMaterial',
    uniforms: {
      uImpAlbedo: { value: p.albedo ?? whiteTexture() },
      uImpNormal: { value: p.normalDepth ?? flatNormalTexture() },
      uImpTexSize: { value: new THREE.Vector2(img?.width ?? 2048, img?.height ?? 1024) },
      uRowQuad: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(6, 4, 0, 0)) },
      uFrames: { value: p.frames ?? 16 },
      uRows: { value: 4 },
      uSunIrradiance: mu.uSunIrradiance,
      uSH9: mu.uSH9,
      uEnvIntensity: mu.uEnvIntensity,
      uNoiseTex: mu.uNoiseTex,
      uCurveK: s.uCurveK,
      uCurveOriginZ: s.uCurveOriginZ,
      uTime: s.uTime,
      uSunDir: s.uSunDir,
      uSunColor: s.uSunColor,
      uFogDensity: s.uFogDensity,
      uFogFalloff: s.uFogFalloff,
      uFogBaseY: s.uFogBaseY,
      uFogStart: s.uFogStart,
      uFogScale: s.uFogScale,
      uFogClamp: s.uFogClamp,
      uFogSky: s.uFogSky as THREE.IUniform,
      uFogExposure: s.uFogExposure,
      uMieStrength: s.uMieStrength,
      uMiePow: s.uMiePow,
      uResolution: s.uResolution,
      uSatPulse: s.uSatPulse,
      uLut: g.uLut,
      uLutSize: g.uLutSize,
      uVignette: g.uVignette,
      uVignetteOffset: g.uVignetteOffset,
      uDither: g.uDither,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: true,
  });
  m.alphaToCoverage = 'COVERAGE_A2C' in ctx.session.defines;
  if (p.rows) setImpostorRows(m, p.rows);
  return ctx.finish(m, 'impostor');
}

/** The quad every impostor instance draws (x -0.5..0.5, y -0.5..0.5; sized in the shader). */
export function impostorQuadGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1);
  g.setAttribute('instanceParams', foliageInstanceAttribute(1));
  return g;
}

export const ImpostorMaterialFamily: MaterialFamilyDef<ImpostorParams> = {
  tags: ['impostor'],
  worldSpace: true,
  description: 'Far-tree impostors: 16-frame atlas with crossfade, relit by sun and SH9',
  create: createImpostor,
  precompile: () => [{ params: {}, object: 'instanced', geometry: impostorQuadGeometry }],
};
