// Uniforms shared by every material of the session, as plain { value } objects. Materials reference
// these objects directly (shader.uniforms.uTime = SharedUniforms.uTime), so one write per frame
// updates every program and nothing is ever recompiled to change them.
//
// Writers: Stage (uTime, uResolution every frame), Atmosphere (sun, fog, exposure; WP05),
// CameraDirector and Effects (uSatPulse, uExposureOffset; WP06/WP10), WorldRuntime (wind; WP08),
// RunScene (uCurveOriginZ = runner z every frame; WP06).
import * as THREE from 'three';

export interface SharedUniformSet {
  uTime: { value: number };
  uResolution: { value: THREE.Vector2 };
  uExposure: { value: number };
  /** Additive EV offset (tunnel dip, correct-answer lift), §7.6 and §15. */
  uExposureOffset: { value: number };
  /** 0 = normal, 1 = fully desaturated (fail pull-up, wrong answer). */
  uSatPulse: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uWindStrength: { value: number };
  /** Unit vector from the scene towards the sun. */
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  // Height fog block (§7.1). uFogScale/uFogClamp are the world defaults (1 / 1); gameplay
  // materials own their own scale/clamp uniforms (0.55 / 0.35).
  uFogDensity: { value: number };
  uFogFalloff: { value: number };
  uFogBaseY: { value: number };
  uFogStart: { value: number };
  uFogScale: { value: number };
  uFogClamp: { value: number };
  uFogSky: { value: THREE.Texture | null };
  uFogExposure: { value: number };
  uMieStrength: { value: number };
  uMiePow: { value: number };
  /** Curve strength k (drop = k * d^2); 0 is the kill switch. Must equal CURVE_K of world/Curve.ts. */
  uCurveK: { value: number };
  /** World z of the curve origin (the runner); distance ahead d = uCurveOriginZ - z. */
  uCurveOriginZ: { value: number };
}

export const SharedUniforms: SharedUniformSet = {
  uTime: { value: 0 },
  uResolution: { value: new THREE.Vector2(1, 1) },
  uExposure: { value: 1 },
  uExposureOffset: { value: 0 },
  uSatPulse: { value: 0 },
  uWindDir: { value: new THREE.Vector2(1, 0) },
  uWindStrength: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.35, 0.8, 0.45).normalize() },
  uSunColor: { value: new THREE.Color(1, 0.96, 0.88) },
  uFogDensity: { value: 0 },
  uFogFalloff: { value: 0 },
  uFogBaseY: { value: 0 },
  uFogStart: { value: 8 },
  uFogScale: { value: 1 },
  uFogClamp: { value: 1 },
  uFogSky: { value: null },
  uFogExposure: { value: 1 },
  uMieStrength: { value: 0 },
  uMiePow: { value: 8 },
  uCurveK: { value: 0.00035 },
  uCurveOriginZ: { value: 0 },
};

/** The shared uniforms a material needs, ready to spread into shader.uniforms in onBeforeCompile. */
export function sharedUniformsFor<K extends keyof SharedUniformSet>(...keys: K[]): Pick<SharedUniformSet, K> {
  const out = {} as Pick<SharedUniformSet, K>;
  for (const k of keys) out[k] = SharedUniforms[k];
  return out;
}
