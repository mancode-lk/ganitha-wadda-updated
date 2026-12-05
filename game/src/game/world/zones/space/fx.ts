// SpaceFxMaterial (WP13; DESIGN Â§10.5): one ShaderMaterial program for every special surface of the Space
// world, registered through the factory (registerMaterialFamily), so the zone adds a single program:
//   mode 0 'holo'    hologram arch ribbons and pylon panels: violet-to-magenta gradient, scanlines rising,
//                    a light sweep along the ribbon, bright edges, Fresnel glow, a gentle 0.6 Hz breath (no
//                    flashes: R4 caps flashes at 3 Hz). Additive, fogged out with distance, GPU-bent (curve).
//   mode 1 'planet'  the ringed gas giant: latitude bands warped by the shared noise, a storm oval, soft
//                    terminator from the key star (uSunDir), rim scattering. Opaque, never bent or fogged.
//   mode 2 'ring'    its rings: radial bands in alpha, lit by the key star. Alpha blended.
//   mode 3 'moon'    the twin moons: grey with crater noise, lit. Opaque.
//   mode 4 'flame'   the rocket exhaust: white core, amber body, violet tip (uv.y along the flame). Additive.
// Colours are violet, magenta, amber, cream and grey: never the reserved gate cyan, mint or coral (R3).
import * as THREE from 'three';
import { getGradeUniforms } from '../../../gfx/Pipeline';
import { SharedUniforms } from '../../../gfx/SharedUniforms';
import { hasMaterialFamily, registerMaterialFamily, type FamilyContext, type MaterialFamilyDef } from '../../../materials/MaterialFactory';
import { CURVE_GLSL, FOG_PARS, GRADE_FRAGMENT, GRADE_PARS } from '../../../materials/chunks';
import { MaterialUniforms } from '../../../materials/uniforms';

export const SPACE_FX_FAMILY = 'SpaceFxMaterial';

export type SpaceFxMode = 'holo' | 'planet' | 'ring' | 'moon' | 'flame' | 'skyCurtains';
const MODE: Record<SpaceFxMode, number> = { holo: 0, planet: 1, ring: 2, moon: 3, flame: 4, skyCurtains: 5 };

export interface SpaceFxParams {
  mode?: SpaceFxMode;
  /** Linear colours: holo bottom/top, planet band light/dark, ring, moon tint, flame body. */
  colorA?: THREE.ColorRepresentation;
  colorB?: THREE.ColorRepresentation;
  intensity?: number;
  /** 1 = bend with the curved world (in-world surfaces), 0 = sky objects placed around the camera. */
  bend?: number;
  name?: string;
}

import { FLAME_COLOR, HOLO_COLORS } from './palette';

