// specAA (DESIGN §8.3): anti-shimmer without custom mip chains, on every PBR family.
//   Geometric specular AA (Kaplanyan / Tokuyoshi):
//     v = 0.25 (dot(dFdx(N), dFdx(N)) + dot(dFdy(N), dFdy(N)));  r = sqrt(r^2 + min(2v, 0.18))
//   Roughness widening from normal-map minification (rails, wet asphalt, water, metal), a cheap
//   stand-in for Toksvig, scaled by uRoughWiden (0 off, 1 on: one program for both):
//     lod = log2(max(|dFdx(uv texSize)|, |dFdy(uv texSize)|));  r = max(r, 0.08 clamp(lod, 0, 4))
import { R187_ROUGHNESS_CLAMP_LINE, replaceOnce } from '../patch';
import { uniformDecl } from './common.glsl';

export const SPECAA_PARS =
  uniformDecl('float', 'uRoughWiden') +
  /* glsl */ `
#ifndef G_F_SPECAA
#define G_F_SPECAA
float ganithaSpecAA( float r, vec3 n ) {
	vec3 ndx = dFdx( n );
	vec3 ndy = dFdy( n );
	float v = 0.25 * ( dot( ndx, ndx ) + dot( ndy, ndy ) );
	return sqrt( r * r + min( 2.0 * v, 0.18 ) );
}
float ganithaRoughWiden( float r, vec2 uvTexels ) {
	vec2 dx = dFdx( uvTexels );
	vec2 dy = dFdy( uvTexels );
	float lod = log2( max( max( abs( dx.x ), abs( dx.y ) ), max( abs( dy.x ), abs( dy.y ) ) ) + 1e-6 );
	return max( r, 0.08 * clamp( lod, 0.0, 4.0 ) * uRoughWiden );
}
#endif
`;

/**
 * After three's roughness setup in lights_physical_fragment (lights_physical_fragment is inlined by
 * the caller): `uvTexels` is the expression of the normal-map UV in texels (uv * size), or null.
 */
export function patchSpecAA(fragment: string, uvTexels: string | null, where: string): string {
  const widen = uvTexels ? `\n\tmaterial.roughness = min( ganithaRoughWiden( material.roughness, ${uvTexels} ), 1.0 );` : '';
  return replaceOnce(
    fragment,
    R187_ROUGHNESS_CLAMP_LINE,
    `material.roughness = min( ganithaSpecAA( material.roughness, normal ), 1.0 );${widen}`,
    where,
  );
}

export const SPECAA_MARKER = 'ganithaSpecAA(';
