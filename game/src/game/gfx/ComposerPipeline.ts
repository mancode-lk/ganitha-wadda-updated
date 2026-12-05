// Composer pipeline (High and Ultra), with a shared scene-effects shader:
//   RenderPass into an RGBA16F (HalfFloat) target
//   -> one scene-effects pass: view-space SSAO and god rays on Ultra, cinematic DOF on High/Ultra.
//      Uniform switches preserve the program across modes; SSAO is off during DOF.
//   -> one merged EffectPass: SMAA (medium on High, high on Ultra), mipmap bloom (5 levels, 6 on Ultra),
//      anamorphic streak (Ultra), Neutral tone mapping, 32^3 LUT, vignette 0.3, grain 0.035 (Ultra),
//      dithering (three's dithering after the sRGB encode)
//   -> canvas. CardOverlay then draws the gate cards straight to the canvas (manual depth test).
// The renderer's own tone mapping is off here; the effect pass tone maps.
// Nothing here recompiles after warm-up: passes toggle by `enabled`, the LUT swaps by uniform, and the
// ladder changes only bloom levels (render-target count) and uniform/pass enables.
import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectAttribute,
  EffectComposer,
  EffectPass,
  LUT3DEffect,
  Pass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing';
import { CardOverlay } from './CardOverlay';
import { GradeHooks, VIGNETTE, type RenderPipeline } from './Pipeline';
import type { LadderState } from './Dynres';
import type { QualityPreset } from './Quality';
import { MemoryLedger } from './MemoryLedger';
import { SharedUniforms } from './SharedUniforms';
import { PARTICLE_LAYER, SoftDepth } from '../fx/depth';
import { shareBloomProgram } from './SharedBloomProgram';

/** Draw particles after RenderPass has copied opaque depth; never sample an attached texture. */
class SoftParticlesPass extends Pass {
  constructor(private readonly current: () => { scene: THREE.Scene; camera: THREE.Camera }) {
    super('SoftParticlesPass');
    this.needsSwap = false;
    this.needsDepthTexture = true;
  }
  override setDepthTexture(texture: THREE.Texture): void { SoftDepth.uSoftDepth.value = texture; }
  override render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget): void {
    const { scene, camera } = this.current();
    const mask = camera.layers.mask, background = scene.background, autoClear = renderer.autoClear;
    const perspective = camera as THREE.PerspectiveCamera;
    SoftDepth.uSoftCamera.value.set(perspective.near, perspective.far);
    SoftDepth.uSoftDepthEnabled.value = SoftDepth.uSoftDepth.value ? 1 : 0;
    try {
      camera.layers.set(PARTICLE_LAYER);
      scene.background = null;
      renderer.autoClear = false;
      renderer.setRenderTarget(inputBuffer);
      renderer.render(scene, camera);
    } finally {
      camera.layers.mask = mask;
      scene.background = background;
      renderer.autoClear = autoClear;
    }
  }
}

/** The same recovery pulse as the direct pipeline, applied once after the colour grade. */
class SaturationPulseEffect extends Effect {
  constructor() {
    super('SaturationPulseEffect', /* glsl */ `
      uniform float saturationPulse;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        float grey = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        outputColor = vec4(mix(inputColor.rgb, vec3(grey), clamp(saturationPulse, 0.0, 1.0)), inputColor.a);
      }`, {
        blendFunction: BlendFunction.SRC,
        uniforms: new Map([['saturationPulse', new THREE.Uniform(0)]]),
      });
  }
  update(): void {
    this.uniforms.get('saturationPulse')!.value = SharedUniforms.uSatPulse.value;
  }
}

