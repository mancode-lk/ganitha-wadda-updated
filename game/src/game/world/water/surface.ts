// The water surface program (DESIGN §12.2-12.3): rivers, waterfalls and puddles share one mediump-ish
// ShaderMaterial program (uSurfMode picks the terms; DoubleSide for all so the program key matches).
// Pack meshes resolve here through materialForTag('water_river' | 'waterfall' | 'puddle'), see River.ts,
// Waterfall.ts and Puddles.ts for the families and their run-time extras.
//
// Pack water meshes carry no usable UVs (the WP07 kit writes UV0 = (0, 1)), so the first time a mesh
// is drawn its geometry gets two attributes computed from its local bounding box (prepareWaterGeometry):
//   aWater      edge (0 centre .. 1 bank / rim), along (0..1 along the flow; waterfall: 0 bottom .. 1 lip),
//               across (0..1), 1 (= present)
//   aWaterFlow  flow direction in world xz, speed multiplier, 1 (= present)
import * as THREE from 'three';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import { getGradeUniforms } from '../../gfx/Pipeline';
import type { FamilyContext } from '../../materials/MaterialFactory';
import { CURVE_FRAGMENT_PARS, CURVE_GLSL, FOG_PARS, GRADE_FRAGMENT, GRADE_PARS, SH9_PARS, uniformDecl } from '../../materials/chunks';
import { MaterialUniforms } from '../../materials/uniforms';
import { WATER_GLSL, WaterUniforms } from './shared';

export type SurfaceKind = 'river' | 'waterfall' | 'puddle';
const MODE: Record<SurfaceKind, number> = { river: 0, waterfall: 1, puddle: 2 };

/** Params WP08 passes to materialForTag for pack water (all optional). */
export interface WaterSurfaceParams {
  /** The pack's water entry (world.json water[ex.water]): flow, params.speed, params.depth. */
  water?: { flow?: [number, number, number] | null; params?: Record<string, number | string | boolean> } | null;
  /** Flow direction override (world xz). */
  flow?: [number, number];
  /** Colours (linear). */
  deep?: THREE.ColorRepresentation;
  shallow?: THREE.ColorRepresentation;
  name?: string;
}

