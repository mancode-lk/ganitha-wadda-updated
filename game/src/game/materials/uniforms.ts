// Session-wide uniforms of the material factory, as plain { value } objects shared by every factory
// program (like gfx/SharedUniforms). One write updates every material; nothing recompiles.
//
// Writers: Atmosphere (SH9, environment intensity, horizon colour, cloud strength, open-sky lum,
//          noise textures), MaterialFactory.configureMaterialSession (shadowmask distance),
//          WP08 (dusk, wind gust), WP06/CameraDirector (cinematic fill through CharacterPatch).
import * as THREE from 'three';

function solidTexture(r: number, g: number, b: number, a: number, srgb: boolean, name: string): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.name = name;
  t.needsUpdate = true;
  return t;
}

let white: THREE.DataTexture | null = null;
let flatNormal: THREE.DataTexture | null = null;
let midNoise: THREE.DataTexture | null = null;
let black: THREE.DataTexture | null = null;

/** 1x1 white (linear): ORM placeholder, cookie and mask placeholder. */
export function whiteTexture(): THREE.DataTexture {
  white ??= solidTexture(255, 255, 255, 255, false, 'factory white');
  return white;
}

/** 1x1 flat tangent normal (and normal+height with height 0.5). */
export function flatNormalTexture(): THREE.DataTexture {
  flatNormal ??= solidTexture(128, 128, 255, 128, false, 'factory flat normal');
  return flatNormal;
}

/** 1x1 mid-grey noise placeholder (every channel 0.5) until public/common/noise loads. */
export function midNoiseTexture(): THREE.DataTexture {
  midNoise ??= solidTexture(128, 128, 128, 128, false, 'factory noise placeholder');
  return midNoise;
}

/** 1x1 transparent black. */
export function blackTexture(): THREE.DataTexture {
  black ??= solidTexture(0, 0, 0, 0, false, 'factory black');
  return black;
}

/** A 1x1 sRGB albedo placeholder of a colour (alpha = roughness or coverage). */
export function albedoPlaceholder(color: THREE.ColorRepresentation, alpha = 0.8): THREE.DataTexture {
  const c = new THREE.Color(color);
  const s = c.clone().convertLinearToSRGB();
  return solidTexture(Math.round(s.r * 255), Math.round(s.g * 255), Math.round(s.b * 255), Math.round(alpha * 255), true, 'factory albedo placeholder');
}

export interface MaterialUniformSet {
  /** Sky SH9 (three.js order, radiance coefficients, calibrated units). */
  uSH9: { value: THREE.Vector3[] };
  /** sky.json environment.intensity (multiplies SH9 like the PMREM). */
  uEnvIntensity: { value: number };
  /** Distance shadowmask D (High 35 m, Ultra 60 m), §5.3. */
  uShadowmaskD: { value: number };
  /**
   * public/common/noise/tile.png: R cloud shadows, G wind gusts, B macro variation, A fine noise
   * (fog density on Ultra, mist sheets). Tileable, linear.
   */
  uNoiseTex: { value: THREE.Texture };
  /** public/common/noise/detail_normal.png: RG tangent normal (rebuild z), tileable (High+). */
  uDetailNormal: { value: THREE.Texture };
  /** public/common/noise/dapple.png: canopy leaf cookie (R), tileable. */
  uDappleTex: { value: THREE.Texture };
  /** Cloud shadow strength (0 off .. 1 full), scale (1/m) and drift speed (m/s along the wind). */
  uCloudStrength: { value: number };
  uCloudScale: { value: number };
  uCloudSpeed: { value: number };
  /** Horizon sky colour (linear radiance) for rims (CharacterPatch, gameplay). */
  uHorizonColor: { value: THREE.Color };
  /** lum(E) of an open up-facing surface (uLmOpenSky, §5.2): specular occlusion from lightmaps. */
  uLmOpenSky: { value: number };
  /** 0 day .. 1 dusk: emissive windows, lamp heads (City finale). */
  uDusk: { value: number };
  /** 1x1 lightmap of the neutral fallback (rgb sqrt-encoded up irradiance, a = 1). */
  uNeutralLightmap: { value: THREE.Texture };
  /** Sun colour x intensity (irradiance on a sun-facing plane): translucency, impostors, grass. */
  uSunIrradiance: { value: THREE.Color };
}

export const MaterialUniforms: MaterialUniformSet = {
  uSH9: { value: Array.from({ length: 9 }, (_, i) => (i === 0 ? new THREE.Vector3(0.6, 0.65, 0.7) : new THREE.Vector3())) },
  uEnvIntensity: { value: 1 },
  uShadowmaskD: { value: 35 },
  uNoiseTex: { value: midNoiseTexture() },
  uDetailNormal: { value: flatNormalTexture() },
  uDappleTex: { value: whiteTexture() },
  uCloudStrength: { value: 0 },
  uCloudScale: { value: 1 / 160 },
  uCloudSpeed: { value: 3 },
  uHorizonColor: { value: new THREE.Color(0.35, 0.38, 0.42) },
  uLmOpenSky: { value: 1 },
  uDusk: { value: 0 },
  uNeutralLightmap: { value: solidTexture(189, 196, 209, 255, false, 'neutral lightmap') },
  uSunIrradiance: { value: new THREE.Color(2.2, 2.1, 1.9) },
};

/** Sets uSH9 from 27 floats or 9 [r, g, b] triplets (sky.json sh9.coefficients). */
export function setSH9(coefficients: ReadonlyArray<number> | ReadonlyArray<ReadonlyArray<number>>): void {
  const out = MaterialUniforms.uSH9.value;
  for (let i = 0; i < 9; i++) {
    const c = coefficients[i] as unknown;
    if (Array.isArray(c)) out[i].set(Number(c[0]) || 0, Number(c[1]) || 0, Number(c[2]) || 0);
    else {
      const flat = coefficients as ReadonlyArray<number>;
      out[i].set(Number(flat[i * 3]) || 0, Number(flat[i * 3 + 1]) || 0, Number(flat[i * 3 + 2]) || 0);
    }
  }
}

/**
 * Irradiance from the SH9 (three.js SphericalHarmonics3 radiance coefficients) for a world normal,
 * multiplied by the environment intensity: the CPU twin of the shader's ganithaSH9().
 */
export function sh9Irradiance(normal: THREE.Vector3, out = new THREE.Color()): THREE.Color {
  const sh = new THREE.SphericalHarmonics3();
  for (let i = 0; i < 9; i++) sh.coefficients[i].copy(MaterialUniforms.uSH9.value[i]);
  const v = sh.getIrradianceAt(normal, new THREE.Vector3());
  return out.setRGB(v.x, v.y, v.z).multiplyScalar(MaterialUniforms.uEnvIntensity.value);
}