/** Horizontal smear of the bloom texture (sun, lamps): the Ultra anamorphic streak. */
class AnamorphicStreakEffect extends Effect {
  constructor(bloomTexture: THREE.Texture) {
    super(
      'AnamorphicStreakEffect',
      /* glsl */ `
      uniform sampler2D tBloom;
      uniform float strength;
      uniform float spread;
      uniform vec3 tint;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 acc = vec3(0.0);
        float wsum = 0.0;
        for (int i = -6; i <= 6; i++) {
          float fi = float(i);
          float w = exp(-abs(fi) * 0.32);
          acc += textureLod(tBloom, uv + vec2(fi * spread, 0.0), 0.0).rgb * w;
          wsum += w;
        }
        outputColor = vec4(acc / wsum * tint * strength, inputColor.a);
      }`,
      {
        blendFunction: BlendFunction.ADD,
        uniforms: new Map<string, THREE.Uniform>([
          ['tBloom', new THREE.Uniform(bloomTexture)],
          ['strength', new THREE.Uniform(0.35)],
          ['spread', new THREE.Uniform(0.018)],
          ['tint', new THREE.Uniform(new THREE.Vector3(1.0, 0.86, 0.72))],
        ]),
      },
    );
  }
}

/** Zero-mean film grain (Ultra 0.035); dithering itself is three's dithering on the effect pass. */
class GrainEffect extends Effect {
  constructor(amount: number) {
    super(
      'GrainEffect',
      /* glsl */ `
      uniform float amount;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        float n = rand(uv * (1.0 + fract(time))) - 0.5;
        outputColor = vec4(max(inputColor.rgb + n * amount, 0.0), inputColor.a);
      }`,
      { blendFunction: BlendFunction.SRC, uniforms: new Map<string, THREE.Uniform>([['amount', new THREE.Uniform(amount)]]) },
    );
  }
}

/**
 * Cinematic depth of field (High/Ultra: intro, celebration, menus; never while a question is active,
 * R4). Circle of confusion from the composer depth with a thin-lens falloff |1 - focus / z| x aperture,
 * then a 16-tap golden-angle disc gather. A tap only counts when its own blur disc reaches the centre
 * pixel, so a sharp subject never bleeds into the blurred background.
 */
export class CinematicDofEffect extends Effect {
  constructor() {
    super(
      'CinematicDofEffect',
      /* glsl */ `
      uniform float focusDistance;
      uniform float aperture;
      uniform float maxRadius;
      uniform float dofEnabled;
      uniform float aoEnabled;
      uniform float raysEnabled;
      uniform vec2 sunUv;
      uniform mat4 sceneProjectionInverse;
      vec3 scenePosition(vec2 uv, float d) {
        vec4 p = sceneProjectionInverse * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
        return p.xyz / p.w;
      }
      float ganithaCoc(const in float depth) {
        float z = max(-perspectiveDepthToViewZ(depth, cameraNear, cameraFar), 0.001);
        return clamp(abs(1.0 - focusDistance / z) * aperture - 0.04, 0.0, 1.0);
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        vec3 sceneColor = inputColor.rgb;
        // Deterministic view-space ambient occlusion: eight directions, three radii.
        // Geometric normals and a metre-based range avoid halos at distant depth edges.
        if (aoEnabled > 0.5 && depth < 0.99999) {
          vec3 p = scenePosition(uv, depth);
          vec3 n = normalize(cross(dFdx(p), dFdy(p)));
          if (dot(n, -p) < 0.0) n = -n;
          float occ = 0.0;
          vec2 projectedRadius = vec2(1.0 / aspect, 1.0) * min(0.12, 1.5 / max(-p.z, 0.1));
          for (int i=0; i<24; i++) {
            float angle = float(i / 3) * 0.785398163;
            float radius = (float(i % 3) + 1.0) / 3.0;
            vec2 qUv = clamp(uv + vec2(cos(angle),sin(angle)) * projectedRadius * radius, 0.001, 0.999);
            vec3 delta = scenePosition(qUv, textureLod(depthBuffer,qUv,0.0).r) - p;
            float dist = length(delta);
            float horizon = max(dot(n,delta) / max(dist,0.001) - 0.08, 0.0);
            occ += horizon * (1.0 - smoothstep(0.2, 2.0, dist));
          }
          sceneColor *= 1.0 - clamp(occ / 24.0 * 2.0, 0.0, 0.5);
        }
        if (raysEnabled > 0.5) {
          vec2 delta = (uv - sunUv) * (0.9 / 32.0), p = uv;
          float illumination = 1.0;
          vec3 rays = vec3(0.0);
          for (int i=0; i<32; i++) {
            p -= delta;
            vec2 q=clamp(p,0.0,1.0);
            float sky=step(0.99999,textureLod(depthBuffer,q,0.0).r);
            vec3 c=textureLod(inputBuffer,q,0.0).rgb;
            rays += c * smoothstep(0.8,1.4,dot(c,vec3(0.2126,0.7152,0.0722))) * sky * illumination * 0.027;
            illumination *= 0.955;
          }
          sceneColor += rays;
        }
        if (dofEnabled < 0.5) { outputColor=vec4(sceneColor,inputColor.a); return; }
        float c0 = ganithaCoc(depth);
        vec2 radius = vec2(c0 * maxRadius / aspect, c0 * maxRadius);
        vec3 acc = sceneColor;
        float wsum = 1.0;
        for (int i = 0; i < 16; i++) {
          float fi = float(i) + 0.5;
          float r = sqrt(fi / 16.0);
          float a = fi * 2.39996323;
          vec2 suv = uv + vec2(cos(a), sin(a)) * r * radius;
          // Explicit LOD: no derivatives inside the loop (the inputs have no mip chain anyway).
          float sc = ganithaCoc(textureLod(depthBuffer, suv, 0.0).r);
          float w = smoothstep(r * c0 - 0.08, r * c0 + 0.04, sc);
          acc += textureLod(inputBuffer, suv, 0.0).rgb * w;
          wsum += w;
        }
        outputColor = vec4(acc / wsum, inputColor.a);
      }`,
      {
        attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
        uniforms: new Map<string, THREE.Uniform>([
          ['focusDistance', new THREE.Uniform(6)],
          ['aperture', new THREE.Uniform(1)],
          ['maxRadius', new THREE.Uniform(0.012)],
          ['dofEnabled', new THREE.Uniform(0)],
          ['aoEnabled', new THREE.Uniform(0)],
          ['raysEnabled', new THREE.Uniform(0)],
          ['sunUv', new THREE.Uniform(new THREE.Vector2(0.5, 0.75))],
          ['sceneProjectionInverse', new THREE.Uniform(new THREE.Matrix4())],
        ]),
      },
    );
  }

