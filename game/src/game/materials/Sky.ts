// SkyMaterial (DESIGN §6.3): the runtime sky, drawn by world/SkyDome.ts.
//   Sampling   the gameplay band (azimuth +-60 deg around -z, elevation -6..31.5 deg) inside its area
//              with a 3 deg feathered edge, the 360 deg panorama (-10..80 deg) elsewhere, the IBL
//              equirect (ibl.hdr) above and below the panorama and while textures load.
//   Decode     band and panorama store y = x / (1 + x) as sRGB (the GPU returns y):
//              x = y / (1 - y) / encoding.exposure, y <= 0.995. The IBL is linear radiance.
//   LOD        explicit, from the pixel's angular footprint (no seam at the azimuth wrap, and the
//              tier's skipped mip levels are accounted for by the uploaded size).
//   Sun        analytic HDR disc (0.27 deg, limb darkening I(mu) = 1 - u (1 - mu)) plus the Mie glow
//              sun.color x glow.intensity x pow(max(V.S, 0), glow.power); both from sky.json.
//   Ultra      SKY_DRIFT: slow cloud drift (+-0.5 deg flow offset, two-phase crossfade).
//   Draw state drawn last among opaques, gl_Position.z = gl_Position.w, depthWrite false, LessEqual,
//              never bent by the curve, no fog; tone mapping, exposure and the Direct grade apply.
import * as THREE from 'three';
import { getGradeUniforms } from '../gfx/Pipeline';
import { SharedUniforms } from '../gfx/SharedUniforms';
import { GRADE_FRAGMENT, GRADE_PARS } from './chunks';
import type { FamilyContext, MaterialFamilyDef } from './MaterialFactory';
import { blackTexture } from './uniforms';

const DEG = Math.PI / 180;

export interface SkyUniforms {
  [key: string]: THREE.IUniform;
  uBand: THREE.IUniform<THREE.Texture>;
  uPano: THREE.IUniform<THREE.Texture>;
  uIbl: THREE.IUniform<THREE.Texture>;
  /** azMin, azMax, elMin, elMax in radians. */
  uBandRect: THREE.IUniform<THREE.Vector4>;
  /** elMin, elMax in radians. */
  uPanoEl: THREE.IUniform<THREE.Vector2>;
  /** Texels per radian of the uploaded level 0 (azimuth, elevation). */
  uBandTexPerRad: THREE.IUniform<THREE.Vector2>;
  uPanoTexPerRad: THREE.IUniform<THREE.Vector2>;
  /** (band ready, panorama ready, IBL ready). */
  uHave: THREE.IUniform<THREE.Vector3>;
  uEncExposure: THREE.IUniform<number>;
  uFeather: THREE.IUniform<number>;
  /** Centre radiance of the disc (mean / (1 - u/3)); 0 hides it. */
  uSunDisc: THREE.IUniform<THREE.Vector3>;
  uSunRadius: THREE.IUniform<number>;
  uLimbU: THREE.IUniform<number>;
  uGlowIntensity: THREE.IUniform<number>;
  uGlowPower: THREE.IUniform<number>;
  /** Overall multiplier (1 in game). */
  uSkyGain: THREE.IUniform<number>;
  /** Colour when no texture is ready at all (linear). */
  uSkyFallback: THREE.IUniform<THREE.Color>;
}

