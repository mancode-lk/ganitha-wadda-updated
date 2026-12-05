// lightmap (DESIGN §5.2): chunk lightmaps for World and Terrain, one program for every mode.
//   uLmMode 0  no lightmap: the PMREM gives diffuse IBL (today's legacy kit, pack-less previews)
//           1  planar: top-down lookup by unbent world XZ inside |x| <= 14 m (ground band, track kit)
//           2  UV2: three attribute 'uv1' (glTF TEXCOORD_1) for far terrain, structures, rocks
// RGB = sqrt-encoded indirect irradiance (E = 2 c^2 uLmScale, environment intensity included), A =
// sun visibility V. Lightmapped surfaces turn diffuse IBL off (the bake has it) and occlude the
// specular IBL by lum(E) / uLmOpenSky. The neutral fallback is a 1x1 map (MaterialUniforms).
import { R187_IBL_IRRADIANCE_LINE, inlineChunk, replaceOnce } from '../patch';
import { uniformDecl, varyingDecl, LUMA_GLSL } from './common.glsl';

export const LIGHTMAP_VERTEX_PARS =
  '#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\n' + varyingDecl('vec2', 'vGLmUv1');

export const LIGHTMAP_VERTEX = /* glsl */ `
	vGLmUv1 = uv1;
`;

export const LIGHTMAP_FRAGMENT_PARS =
  varyingDecl('vec2', 'vGLmUv1') +
  uniformDecl('sampler2D', 'uLightmap') +
  uniformDecl('float', 'uLmMode') +
  uniformDecl('float', 'uLmScale') +
  uniformDecl('vec4', 'uLmPlanar') +
  uniformDecl('vec2', 'uLmChunk') +
  uniformDecl('float', 'uLmOpenSky') +
  LUMA_GLSL +
  /* glsl */ `
#ifndef G_F_LIGHTMAP
#define G_F_LIGHTMAP
vec3 gLmIrradiance = vec3( 0.0 );
float gIblDiffuse = 1.0;
float gSpecOcc = 1.0;
// uLmPlanar = ( xMin, xMax, u0, u1 ); uLmChunk = ( chunk start z (world), chunk length ).
void ganithaLightmap( vec3 unbentWorld ) {
	if ( uLmMode < 0.5 ) return;
	vec2 lmUv;
	if ( uLmMode < 1.5 ) {
		float u = uLmPlanar.z + ( unbentWorld.x - uLmPlanar.x ) / ( uLmPlanar.y - uLmPlanar.x ) * ( uLmPlanar.w - uLmPlanar.z );
		float v = ( uLmChunk.x - unbentWorld.z ) / uLmChunk.y;
		lmUv = vec2( u, v );
	} else {
		lmUv = vGLmUv1;
	}
	vec4 lm = texture2D( uLightmap, lmUv );
	gLmIrradiance = 2.0 * lm.rgb * lm.rgb * uLmScale;
	gBakedV = lm.a;
	gIblDiffuse = 0.0;
	gSpecOcc = saturate( ganithaLuma( gLmIrradiance ) / max( uLmOpenSky, 1e-3 ) );
}
#endif
`;

/**
 * Inlines lights_fragment_maps: scales the PMREM diffuse by gIblDiffuse, adds the lightmap (or
 * SH9, set by other families through gLmIrradiance) to the indirect diffuse and occludes the
 * specular IBL by gSpecOcc.
 */
export function patchIndirect(fragment: string, where: string): string {
  let fs = inlineChunk(fragment, 'lights_fragment_maps', where);
  fs = replaceOnce(fs, R187_IBL_IRRADIANCE_LINE, 'iblIrradiance += getIBLIrradiance( geometryNormal ) * gIblDiffuse;', where);
  // After the maps: lightmap / SH9 irradiance, specular occlusion.
  fs = fs.replace(
    '#include <lights_fragment_end>',
    `#if defined( RE_IndirectDiffuse )
	irradiance += gLmIrradiance;
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance *= gSpecOcc;
#endif
#include <lights_fragment_end>`,
  );
  return fs;
}

export const LIGHTMAP_MARKER = 'ganithaLightmap(';
