// Direct pipeline (DESIGN §2.2, Low and Medium): one forward pass straight to the 4x MSAA canvas.
// Tone mapping (Neutral) runs in every material through the renderer; LUT, vignette and dither are
// the in-material grade hooks (GradeHooks, read by WP05's grade chunk). Bloom is faked with glow
// sprites (uGlowStrength). No render targets except the shadow map; no full-screen passes.
// The overlay scene (gate cards) is drawn as the last part of the main pass.
import type * as THREE from 'three';
import { CardOverlay } from './CardOverlay';
import { GradeHooks, type RenderPipeline } from './Pipeline';
import type { LadderState } from './Dynres';
import { PARTICLE_LAYER, SoftDepth } from '../fx/depth';

export class DirectPipeline implements RenderPipeline {
  readonly kind = 'direct' as const;
  readonly grade = new GradeHooks('direct');
  readonly cardOverlay = new CardOverlay(false);
  readonly depthTexture = null;
  readonly mainTarget = null;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  render(scene: THREE.Scene, camera: THREE.Camera, overlay: THREE.Scene | null): void {
    const r = this.renderer;
    SoftDepth.uSoftDepthEnabled.value = 0;
    const mask = camera.layers.mask;
    camera.layers.enable(PARTICLE_LAYER);
    r.setRenderTarget(null);
    try { r.render(scene, camera); } finally { camera.layers.mask = mask; }
    if (overlay && overlay.children.length) this.cardOverlay.render(r, overlay, camera, null);
  }

  setSize(): void {
    // The canvas backbuffer is the only target; the renderer already resized it.
  }

  setLut(texture: THREE.Data3DTexture | null): void {
    this.grade.uniforms.uLut.value = texture ?? this.grade.neutralLut;
  }

  setBloom(strength: number): void {
    this.grade.uniforms.uGlowStrength.value = strength;
  }

  setDof(): void {
    // No DOF on Direct tiers (§3.1).
  }

  setGodRays(): void {
    // No god rays on Direct tiers.
  }

  setLadder(_state: Readonly<LadderState>): void {
    // Step 6 is Composer-only.
  }

  precompile(scene: THREE.Scene, camera: THREE.Camera, overlay?: THREE.Scene | null): void {
    // One real frame: compiles the shadow depth variants and uploads what compile() does not.
    this.render(scene, camera, overlay ?? null);
  }

  renderTargetBytes(): number {
    return 0;
  }

  dispose(): void {
    this.grade.dispose();
  }
}
