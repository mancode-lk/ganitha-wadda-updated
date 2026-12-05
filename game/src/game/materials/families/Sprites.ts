// Mist, Shaft, GlowSprite and Particle bases (DESIGN §7.2-7.5, §8.2): one mediump ShaderMaterial
// program for all four (uMode selects the vertex placement and the fragment terms), so the
// atmosphere costs one program per world. Additive or alpha blending is material state, not a program.
//
// Geometry: spriteGeometry(n) = a unit quad (x, y in -0.5..0.5) instanced with
//   aCenter  vec3  world position (unbent; the curve bends it) or NDC xy for screen sprites
//   aSize    vec2  width, height (m; NDC height units for screen sprites)
//   aColor   vec4  linear rgb (HDR allowed) and opacity
//   aRect    vec4  atlas rect u0, v0, u1, v1 (v = 0 at the top: KTX2/flipY-false convention)
//   aParams  vec4  rotation (rad), seed, flipbook frame, unused
// Modes:
//   0 mist     horizontal sheet, scrolling noise, edge falloff, fades within uNearFade of the camera
//              and inside the camera-to-gate volume (uGateFade, R4)
//   1 sprite   camera-facing billboard (glow sprites, motes, particles; flipbook via uFlipbook)
//   2 shaft    tapered quad hanging from aCenter along -uSunDir, facing the camera,
//              intensity pow(saturate(V.L), 2) with a near-camera fade (§7.3)
//   3 screen   NDC sprites (sun glare and flare ghosts, world/Flares.ts), no depth test, no fog
import * as THREE from 'three';
import { getGradeUniforms } from '../../gfx/Pipeline';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { CURVE_GLSL, FOG_PARS, GRADE_FRAGMENT, GRADE_PARS } from '../chunks';
import { MaterialUniforms, whiteTexture } from '../uniforms';

export type SpriteMode = 'mist' | 'sprite' | 'shaft' | 'screen';
const MODE_INDEX: Record<SpriteMode, number> = { mist: 0, sprite: 1, shaft: 2, screen: 3 };

export interface SpriteParams {
  mode: SpriteMode;
  map?: THREE.Texture | null;
  blending?: 'additive' | 'alpha';
  /** Fade near the camera: [start, end] in metres (fully faded at start). */
  nearFade?: [number, number];
  /** Flipbook columns x rows of the atlas rect (particles). */
  flipbook?: [number, number];
  /** Overall intensity. */
  intensity?: number;
  depthTest?: boolean;
  name?: string;
}

