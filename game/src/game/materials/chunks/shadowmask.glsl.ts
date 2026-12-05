// shadowmask (DESIGN §5.3): combines the baked sun visibility V with the real-time shadow per tier.
//   Low     (no define):        sunVis = bakedV                       (no shadow map)
//   Medium  (SHADOWMASK_MIN):   sunVis = min( bakedV, rt )            (DirectionalLight 1024)
//   High+   (SHADOWMASK_DIST):  sunVis = mix( rt, bakedV, smoothstep( 0.8 D, D, viewDepth ) )
// then x cloud shadow (§7.4, Medium and up). bakedV is the lightmap alpha on static surfaces, the
// instance attribute on scatter and the probe value on gameplay objects; each family writes it to
// gBakedV before the lights (default 1). Patch points are the r187 lights_fragment_begin lines
// (patch.ts R187_*), inlined and replaced in place.
import {
  R187_DIR_INFO_LINE,
  R187_DIR_SHADOW_LINE,
  R187_SUN_INFO_LINE,
  R187_SUN_SHADOW_LINE,
  inlineChunk,
  replaceOnce,
} from '../patch';
import { uniformDecl } from './common.glsl';

/** Globals and ganithaSunVis(); after #include <common> in the fragment. */
export const SHADOWMASK_PARS =
  uniformDecl('float', 'uShadowmaskD') +
  /* glsl */ `
#ifndef G_F_SHADOWMASK
#define G_F_SHADOWMASK
float gBakedV = 1.0;
float gCloud = 1.0;
float ganithaSunVis( float rt ) {
	float v;
	#if defined( SHADOWMASK_DIST )
		v = mix( rt, gBakedV, smoothstep( 0.8 * uShadowmaskD, uShadowmaskD, vViewPosition.z ) );
	#elif defined( SHADOWMASK_MIN )
		v = min( gBakedV, rt );
	#else
		v = gBakedV;
	#endif
	return v * gCloud;
}
// The light has no real-time shadow in this program: apply the baked part only.
void ganithaBakedSunDir( inout IncidentLight light ) {
	#if !( defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0 )
		light.color *= ganithaSunVis( 1.0 );
	#endif
}
void ganithaBakedSunCsm( inout IncidentLight light ) {
	#if !( defined( USE_SHADOWMAP ) && NUM_SUN_LIGHT_SHADOWS > 0 )
		light.color *= ganithaSunVis( 1.0 );
	#endif
}
#endif
`;

/**
 * Inlines lights_fragment_begin and replaces its shadow lines. Every factory lit material (World,
 * Terrain, Foliage, Decal, CharacterPatch) runs this on its fragment shader. The sun is the only
 * directional light of a game scene (gfx ShadowRig), so the mask applies to every directional term.
 */
export function patchShadowmask(fragment: string, where: string): string {
  let fs = inlineChunk(fragment, 'lights_fragment_begin', where);
  fs = replaceOnce(
    fs,
    R187_DIR_SHADOW_LINE,
    R187_DIR_SHADOW_LINE.replace('directLight.color *= ( directLight.visible', 'directLight.color *= ganithaSunVis( ( directLight.visible').replace(
      ': 1.0;',
      ': 1.0 );',
    ),
    where,
  );
  fs = replaceOnce(
    fs,
    R187_SUN_SHADOW_LINE,
    R187_SUN_SHADOW_LINE.replace('directLight.color *= ( directLight.visible', 'directLight.color *= ganithaSunVis( ( directLight.visible').replace(
      ': 1.0;',
      ': 1.0 );',
    ),
    where,
  );
  fs = replaceOnce(fs, R187_DIR_INFO_LINE, `${R187_DIR_INFO_LINE}\n\t\tganithaBakedSunDir( directLight );`, where);
  fs = replaceOnce(fs, R187_SUN_INFO_LINE, `${R187_SUN_INFO_LINE}\n\t\tganithaBakedSunCsm( directLight );`, where);
  return fs;
}

export const SHADOWMASK_MARKER = 'ganithaSunVis(';
