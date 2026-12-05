// Shared parts of the water shaders (DESIGN §12): textures, uniforms and GLSL helpers used by the
// ocean (Ocean.ts) and the surface program of rivers, waterfalls and puddles (surface.ts).
//
// Normal maps: public/common/water/ocean_n0.ktx2 (40 m swell) and ocean_n1.ktx2 (9 m chop), 512²,
// tileable, from Blender's Ocean modifier (scripts/blender/ocean_maps.py); RGB = normal (OpenGL,
// x east, y north), A = crest foam. Until they load, a flat normal stands in (no recompile on swap).
import * as THREE from 'three';
import type { RenderHost } from '../../gfx/RenderHost';
import { flatNormalTexture } from '../../materials/uniforms';

export interface WaterUniformSet {
  [key: string]: THREE.IUniform;
  uWaterN0: THREE.IUniform<THREE.Texture>;
  uWaterN1: THREE.IUniform<THREE.Texture>;
  /** Visual clock (s) for scrolling (the run's frame.time; paused with the game). */
  uWaterTime: THREE.IUniform<number>;
}

export const WaterUniforms: WaterUniformSet = {
  uWaterN0: { value: flatNormalTexture() },
  uWaterN1: { value: flatNormalTexture() },
  uWaterTime: { value: 0 },
};

export const WATER_MAPS = { n0: 'common/water/ocean_n0.ktx2', n1: 'common/water/ocean_n1.ktx2' } as const;

let mapsPromise: Promise<void> | null = null;
let mapsHost: RenderHost | null = null;

/** Loads both normal maps once per host (tileable: repeat wrap, tier anisotropy). */
export function loadWaterMaps(host: RenderHost | null, base = './'): Promise<void> {
  if (!host) return Promise.resolve();
  if (!mapsPromise || mapsHost !== host) {
    mapsHost = host;
    const major = host.preset.major;
    const aniso = Math.min(host.renderer.capabilities.getMaxAnisotropy(), major === 'low' ? 2 : major === 'medium' ? 4 : 8);
    const load = (url: string): Promise<THREE.Texture | null> =>
      host.loaders.loadKTX2(`${base}${url}`, 'vfx').then(
        (t) => {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = aniso;
          t.colorSpace = THREE.NoColorSpace;
          t.needsUpdate = true;
          return t as THREE.Texture;
        },
        (e: unknown) => {
          console.warn('[water] normal map failed', url, e);
          return null;
        },
      );
    mapsPromise = Promise.all([load(WATER_MAPS.n0), load(WATER_MAPS.n1)]).then(([a, b]) => {
      if (a) WaterUniforms.uWaterN0.value = a;
      if (b) WaterUniforms.uWaterN1.value = b;
      if (!a || !b) mapsPromise = null;
    });
  }
  return mapsPromise;
}

/** GLSL: sun GGX specular, Schlick Fresnel, blurred-sky reflection and a normal-map sampler. */
export const WATER_GLSL = /* glsl */ `
#ifndef G_F_WATER
#define G_F_WATER
float waterFresnel( float NdotV, float f0 ) {
	return f0 + ( 1.0 - f0 ) * pow( 1.0 - clamp( NdotV, 0.0, 1.0 ), 5.0 );
}
float waterGGX( vec3 N, vec3 V, vec3 L, float rough ) {
	vec3 H = normalize( V + L );
	float a = rough * rough;
	float a2 = a * a;
	float nh = max( dot( N, H ), 0.0 );
	float d = nh * nh * ( a2 - 1.0 ) + 1.0;
	float D = a2 / ( 3.1415927 * d * d );
	float nl = max( dot( N, L ), 0.0 );
	float nv = max( dot( N, V ), 0.05 );
	return min( D * nl / ( 4.0 * nv + 1e-3 ), 64.0 );
}
vec3 waterSky( vec3 R ) {
	R.y = max( R.y, 0.02 );
	return textureLod( uFogSky, equirectUv( normalize( R ) ), 0.0 ).rgb * uFogExposure;
}
// Tangent-space normal (x east, y north) to world (x, z = -north, y up), with strength k.
vec3 waterNormal( sampler2D tex, vec2 uv, float k ) {
	vec3 n = texture2D( tex, uv ).xyz * 2.0 - 1.0;
	return vec3( n.x * k, 0.0, - n.y * k );
}
#endif
`;