  /** focus in metres; f-stop 2.8 is the reference blur. */
  set(focus: number, fstop: number): void {
    this.uniforms.get('focusDistance')!.value = Math.max(0.3, focus);
    this.uniforms.get('aperture')!.value = Math.min(4, Math.max(0.2, 2.8 / Math.max(0.5, fstop)));
  }
}

/** A disabled pass whose only job is to make the composer keep a stable depth texture. */
class DepthKeeperPass extends Pass {
  constructor() {
    super('DepthKeeperPass');
    this.needsDepthTexture = true;
    this.needsSwap = false;
    this.enabled = false;
  }
  override render(): void {
    // never enabled
  }
}

export class ComposerPipeline implements RenderPipeline {
  readonly kind = 'composer' as const;
  readonly grade = new GradeHooks('composer');
  readonly cardOverlay = new CardOverlay(true);
  readonly composer: EffectComposer;
  readonly renderPass: RenderPass;
  private readonly aoAvailable: boolean;
  private readonly raysAvailable: boolean;
  readonly dofPass: EffectPass;
  readonly dof: CinematicDofEffect;
  readonly effectPass: EffectPass;
  readonly bloom: BloomEffect;
  readonly lutEffect: LUT3DEffect;
  private readonly bloomLevels: number;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private dofOn = false;
  private readonly drawSize = new THREE.Vector2(1, 1);
  private godRaysWanted = false;
  private ladderN8ao = true;
  private ladderGodRays = true;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    preset: QualityPreset,
  ) {
    renderer.toneMapping = THREE.NoToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera();
    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
      multisampling: 0,
    });
    this.composer = composer;
    this.renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(this.renderPass);
    composer.addPass(new SoftParticlesPass(() => ({ scene: this.scene, camera: this.camera })));

    this.aoAvailable = preset.ao === 'ssao';
    this.raysAvailable = preset.cinematic.godRays;

    this.dof = new CinematicDofEffect();
    this.dofPass = new EffectPass(this.camera, this.dof);
    this.dofPass.enabled = false;
    composer.addPass(this.dofPass);
    composer.addPass(new DepthKeeperPass());

    this.bloomLevels = preset.bloom.levels || 5;
    this.bloom = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      levels: this.bloomLevels,
      intensity: 0.6,
      luminanceThreshold: 1.0,
      luminanceSmoothing: 0.3,
      radius: 0.75,
    });
    // The mip chain starts at half resolution, so the bright-pass can too (saves a full-res RGBA16F).
    this.bloom.luminancePass.resolution.scale = 0.5;
    shareBloomProgram(this.bloom);
    this.lutEffect = new LUT3DEffect(this.grade.neutralLut);
    const effects: Effect[] = [
      new SMAAEffect({ preset: preset.antialias.smaaPreset === 'high' ? SMAAPreset.HIGH : SMAAPreset.MEDIUM }),
      this.bloom,
    ];
    if (preset.bloom.streak) effects.push(new AnamorphicStreakEffect(this.bloom.texture));
    effects.push(
      new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }),
      this.lutEffect,
      new SaturationPulseEffect(),
      new VignetteEffect({ darkness: VIGNETTE.darkness, offset: VIGNETTE.offset }),
    );
    if (preset.grade.grain > 0) effects.push(new GrainEffect(preset.grade.grain));
    this.effectPass = new EffectPass(this.camera, ...effects);
    this.effectPass.dithering = preset.grade.dither;
    composer.addPass(this.effectPass);
  }

  get depthTexture(): THREE.Texture | null {
    return (this.composer as unknown as { stableDepthTexture: THREE.Texture | null }).stableDepthTexture ?? null;
  }

  get mainTarget(): THREE.WebGLRenderTarget {
    return this.composer.inputBuffer;
  }

  private setScene(scene: THREE.Scene, camera: THREE.Camera): void {
    this.scene = scene;
    this.camera = camera;
    this.composer.setMainScene(scene);
    this.composer.setMainCamera(camera);
    this.dof.uniforms.get('sceneProjectionInverse')!.value = (camera as THREE.PerspectiveCamera).projectionMatrixInverse;
  }

  render(scene: THREE.Scene, camera: THREE.Camera, overlay: THREE.Scene | null, dt: number): void {
    if (scene !== this.scene || camera !== this.camera) this.setScene(scene, camera);
    this.composer.render(dt);
    if (overlay && overlay.children.length) this.cardOverlay.render(this.renderer, overlay, camera, this.depthTexture);
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height, false);
    this.renderer.getDrawingBufferSize(this.drawSize);
    this.shrinkIdleTargets();
  }

  /**
   * Render-target memory (§3.6): the bloom effect's Kawase blur and its own target are unused with
   * mipmap blur, so they stay 1x1. setSize on a target only marks it for reallocation, so the
   * full-size call the composer made just before costs nothing.
   */
  private shrinkIdleTargets(): void {
    const bloom = this.bloom as unknown as {
      renderTarget?: THREE.WebGLRenderTarget;
      blurPass?: { renderTargetA?: THREE.WebGLRenderTarget; renderTargetB?: THREE.WebGLRenderTarget };
    };
    bloom.renderTarget?.setSize(1, 1);
    bloom.blurPass?.renderTargetA?.setSize(1, 1);
    bloom.blurPass?.renderTargetB?.setSize(1, 1);
  }

  setLut(texture: THREE.Data3DTexture | null): void {
    const next = texture ?? this.grade.neutralLut;
    const current = this.lutEffect.lut as THREE.Data3DTexture;
    const sameShape =
      current &&
      next.image.width === current.image.width &&
      next.image.height === current.image.height &&
      next.image.depth === current.image.depth &&
      next.type === current.type;
    if (sameShape) {
      // Same defines: swap the uniform only (no recompile).
      this.lutEffect.uniforms.get('lut')!.value = next;
      next.minFilter = THREE.LinearFilter;
      next.magFilter = THREE.LinearFilter;
    } else {
      this.lutEffect.lut = next;
    }
    this.grade.uniforms.uLut.value = next;
  }

  setBloom(strength: number): void {
    this.bloom.intensity = strength;
    this.grade.uniforms.uGlowStrength.value = strength;
  }

  /**
   * Cinematic depth of field (intro, celebration, menus; never while a question is active, R4):
   * focus distance in metres and an f-stop (2.8 = reference blur). Toggles the pass's `enabled` only.
   */
  setDof(on: boolean, focus = 6, fstop = 2.8): void {
    if (on) this.dof.set(focus, fstop);
    this.dofOn = on;
    this.dof.uniforms.get('dofEnabled')!.value = on ? 1 : 0;
    this.applyN8ao();
  }

  setGodRays(on: boolean, sunNdc?: THREE.Vector2): void {
    this.godRaysWanted = on;
    if (sunNdc) this.dof.uniforms.get('sunUv')!.value.set(sunNdc.x * 0.5 + 0.5, sunNdc.y * 0.5 + 0.5);
    this.applyN8ao();
  }

  setLadder(state: Readonly<LadderState>): void {
    this.ladderN8ao = state.ssao;
    this.ladderGodRays = state.godRays;
    this.applyN8ao();
    const levels = Math.max(2, this.bloomLevels + state.bloomLevelsDelta);
    if (this.bloom.mipmapBlurPass.levels !== levels) {
      // A render-target count change only (no recompile).
      this.bloom.mipmapBlurPass.levels = levels;
      this.renderer.getDrawingBufferSize(this.drawSize);
      this.bloom.setSize(this.drawSize.x, this.drawSize.y);
      this.shrinkIdleTargets();
    }
  }

  private applyN8ao(): void {
    const ao = this.aoAvailable && this.ladderN8ao && !this.dofOn;
    const rays = this.raysAvailable && this.godRaysWanted && this.ladderGodRays;
    this.dof.uniforms.get('aoEnabled')!.value = ao ? 1 : 0;
    this.dof.uniforms.get('raysEnabled')!.value = rays ? 1 : 0;
    this.dofPass.enabled = this.dofOn || ao || rays;
  }

  /** One frame with every optional pass enabled, so all their programs are compiled at load. */
  precompile(scene: THREE.Scene, camera: THREE.Camera, overlay?: THREE.Scene | null): void {
    const restore: Array<[{ enabled: boolean }, boolean]> = [];
    for (const p of [this.dofPass]) {
      if (!p) continue;
      restore.push([p, p.enabled]);
      p.enabled = true;
    }
    if (scene !== this.scene || camera !== this.camera) this.setScene(scene, camera);
    this.composer.render(0);
    for (const [p, was] of restore) p.enabled = was;
    if (overlay && overlay.children.length) this.cardOverlay.render(this.renderer, overlay, camera, this.depthTexture);
  }

  renderTargetBytes(): number {
    const seen = new Set<THREE.WebGLRenderTarget>();
    const visit = (obj: unknown, depth: number): void => {
      if (!obj || typeof obj !== 'object' || depth > 4) return;
      const rt = obj as THREE.WebGLRenderTarget;
      if (rt.isWebGLRenderTarget) {
        seen.add(rt);
        return;
      }
      if (
        obj instanceof THREE.WebGLRenderer ||
        obj instanceof THREE.Object3D ||
        obj instanceof THREE.Material ||
        obj instanceof THREE.BufferGeometry ||
        obj instanceof THREE.Texture ||
        ArrayBuffer.isView(obj) ||
        'nodeType' in (obj as object)
      ) {
        return;
      }
      for (const v of Object.values(obj as Record<string, unknown>)) {
        if (Array.isArray(v)) for (const item of v) visit(item, depth + 1);
        else visit(v, depth + 1);
      }
    };
    visit(this.composer, 0);
    for (const p of this.composer.passes) visit(p, 0);
    let sum = 0;
    for (const rt of seen) sum += MemoryLedger.renderTargetBytes(rt);
    return sum;
  }

  dispose(): void {
    this.composer.dispose();
    this.grade.dispose();
  }
}
