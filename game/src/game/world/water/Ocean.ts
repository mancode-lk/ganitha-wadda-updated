// The ocean (DESIGN §12.1): Beach, and the City seafront green.
//   Mesh     a camera-relative grid: fine spacing near the shore (40 m out, 140 m along) plus coarse
//            rings to the horizon, ~12k tris (30k on Ultra), bent by the curve chunk. Waves are
//            evaluated in world space (Gerstner, 1/2/3/4 by tier, 0.25-0.45 m), so they never slide.
//   Shading  two scrolling 512² normal maps (Blender Ocean modifier), Schlick Fresnel with the blurred
//            sky blended with a one-time 256² HalfFloat CubeCamera scene probe (captured in the warm-up
//            frame, behind the loading card; Composer tiers only, see the constructor), GGX sun glints
//            plus sparkle (a soft glitter lobe on Direct),
//            shallow turquoise to deep blue from the shore distance and the view angle, sun-facing
//            subsurface tint, foam on the swash line, the breaking bands and the crests. Opaque.
//   Swash    the water line runs up and down the sand; a second, alpha-blended strip darkens the sand
//            it just left (wet sand, sky sheen) and, on Ultra, carries scrolling caustics.
// Draws: 2 (ocean + wet strip). Programs: 1 (both are 'transparent', so they share it; the probe
// capture reuses the Composer's own NoToneMapping programs).
//
//   const ocean = new Ocean(scene, { shoreX: 34, side: 1, preset });   // sea on the +x side of x = 34
//   ocean.update(camera, time);  ...  ocean.dispose();
import * as THREE from 'three';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import { getGradeUniforms } from '../../gfx/Pipeline';
import type { QualityPreset } from '../../gfx/Quality';
import { createMaterial, hasMaterialFamily, registerMaterialFamily, type FamilyContext, type MaterialFamilyDef } from '../../materials/MaterialFactory';
import { CURVE_FRAGMENT_PARS, CURVE_GLSL, FOG_PARS, GRADE_FRAGMENT, GRADE_PARS, SH9_PARS, uniformDecl } from '../../materials/chunks';
import { MaterialUniforms } from '../../materials/uniforms';
import { WATER_GLSL, WaterUniforms } from './shared';

export const OCEAN_FAMILY = 'WaterOceanMaterial';

// ---------------------------------------------------------------- geometry

export interface OceanGridSpec {
  /** Fine spacing across the shore (m): waves roll in along x, so x gets the finer spacing. */
  spacing: number;
  /** Fine spacing along the shore (m). */
  spacingZ: number;
  /** Local x (seaward from the shore line): land overlap and fine extent. */
  xMin: number;
  xFine: number;
  xMax: number;
  /** Local z (relative to the camera): fine range ahead / behind, coarse extents. */
  zFineAhead: number;
  zFineBehind: number;
  zAhead: number;
  zBehind: number;
  /** Coarse growth per step. */
  growth: number;
}

export function oceanGridSpec(major: string): OceanGridSpec {
  // measured: low 5.6k, medium/high 11.5k, ultra 29.8k tris (tests/fx/water.test.ts)
  if (major === 'ultra') return { spacing: 0.8, spacingZ: 1.3, xMin: -9, xFine: 40, xMax: 900, zFineAhead: 140, zFineBehind: 20, zAhead: 900, zBehind: 70, growth: 1.18 };
  if (major === 'low') return { spacing: 2.0, spacingZ: 3.5, xMin: -9, xFine: 40, xMax: 900, zFineAhead: 140, zFineBehind: 20, zAhead: 900, zBehind: 70, growth: 1.3 };
  return { spacing: 1.3, spacingZ: 2.4, xMin: -9, xFine: 40, xMax: 900, zFineAhead: 140, zFineBehind: 20, zAhead: 900, zBehind: 70, growth: 1.25 };
}

/** Fine samples from a to b at `step`, then coarse ones growing by `growth` up to `end` (one axis). */
function axis(a: number, fineEnd: number, end: number, step: number, growth: number): number[] {
  const out: number[] = [];
  const dir = Math.sign(end - a) || 1;
  let v = a;
  out.push(v);
  while ((fineEnd - v) * dir > step * 0.5) {
    v += step * dir;
    out.push(v);
  }
  let s = step;
  while ((end - v) * dir > 1e-3) {
    s *= growth;
    v = (end - v) * dir < s * 1.3 ? end : v + s * dir;
    out.push(v);
  }
  return out;
}