const VERTEX = /* glsl */ `
#include <common>
${CURVE_GLSL.header}
${FOG_PARS}
uniform float uBend;
uniform float uMode;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vObjN;
varying vec4 vFog;
void main() {
	vUv = uv;
	if (uMode > 4.5) {
		vWorld = vec3(0.0);
		vNormalW = vObjN = vec3(0.0, 0.0, 1.0);
		vFog = vec4(0.0);
		gl_Position = vec4(position.xy, 0.999999, 1.0);
		return;
	}
	vec4 wp = modelMatrix * vec4( position, 1.0 );
	wp.y -= uBend * ganithaCurveDrop( wp.z );
	vWorld = wp.xyz;
	vNormalW = normalize( mat3( modelMatrix ) * normal );
	vObjN = normalize( normal );
	vFog = ganithaFog( wp.xyz );
	gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
uniform float uMode;
uniform float uTime;
uniform float uIntensity;
uniform float uWarp;
uniform float uSkyTime;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uSunDir;
uniform sampler2D uNoiseTex;
${GRADE_PARS}
varying vec2 vUv;
varying highp vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vObjN;
varying vec4 vFog;
void main() {
	vec3 N = normalize( vNormalW );
	if (uMode != 2.0 && uMode != 4.0 && !gl_FrontFacing) discard;
	vec3 V = normalize( cameraPosition - vWorld );
	vec3 L = normalize( uSunDir );
	vec3 rgb = vec3( 0.0 );
	float a = 1.0;
	if ( uMode < 0.5 ) {
		// hologram
		float fres = pow( 1.0 - abs( dot( N, V ) ), 2.0 );
		float scan = smoothstep( 0.3, 0.5, fract( vWorld.y * 4.0 - uTime * 0.9 ) ) * ( 1.0 - smoothstep( 0.55, 0.75, fract( vWorld.y * 4.0 - uTime * 0.9 ) ) );
		float sweep = exp( -pow( ( fract( vUv.x - uTime * 0.18 ) - 0.5 ) * 9.0, 2.0 ) );
		float edge = 1.0 - smoothstep( 0.0, 0.16, min( vUv.y, 1.0 - vUv.y ) );
		float grid = smoothstep( 0.9, 0.97, fract( vUv.x * 22.0 ) ) * 0.45;
		float n = texture2D( uNoiseTex, vUv * vec2( 3.0, 0.6 ) + vec2( uTime * 0.05, 0.0 ) ).a;
		float breath = 0.9 + 0.1 * sin( uTime * 3.77 );
		vec3 col = mix( uColorA, uColorB, smoothstep( 0.0, 1.0, vUv.y ) );
		float k = ( 0.18 + 0.32 * scan + 0.95 * edge + grid + 0.55 * sweep + 0.5 * fres ) * ( 0.75 + 0.5 * n ) * breath;
		rgb = col * k * uIntensity * ( 1.0 - vFog.a );
		gl_FragColor = vec4( rgb, 1.0 );
	} else if ( uMode < 1.5 ) {
		// gas giant
		vec3 o = normalize( vObjN );
		float lon = atan( o.z, o.x );
		float t = texture2D( uNoiseTex, vec2( lon * 0.159 + uTime * 0.0015, o.y * 0.35 ) ).r;
		float lat = o.y + ( t - 0.5 ) * 0.16;
		float bands = 0.5 + 0.5 * sin( lat * 22.0 + sin( lat * 7.0 ) * 1.6 );
		float fine = 0.5 + 0.5 * sin( lat * 61.0 + t * 4.0 );
		vec3 col = mix( uColorB, uColorA, bands * 0.75 + fine * 0.25 );
		vec2 st = vec2( lon - 0.9, ( o.y + 0.32 ) * 3.2 );
		float storm = 1.0 - smoothstep( 0.05, 0.22, length( st * vec2( 1.0, 1.6 ) ) );
		col = mix( col, vec3( 0.82, 0.55, 0.36 ), storm * 0.85 );
		float ndl = dot( N, L );
		float lit = smoothstep( -0.2, 0.55, ndl );
		float rim = pow( 1.0 - saturate( dot( N, V ) ), 3.0 );
		rgb = col * ( 0.06 + 1.15 * lit ) * uIntensity + vec3( 0.55, 0.45, 0.95 ) * rim * ( 0.25 + 0.75 * lit ) * 0.9;
		gl_FragColor = vec4( rgb, 1.0 );
	} else if ( uMode < 2.5 ) {
		// rings: uv.x radial 0..1
		float r = vUv.x;
		float b = 0.5 + 0.5 * sin( r * 70.0 ) * sin( r * 23.0 + 1.3 );
		float gap = smoothstep( 0.44, 0.47, r ) * ( 1.0 - smoothstep( 0.5, 0.53, r ) );
		a = ( 0.25 + 0.6 * b ) * ( 1.0 - gap * 0.9 ) * smoothstep( 0.0, 0.06, r ) * ( 1.0 - smoothstep( 0.9, 1.0, r ) ) * 0.85;
		rgb = mix( uColorB, uColorA, b ) * ( 0.35 + 0.8 * saturate( abs( dot( N, L ) ) ) ) * uIntensity;
		gl_FragColor = vec4( rgb, a );
	} else if ( uMode < 3.5 ) {
		// moon
		vec3 o = normalize( vObjN );
		float c1 = texture2D( uNoiseTex, o.xz * 0.6 + 0.3 ).b;
		float c2 = texture2D( uNoiseTex, o.xy * 1.7 ).a;
		vec3 col = uColorA * ( 0.65 + 0.5 * c1 ) * ( 0.8 + 0.3 * c2 );
		float lit = smoothstep( -0.1, 0.6, dot( N, L ) );
		rgb = col * ( 0.03 + 1.1 * lit ) * uIntensity;
		gl_FragColor = vec4( rgb, 1.0 );
	} else if (uMode < 4.5) {
		// flame: uv.y 0 at the nozzle -> 1 at the tip, uv.x around
		float y = vUv.y;
		float flick = 0.92 + 0.08 * sin( uTime * 17.0 + vUv.x * 12.0 );
		vec3 core = vec3( 1.0, 0.95, 0.85 );
		vec3 tip = vec3( 0.55, 0.32, 1.0 );
		vec3 col = mix( mix( core, uColorA, smoothstep( 0.05, 0.35, y ) ), tip, smoothstep( 0.55, 1.0, y ) );
		float k = ( 1.0 - smoothstep( 0.6, 1.0, y ) ) * ( 0.55 + 0.45 * abs( dot( N, V ) ) );
		rgb = col * k * flick * uIntensity * ( 1.0 - vFog.a );
		gl_FragColor = vec4( rgb, 1.0 );
	} else {
		// Thin curtains above the skyline. Painting at the far depth means cliffs,
		// arches and gate geometry still occlude them naturally.
		vec2 p = vUv;
		float curtain = 0.0;
		for (int i = 0; i < 3; i++) {
			float j = float(i);
			float wave = 0.73 + 0.056*j + 0.045*sin(7.0*p.x + j + 0.13*uSkyTime)
				+ 0.025*sin(18.0*p.x - 1.2*j - 0.07*uSkyTime);
			float h = (p.y-wave)*15.0;
			float filament = 0.68 + 0.32*sin(92.0*p.x + 1.8*sin(20.0*p.x-j));
			curtain += smoothstep(-0.06, 0.07, h)*exp(-4.5*max(0.0,h))*filament;
		}
		float event = floor(uSkyTime/10.0);
		float tick = mod(uSkyTime,10.0)-2.0;
		float head = fract(event*0.619+0.18) + tick*0.20;
		float tail = head-p.x;
		float star = step(0.0,tick)*(1.0-smoothstep(0.3,0.75,tick))
			* step(0.0,tail)*exp(-65.0*max(0.0,tail))
			* (1.0-smoothstep(0.0006,0.0025,abs(p.y-(0.84-0.09*tick+0.45*tail))));
		vec2 centered = p*2.0-1.0;
		float edge = smoothstep(0.85,0.98,abs(centered.x));
		float rays = pow(max(0.0,sin(atan(centered.y,centered.x)*91.0)),25.0);
		float streak = edge*rays*max(0.0,sin(16.0*length(centered)-uSkyTime*3.0))*uWarp;
		gl_FragColor = vec4((mix(uColorA,uColorB,p.x)*curtain*0.16
			+ vec3(0.9,0.84,1.0)*star + uColorA*streak*0.20)*uIntensity,1.0);
	}
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

export interface SpaceFxUniforms {
  [key: string]: THREE.IUniform;
  uMode: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
  uColorA: THREE.IUniform<THREE.Color>;
  uColorB: THREE.IUniform<THREE.Color>;
  uBend: THREE.IUniform<number>;
  uWarp: THREE.IUniform<number>;
  uSkyTime: THREE.IUniform<number>;
}

export function spaceFxUniformsOf(m: THREE.Material): SpaceFxUniforms | null {
  return ((m.userData as { spaceFx?: SpaceFxUniforms }).spaceFx ?? null) as SpaceFxUniforms | null;
}

function createSpaceFx(p: SpaceFxParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const mode = p.mode ?? 'holo';
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const own: SpaceFxUniforms = {
    uMode: { value: MODE[mode] },
    uIntensity: { value: p.intensity ?? 1 },
    uColorA: { value: new THREE.Color(p.colorA ?? (mode === 'flame' ? FLAME_COLOR : HOLO_COLORS.a)) },
    uColorB: { value: new THREE.Color(p.colorB ?? HOLO_COLORS.b) },
    uBend: { value: p.bend ?? (mode === 'holo' || mode === 'flame' ? 1 : 0) },
    uWarp: { value: 0 },
    uSkyTime: { value: 0 },
  };
  const additive = mode === 'holo' || mode === 'flame' || mode === 'skyCurtains';
  const transparent = additive || mode === 'ring';
  const m = new THREE.ShaderMaterial({
    name: p.name ?? `SpaceFx:${mode}`,
    uniforms: {
      ...own,
      uTime: s.uTime,
      uSunDir: s.uSunDir,
      uSunColor: s.uSunColor,
      uNoiseTex: MaterialUniforms.uNoiseTex,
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
    depthWrite: !transparent,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    fog: false,
    toneMapped: true,
  });
  m.userData.spaceFx = own;
  // Every mode shares one program (uMode is a uniform; blending and depth state are material state).
  return ctx.finish(m, 'fx');
}

export const SpaceFxFamily: MaterialFamilyDef<SpaceFxParams> = {
  tags: ['spaceFx'],
  worldSpace: true,
  description: 'Space hologram arches, gas giant, rings, moons and rocket flame (one program, uMode)',
  create: createSpaceFx,
  precompile: () => [{ params: { mode: 'holo' } }],
};

/** Registers the family once (the zone module calls it before creating materials). */
export function registerSpaceFx(): void {
  if (!hasMaterialFamily(SPACE_FX_FAMILY)) registerMaterialFamily(SPACE_FX_FAMILY, SpaceFxFamily);
}
