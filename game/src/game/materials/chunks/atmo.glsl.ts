// cloud, dapple, SH9 (DESIGN §7.4, §5.4, §14.3).
//   cloud   Medium and up (CLOUD_SHADOWS): the shared tileable noise (R) scrolling with the wind
//           multiplies sunVis everywhere (gCloud, read by ganithaSunVis of the shadowmask chunk).
//   dapple  Runner and gameplay objects under partial canopy: a scrolling leaf cookie multiplies the
//           sun term while the probe sunVis is between 0.15 and 0.85 (Jungle, Tea Hills; Medium+).
//   SH9     ganithaSH9(worldNormal): irradiance from the sky's SH9 (three.js order, radiance
//           coefficients) x environment intensity. Foliage, impostors, grass and CharacterPatch use
//           it instead of a LightProbe (which would also light lightmapped surfaces, §5.4).
import { uniformDecl } from './common.glsl';

export const CLOUD_PARS =
  '#ifdef CLOUD_SHADOWS\n' +
  uniformDecl('sampler2D', 'uNoiseTex') +
  uniformDecl('float', 'uCloudStrength') +
  uniformDecl('float', 'uCloudScale') +
  uniformDecl('float', 'uCloudSpeed') +
  uniformDecl('vec2', 'uWindDir') +
  uniformDecl('float', 'uTime') +
  '#endif\n' +
  /* glsl */ `
#ifndef G_F_CLOUD
#define G_F_CLOUD
float ganithaCloud( vec3 unbentWorld ) {
	#ifdef CLOUD_SHADOWS
		vec2 q = unbentWorld.xz * uCloudScale - uWindDir * ( uTime * uCloudSpeed * uCloudScale );
		float c = texture2D( uNoiseTex, q ).r;
		return mix( 1.0, smoothstep( 0.18, 0.82, c ), uCloudStrength );
	#else
		return 1.0;
	#endif
}
#endif
`;

export const DAPPLE_PARS =
  uniformDecl('sampler2D', 'uDappleTex') +
  uniformDecl('float', 'uDappleAmount') +
  uniformDecl('float', 'uProbeSunVis') +
  uniformDecl('vec2', 'uWindDir') +
  uniformDecl('float', 'uTime') +
  /* glsl */ `
#ifndef G_F_DAPPLE
#define G_F_DAPPLE
float ganithaDapple( vec3 unbentWorld ) {
	#ifdef CLOUD_SHADOWS
		float band = smoothstep( 0.1, 0.2, uProbeSunVis ) * ( 1.0 - smoothstep( 0.8, 0.9, uProbeSunVis ) );
		float k = uDappleAmount * band;
		if ( k <= 0.0 ) return 1.0;
		vec2 q = unbentWorld.xz * 0.22 + unbentWorld.y * vec2( 0.07, 0.05 ) - uWindDir * uTime * 0.05;
		float cookie = texture2D( uDappleTex, q ).r;
		return mix( 1.0, cookie, k );
	#else
		return 1.0;
	#endif
}
#endif
`;

export const SH9_PARS =
  uniformDecl('vec3', 'uSH9', 9) +
  uniformDecl('float', 'uEnvIntensity') +
  /* glsl */ `
#ifndef G_F_SH9
#define G_F_SH9
// three.js SphericalHarmonics3.getIrradiance (radiance coefficients -> irradiance E).
vec3 ganithaSH9( vec3 n ) {
	float x = n.x, y = n.y, z = n.z;
	vec3 r = uSH9[ 0 ] * 0.886227;
	r += uSH9[ 1 ] * 2.0 * 0.511664 * y;
	r += uSH9[ 2 ] * 2.0 * 0.511664 * z;
	r += uSH9[ 3 ] * 2.0 * 0.511664 * x;
	r += uSH9[ 4 ] * 2.0 * 0.429043 * x * y;
	r += uSH9[ 5 ] * 2.0 * 0.429043 * y * z;
	r += uSH9[ 6 ] * ( 0.743125 * z * z - 0.247708 );
	r += uSH9[ 7 ] * 2.0 * 0.429043 * x * z;
	r += uSH9[ 8 ] * 0.429043 * ( x * x - y * y );
	return max( r, vec3( 0.0 ) ) * uEnvIntensity;
}
#endif
`;
