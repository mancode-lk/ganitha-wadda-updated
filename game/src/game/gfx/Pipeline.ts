// The interface both render pipelines implement (DESIGN §2.2), and the grade hooks shared by them.
//   Direct   (Low, Medium): one forward pass to the 4x MSAA canvas; tone map, LUT, vignette and dither
//            run inside each material (WP05's grade chunk reads GradeHooks.uniforms).
//   Composer (High, Ultra): postprocessing 6.39.6 into an RGBA16F target, N8AO on Ultra, one merged
//            effect pass, then the canvas; gate cards are drawn after it by CardOverlay.
import * as THREE from 'three';
import type { LadderState } from './Dynres';

export interface RenderPipeline {
  readonly kind: 'direct' | 'composer';
  /** Draws the frame (and the overlay scene last: in the main pass on Direct, after post on Composer). */
  render(scene: THREE.Scene, camera: THREE.Camera, overlay: THREE.Scene | null, dt: number): void;
  /** CSS size; the renderer's pixel ratio is already set. */
  setSize(width: number, height: number): void;
  /** 32^3 grade LUT (Data3DTexture). Same size and type swap by uniform only (no recompile). */
  setLut(texture: THREE.Data3DTexture | null): void;
  /** World bloom strength (§10); on Direct it scales the glow sprites. */
  setBloom(strength: number): void;
  /** Composer only: cinematic depth of field (focus distance m, f-stop). No-op on Direct. */
  setDof(on: boolean, focus?: number, fstop?: number): void;
  /** Composer (Ultra) only: radial god rays toward the sun in NDC (-1..1). No-op elsewhere. */
  setGodRays(on: boolean, sunNdc?: THREE.Vector2): void;
  /** Ladder step 6 (Composer): N8AO off, god rays off, bloom levels - 2. */
  setLadder(state: Readonly<LadderState>): void;
  /** Scene depth after the main pass (Composer) for manual depth tests; null on Direct. */
  readonly depthTexture: THREE.Texture | null;
  /** Render target the main pass draws into (null = canvas), for compile-time state matching. */
  readonly mainTarget: THREE.WebGLRenderTarget | null;
  /**
   * Renders one full frame (behind the loading card) with every optional pass enabled, so the shadow
   * depth variants, post-pass programs and texture uploads all exist before play.
   */
  precompile(scene: THREE.Scene, camera: THREE.Camera, overlay?: THREE.Scene | null): void;
  /** Pipeline-owned render targets for the MemoryLedger. */
  renderTargetBytes(): number;
  dispose(): void;
}

export interface GradeUniforms {
  /** 32^3 LUT applied in sRGB after tone mapping. */
  uLut: { value: THREE.Data3DTexture };
  uLutSize: { value: number };
  /** Vignette darkness; the shape matches postprocessing's VignetteEffect (see VIGNETTE_GLSL). */
  uVignette: { value: number };
  uVignetteOffset: { value: number };
  /** Dither amplitude in 1/255 units (interleaved gradient noise). */
  uDither: { value: number };
  /** Direct: glow-sprite strength standing in for bloom. */
  uGlowStrength: { value: number };
}

/** Identity 32^3 RGBA8 LUT (sRGB domain in and out). */
export function createNeutralLut(size = 32): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 4);
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        data[i++] = Math.round((r / (size - 1)) * 255);
        data[i++] = Math.round((g / (size - 1)) * 255);
        data[i++] = Math.round((b / (size - 1)) * 255);
        data[i++] = 255;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.name = 'Neutral LUT';
  tex.needsUpdate = true;
  return tex;
}

/** Vignette darkness and offset used by both pipelines (postprocessing VignetteEffect, technique 0). */
export const VIGNETTE = { darkness: 0.3, offset: 0.35 } as const;

/**
 * The vignette shape of the Composer effect pass, for WP05's Direct grade chunk:
 *   color *= ganithaVignette(uv) with uv = gl_FragCoord.xy / uResolution.
 */
export const VIGNETTE_GLSL = /* glsl */ `
float ganithaVignette( vec2 uv, float darkness, float offset ) {
	float d = distance( uv, vec2( 0.5 ) );
	return smoothstep( 0.8, offset * 0.799, d * ( darkness + offset ) );
}
`;

let neutralLut: THREE.Data3DTexture | null = null;
let gradeUniforms: GradeUniforms | null = null;

/** The shared identity LUT (its GPU copy is released per context; the data stays for re-upload). */
export function getNeutralLut(): THREE.Data3DTexture {
  neutralLut ??= createNeutralLut(32);
  return neutralLut;
}

/**
 * The grade uniform objects of the session. They outlive pipelines and contexts, so materials that
 * reference them (WP05's grade chunk) keep working across RenderHost.recreate().
 */
export function getGradeUniforms(): GradeUniforms {
  gradeUniforms ??= {
    uLut: { value: getNeutralLut() },
    uLutSize: { value: 32 },
    uVignette: { value: VIGNETTE.darkness },
    uVignetteOffset: { value: VIGNETTE.offset },
    uDither: { value: 1 },
    uGlowStrength: { value: 0.6 },
  };
  return gradeUniforms;
}

/**
 * Hooks for the in-material grade on the Direct pipeline (WP05 chunks/grade reads these uniforms and
 * adds PIPELINE_DIRECT to its session defines). The Composer applies the same values in its effect
 * pass, so both pipelines grade alike. The uniform objects are shared by every pipeline (see
 * getGradeUniforms); only the defines differ.
 */
export class GradeHooks {
  readonly uniforms: GradeUniforms = getGradeUniforms();
  readonly defines: Readonly<Record<string, string>>;

  constructor(kind: 'direct' | 'composer') {
    this.defines = kind === 'direct' ? { PIPELINE_DIRECT: '' } : { PIPELINE_COMPOSER: '' };
  }

  get neutralLut(): THREE.Data3DTexture {
    return getNeutralLut();
  }

  dispose(): void {
    // Frees the GPU copy only; the shared uniforms and the LUT data stay for the next pipeline.
    getNeutralLut().dispose();
  }
}
