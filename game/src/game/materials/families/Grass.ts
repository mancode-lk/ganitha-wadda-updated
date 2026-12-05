// GrassMaterial (DESIGN §8.2, §11.5): the shader of the GPU grass; WP08 owns the blade geometry.
// ShaderMaterial. Per blade the vertex shader reads the chunk mask (density; blades outside it
// collapse), the planar lightmap at the root (tree shadows darken the grass), applies wind, pushes
// blades away within 1.2 m of the runner, thins them with distance and never grows inside the
// corridor (|x| <= 4.6 m). Colour from the world's grass palette. <= 25 ALU.
//
// CONTRACT (WP08 GrassField): InstancedMesh(patchGeometry, material, patches).
//   patch geometry: 64 tapered three-triangle blades with baked jitter in patch space (metres),
//     plus attribute aBlade (vec4) = root x, root z (patch space), height fraction 0..1 at this
//     vertex, seed 0..1. grassPatchGeometry() makes a reference patch.
//   instanceMatrix: patch origin and rotation about +y.
//   uniforms (grassUniformsOf): uMask (chunk mask.png as a texture, R density) with uMaskRect
//     (world xMin, zStart, xMax, zEnd), the planar lightmap (uLightmap, uLmPlanar, uLmChunk,
//     uLmScale), uRunner (world position), uReach (thinning distance), palette.
import * as THREE from 'three';
import { getGradeUniforms } from '../../gfx/Pipeline';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { CURVE_GLSL, FOG_PARS, FOG_VARYING, GRADE_FRAGMENT, GRADE_PARS, fogFragment, uniformDecl } from '../chunks';
import { MaterialUniforms, whiteTexture } from '../uniforms';

export interface GrassParams {
  palette?: { base: [number, number, number]; tip: [number, number, number]; dry: [number, number, number] };
  reach?: number;
}