const VERTEX = /* glsl */ `
#include <common>
${CURVE_GLSL.header}
uniform float uSurfMode;
attribute vec4 aWater;
attribute vec4 aWaterFlow;
varying highp vec3 vUnbent;
varying vec3 vNormalW;
varying vec4 vWater;
varying vec4 vFlow;
void main() {
	vec4 wp = modelMatrix * vec4( position, 1.0 );
	// puddles sit in ditches whose terrain crosses their plane: lift them a little (the rim fades out)
	if ( uSurfMode > 1.5 ) wp.y += 0.05;
	vUnbent = wp.xyz;
	vNormalW = normalize( mat3( modelMatrix ) * normal );
	vWater = aWater;
	vFlow = aWaterFlow;
	wp.y -= ganithaCurveDrop( wp.z );
	gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
${CURVE_FRAGMENT_PARS}
${FOG_PARS}
${SH9_PARS}
${WATER_GLSL}
uniform sampler2D uWaterN0;
uniform sampler2D uWaterN1;
${uniformDecl('sampler2D', 'uNoiseTex')}
uniform float uWaterTime;
uniform float uSurfMode;
uniform float uFlowSpeed;
uniform vec2 uFlowDir;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uReflTint;
uniform vec3 uSunIrradiance;
${GRADE_PARS}
varying highp vec3 vUnbent;
varying vec3 vNormalW;
varying vec4 vWater;
varying vec4 vFlow;
void main() {
	vec3 bent = ganithaBent( vUnbent );
	vec3 V = normalize( cameraPosition - bent );
	vec3 L = normalize( uSunDir );
	float t = uWaterTime;
	vec3 up = vec3( 0.0, 1.0, 0.0 );
	vec3 N = up;
	vec3 base = uDeep;
	float alpha = 1.0;
	float foam = 0.0;
	float rough = 0.09;
	float f0 = 0.02;
	float dist = length( cameraPosition - bent );
	float far = smoothstep( 25.0, 90.0, dist );
	if ( uSurfMode < 0.5 ) {
		// ---- river: two-phase flow mapping of the chop map along a noise-varied flow, swell on top
		vec2 flow = vFlow.w > 0.5 ? vFlow.xy : uFlowDir;
		float speed = uFlowSpeed * ( vFlow.w > 0.5 ? vFlow.z : 1.0 );
		float n = texture2D( uNoiseTex, vUnbent.xz * 0.035 ).b;
		vec2 f = flow * speed * ( 0.7 + 0.6 * n );
		float ph0 = fract( t * 0.3 );
		float ph1 = fract( t * 0.3 + 0.5 );
		float w = abs( ph0 * 2.0 - 1.0 );
		vec2 uv = vUnbent.xz / 4.5;
		vec3 nA = waterNormal( uWaterN1, uv + f * ph0 * 3.3 / 4.5, 0.75 );
		vec3 nB = waterNormal( uWaterN1, uv + f * ph1 * 3.3 / 4.5 + 0.37, 0.75 );
		vec3 nS = waterNormal( uWaterN0, vUnbent.xz / 16.0 + flow * speed * t / 16.0, 0.35 );
		N = normalize( up + mix( nA, nB, w ) * ( 1.0 - 0.6 * far ) + nS );
		float edge = vWater.w > 0.5 ? vWater.x : 0.0;
		base = mix( uDeep, uShallow, smoothstep( 0.45, 1.0, edge ) );
		// foam: banks, streaks drifting with the flow, and boils around rocks (coarse noise peaks)
		vec2 side = vec2( - flow.y, flow.x );
		vec2 fq = vec2( dot( vUnbent.xz, side ) * 0.45, dot( vUnbent.xz, flow ) * 0.07 - t * speed * 0.07 );
		float streak = texture2D( uNoiseTex, fq ).a;
		float boil = texture2D( uNoiseTex, vUnbent.xz * 0.11 + vec2( 0.31, 0.17 ) ).g;
		foam = smoothstep( 0.8, 0.98, edge ) * smoothstep( 0.35, 0.7, streak );
		foam += smoothstep( 0.84, 0.95, boil ) * smoothstep( 0.5, 0.8, streak ) * 0.5;
		foam += smoothstep( 0.86, 0.97, streak ) * 0.2;
		foam = clamp( foam, 0.0, 1.0 );
		rough = 0.1;
	} else if ( uSurfMode < 1.5 ) {
		// ---- waterfall: two layers of falling streaks, white water at the base, soft side edges
		float v = vWater.w > 0.5 ? vWater.y : 0.5;
		float across = vWater.w > 0.5 ? vWater.z : 0.5;
		// the fitted sheet has two layers (aWater.w 1 inner, 2 outer): the outer one falls faster, thinner
		float layer = step( 1.5, vWater.w );
		float sp = 1.0 + 0.6 * layer;
		// long vertical streaks: fine across, stretched along the fall, scrolling down
		float s1 = texture2D( uNoiseTex, vec2( across * 7.0 + layer * 0.31, v * 0.32 + t * 0.55 * sp ) ).a;
		float s2 = texture2D( uNoiseTex, vec2( across * 13.0 + 0.37, v * 0.6 + t * 0.95 * sp ) ).g;
		float streaks = smoothstep( 0.3, 0.85, s1 * 0.6 + s2 * 0.5 );
		float white = clamp( streaks * 0.7 + ( 1.0 - v ) * 0.3 + smoothstep( 0.94, 1.0, v ) * 0.25, 0.0, 1.0 );
		base = mix( uDeep * 1.6, vec3( 0.78, 0.84, 0.84 ), white );
		foam = white * 0.6;
		alpha = ( 0.55 + 0.45 * streaks ) * smoothstep( 0.0, 0.14, across ) * smoothstep( 1.0, 0.86, across ) * smoothstep( 0.0, 0.03, v );
		alpha *= mix( 1.0, 0.5 * smoothstep( 0.25, 0.75, streaks ), layer );
		vec3 pn = waterNormal( uWaterN1, vec2( across * 1.5, v * 3.0 + t * 1.5 ), 0.5 );
		N = normalize( ( gl_FrontFacing ? vNormalW : - vNormalW ) + vec3( pn.x, pn.z, 0.0 ) * 0.4 );
		f0 = 0.02;
		rough = 0.3;
	} else {
		// ---- puddle: darkened ground, mirror-like sky, slow ripples, a wet rim
		float edge = vWater.w > 0.5 ? vWater.x : 0.5;
		vec3 rp = waterNormal( uWaterN1, vUnbent.xz / 2.2 + vec2( t * 0.012, t * 0.007 ), 0.1 );
		N = normalize( up + rp );
		base = vec3( 0.012, 0.011, 0.009 );
		alpha = mix( 0.82, 0.42, smoothstep( 0.72, 0.9, edge ) ) * ( 1.0 - smoothstep( 0.93, 1.0, edge ) );
		rough = 0.05;
	}
	vec3 amb = ganithaSH9( N );
	float nl = max( dot( N, L ), 0.0 );
	vec3 lit = base * ( amb + uSunIrradiance * nl * 0.3 );
	float F = waterFresnel( dot( N, V ), f0 );
	// the blurred sky stands in for what the water mirrors; rivers mirror green banks and canopy more than sky
	vec3 refl = waterSky( reflect( - V, N ) ) * uReflTint;
	vec3 col = mix( lit, refl, F * ( uSurfMode > 0.5 && uSurfMode < 1.5 ? 0.35 : 1.0 ) );
	col += uSunIrradiance * waterGGX( N, V, L, rough ) * ( 0.25 + F );
	vec3 foamCol = vec3( 0.9, 0.93, 0.92 ) * ( amb + uSunIrradiance * ( 0.25 + 0.5 * nl ) ) * 0.32;
	col = mix( col, foamCol, foam );
	vec4 fg = ganithaFog( bent );
	col = mix( col, fg.rgb, fg.a );
	gl_FragColor = vec4( col, clamp( alpha, 0.0, 1.0 ) );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

export interface SurfaceUniforms {
  uSurfMode: THREE.IUniform<number>;
  uFlowSpeed: THREE.IUniform<number>;
  uFlowDir: THREE.IUniform<THREE.Vector2>;
  uDeep: THREE.IUniform<THREE.Color>;
  uShallow: THREE.IUniform<THREE.Color>;
  uReflTint: THREE.IUniform<THREE.Color>;
}

export function surfaceUniformsOf(m: THREE.Material): SurfaceUniforms | null {
  return ((m.userData as { surfaceUniforms?: SurfaceUniforms }).surfaceUniforms ?? null) as SurfaceUniforms | null;
}

const DEFAULTS: Record<SurfaceKind, { deep: THREE.ColorRepresentation; shallow: THREE.ColorRepresentation; speed: number; tint: THREE.ColorRepresentation }> = {
  river: { deep: new THREE.Color(0.03, 0.05, 0.032), shallow: new THREE.Color(0.09, 0.085, 0.045), speed: 0.6, tint: new THREE.Color(0.42, 0.52, 0.4) },
  waterfall: { deep: new THREE.Color(0.05, 0.09, 0.085), shallow: new THREE.Color(0.2, 0.24, 0.22), speed: 1.5, tint: new THREE.Color(1, 1, 1) },
  puddle: { deep: new THREE.Color(0.012, 0.011, 0.009), shallow: new THREE.Color(0.03, 0.03, 0.025), speed: 0.02, tint: new THREE.Color(0.85, 0.88, 0.9) },
};

/** A surface material of one kind (one program for all three kinds). */
export function createSurfaceMaterial(kind: SurfaceKind, p: WaterSurfaceParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const d = DEFAULTS[kind];
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const flow3 = p.water?.flow ?? null;
  const flow = p.flow ?? (flow3 ? [flow3[0], flow3[2]] : [0, -1]);
  const fl = Math.hypot(flow[0], flow[1]) || 1;
  const speedParam = Number(p.water?.params?.speed);
  const own: SurfaceUniforms = {
    uSurfMode: { value: MODE[kind] },
    uFlowSpeed: { value: Number.isFinite(speedParam) && speedParam > 0 ? speedParam : d.speed },
    uFlowDir: { value: new THREE.Vector2(flow[0] / fl, flow[1] / fl) },
    uDeep: { value: new THREE.Color(p.deep ?? d.deep) },
    uShallow: { value: new THREE.Color(p.shallow ?? d.shallow) },
    uReflTint: { value: new THREE.Color(d.tint) },
  };
  // All three are 'transparent' so they share one program (three keys programs on opaque vs
  // transparent); the river still writes depth and draws with alpha 1.
  const transparent = true;
  const m = new THREE.ShaderMaterial({
    name: p.name ?? `Water:${kind}`,
    uniforms: {
      ...own,
      ...WaterUniforms,
      uNoiseTex: MaterialUniforms.uNoiseTex,
      uSH9: MaterialUniforms.uSH9,
      uEnvIntensity: MaterialUniforms.uEnvIntensity,
      uSunIrradiance: MaterialUniforms.uSunIrradiance,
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
      uSunDir: s.uSunDir,
      uSunColor: s.uSunColor,
      uTime: s.uTime,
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
    transparent,
    depthWrite: kind === 'river',
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: true,
  });
  if (kind === 'puddle') {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -1;
    m.polygonOffsetUnits = -4;
  }
  m.userData.surfaceUniforms = own;
  m.userData.waterKind = kind;
  m.onBeforeRender = (_r, _s, _c, geometry, object) => {
    prepareWaterGeometry(geometry, kind, own.uFlowDir.value, object);
    onSurfaceDrawn?.(kind, object, geometry);
  };
  return ctx.finish(m, 'surface', {}, 'WaterSurface');
}

/** Hook the water run uses to learn where visible waterfalls and puddles are (Waterfall, Puddles). */
let onSurfaceDrawn: ((kind: SurfaceKind, object: THREE.Object3D, geometry: THREE.BufferGeometry) => void) | null = null;

export function setSurfaceDrawnHook(fn: typeof onSurfaceDrawn): void {
  onSurfaceDrawn = fn;
}

/**
 * Adds aWater and aWaterFlow to a water geometry from its local bounding box (idempotent). Pure apart
 * from the geometry (tests call it on a plane). `flow` is the material's world flow direction; when it
 * is the default, the long axis of the box gives the flow.
 */
export function prepareWaterGeometry(geometry: THREE.BufferGeometry, kind: SurfaceKind, flow: THREE.Vector2 | null, object?: THREE.Object3D): void {
  if (geometry.getAttribute('aWater')) return;
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return;
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  const c = bb.getCenter(new THREE.Vector3());
  const n = pos.count;
  const water = new Float32Array(n * 4);
  const flowAttr = new Float32Array(n * 4);
  // local axes: rivers and puddles lie in xz; waterfalls stand in a vertical plane (y up)
  const longX = size.x >= size.z;
  let fx = 0;
  let fz = -1;
  if (flow && (Math.abs(flow.x) > 1e-3 || Math.abs(flow.y) > 1e-3)) {
    fx = flow.x;
    fz = flow.y;
  }
  if (kind === 'river' && object && (!flow || (flow.x === 0 && flow.y === -1))) {
    // no pack flow: along the long axis of the box, in world space
    const ax = new THREE.Vector3(longX ? 1 : 0, 0, longX ? 0 : 1).transformDirection(object.matrixWorld);
    fx = ax.x;
    fz = ax.z;
    if (fz > 0 || (Math.abs(fz) < 1e-3 && fx > 0)) {
      fx = -fx;
      fz = -fz;
    }
  }
  const fl = Math.hypot(fx, fz) || 1;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i) - c.x;
    const y = pos.getY(i) - c.y;
    const z = pos.getZ(i) - c.z;
    const hx = Math.max(size.x / 2, 1e-6);
    const hy = Math.max(size.y / 2, 1e-6);
    const hz = Math.max(size.z / 2, 1e-6);
    let edge = 0;
    let along = 0.5;
    let across = 0.5;
    if (kind === 'puddle') {
      edge = Math.hypot(x / hx, z / hz);
      along = x / hx * 0.5 + 0.5;
      across = z / hz * 0.5 + 0.5;
    } else if (kind === 'river') {
      const a = longX ? x / hx : z / hz;
      const b = longX ? z / hz : x / hx;
      edge = Math.abs(b);
      along = a * 0.5 + 0.5;
      across = b * 0.5 + 0.5;
    } else {
      // waterfall: v from the bottom (0) to the lip (1); across along the wider horizontal axis
      along = y / hy * 0.5 + 0.5;
      const wideX = size.x >= size.z;
      across = (wideX ? x / hx : z / hz) * 0.5 + 0.5;
      edge = Math.abs(across * 2 - 1);
    }
    water.set([Math.min(1, edge), along, across, 1], i * 4);
    flowAttr.set([fx / fl, fz / fl, 1, 1], i * 4);
  }
  geometry.setAttribute('aWater', new THREE.BufferAttribute(water, 4));
  geometry.setAttribute('aWaterFlow', new THREE.BufferAttribute(flowAttr, 4));
}

/** A plane geometry with the water attributes, for precompile and the dev page. */
export function waterTestGeometry(kind: SurfaceKind): THREE.BufferGeometry {
  const g = kind === 'waterfall' ? new THREE.PlaneGeometry(2, 4) : new THREE.PlaneGeometry(4, 2).rotateX(-Math.PI / 2);
  prepareWaterGeometry(g, kind, new THREE.Vector2(0, -1));
  return g;
}