const VERTEX = /* glsl */ `
#include <common>
varying vec3 vSkyDir;
void main() {
	vSkyDir = ( modelMatrix * vec4( position, 0.0 ) ).xyz;
	vec4 p = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
	gl_Position = p.xyww;
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
uniform sampler2D uBand;
uniform sampler2D uPano;
uniform sampler2D uIbl;
uniform vec4 uBandRect;
uniform vec2 uPanoEl;
uniform vec2 uBandTexPerRad;
uniform vec2 uPanoTexPerRad;
uniform vec3 uHave;
uniform float uEncExposure;
uniform float uFeather;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSunDisc;
uniform float uSunRadius;
uniform float uLimbU;
uniform float uGlowIntensity;
uniform float uGlowPower;
uniform float uSkyGain;
uniform vec3 uSkyFallback;
uniform float uTime;
${GRADE_PARS}
varying vec3 vSkyDir;

vec3 ganithaSkyDecode( vec3 y ) {
	y = min( y, vec3( 0.995 ) );
	return y / ( 1.0 - y ) / uEncExposure;
}

float ganithaSkyLod( vec2 texPerRad, float pix, float cosEl ) {
	float texels = max( texPerRad.x * pix / cosEl, texPerRad.y * pix );
	return max( log2( max( texels, 1e-6 ) ), 0.0 );
}

void main() {
	vec3 V = normalize( vSkyDir );
	float pix = max( length( dFdx( V ) ), length( dFdy( V ) ) );
	float el = asin( clamp( V.y, -1.0, 1.0 ) );
	float az = atan( V.x, -V.z );
	float cosEl = max( cos( el ), 0.05 );

	vec3 col = uHave.z > 0.5 ? textureLod( uIbl, equirectUv( V ), 0.0 ).rgb : uSkyFallback;

	if ( uHave.y > 0.5 ) {
		float s = atan( V.z, V.x ) * RECIPROCAL_PI2 + 0.5;
		float t = ( uPanoEl.y - el ) / ( uPanoEl.y - uPanoEl.x );
		float wP = smoothstep( uPanoEl.x, uPanoEl.x + uFeather, el ) * ( 1.0 - smoothstep( uPanoEl.y - uFeather, uPanoEl.y, el ) );
		if ( wP > 0.0 ) {
			vec3 pano = ganithaSkyDecode( textureLod( uPano, vec2( s, t ), ganithaSkyLod( uPanoTexPerRad, pix, cosEl ) ).rgb );
			col = mix( col, pano, wP );
		}
	}

	if ( uHave.x > 0.5 ) {
		float w = smoothstep( uBandRect.x, uBandRect.x + uFeather, az ) * ( 1.0 - smoothstep( uBandRect.y - uFeather, uBandRect.y, az ) )
		        * smoothstep( uBandRect.z, uBandRect.z + uFeather, el ) * ( 1.0 - smoothstep( uBandRect.w - uFeather, uBandRect.w, el ) );
		if ( w > 0.0 ) {
			float lodB = ganithaSkyLod( uBandTexPerRad, pix, cosEl );
			float v = ( uBandRect.w - el ) / ( uBandRect.w - uBandRect.z );
			float span = uBandRect.y - uBandRect.x;
			#ifdef SKY_DRIFT
				float ph = uTime * 0.015;
				float f0 = fract( ph );
				float f1 = fract( ph + 0.5 );
				float wA = 1.0 - abs( 2.0 * f0 - 1.0 );
				float drift = 0.0087266;
				float u0 = ( az - drift * ( 2.0 * f0 - 1.0 ) - uBandRect.x ) / span;
				float u1 = ( az - drift * ( 2.0 * f1 - 1.0 ) - uBandRect.x ) / span;
				vec3 band = mix( textureLod( uBand, vec2( u1, v ), lodB ).rgb, textureLod( uBand, vec2( u0, v ), lodB ).rgb, wA );
				band = ganithaSkyDecode( band );
			#else
				vec3 band = ganithaSkyDecode( textureLod( uBand, vec2( ( az - uBandRect.x ) / span, v ), lodB ).rgb );
			#endif
			col = mix( col, band, w );
		}
	}

	// Analytic sun: disc with limb darkening (anti-aliased over a pixel) and the Mie glow.
	float cosT = dot( V, uSunDir );
	if ( cosT > 0.0 ) {
		float theta = asin( min( length( cross( V, uSunDir ) ), 1.0 ) );
		float r = theta / max( uSunRadius, 1e-5 );
		float aa = max( pix / max( uSunRadius, 1e-5 ), 0.02 );
		float edge = 1.0 - smoothstep( 1.0 - aa, 1.0 + aa, r );
		float mu = sqrt( max( 1.0 - min( r * r, 1.0 ), 0.0 ) );
		col += uSunDisc * ( 1.0 - uLimbU * ( 1.0 - mu ) ) * edge;
		col += uSunColor * uGlowIntensity * pow( cosT, uGlowPower );
	}

	gl_FragColor = vec4( min( col * uSkyGain, vec3( 60000.0 ) ), 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

export interface SkyParams {
  band?: THREE.Texture | null;
  pano?: THREE.Texture | null;
  ibl?: THREE.Texture | null;
}

export function createSkyUniforms(): SkyUniforms {
  return {
    uBand: { value: blackTexture() },
    uPano: { value: blackTexture() },
    uIbl: { value: blackTexture() },
    uBandRect: { value: new THREE.Vector4(-60 * DEG, 60 * DEG, -6 * DEG, 31.5 * DEG) },
    uPanoEl: { value: new THREE.Vector2(-10 * DEG, 80 * DEG) },
    uBandTexPerRad: { value: new THREE.Vector2(2816 / (120 * DEG), 896 / (37.5 * DEG)) },
    uPanoTexPerRad: { value: new THREE.Vector2(2560 / (2 * Math.PI), 640 / (90 * DEG)) },
    uHave: { value: new THREE.Vector3(0, 0, 0) },
    uEncExposure: { value: 1 },
    uFeather: { value: 3 * DEG },
    uSunDisc: { value: new THREE.Vector3(0, 0, 0) },
    uSunRadius: { value: 0.27 * DEG },
    uLimbU: { value: 0.6 },
    uGlowIntensity: { value: 0 },
    uGlowPower: { value: 512 },
    uSkyGain: { value: 1 },
    uSkyFallback: { value: new THREE.Color(0.45, 0.6, 0.8) },
  };
}

export function skyUniformsOf(m: THREE.Material): SkyUniforms | null {
  return ((m.userData as { skyUniforms?: SkyUniforms }).skyUniforms ?? null) as SkyUniforms | null;
}

function createSky(p: SkyParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const u = createSkyUniforms();
  if (p.band) u.uBand.value = p.band;
  if (p.pano) u.uPano.value = p.pano;
  if (p.ibl) u.uIbl.value = p.ibl;
  const g = getGradeUniforms();
  const s = SharedUniforms;
  const m = new THREE.ShaderMaterial({
    name: 'SkyMaterial',
    uniforms: {
      ...u,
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
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    fog: false,
    toneMapped: true,
  });
  m.userData.skyUniforms = m.uniforms as SkyUniforms;
  return ctx.finish(m, 'dome');
}

export const SkyMaterialFamily: MaterialFamilyDef<SkyParams> = {
  tags: ['sky'],
  worldSpace: false,
  description: 'Photographic sky band + panorama + IBL fallback, analytic sun disc and Mie glow',
  create: createSky,
  precompile: () => [{ params: {}, geometry: () => new THREE.BoxGeometry(2, 2, 2) }],
};
