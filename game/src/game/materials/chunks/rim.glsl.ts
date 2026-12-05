// rim, probe (DESIGN §5.4, §14.3, R6): the lighting extras of the runner and the gameplay objects.
//   probe  uSunVis, uSkyVis, uLocalLight (rgb), uBounce (rgb): the baked track probe strip sampled
//          on the CPU every frame (runner) or per instance (gameplay, WP09).
//   rim    pow(1 - N.V, 3) x horizon sky colour x uRimStrength (0.45, x 1.6 when backlit). It
//          separates the silhouette from busy photoreal ground.
import { uniformDecl } from './common.glsl';

export const PROBE_PARS =
  uniformDecl('float', 'uSunVis') +
  uniformDecl('float', 'uSkyVis') +
  uniformDecl('vec3', 'uLocalLight') +
  uniformDecl('vec3', 'uBounce');

export const RIM_PARS =
  uniformDecl('vec3', 'uHorizonColor') +
  uniformDecl('float', 'uRimStrength') +
  /* glsl */ `
#ifndef G_F_RIM
#define G_F_RIM
vec3 ganithaRim( vec3 n, vec3 viewDir ) {
	float f = 1.0 - saturate( dot( n, viewDir ) );
	return uHorizonColor * ( f * f * f ) * uRimStrength;
}
#endif
`;

export const RIM_MARKER = 'ganithaRim(';
