// wind (DESIGN §11.4): vertex sway for foliage, grass and their shadow-depth variants.
// Inputs: shared uWindDir / uWindStrength / uTime, the gust noise (shared tileable noise, G) at the
// instance position, and the species' COLOR_0: R trunk flex (normalised height^2), G phase,
// B leaf-flutter mask, A baked AO. About 12-20 ALU per vertex.
//   gust  = texture(uGust, instPos.xz * 0.02 - uWindDir * uTime * 0.15).r
//   sway  = (0.6 sin(uTime 0.6 + instPhase 2pi) + gust) vc.r uWindStrength;  pos.xz += uWindDir sway
//   pos  += normal 0.03 sin(uTime 6 + vc.g 20) vc.b uWindStrength          (leaf flutter)
// Palm fronds bend along the frond, driven by uv.x, up to +-0.25 rad (WIND_PALM, uWindPalm = 1).
import { uniformDecl } from './common.glsl';

export const WIND_PARS =
  uniformDecl('vec2', 'uWindDir') +
  uniformDecl('float', 'uWindStrength') +
  uniformDecl('float', 'uTime') +
  uniformDecl('sampler2D', 'uNoiseTex') +
  uniformDecl('float', 'uWindPalm') +
  /* glsl */ `
#ifndef G_F_WIND
#define G_F_WIND
// pos: object-space position (before the instance matrix), n: object normal, vc: COLOR_0,
// instPos: instance origin in world space, instPhase: 0..1 seed, frond: uv.x along a palm frond.
vec3 ganithaWind( vec3 pos, vec3 n, vec4 vc, vec3 instPos, float instPhase, float frond ) {
	float gust = textureLod( uNoiseTex, instPos.xz * 0.02 - uWindDir * uTime * 0.15, 0.0 ).g;
	float sway = ( 0.6 * sin( uTime * 0.6 + instPhase * 6.283 ) + gust ) * vc.r * uWindStrength;
	pos.xz += uWindDir * sway;
	pos += n * 0.03 * sin( uTime * 6.0 + vc.g * 20.0 ) * vc.b * uWindStrength;
	// Palm fronds: an extra bend that grows along the frond (uv.x), at most 0.25 rad.
	float bend = clamp( sway * 0.8 + 0.12 * sin( uTime * 1.7 + instPhase * 9.0 ) * uWindStrength, -0.25, 0.25 ) * frond * frond * uWindPalm;
	pos.y -= bend * frond * 0.6;
	return pos;
}
#endif
`;

export const WIND_MARKER = 'ganithaWind(';