const VERTEX = /* glsl */ `
#include <common>
${CURVE_GLSL.header}
${FOG_PARS}
${FOG_VARYING}
${uniformDecl('sampler2D', 'uNoiseTex')}
${uniformDecl('float', 'uTime')}
attribute vec4 aBlade;
uniform sampler2D uMask;
uniform vec4 uMaskRect;
uniform sampler2D uLightmap;
uniform vec4 uLmPlanar;
uniform vec2 uLmChunk;
uniform float uLmScale;
uniform float uLmMode;
uniform vec3 uRunner;
uniform float uReach;
uniform float uWindStrength;
uniform vec2 uWindDir;
uniform vec3 uSunIrradiance;
uniform vec3 uSH9[ 9 ];
uniform float uEnvIntensity;
varying vec3 vGrassLight;
varying float vGrassH;
varying float vGrassSeed;
varying vec3 vWorld;
void main() {
	#ifdef USE_INSTANCING
		mat4 im = instanceMatrix;
	#else
		mat4 im = mat4( 1.0 );
	#endif
	vec3 root = ( modelMatrix * im * vec4( aBlade.x, 0.0, aBlade.y, 1.0 ) ).xyz;
	vec3 p = ( modelMatrix * im * vec4( position, 1.0 ) ).xyz;
	float h = aBlade.z;
	// Density from the chunk mask, the corridor and distance thinning: collapse rejected blades.
	vec2 muv = vec2( ( root.x - uMaskRect.x ) / ( uMaskRect.z - uMaskRect.x ), ( uMaskRect.y - root.z ) / ( uMaskRect.y - uMaskRect.w ) );
	float density = textureLod( uMask, muv, 0.0 ).r;
	float dist = distance( root.xz, cameraPosition.xz );
	float keep = step( aBlade.w, density ) * step( 4.6, abs( root.x ) ) * step( aBlade.w * uReach, uReach - dist + aBlade.w * 4.0 );
	// Wind: gust waves across the field, bending the tip most.
	float gust = textureLod( uNoiseTex, root.xz * 0.02 - uWindDir * uTime * 0.15, 0.0 ).g;
	float sway = ( 0.5 * sin( uTime * 1.3 + aBlade.w * 6.283 ) + gust ) * uWindStrength * h * h;
	p.xz += uWindDir * sway * 0.6;
	// Push away from the runner within 1.2 m.
	vec2 away = root.xz - uRunner.xz;
	float ad = length( away );
	float push = ( 1.0 - smoothstep( 0.3, 1.2, ad ) ) * h;
	p.xz += normalize( away + vec2( 1e-4 ) ) * push * 0.45;
	p.y -= push * 0.25;
	p = mix( root, p, keep );
	p.y -= ganithaCurveDrop( p.z );
	// Lighting at the root: planar lightmap (or SH9 up) plus the sun.
	vec3 E;
	float V = 1.0;
	if ( uLmMode > 0.5 ) {
		float u = uLmPlanar.z + ( root.x - uLmPlanar.x ) / ( uLmPlanar.y - uLmPlanar.x ) * ( uLmPlanar.w - uLmPlanar.z );
		float v = ( uLmChunk.x - root.z ) / uLmChunk.y;
		vec4 lm = textureLod( uLightmap, vec2( u, v ), 0.0 );
		E = 2.0 * lm.rgb * lm.rgb * uLmScale;
		V = lm.a;
	} else {
		vec3 n = vec3( 0.0, 1.0, 0.0 );
		E = max( uSH9[ 0 ] * 0.886227 + uSH9[ 1 ] * 1.023328 * n.y - uSH9[ 6 ] * 0.247708 - uSH9[ 8 ] * 0.429043, vec3( 0.0 ) ) * uEnvIntensity;
	}
	E += uSunIrradiance * max( uSunDir.y, 0.0 ) * V * 0.85;
	vGrassLight = E;
	vGrassH = h;
	vGrassSeed = aBlade.w;
	vWorld = p;
	#ifdef FOG_PER_VERTEX
		vGFog = ganithaFog( p );
	#endif
	gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
uniform vec3 uBase;
uniform vec3 uTip;
uniform vec3 uDry;
${FOG_PARS}
${FOG_VARYING}
${GRADE_PARS}
precision mediump float;
varying vec3 vGrassLight;
varying float vGrassH;
varying float vGrassSeed;
varying highp vec3 vWorld;
void main() {
	vec3 albedo = mix( uBase, uTip, vGrassH );
	albedo = mix( albedo, uDry, smoothstep( 0.72, 1.0, vGrassSeed ) * 0.6 );
	albedo *= mix( 0.55, 1.0, vGrassH );
	gl_FragColor = vec4( albedo * vGrassLight * RECIPROCAL_PI, 1.0 );
	${fogFragment('vWorld')}
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

export function grassUniformsOf(m: THREE.Material): Record<string, THREE.IUniform> | null {
  return (m as THREE.ShaderMaterial).uniforms ?? null;
}

function createGrass(p: GrassParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const mu = MaterialUniforms;
  const pal = p.palette ?? { base: [0.05, 0.11, 0.03], tip: [0.2, 0.32, 0.08], dry: [0.32, 0.27, 0.12] };
  const m = new THREE.ShaderMaterial({
    name: 'GrassMaterial',
    uniforms: {
      uMask: { value: whiteTexture() },
      uMaskRect: { value: new THREE.Vector4(-24, 0, 24, -48) },
      uLightmap: { value: mu.uNeutralLightmap.value },
      uLmPlanar: { value: new THREE.Vector4(-14, 14, 0, 0.625) },
      uLmChunk: { value: new THREE.Vector2(0, 48) },
      uLmScale: { value: 1 },
      uLmMode: { value: 0 },
      uRunner: { value: new THREE.Vector3() },
      uReach: { value: p.reach ?? 16 },
      uBase: { value: new THREE.Color(...pal.base) },
      uTip: { value: new THREE.Color(...pal.tip) },
      uDry: { value: new THREE.Color(...pal.dry) },
      uSunIrradiance: mu.uSunIrradiance,
      uSH9: mu.uSH9,
      uEnvIntensity: mu.uEnvIntensity,
      uNoiseTex: mu.uNoiseTex,
      uWindStrength: s.uWindStrength,
      uWindDir: s.uWindDir,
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
  return ctx.finish(m, 'grass');
}

/** A reference 64-blade patch (2 x 2 m) with aBlade, for WP08 and the precompile. */
export function grassPatchGeometry(blades = 64, size = 2, seed = 1): THREE.BufferGeometry {
  let s = seed >>> 0 || 1;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const pos: number[] = [];
  const blade: number[] = [];
  for (let b = 0; b < blades; b++) {
    const rx = (rnd() - 0.5) * size;
    const rz = (rnd() - 0.5) * size;
    const h = 0.25 + rnd() * 0.3;
    const w = 0.04 + rnd() * 0.03;
    const yaw = rnd() * Math.PI * 2;
    const lean = (rnd() - 0.5) * 0.15;
    const sd = rnd();
    const cx = Math.cos(yaw);
    const cz = Math.sin(yaw);
    // Three triangles: a tapered strip of 5 vertices (base pair, mid pair, tip).
    const ring = [
      [-w, 0],
      [w, 0],
      [-w * 0.6, 0.55],
      [w * 0.6, 0.55],
      [0, 1],
    ];
    const v = ring.map(([x, f]) => [rx + cx * x + lean * f, h * f, rz + cz * x, f]);
    for (const [a, b2, c] of [
      [0, 1, 2],
      [1, 3, 2],
      [2, 3, 4],
    ]) {
      for (const i of [a, b2, c]) {
        pos.push(v[i][0], v[i][1], v[i][2]);
        blade.push(rx, rz, v[i][3], sd);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 4));
  g.computeVertexNormals();
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), size);
  return g;
}

export const GrassMaterialFamily: MaterialFamilyDef<GrassParams> = {
  tags: ['grass'],
  worldSpace: true,
  description: 'GPU grass blades: mask density, root lightmap, wind, runner push-away, corridor',
  create: createGrass,
  precompile: (session) => (session.preset.grass ? [{ params: {}, object: 'instanced', geometry: () => grassPatchGeometry(4) }] : []),
};