/** The ocean's separable grid (local x seaward, local z along the shore relative to the camera). */
export function oceanGridAxes(spec: OceanGridSpec): { xs: number[]; zs: number[] } {
  const xs = axis(spec.xMin, spec.xFine, spec.xMax, spec.spacing, spec.growth);
  const ahead = axis(0, -spec.zFineAhead, -spec.zAhead, spec.spacingZ, spec.growth).reverse();
  const behind = axis(0, spec.zFineBehind, spec.zBehind, spec.spacingZ, spec.growth).slice(1);
  return { xs, zs: [...ahead, ...behind] };
}

/** Triangles of a grid. */
export function gridTris(xs: number[], zs: number[]): number {
  return (xs.length - 1) * (zs.length - 1) * 2;
}

export function gridGeometry(xs: number[], zs: number[]): THREE.BufferGeometry {
  const nx = xs.length;
  const nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  let k = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      pos[k++] = xs[i];
      pos[k++] = 0;
      pos[k++] = zs[j];
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  k = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      idx[k++] = a;
      idx[k++] = c;
      idx[k++] = b;
      idx[k++] = b;
      idx[k++] = c;
      idx[k++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

// ---------------------------------------------------------------- shader

const VERTEX = /* glsl */ `
#include <common>
${CURVE_GLSL.header}
uniform float uShoreX;
uniform float uSide;
uniform vec2 uLevel;
uniform float uGridZ;
uniform vec4 uWaves[ 4 ];
uniform float uWaterTime;
varying highp vec3 vUnbent;
varying vec3 vN;
varying float vShore;
varying float vCrest;
void main() {
	float lx = position.x;
	// Each row carries its surveyed shoreline displacement in the grid's unused Y component.
	vec3 wp = vec3( uShoreX + position.y + uSide * lx, 0.0, uGridZ + position.z );
	wp.y = mix( uLevel.x, uLevel.y, smoothstep( 0.0, 25.0, lx ) );
	float camD = length( wp.xz - cameraPosition.xz );
	float amp = smoothstep( 2.0, 30.0, lx ) * ( 1.0 - smoothstep( 220.0, 520.0, camD ) );
	vec3 disp = vec3( 0.0 );
	vec3 nrm = vec3( 0.0, 1.0, 0.0 );
	float sumA = 1e-3;
	for ( int i = 0; i < WAVES; i++ ) {
		vec4 wv = uWaves[ i ];
		vec2 d = normalize( wv.xy );
		float k = 6.2831853 / wv.z;
		float c = sqrt( 9.81 / k );
		float a = wv.w * amp;
		float q = 0.55 / ( k * max( wv.w, 1e-3 ) * float( WAVES ) );
		float f = k * ( dot( d, wp.xz ) - c * uWaterTime );
		float cf = cos( f );
		float sf = sin( f );
		disp.x += q * a * d.x * cf;
		disp.z += q * a * d.y * cf;
		disp.y += a * sf;
		nrm.x -= d.x * k * a * cf;
		nrm.z -= d.y * k * a * cf;
		nrm.y -= q * k * a * sf;
		sumA += wv.w;
	}
	wp += disp;
	vCrest = disp.y / sumA;
	vN = normalize( nrm );
	vShore = lx;
	vUnbent = wp;
	wp.y -= ganithaCurveDrop( wp.z );
	gl_Position = projectionMatrix * viewMatrix * vec4( wp, 1.0 );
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
uniform samplerCube uProbe;
uniform float uProbeMix;
uniform float uWaterTime;
uniform float uOceanMode;
uniform float uSide;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uSunIrradiance;
uniform float uGlitter;
uniform float uFoamOn;
uniform float uCaustics;
${GRADE_PARS}
varying highp vec3 vUnbent;
varying vec3 vN;
varying float vShore;
varying float vCrest;

float waterline( float z, float t ) {
	return -2.2 + 1.6 * sin( t * 0.42 + z * 0.031 ) + 0.7 * sin( t * 0.83 + z * 0.113 + 1.3 );
}

void main() {
	float t = uWaterTime;
	float wl = waterline( vUnbent.z, t );
	vec3 bent = ganithaBent( vUnbent );
	vec3 V = normalize( cameraPosition - bent );
	vec3 L = normalize( uSunDir );
	float dist = length( cameraPosition - bent );
	vec3 amb = ganithaSH9( vec3( 0.0, 1.0, 0.0 ) );
	vec3 col;
	float alpha = 1.0;
	if ( uOceanMode > 0.5 ) {
		// ---- wet sand left by the swash (alpha over the sand), Ultra caustics
		if ( vShore >= wl ) discard;
		float wet = smoothstep( wl - 6.0, wl - 0.1, vShore ) * smoothstep( -9.0, -7.0, vShore );
		vec3 Nw = vec3( 0.0, 1.0, 0.0 );
		float F = waterFresnel( max( dot( Nw, V ), 0.0 ), 0.02 );
		col = vec3( 0.05, 0.045, 0.035 ) * amb + waterSky( reflect( - V, Nw ) ) * F * 0.8;
		if ( uCaustics > 0.5 ) {
			vec2 cq = vUnbent.xz * 0.42;
			float c1 = texture2D( uNoiseTex, cq + vec2( t * 0.05, t * 0.03 ) ).a;
			float c2 = texture2D( uNoiseTex, cq * 1.37 - vec2( t * 0.04, - t * 0.02 ) ).a;
			float caust = smoothstep( 0.72, 0.95, 1.0 - abs( c1 - c2 ) * 2.4 );
			col += uSunIrradiance * caust * 0.06 * smoothstep( wl - 3.0, wl, vShore );
		}
		alpha = wet * 0.55;
	} else {
		if ( vShore < wl ) discard;
		float detail = 1.0 - smoothstep( 60.0, 320.0, dist );
		vec2 uv0 = vUnbent.xz / 40.0 + vec2( t * 0.011, - t * 0.007 * uSide );
		vec2 uv1 = vUnbent.xz / 9.0 + vec2( - t * 0.027, t * 0.019 );
		vec3 p0 = waterNormal( uWaterN0, uv0, 0.9 );
		vec3 p1 = waterNormal( uWaterN1, uv1, 0.9 );
		vec3 N = normalize( vN + p0 * mix( 0.35, 1.0, detail ) + p1 * detail );
		float NdV = max( dot( N, V ), 0.0 );
		float depthK = smoothstep( 1.0, 45.0, vShore );
		vec3 water = mix( uShallow, uDeep, depthK );
		water = mix( water, uDeep * 0.75, ( 1.0 - NdV ) * 0.35 * depthK );
		float sss = pow( clamp( dot( V, - L ) * 0.5 + 0.5, 0.0, 1.0 ), 3.0 ) * clamp( vCrest * 0.6 + 0.4, 0.0, 1.0 );
		vec3 lit = water * ( amb + uSunIrradiance * max( dot( N, L ), 0.0 ) * 0.22 ) + uShallow * sss * uSunIrradiance * 0.1;
		vec3 R = reflect( - V, N );
		R.y = abs( R.y );
		vec3 refl = mix( waterSky( R ), textureLod( uProbe, R, 2.0 ).rgb, uProbeMix );
		float F = waterFresnel( NdV, 0.02 );
		col = mix( lit, refl, F );
		float spec = waterGGX( N, V, L, 0.08 );
		float sparkle = step( 0.9, texture2D( uNoiseTex, vUnbent.xz * 0.7 + vec2( t * 0.07, t * 0.05 ) ).a ) * waterGGX( N, V, L, 0.2 );
		col += uSunIrradiance * ( spec * ( 0.25 + F ) + sparkle * 0.35 * uGlitter );
		// foam: the swash line, breaking bands rolling in, crests
		float n = texture2D( uNoiseTex, vUnbent.xz * 0.11 + vec2( 0.0, t * 0.02 ) ).a;
		float shoreFoam = 1.0 - smoothstep( 0.0, 1.6 + 2.2 * n, vShore - wl );
		float band = sin( vShore * 0.9 + t * 1.7 + n * 3.0 ) * 0.5 + 0.5;
		float bands = smoothstep( 0.82, 0.97, band ) * smoothstep( 14.0, 4.0, vShore ) * smoothstep( 0.3, 0.7, n );
		float crest = texture2D( uWaterN0, uv0 ).a * smoothstep( 0.3, 0.85, vCrest ) * detail;
		float foam = clamp( shoreFoam * 0.95 + bands * 0.7 + crest * 0.8, 0.0, 1.0 ) * uFoamOn;
		vec3 foamCol = vec3( 0.92, 0.95, 0.96 ) * ( amb + uSunIrradiance * 0.45 ) * 0.33;
		col = mix( col, foamCol, foam );
	}
	vec4 fg = ganithaFog( bent );
	col = mix( col, fg.rgb, fg.a );
	gl_FragColor = vec4( col, alpha );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

export interface OceanParams {
  /** 'wet' builds the alpha-blended wet-sand strip material. */
  mode?: 'water' | 'wet';
  /** Gerstner waves (default: the tier's count from the session). */
  waves?: number;
  shallow?: THREE.ColorRepresentation;
  deep?: THREE.ColorRepresentation;
  name?: string;
}

export interface OceanUniforms {
  [key: string]: THREE.IUniform;
  uShoreX: THREE.IUniform<number>;
  uSide: THREE.IUniform<number>;
  uLevel: THREE.IUniform<THREE.Vector2>;
  uGridZ: THREE.IUniform<number>;
  uWaves: THREE.IUniform<THREE.Vector4[]>;
  uProbe: THREE.IUniform<THREE.Texture | null>;
  uProbeMix: THREE.IUniform<number>;
  uOceanMode: THREE.IUniform<number>;
  uShallow: THREE.IUniform<THREE.Color>;
  uDeep: THREE.IUniform<THREE.Color>;
  uGlitter: THREE.IUniform<number>;
  uFoamOn: THREE.IUniform<number>;
  uCaustics: THREE.IUniform<number>;
}

/** One set shared by the ocean and its wet strip (they must agree on the shore and the swash). */
function makeOceanUniforms(): OceanUniforms {
  return {
    uShoreX: { value: 34 },
    uSide: { value: 1 },
    uLevel: { value: new THREE.Vector2(0.05, 0.05) },
    uGridZ: { value: 0 },
    // dir.xy, wavelength (m), amplitude (m): swells rolling toward the shore (set by Ocean)
    uWaves: { value: [new THREE.Vector4(-1, 0.15, 19, 0.22), new THREE.Vector4(-1, -0.3, 11, 0.12), new THREE.Vector4(-1, 0.45, 7, 0.07), new THREE.Vector4(-0.8, -0.6, 4.3, 0.04)] },
    uProbe: { value: null },
    uProbeMix: { value: 0 },
    uOceanMode: { value: 0 },
    uShallow: { value: new THREE.Color(0.06, 0.32, 0.3) },
    uDeep: { value: new THREE.Color(0.012, 0.06, 0.11) },
    uGlitter: { value: 0 },
    uFoamOn: { value: 1 },
    uCaustics: { value: 0 },
  };
}

function createOceanMaterial(p: OceanParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const preset = ctx.session.preset;
  const waves = Math.max(1, Math.min(4, p.waves ?? preset.water.waves));
  const own = makeOceanUniforms();
  if (p.shallow) own.uShallow.value.set(p.shallow);
  if (p.deep) own.uDeep.value.set(p.deep);
  own.uOceanMode.value = p.mode === 'wet' ? 1 : 0;
  own.uGlitter.value = preset.bloom.glitterLobe ? 1 : 0.35;
  own.uFoamOn.value = preset.water.foam ? 1 : 0.6;
  own.uCaustics.value = preset.water.caustics ? 1 : 0;
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const wet = p.mode === 'wet';
  const m = new THREE.ShaderMaterial({
    name: p.name ?? (wet ? 'Ocean:wet' : 'Ocean'),
    uniforms: {
      ...own,
      uWaterN0: WaterUniforms.uWaterN0,
      uWaterN1: WaterUniforms.uWaterN1,
      uWaterTime: WaterUniforms.uWaterTime,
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
    // both 'transparent' so the ocean and its wet strip share one program (three keys programs on
    // opaque vs transparent); the ocean itself writes depth and alpha 1, drawn first (renderOrder -1)
    transparent: true,
    depthWrite: !wet,
    side: THREE.FrontSide,
    fog: false,
    toneMapped: true,
  });
  m.userData.oceanUniforms = own;
  return ctx.finish(m, 'ocean', { WAVES: String(waves) }, 'Ocean');
}

export function oceanUniformsOf(m: THREE.Material): OceanUniforms | null {
  return ((m.userData as { oceanUniforms?: OceanUniforms }).oceanUniforms ?? null) as OceanUniforms | null;
}

export const OceanFamily: MaterialFamilyDef<OceanParams> = {
  tags: ['water_ocean'],
  worldSpace: true,
  description: 'Ocean: Gerstner waves, scrolling normal maps, Fresnel sky + scene probe, glints, foam, swash (§12.1)',
  create: (p, ctx) => createOceanMaterial(p ?? {}, ctx),
  precompile: () => [{ params: {}, geometry: () => gridGeometry([0, 1], [0, 1]) }],
};

export function registerOceanFamily(): void {
  if (!hasMaterialFamily(OCEAN_FAMILY)) registerMaterialFamily(OCEAN_FAMILY, OceanFamily);
}

// ---------------------------------------------------------------- runtime

export interface OceanOptions {
  /** World x of the shore line (the swash runs up to ~5 m landward of it). */
  shoreX: number;
  /** Sample the actual shore x at world z, following this level's streamed loop. */
  shoreAtZ?: (worldZ: number) => number;
  /** +1: the sea is on the +x side of the shore line; -1: on the -x side. */
  side: 1 | -1;
  preset: QualityPreset;
  /** Water level near the shore and offshore (m); offshore may sit higher over a flat legacy ground. */
  level?: [number, number];
  /** Wave amplitude scale (0.25-0.45 m in total at 1). */
  waveScale?: number;
}

export class Ocean {
  readonly mesh: THREE.Mesh;
  readonly wet: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly wetMaterial: THREE.ShaderMaterial;
  readonly tris: number;
  private readonly uniforms: OceanUniforms;
  private probe: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCamera: THREE.CubeCamera | null = null;
  private captured = false;
  /** Milliseconds the probe capture took (evidence; §12.1 asks <= 30 ms on the desktop). */
  captureMs = -1;
  private readonly spacing: number;
  private lastShoreGridZ = Number.NaN;

  constructor(
    scene: THREE.Object3D,
    private readonly opts: OceanOptions,
  ) {
    registerOceanFamily();
    const spec = oceanGridSpec(opts.preset.major);
    this.spacing = spec.spacingZ;
    const { xs, zs } = oceanGridAxes(spec);
    this.tris = gridTris(xs, zs);
    this.material = createMaterial<THREE.ShaderMaterial>(OCEAN_FAMILY, { mode: 'water' });
    this.wetMaterial = createMaterial<THREE.ShaderMaterial>(OCEAN_FAMILY, { mode: 'wet' });
    // the wet strip shares the ocean's uniforms except the mode
    this.uniforms = oceanUniformsOf(this.material)!;
    const wu = oceanUniformsOf(this.wetMaterial)!;
    for (const k of ['uShoreX', 'uSide', 'uLevel', 'uGridZ', 'uWaves'] as const) (this.wetMaterial.uniforms as Record<string, THREE.IUniform>)[k] = this.uniforms[k];
    void wu;
    const u = this.uniforms;
    u.uShoreX.value = opts.shoreX;
    u.uSide.value = opts.side;
    const lv = opts.level ?? [0.05, 0.05];
    u.uLevel.value.set(lv[0], lv[1]);
    const ws = opts.waveScale ?? 1;
    for (const w of u.uWaves.value) {
      w.x = -opts.side * Math.abs(w.x);
      w.w *= ws;
    }
    this.mesh = new THREE.Mesh(gridGeometry(xs, zs), this.material);
    this.mesh.name = 'ocean';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    const wetZ = zs.filter((z) => z >= -spec.zFineAhead - 1 && z <= spec.zFineBehind + 1);
    this.wet = new THREE.Mesh(gridGeometry([-9, -6, -3, 0, 1], wetZ.filter((_, i) => i % 2 === 0)), this.wetMaterial);
    this.wet.name = 'ocean wet sand';
    this.wet.frustumCulled = false;
    this.wet.renderOrder = 1;
    if (opts.shoreAtZ) {
      for (const mesh of [this.mesh, this.wet]) {
        (mesh.geometry.getAttribute('position') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
      }
    }
    scene.add(this.mesh, this.wet);
    // The probe renders the scene into a cube render target, which uses the NoToneMapping program
    // variants. The Composer tiers already draw the scene into a target, so they share those programs
    // (measured: 8-16 ms, no new programs). On Direct tiers it compiled every world material again
    // (WP08 Beach, Medium: +36 programs, a 1.35 s capture), so Direct tiers reflect the sky only.
    if (opts.preset.water.sceneProbe && opts.preset.pipeline === 'composer') {
      this.probe = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
      this.probe.texture.name = 'ocean scene probe';
      this.cubeCamera = new THREE.CubeCamera(0.5, 1500, this.probe);
      this.mesh.onBeforeRender = (renderer, sc) => this.captureProbe(renderer, sc);
    } else {
      // a tiny never-rendered cube so the sampler is always bound (mixed out by uProbeMix = 0)
      this.probe = new THREE.WebGLCubeRenderTarget(4, { type: THREE.UnsignedByteType });
    }
    u.uProbe.value = this.probe.texture;
  }

  /**
   * Compiles the scene's programs for the probe's render target (NoToneMapping variants on Direct tiers)
   * at load, so the capture in the warm-up frame only renders (§12.1: <= 30 ms).
   */
  async precompileProbe(renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<void> {
    if (!this.cubeCamera || !this.probe || this.captured) return;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.probe);
    try {
      // Navigation can dispose the scene while an async shader poll is pending.
      renderer.compile(scene, this.cubeCamera.children[0] as THREE.Camera);
    } finally {
      renderer.setRenderTarget(prev);
    }
  }

  /** Once, in the first frame the ocean is drawn (the warm-up frame, behind the loading card). */
  private captureProbe(renderer: THREE.WebGLRenderer, scene: THREE.Object3D): void {
    if (this.captured || !this.cubeCamera) return;
    this.captured = true;
    this.mesh.onBeforeRender = () => undefined;
    const t0 = performance.now();
    const cam = this.cubeCamera;
    const camPos = new THREE.Vector3();
    renderer.getRenderTarget(); // (CubeCamera restores the current target itself)
    const sceneCam = (scene as THREE.Scene).isScene ? scene : null;
    if (!sceneCam) return;
    const z = this.uniforms.uGridZ.value - 30;
    camPos.set((this.opts.shoreAtZ?.(z) ?? this.opts.shoreX) + this.opts.side * 30, 2.5, z);
    cam.position.copy(camPos);
    cam.updateMatrixWorld();
    const wasOcean = this.mesh.visible;
    const wasWet = this.wet.visible;
    this.mesh.visible = false;
    this.wet.visible = false;
    try {
      cam.update(renderer, scene as THREE.Scene);
      this.uniforms.uProbeMix.value = 0.6;
    } catch (e) {
      console.warn('[water] ocean probe capture failed; sky reflection only', e);
    } finally {
      this.mesh.visible = wasOcean;
      this.wet.visible = wasWet;
    }
    this.captureMs = performance.now() - t0;
    // The cube view can compile otherwise unused variants (different shadow/light visibility).
    // Release their material bindings after the enclosing warm-up frame has finished. The run's
    // final warm-up compiles the normal camera variants; texture data and the captured cube remain.
    const materials = new Set<THREE.Material>();
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      for (const m of Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []) materials.add(m);
    });
    queueMicrotask(() => { for (const m of materials) m.dispose(); });
  }

  /** Per frame: the grid follows the camera along the shore (snapped to the fine spacing). */
  update(camera: THREE.Camera): void {
    const gridZ = Math.round(camera.position.z / this.spacing) * this.spacing;
    this.uniforms.uGridZ.value = gridZ;
    const sample = this.opts.shoreAtZ;
    if (!sample || gridZ === this.lastShoreGridZ) return;
    this.lastShoreGridZ = gridZ;
    for (const mesh of [this.mesh, this.wet]) {
      const pos = mesh.geometry.getAttribute('position');
      let previousZ = Number.NaN;
      let dx = 0;
      for (let i = 0; i < pos.count; i++) {
        const z = pos.getZ(i);
        if (z !== previousZ) {
          previousZ = z;
          dx = sample(gridZ + z) - this.opts.shoreX;
        }
        pos.setY(i, dx);
      }
      pos.needsUpdate = true;
    }
  }

  get draws(): number {
    return 2;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.wet.removeFromParent();
    this.mesh.geometry.dispose();
    this.wet.geometry.dispose();
    this.material.dispose();
    this.wetMaterial.dispose();
    this.probe?.dispose();
  }
}
