// CardOverlay (DESIGN §13.3): renders SceneController.overlay (the gate cards) after everything else.
//   Composer tiers: after the composer, straight to the canvas, with renderer.autoClear = false. The
//   canvas has no depth buffer there, so card materials do a manual depth test against the composer's
//   depth texture:  if (cardSceneViewZ(gl_FragCoord.xy) > vViewZ + 0.05) discard;  (view z is
//   negative in front of the camera, so a nearer scene surface has the larger view z).
//   Direct tiers: drawn as the last part of the main pass into the MSAA canvas, depth-tested by the
//   hardware (renderOrder 1000, transparent, depthTest true, depthWrite false); tDepth is null.
// Card materials take `uniforms` (shared { value } objects) and CARD_DEPTH_GLSL.
import * as THREE from 'three';

export interface CardOverlayUniforms {
  /** Composer scene depth (non-linear [0, 1]); null on Direct. */
  tDepth: { value: THREE.Texture | null };
  cameraNear: { value: number };
  cameraFar: { value: number };
  /** Drawing-buffer size in pixels (for gl_FragCoord lookups). */
  resolution: { value: THREE.Vector2 };
}

/** Fragment helper: the scene's view-space z (negative) under this fragment. */
export const CARD_DEPTH_GLSL = /* glsl */ `
uniform sampler2D tDepth;
uniform float cameraNear;
uniform float cameraFar;
uniform vec2 resolution;
float cardSceneViewZ( vec2 fragCoord ) {
	float depth = texture2D( tDepth, fragCoord / resolution ).r;
	float z = depth * 2.0 - 1.0;
	return ( 2.0 * cameraNear * cameraFar ) / ( ( cameraFar - cameraNear ) * z - ( cameraFar + cameraNear ) );
}
`;

let sharedUniforms: CardOverlayUniforms | null = null;

/** The card uniform objects of the session (shared by both pipelines, so they survive recreate()). */
export function getCardOverlayUniforms(): CardOverlayUniforms {
  sharedUniforms ??= {
    tDepth: { value: null },
    cameraNear: { value: 0.25 },
    cameraFar: { value: 1200 },
    resolution: { value: new THREE.Vector2(1, 1) },
  };
  return sharedUniforms;
}

export class CardOverlay {
  readonly uniforms: CardOverlayUniforms = getCardOverlayUniforms();

  constructor(readonly manualDepth: boolean) {}

  /** Draws the overlay scene onto the current canvas contents (no clear). */
  render(renderer: THREE.WebGLRenderer, overlay: THREE.Scene, camera: THREE.Camera, depth: THREE.Texture | null): void {
    const u = this.uniforms;
    u.tDepth.value = this.manualDepth ? depth : null;
    const cam = camera as THREE.PerspectiveCamera;
    if (cam.isPerspectiveCamera || (camera as THREE.OrthographicCamera).isOrthographicCamera) {
      u.cameraNear.value = cam.near;
      u.cameraFar.value = cam.far;
    }
    renderer.getDrawingBufferSize(u.resolution.value);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.render(overlay, camera);
    renderer.autoClear = autoClear;
  }
}
