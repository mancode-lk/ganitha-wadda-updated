// fog (DESIGN §7.1): height fog with the blurred sky as its colour, plus a Mie lobe toward the sun.
// Replaces three's fog in every factory material (material.fog stays false). Per vertex on Low
// (FOG_PER_VERTEX), per pixel on Medium and up (FOG_PER_PIXEL); on Ultra (FOG_NOISE) the optical
// depth is modulated by two octaves of the shared scrolling noise. Applied in linear HDR before tone
// mapping. uFogScale / uFogClamp are bound by the material: the world binds the shared 1 / 1,
// gameplay objects their own 0.55 / 0.35 (R6). Gate cards and beacons have no fog.
import { uniformDecl, varyingDecl } from './common.glsl';

/** Uniforms and ganithaFog(); valid in both stages (texture fetches use explicit LOD). */
export const FOG_PARS =
  uniformDecl('float', 'uFogDensity') +
  uniformDecl('float', 'uFogFalloff') +
  uniformDecl('float', 'uFogBaseY') +
  uniformDecl('float', 'uFogStart') +
  uniformDecl('float', 'uFogScale') +
  uniformDecl('float', 'uFogClamp') +
  uniformDecl('float', 'uFogExposure') +
  uniformDecl('float', 'uMieStrength') +
  uniformDecl('float', 'uMiePow') +
  uniformDecl('sampler2D', 'uFogSky') +
  uniformDecl('vec3', 'uSunDir') +
  uniformDecl('vec3', 'uSunColor') +
  '#ifdef FOG_NOISE\n' +
  uniformDecl('sampler2D', 'uNoiseTex') +
  uniformDecl('float', 'uTime') +
  '#endif\n' +
  /* glsl */ `
#ifndef G_F_FOG
#define G_F_FOG
// rgb = fog colour (linear radiance), a = fog amount f (0..uFogClamp). DESIGN §7.1, literally.
vec4 ganithaFog( vec3 wPos ) {
	vec3  ray  = wPos - cameraPosition;  float dist = max( length( ray ), 1e-4 );  vec3 V = ray / dist;
	float d    = max( dist - uFogStart, 0.0 );
	float k    = uFogFalloff;
	float dy   = V.y * d;
	float line = abs( k * dy ) > 1e-3 ? ( 1.0 - exp( - k * dy ) ) / ( k * dy ) : 1.0;
	float od   = uFogDensity * exp( - k * max( cameraPosition.y - uFogBaseY, 0.0 ) ) * d * line;
	#ifdef FOG_NOISE
		vec2 fq = wPos.xz * 0.0125 + vec2( uTime * 0.011, uTime * 0.006 );
		float fn = textureLod( uNoiseTex, fq, 0.0 ).a * 0.62 + textureLod( uNoiseTex, fq * 2.71 + 0.37, 0.0 ).a * 0.38;
		od *= 0.55 + 0.9 * fn;
	#endif
	float f    = min( ( 1.0 - exp( - od ) ) * uFogScale, uFogClamp );
	vec3  fc   = textureLod( uFogSky, equirectUv( V ), 0.0 ).rgb * uFogExposure
	           + uSunColor * pow( max( dot( V, uSunDir ), 0.0 ), uMiePow ) * uMieStrength;
	return vec4( fc, f );
}
#endif
`;

/** Varying for per-vertex fog (both stages). */
export const FOG_VARYING = `#ifdef FOG_PER_VERTEX\n${varyingDecl('vec4', 'vGFog')}#endif\n`;

/** Vertex body after the curve-patched project_vertex: per-vertex fog from the bent position. */
export const FOG_VERTEX = /* glsl */ `
#ifdef FOG_PER_VERTEX
	vGFog = ganithaFog( curveWorldPosition.xyz );
#endif
`;

/**
 * Fragment (before tonemapping_fragment): blends gl_FragColor toward the fog colour. `bentPos` is
 * the expression of the bent world position (only evaluated per pixel).
 */
export function fogFragment(bentPos: string): string {
  return /* glsl */ `
	#ifdef FOG_PER_VERTEX
		vec4 gFog = vGFog;
	#else
		vec4 gFog = ganithaFog( ${bentPos} );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, gFog.rgb, gFog.a );
`;
}

/** Additive materials fade out with the fog instead of turning into it. */
export function fogFragmentAdditive(bentPos: string): string {
  return /* glsl */ `
	#ifdef FOG_PER_VERTEX
		vec4 gFog = vGFog;
	#else
		vec4 gFog = ganithaFog( ${bentPos} );
	#endif
	gl_FragColor.rgb *= 1.0 - gFog.a;
`;
}

/** Marker every fogged program contains (tests check world-space families for it). */
export const FOG_MARKER = 'ganithaFog(';