const VERTEX = /* glsl */ `
#include <common>
${CURVE_GLSL.header}
${FOG_PARS}
uniform float uMode;
uniform vec2 uFlipbook;
attribute vec3 aCenter;
attribute vec2 aSize;
attribute vec4 aColor;
attribute vec4 aRect;
attribute vec4 aParams;
varying vec2 vUv;
varying vec2 vQuad;
varying vec4 vColor;
varying vec3 vWorld;
varying vec4 vFog;
void main() {
	vec2 q = position.xy;
	float c = cos( aParams.x );
	float s = sin( aParams.x );
	vec2 rq = vec2( c * q.x - s * q.y, s * q.x + c * q.y );
	vQuad = q;
	vec2 uv = q + 0.5;
	vec4 rect = aRect;
	if ( uFlipbook.x * uFlipbook.y > 1.0 ) {
		float frame = floor( aParams.z );
		float col = mod( frame, uFlipbook.x );
		float row = floor( frame / uFlipbook.x );
		vec2 cell = ( rect.zw - rect.xy ) / uFlipbook;
		rect = vec4( rect.xy + cell * vec2( col, row ), rect.xy + cell * vec2( col + 1.0, row + 1.0 ) );
	}
	vUv = mix( rect.xy, rect.zw, vec2( uv.x, 1.0 - uv.y ) );
	vColor = aColor;
	vFog = vec4( 0.0 );
	if ( uMode > 2.5 ) {
		// Screen sprite: aCenter.xy in NDC, size in NDC height units.
		float aspect = projectionMatrix[ 1 ][ 1 ] / projectionMatrix[ 0 ][ 0 ];
		vec2 p = aCenter.xy + rq * aSize * vec2( 1.0 / aspect, 1.0 );
		vWorld = cameraPosition;
		gl_Position = vec4( p, 0.0, 1.0 );
		return;
	}
	vec3 center = ( modelMatrix * vec4( aCenter, 1.0 ) ).xyz;
	center.y -= ganithaCurveDrop( center.z );
	vec3 w;
	if ( uMode < 0.5 ) {
		w = center + vec3( rq.x * aSize.x, 0.0, rq.y * aSize.y );
	} else if ( uMode < 1.5 ) {
		vec3 right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
		vec3 up = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
		w = center + right * rq.x * aSize.x + up * rq.y * aSize.y;
	} else {
		vec3 axis = -normalize( uSunDir );
		vec3 toCam = normalize( cameraPosition - center );
		vec3 side = normalize( cross( axis, toCam ) + vec3( 1e-4, 0.0, 0.0 ) );
		float along = 0.5 - q.y;            // 0 at the top (aCenter) .. 1 at the bottom
		float taper = mix( 0.35, 1.0, along ); // narrow at the canopy gap, wider below
		w = center + axis * along * aSize.y + side * q.x * aSize.x * taper;
	}
	vWorld = w;
	vFog = ganithaFog( w );
	gl_Position = projectionMatrix * viewMatrix * vec4( w, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
uniform sampler2D uSpriteTex;
uniform sampler2D uNoiseTex;
uniform float uMode;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec2 uNearFade;
uniform vec4 uGateFade;
uniform float uIntensity;
uniform float uAdditive;
${GRADE_PARS}
precision mediump float;
varying vec2 vUv;
varying vec2 vQuad;
varying vec4 vColor;
varying highp vec3 vWorld;
varying vec4 vFog;
void main() {
	vec4 tex = texture2D( uSpriteTex, vUv );
	vec3 rgb = vColor.rgb * tex.rgb * uIntensity;
	float a = vColor.a * tex.a;
	if ( uMode < 2.5 ) {
		float camDist = distance( vWorld, cameraPosition );
		a *= smoothstep( uNearFade.x, uNearFade.y, camDist );
		if ( uMode < 0.5 ) {
			// Mist: scrolling noise (0.3 m/s), soft edges, gone from the camera-to-gate volume.
			vec2 nq = vWorld.xz * 0.045 + vec2( uTime * 0.3 * 0.045, uTime * 0.11 * 0.045 );
			float n = texture2D( uNoiseTex, nq ).a * 0.6 + texture2D( uNoiseTex, nq * 2.3 + 0.4 ).a * 0.4;
			float edge = smoothstep( 0.5, 0.18, abs( vQuad.x ) ) * smoothstep( 0.5, 0.15, abs( vQuad.y ) );
			a *= smoothstep( 0.25, 0.75, n ) * edge;
			float inGate = step( abs( vWorld.x ), uGateFade.x ) * step( uGateFade.y, vWorld.z ) * step( vWorld.z, uGateFade.z );
			a *= 1.0 - inGate * uGateFade.w;
		} else if ( uMode > 1.5 ) {
			vec3 V = normalize( vWorld - cameraPosition );
			float vl = saturate( dot( V, normalize( uSunDir ) ) );
			a *= vl * vl;
			// Soft beam: bell-shaped across, fading in below the gap and out toward the ground.
			float across = 1.0 - abs( vQuad.x ) * 2.0;
			a *= across * across;
			a *= smoothstep( 0.5, 0.3, vQuad.y ) * smoothstep( -0.5, -0.05, vQuad.y );
		}
		a *= 1.0 - vFog.a;
	}
	if ( a <= 0.002 ) discard;
	gl_FragColor = uAdditive > 0.5 ? vec4( rgb * a, 1.0 ) : vec4( rgb, a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

export interface SpriteUniforms {
  [key: string]: THREE.IUniform;
  uSpriteTex: THREE.IUniform<THREE.Texture>;
  uMode: THREE.IUniform<number>;
  uNearFade: THREE.IUniform<THREE.Vector2>;
  /** halfX, zMin, zMax, amount: the camera-to-gate volume mist must stay out of (R4). */
  uGateFade: THREE.IUniform<THREE.Vector4>;
  uIntensity: THREE.IUniform<number>;
  uFlipbook: THREE.IUniform<THREE.Vector2>;
  uAdditive: THREE.IUniform<number>;
}

export function spriteUniformsOf(m: THREE.Material): SpriteUniforms | null {
  return ((m.userData as { spriteUniforms?: SpriteUniforms }).spriteUniforms ?? null) as SpriteUniforms | null;
}

function createSprite(p: SpriteParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const additive = (p.blending ?? (p.mode === 'mist' ? 'alpha' : 'additive')) === 'additive';
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const own: SpriteUniforms = {
    uSpriteTex: { value: p.map ?? whiteTexture() },
    uMode: { value: MODE_INDEX[p.mode] },
    uNearFade: { value: new THREE.Vector2(...(p.nearFade ?? (p.mode === 'mist' ? [2, 6] : [1, 4]))) },
    uGateFade: { value: new THREE.Vector4(5.2, 0, 0, 0) },
    uIntensity: { value: p.intensity ?? 1 },
    uFlipbook: { value: new THREE.Vector2(...(p.flipbook ?? [1, 1])) },
    uAdditive: { value: additive ? 1 : 0 },
  };
  const m = new THREE.ShaderMaterial({
    name: p.name ?? `Sprite:${p.mode}`,
    uniforms: {
      ...own,
      uNoiseTex: MaterialUniforms.uNoiseTex,
      uTime: s.uTime,
      uSunDir: s.uSunDir,
      uSunColor: s.uSunColor,
      uCurveK: s.uCurveK,
      uCurveOriginZ: s.uCurveOriginZ,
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
    transparent: true,
    depthWrite: false,
    depthTest: p.mode === 'screen' ? false : p.depthTest !== false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: true,
  });
  m.userData.spriteUniforms = own;
  // One program for every mode and all five sprite families (uMode is a uniform).
  return ctx.finish(m, 'sprite', {}, 'Sprite');
}

/** A unit quad instanced n times with the sprite attributes (fill them, then set instanceCount). */
export function spriteGeometry(n: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const add = (name: string, size: number): void => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, a);
  };
  add('aCenter', 3);
  add('aSize', 2);
  add('aColor', 4);
  add('aRect', 4);
  add('aParams', 4);
  const rect = g.getAttribute('aRect') as THREE.InstancedBufferAttribute;
  for (let i = 0; i < n; i++) rect.setXYZW(i, 0, 0, 1, 1);
  g.instanceCount = n;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

function family(mode: SpriteMode, tag: string, description: string): MaterialFamilyDef<Partial<SpriteParams>> {
  return {
    tags: [tag],
    worldSpace: mode !== 'screen',
    description,
    create: (p, ctx) => createSprite({ ...p, mode }, ctx),
    precompile: () => [{ params: {}, geometry: () => spriteGeometry(1) }],
  };
}

export const MistFamily = family('mist', 'mist', 'Mist sheets: horizontal noise quads, near and gate-volume fade (§7.2)');
export const ShaftFamily = family('shaft', 'shaft', 'Light shafts: sun-aligned tapered additive quads (§7.3)');
export const GlowSpriteFamily = family('sprite', 'glowSprite', 'Glow sprites (Direct bloom stand-in), motes (§7.4)');
export const ParticleBaseFamily = family('sprite', 'particleBase', 'Billboard particle base with flipbook frames (WP10 builds on it)');
export const FlareSpriteFamily: MaterialFamilyDef<Partial<SpriteParams>> = {
  ...family('screen', 'flare', 'Screen-space sun glare and flare ghosts (world/Flares.ts, §7.5)'),
  precompile: () => [],
};
