// RenderHost: the one WebGL2 context of the app and everything that renders through it (DESIGN §2-§4).
//
//   Context (§2.3)  Detection runs first in a throwaway 1x1 probe context (TierDetect: GPU string, caps,
//                   cache, the benchmark when the tier depends on it, then WEBGL_lose_context). Only then
//                   is the real context made, with the flags of its pipeline:
//                     Direct   (Low, Medium-Lite, Medium): antialias + depth (4x MSAA canvas)
//                     Composer (High, Ultra):              no antialias, no depth (the composer owns depth)
//                   both alpha:false, stencil:false, powerPreference 'high-performance', no
//                   preserveDrawingBuffer. renderer.shadowMap.enabled is true for the whole context and
//                   never toggled; tiers without real-time shadows simply have no shadow-casting light.
//   Pipelines       DirectPipeline or ComposerPipeline (Pipeline.ts). A switch only happens at a level
//                   load: prepareLevel() -> recreate() replaces canvas and context.
//   Per frame       Stage drives: shouldRender(now) (FramePacer), beginFrame(), render(), endFrame(now).
//                   The GPU timer, FrameStats and Dynres (DRS + ladder) run around the render; ladder
//                   changes reach systems through dynres.onChange (counts and sizes only).
//   Loss (§4.4)     webglcontextlost: "Restoring graphics..." over the canvas, a new context one tier
//                   lower, onChange listeners reload what they own (packs), Stage resumes the run from the
//                   countdown.
//   Warm-up         warmUp(scene, camera, overlay) behind the loading card: initTexture for every texture,
//                   compileAsync against the target the pipeline draws into, then one full frame
//                   (shadow depth variants, post passes, PMREM). Without KHR_parallel_shader_compile
//                   (Chrome 113 WebView) compileAsync resolves before linking ends; that frame finishes it.
//
// getRenderHost() returns the module singleton for systems that are not handed the host.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ComposerPipeline } from './ComposerPipeline';
import { ComposerPipeline as ComposerPipelineImpl } from './ComposerPipeline';
import { DirectPipeline } from './DirectPipeline';
import type { CardOverlay } from './CardOverlay';
import { Dynres, LADDER_DEFAULT, type DynresChange, type DynresOptions } from './Dynres';
import { FramePacer } from './FramePacer';
import { FrameStats } from './FrameStats';
import { GpuTimer } from './GpuTimer';
import { placeholderDroppedTextures } from './KTX2LoaderTiered';
import { Loaders } from './Loaders';
import { MemoryLedger, type LedgerEstimate } from './MemoryLedger';
import { PerfHud } from './PerfHud';
import { getGradeUniforms, getNeutralLut, type GradeHooks, type RenderPipeline } from './Pipeline';
import {
  effectivePixelRatio,
  presetFor,
  type GraphicsPreference,
  type PipelineKind,
  type QualityPreset,
  type TextureCaps,
  type TierId,
} from './Quality';
import { ShadowRig } from './ShadowRig';
import { SharedUniforms } from './SharedUniforms';
import {
  cacheEntryFor,
  createProbe,
  detectAtStartup,
  devOverridesAllowed,
  readCacheAsync,
  redecide,
  writeCache,
  type DetectionState,
  type TierDecision,
} from './TierDetect';
import { runBenchmark, type BenchResult } from './Benchmark';
import {
  devicePerfAvailable,
  getDevicePerfInfo,
  getDeviceThermal,
  isDevicePowerSaveMode,
  onDeviceThermalChange,
  setDeviceFrameRate,
  type DevicePerfFrameRate,
  type DevicePerfInfo,
} from '../../platform/devicePerf';

/** What Stage.quality reports (DESIGN §20: {pixelRatio, shadows, tier, pipeline, drsStep, ladderStep}). */
export interface HostQuality {
  pixelRatio: number;
  /** The tier has real-time sun shadows (false on Low: blob and contact decals only). */
  shadows: boolean;
  tier: TierId;
  pipeline: PipelineKind;
  /** DRS step 1 (full) .. 4 (0.78 linear, 0.61 of the area). */
  drsStep: number;
  /** Highest applied feature-ladder step, 0 (none) .. 8. */
  ladderStep: number;
}

export interface HostChange {
  /** recreate: new canvas and context; tier: same context, new preset; contextlost: frozen until recreate. */
  kind: 'recreate' | 'tier' | 'contextlost';
  reason: string;
  tier: TierId;
  pipeline: PipelineKind;
  renderer: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  /** recreate: the previous fallback environment (disposed); scenes using it must take host.environment. */
  staleEnvironment: THREE.Texture | null;
}

export interface PerfReport {
  tier: TierId;
  tierLabel: string;
  pipeline: PipelineKind;
  /** The context's antialias attribute (true = MSAA canvas on Direct). */
  antialias: boolean;
  fpsTarget: 30 | 60;
  vsyncMs: number;
  pacingDivisor: number;
  drsStep: number;
  drsScale: number;
  ladderStep: number;
  ladderStages: string[];
  thermalPacing: boolean;
  pixelRatio: number;
  drawingBuffer: [number, number];
  megapixels: number;
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  p99: number;
  maxMs: number;
  jsMs: { p50: number; p95: number };
  gpuTimer: boolean;
  gpuMs: number | null;
  gpuMsP95: number | null;
  draws: number;
  tris: number;
  programs: number;
  textures: number;
  geometries: number;
  gpuMB: number;
  /** byClass and targetsMB in MB. */
  ledger: Omit<LedgerEstimate, 'byClass'> & { byClass: Record<string, number>; targetsMB: Record<string, number> };
  budgets: { gpuMs: number; jsMs: number; draws: number; tris: number; programs: number; totalMB: number };
  shadows: { kind: string; mapSize: number; cascades: number };
  dynres: { p50: number; p90: number; ema: number; jsP90: number; gpuP90: number | null; samples: number; safe: boolean; history: string[] };
  detection: {
    gpu: string;
    family: string;
    model: string | null;
    tableTier: string | null;
    benchTier: string | null;
    score: number | null;
    benchTiming: string | null;
    memoryCap: string | null;
    platform: string;
    webView: string;
    parallelShaderCompile: boolean;
    reasons: string[];
    pendingTier: TierId;
    device: DevicePerfInfo | null;
    frameRate: DevicePerfFrameRate | null;
    /** ?bench=1: timer-query / fence benchmark for calibration (null otherwise). */
    calibration: { score: number; timing: string; tA: number; tB: number } | null;
  };
  preference: GraphicsPreference;
  prepareCount: number;
  demotions: number;
}

export interface RenderHostOptions {
  /** Element that holds the canvas. */
  container: HTMLElement;
  /** CSS class for the canvas. */
  canvasClass?: string;
  preference?: GraphicsPreference;
}

/** Opaque canvas: the clear colour matches the app's loading background. */
const CLEAR_COLOR = new THREE.Color('#fff8e9');
/** Today's menu page colours (top to bottom), drawn behind scenes without a background (alpha:false). */
const MENU_GRADIENT: readonly [string, string] = ['#fff8e8', '#dff3e4'];
/** Wait this long after webglcontextlost before making the new context. */
const LOSS_RECOVERY_MS = 250;
/** Rendered frames ignored by Dynres after a scene change (first-use stalls). */
const SETTLE_FRAMES = 20;

let current: RenderHost | null = null;

/** The live RenderHost (null before Stage exists or after it is disposed). */
export function getRenderHost(): RenderHost | null {
  return current;
}

function makeRoomEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const tex = pmrem.fromScene(room, 0.04).texture;
  tex.name = 'RoomEnvironment (fallback)';
  pmrem.dispose();
  (room as unknown as { dispose?: () => void }).dispose?.();
  return tex;
}

function gradientTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, MENU_GRADIENT[0]);
  grad.addColorStop(1, MENU_GRADIENT[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.name = 'Menu gradient';
  return tex;
}

function collectTextures(roots: ReadonlyArray<THREE.Object3D | null | undefined>): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  const add = (v: unknown): void => {
    const t = v as THREE.Texture & { isRenderTargetTexture?: boolean };
    if (t && t.isTexture && !t.isRenderTargetTexture) out.add(t);
  };
  for (const root of roots) {
    if (!root) continue;
    const scene = root as THREE.Scene;
    if (scene.isScene) {
      add(scene.background);
      add(scene.environment);
    }
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        for (const v of Object.values(m as unknown as Record<string, unknown>)) add(v);
        const uniforms = (m as THREE.ShaderMaterial).uniforms;
        if (uniforms) for (const u of Object.values(uniforms)) add(u?.value);
      }
    });
  }
  return out;
}

export class RenderHost {
  readonly container: HTMLElement;
  canvas!: HTMLCanvasElement;
  renderer!: THREE.WebGLRenderer;
  pipeline!: RenderPipeline;
  /** The sun light and its shadow for the tier; replaced (attachment and sun carried over) on a tier change. */
  shadowRig!: ShadowRig;
  /** RoomEnvironment PMREM: the fallback scene.environment (loading card, menus without IBL). */
  environment!: THREE.Texture;
  readonly loaders: Loaders;
  readonly ledger = new MemoryLedger();
  readonly dynres: Dynres;
  readonly pacer: FramePacer;
  readonly stats = new FrameStats(600);
  readonly uniforms = SharedUniforms;
  readonly detection: DetectionState;
  /** Incremented by every prepareLevel() (Stage uses it to know whether a level prepared itself). */
  prepareCount = 0;

  private tierId: TierId;
  private presetV: QualityPreset;
  private preference: GraphicsPreference;
  private demotions = 0;
  private gpuTimer: GpuTimer | null = null;
  private readonly caps: TextureCaps;
  private readonly canvasClass: string;
  private cssW = 1;
  private cssH = 1;
  private pixelRatioOverride: number | null = null;
  private levelActive = false;
  private settle = SETTLE_FRAMES;
  private frameStart = 0;
  private lastFrameAt = -1;
  private ladderChange: DynresChange | null = null;
  private sizeDirty = true;
  private lost = false;
  private disposed = false;
  private lossTimer: ReturnType<typeof setTimeout> | null = null;
  private restoringEl: HTMLDivElement | null = null;
  private hud: PerfHud | null = null;
  private lastScene: THREE.Scene | null = null;
  private lastOverlay: THREE.Scene | null = null;
  private warmed = new WeakSet<THREE.Object3D>();
  private menuBg: THREE.CanvasTexture | null = null;
  private readonly staleEnvironments = new WeakSet<THREE.Texture>();
  private readonly listeners = new Set<(c: HostChange) => void>();
  private readonly cleanups: Array<() => void> = [];
  private deviceInfo: DevicePerfInfo | null = null;
  private frameRate: DevicePerfFrameRate | null = null;
  private calibration: BenchResult | null = null;
  private pending: TierDecision;
  private readonly drawSize = new THREE.Vector2();

  private constructor(opts: RenderHostOptions) {
    this.container = opts.container;
    this.canvasClass = opts.canvasClass ?? '';
    this.preference = opts.preference ?? 'auto';

    // 1. Detection in the throwaway probe context, then lose it before the real context exists.
    const { state, probe } = detectAtStartup(this.preference);
    probe.release();
    this.detection = state;
    this.pending = state.decision;
    this.tierId = state.decision.tier;
    this.presetV = presetFor(this.tierId);
    const p = state.probe;
    this.caps = { compressed: p.astc || p.etc || p.bptc || p.s3tc, maxTextureSize: p.maxTextureSize };
    console.info('[gfx] tier', this.tierId, `(${this.presetV.pipeline})`, state.decision.reasons.join('; '), '| gpu:', p.gpu || 'unknown');

    // 2. The real context and everything bound to it.
    this.pacer = new FramePacer(this.presetV.fps);
    this.dynres = new Dynres(this.dynresOptions(this.presetV));
    this.dynres.onChange((c) => {
      this.ladderChange = c;
    });
    this.createContext();
    this.container.appendChild(this.canvas);
    this.loaders = new Loaders(this.renderer, this.presetV, this.caps, this.ledger);
    this.shadowRig = new ShadowRig(this.presetV);

    // 3. Cache and device signals (async; they change the tier at the next level load at the earliest).
    void writeCache(cacheEntryFor(this.detection, redecide(this.detection, 'auto', 0, true).tier));
    this.startDeviceSignals();
    if (state.overrides.bench) void this.runCalibrationBenchmark();
    if (devOverridesAllowed() && typeof location !== 'undefined' && new URLSearchParams(location.search).get('perfhud') === '1') this.showHud();
  }

  /** Creates the host (and the module singleton). Any previous host is disposed first. */
  static create(opts: RenderHostOptions): RenderHost {
    if (current && !current.disposed) current.dispose();
    const host = new RenderHost(opts);
    current = host;
    return host;
  }

  // ---- state ----------------------------------------------------------------------------------

  get tier(): TierId {
    return this.tierId;
  }

  get preset(): QualityPreset {
    return this.presetV;
  }

  get quality(): HostQuality {
    return {
      pixelRatio: this.renderer.getPixelRatio(),
      shadows: this.presetV.shadow.kind !== 'none',
      tier: this.tierId,
      pipeline: this.presetV.pipeline,
      drsStep: this.dynres.drsStep + 1,
      ladderStep: this.dynres.ladderStep,
    };
  }

  /** The Composer pipeline on High/Ultra (setDof, setGodRays, setBloom, setLut, depthTexture); null on Direct. */
  get composer(): ComposerPipeline | null {
    return this.pipeline.kind === 'composer' ? (this.pipeline as ComposerPipeline) : null;
  }

  /** In-material grade uniforms (LUT, vignette, dither, glow strength) for WP05's grade chunk. */
  get grade(): GradeHooks {
    return (this.pipeline as DirectPipeline | ComposerPipeline).grade;
  }

  /** Card overlay uniforms {tDepth, cameraNear, cameraFar, resolution} for gate-card materials. */
  get cardOverlay(): CardOverlay {
    return (this.pipeline as DirectPipeline | ComposerPipeline).cardOverlay;
  }

  get isContextLost(): boolean {
    return this.lost;
  }

  /** The decision the next prepareLevel() would apply (plugin answers, preference, demotions). */
  get pendingTier(): TierId {
    return this.pending.tier;
  }

  /** Listen for context recreation, tier changes and context loss. Returns an unsubscribe function. */
  onChange(fn: (c: HostChange) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---- level lifecycle -------------------------------------------------------------------------

  /**
   * Call at every level load, before warm-up: applies a pending tier (plugin answers, Graphics setting,
   * ladder step 8, thermal at launch), recreating the context when the pipeline changes, and resets
   * DRS to the tier's start step and the ladder to none. Consumers re-read host.shadowRig afterwards.
   */
  prepareLevel(): HostQuality {
    this.prepareCount++;
    if (this.dynres.demoteAtNextLevel) this.demotions++;
    this.pending = redecide(this.detection, this.preference, this.demotions);
    this.detection.decision = this.pending;
    if (this.pending.tier !== this.tierId || this.lost) this.applyTier(this.pending.tier, 'level load');
    this.resetLevelControllers();
    return this.quality;
  }

  /** Today's menu page gradient: the background of scenes that set none (the canvas is opaque). */
  get menuBackground(): THREE.Texture {
    this.menuBg ??= gradientTexture();
    return this.menuBg;
  }

  /**
   * Gives a scene without an environment the fallback one (RoomEnvironment PMREM), at
   * environmentIntensity when given, and a scene without a background today's menu gradient. Stage
   * (setController) and warmUp() both call it, so warm-up compiles exactly the programs the first frame
   * uses. Never call it for an overlay scene (it must stay transparent).
   */
  prepareScene(scene: THREE.Scene, environmentIntensity?: number): void {
    if (!scene.environment || this.staleEnvironments.has(scene.environment)) scene.environment = this.environment;
    if (scene.environment === this.environment && environmentIntensity !== undefined) scene.environmentIntensity = environmentIntensity;
    if (scene.background === null) scene.background = this.menuBackground;
  }

  /**
   * Compiles every program and uploads every texture of the scene(s) before play (behind the loading
   * card), then renders one full frame. Resolves when done. No shader may compile during a run.
   */
  async warmUp(scene: THREE.Scene, camera: THREE.Camera, overlay?: THREE.Scene | null): Promise<void> {
    if (this.lost || this.disposed) return;
    this.prepareScene(scene);
    const r = this.renderer;
    for (const t of collectTextures([scene, overlay])) {
      try {
        r.initTexture(t);
      } catch {
        // a texture without data yet (loading); it uploads on first use
      }
    }
    const previous = r.getRenderTarget();
    const shadowOnly: Array<[THREE.Mesh, THREE.Material | THREE.Material[]]> = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !mesh.layers.test(camera.layers)) {
        shadowOnly.push([mesh, mesh.material]);
        mesh.material = [];
      }
    });
    // Compile while the scene owns its resources. compileAsync polls WebGL programs after yielding;
    // a rapid Home/Retry can dispose those programs before its completion poll (INVALID_OPERATION).
    // This work runs behind the loading card, never inside a gameplay frame.
    try {
      r.setRenderTarget(this.pipeline.mainTarget);
      r.compile(scene, camera);
      r.setRenderTarget(null);
      if (overlay) r.compile(overlay, camera);
    } finally {
      for (const [mesh, material] of shadowOnly) mesh.material = material;
      r.setRenderTarget(previous);
    }
    if (this.lost || r !== this.renderer) return;
    this.renderer.info.reset();
    this.shadowRig.beforeRender();
    this.pipeline.precompile(scene, camera, overlay ?? null);
    this.warmed.add(scene);
    if (overlay) this.warmed.add(overlay);
  }

  isWarmed(scene: THREE.Object3D): boolean {
    return this.warmed.has(scene);
  }

  /** Settings -> Graphics (§4.5). Applies at the next prepareLevel(). */
  setGraphicsPreference(pref: GraphicsPreference): void {
    this.preference = pref;
    this.refreshDecision();
  }

  get graphicsPreference(): GraphicsPreference {
    return this.preference;
  }

  /**
   * Stage reports the active scene: a level feeds Dynres and uses the tier's pixel budget and DRS;
   * menus (preferredQuality.pixelRatio) render at a fixed ratio and never feed Dynres.
   */
  setActiveScene(o: { level: boolean; pixelRatio: number | null }): void {
    this.levelActive = o.level;
    if (o.pixelRatio !== this.pixelRatioOverride) {
      this.pixelRatioOverride = o.pixelRatio;
      this.sizeDirty = true;
    }
    this.settle = SETTLE_FRAMES;
    this.lastFrameAt = -1;
    this.stats.reset();
    this.dynres.restartWindow();
  }

  // ---- per frame -----------------------------------------------------------------------------------

  /** Call once per requestAnimationFrame: true when this vsync renders (FramePacer). */
  shouldRender(now: number): boolean {
    return this.pacer.onFrame(now);
  }

  /** CSS size of the canvas. */
  setSize(width: number, height: number): void {
    this.cssW = Math.max(1, Math.round(width));
    this.cssH = Math.max(1, Math.round(height));
    this.applySize();
  }

  /** Start of a rendered frame, before the scene update (JS time is measured from here). */
  beginFrame(): void {
    this.frameStart = performance.now();
    if (this.ladderChange) {
      const c = this.ladderChange;
      this.ladderChange = null;
      this.applyLadder(c);
    }
    if (this.sizeDirty) this.applySize();
    this.gpuTimer?.poll();
    this.renderer.info.reset();
  }

  /** Draws scene and overlay through the pipeline. */
  render(scene: THREE.Scene, camera: THREE.Camera, overlay: THREE.Scene | null, dt: number): void {
    if (this.lost) return;
    this.lastScene = scene;
    this.lastOverlay = overlay;
    this.shadowRig.beforeRender();
    this.gpuTimer?.begin();
    this.pipeline.render(scene, camera, overlay, dt);
    this.gpuTimer?.end();
  }

  /** Clears the canvas (no scene). */
  clear(): void {
    if (this.lost) return;
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
  }

  /** End of a rendered frame: statistics and DRS samples. */
  endFrame(now: number): void {
    const jsMs = performance.now() - this.frameStart;
    const expected = this.pacer.expectedIntervalMs;
    const interval = this.lastFrameAt >= 0 ? now - this.lastFrameAt : expected;
    this.lastFrameAt = now;
    if (interval > 250) return; // tab switch, breakpoint or a long load: not a performance sample
    const gpuMs = this.gpuTimer?.lastMs ?? null;
    this.stats.record(interval, jsMs, gpuMs);
    if (!this.levelActive) return;
    if (this.settle > 0) {
      this.settle--;
      return;
    }
    this.dynres.sample({ now, intervalMs: interval, jsMs, gpuMs, expectedMs: expected });
  }

  // ---- reports ---------------------------------------------------------------------------------------

  perf(): PerfReport {
    const s = this.stats.summary();
    const info = this.renderer.info;
    const preset = this.presetV;
    const roots: THREE.Object3D[] = [];
    if (this.lastScene) roots.push(this.lastScene);
    if (this.lastOverlay) roots.push(this.lastOverlay);
    this.ledger.setRenderTarget('pipeline', this.pipeline.renderTargetBytes());
    this.ledger.setRenderTarget('shadow-rig', this.shadowRig.mapBytes);
    this.ledger.setRenderTarget('scene-shadows', this.sceneShadowBytes(roots));
    const est = this.ledger.estimate(roots);
    const toMB = (v: number | undefined): number => Math.round(((v ?? 0) / 1048576) * 10) / 10;
    const byClass: Record<string, number> = {};
    for (const [k, v] of Object.entries(est.byClass)) byClass[k] = toMB(v);
    const targetsMB: Record<string, number> = {};
    for (const [k, v] of Object.entries(this.ledger.renderTargets())) targetsMB[k] = toMB(v);
    const d = this.detection;
    const st = this.dynres.currentStats;
    this.renderer.getDrawingBufferSize(this.drawSize);
    const attrs = this.renderer.getContext().getContextAttributes();
    return {
      tier: this.tierId,
      tierLabel: preset.label,
      pipeline: preset.pipeline,
      antialias: !!attrs?.antialias,
      fpsTarget: this.pacer.effectiveFps,
      vsyncMs: Math.round(this.pacer.vsyncMs * 100) / 100,
      pacingDivisor: this.pacer.divisor,
      drsStep: this.dynres.drsStep + 1,
      drsScale: this.dynres.drsScale,
      ladderStep: this.dynres.ladderStep,
      ladderStages: [...this.dynres.applied],
      thermalPacing: this.dynres.thermalPacing,
      pixelRatio: this.renderer.getPixelRatio(),
      drawingBuffer: [this.drawSize.x, this.drawSize.y],
      megapixels: Math.round(((this.drawSize.x * this.drawSize.y) / 1e6) * 1000) / 1000,
      frames: s.frames,
      fps: s.fps,
      p50: s.p50,
      p95: s.p95,
      p99: s.p99,
      maxMs: s.max,
      jsMs: { p50: s.jsP50, p95: s.jsP95 },
      gpuTimer: this.gpuTimer !== null,
      gpuMs: s.gpuP50,
      gpuMsP95: s.gpuP95,
      draws: info.render.calls,
      tris: info.render.triangles,
      programs: info.programs?.length ?? 0,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
      gpuMB: est.totalMB,
      ledger: { ...est, byClass, targetsMB },
      budgets: {
        gpuMs: preset.gpuBudgetMs,
        jsMs: preset.jsBudgetMs,
        draws: preset.budgets.draws,
        tris: preset.budgets.tris,
        programs: preset.budgets.programs,
        totalMB: preset.budgets.totalMB,
      },
      shadows: { kind: preset.shadow.kind, mapSize: this.shadowRig.sunLight.shadow?.mapSize.x ?? 0, cascades: preset.shadow.cascades },
      dynres: {
        p50: round2(st.p50),
        p90: round2(st.p90),
        ema: round2(st.ema),
        jsP90: round2(st.jsP90),
        gpuP90: st.gpuP90 === null ? null : round2(st.gpuP90),
        samples: st.samples,
        safe: this.dynres.isSafe,
        history: [...this.dynres.history],
      },
      detection: {
        gpu: d.probe.gpu,
        family: d.gpu.family,
        model: d.gpu.model,
        tableTier: d.decision.tableTier,
        benchTier: d.decision.benchTier,
        score: d.bench?.score ?? d.cachedScore,
        benchTiming: d.bench?.timing ?? d.cache?.timing ?? null,
        memoryCap: d.decision.memoryCap,
        platform: d.platform,
        webView: d.webView,
        parallelShaderCompile: d.probe.parallelCompile,
        reasons: [...d.decision.reasons],
        pendingTier: this.pending.tier,
        device: this.deviceInfo,
        frameRate: this.frameRate,
        calibration: this.calibration
          ? { score: round2(this.calibration.score), timing: this.calibration.timing, tA: this.calibration.tA, tB: this.calibration.tB }
          : null,
      },
      preference: this.preference,
      prepareCount: this.prepareCount,
      demotions: this.demotions,
    };
  }

  /** Dev PerfHud overlay (dev/gfx.html, ?perfhud=1). */
  showHud(parent: HTMLElement = document.body): PerfHud {
    this.hud ??= new PerfHud(() => (this.disposed ? null : this.perf()), parent);
    return this.hud;
  }

  // ---- context ------------------------------------------------------------------------------------

  /**
   * Replaces canvas and context for the current tier (pipeline switch or context loss). Scene objects
   * re-upload on the new context by themselves; textures whose CPU data was dropped after upload
   * (KTX2LoaderTiered) must be reloaded by their owners in an onChange('recreate') listener.
   */
  recreate(reason: string): void {
    const oldCanvas = this.canvas;
    const oldRenderer = this.renderer;
    const oldEnv = this.environment;
    oldCanvas.removeEventListener('webglcontextlost', this.onLost, false);
    oldCanvas.removeEventListener('webglcontextrestored', this.onRestored, false);
    try {
      this.gpuTimer?.dispose();
    } catch {
      // lost context
    }
    this.gpuTimer = null;
    this.pipeline.dispose();
    oldEnv.dispose();
    this.staleEnvironments.add(oldEnv);
    oldRenderer.dispose();
    try {
      if (!oldRenderer.getContext().isContextLost()) oldRenderer.forceContextLoss();
    } catch {
      // already gone
    }
    this.createContext();
    if (oldCanvas.parentNode) oldCanvas.replaceWith(this.canvas);
    else this.container.appendChild(this.canvas);
    // Textures whose transcoded data was dropped after upload cannot re-upload: give them a tiny valid
    // image until their owners reload them (onChange 'recreate').
    const placeholders = placeholderDroppedTextures();
    if (placeholders) console.info('[gfx]', placeholders, 'KTX2 textures need a reload after the context change');
    this.loaders.setRenderer(this.renderer);
    this.loaders.setQuality(this.presetV, this.caps);
    this.ensureShadowRig();
    this.pacer.setTargetFps(this.presetV.fps);
    this.dynres.reset(this.dynresOptions(this.presetV));
    this.ladderChange = null;
    this.applySize();
    this.warmedReset();
    console.info('[gfx] context recreated:', reason, '->', this.tierId, this.presetV.pipeline);
    this.emit({ kind: 'recreate', reason, staleEnvironment: oldEnv });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.lossTimer) clearTimeout(this.lossTimer);
    for (const fn of this.cleanups.splice(0)) fn();
    this.hud?.dispose();
    this.hud = null;
    this.restoringEl?.remove();
    this.canvas.removeEventListener('webglcontextlost', this.onLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored, false);
    try {
      this.gpuTimer?.dispose();
    } catch {
      // lost context
    }
    this.shadowRig.dispose();
    this.pipeline.dispose();
    this.loaders.dispose();
    this.environment.dispose();
    this.menuBg?.dispose();
    this.ledger.dispose();
    this.renderer.dispose();
    this.canvas.remove();
    this.listeners.clear();
    if (current === this) current = null;
  }

  // ---- internals --------------------------------------------------------------------------------------

  private createContext(): void {
    const preset = this.presetV;
    const direct = preset.pipeline === 'direct';
    const canvas = document.createElement('canvas');
    if (this.canvasClass) canvas.className = this.canvasClass;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: direct,
      depth: direct,
      stencil: false,
      alpha: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Direct tone maps in every material (Neutral keeps skin and brand colours true); the Composer
    // tone maps in its effect pass.
    renderer.toneMapping = direct ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true; // fixed for the context's lifetime (toggling recompiles everything)
    renderer.shadowMap.type = THREE.PCFShadowMap; // r187 removed PCFSoft
    renderer.setClearColor(CLEAR_COLOR, 1);
    renderer.info.autoReset = false; // reset per frame in beginFrame, so composer passes add up
    canvas.addEventListener('webglcontextlost', this.onLost, false);
    canvas.addEventListener('webglcontextrestored', this.onRestored, false);
    this.canvas = canvas;
    this.renderer = renderer;
    this.lost = false;
    this.pipeline = direct ? new DirectPipeline(renderer) : new ComposerPipelineImpl(renderer, preset);
    this.carryGrade();
    this.gpuTimer = GpuTimer.create(renderer.getContext() as WebGL2RenderingContext);
    this.environment = makeRoomEnvironment(renderer);
    this.sizeDirty = true;
  }

  private applyTier(next: TierId, reason: string): void {
    const prev = this.presetV;
    const preset = presetFor(next);
    this.tierId = next;
    this.presetV = preset;
    console.info('[gfx] tier', prev.tier, '->', next, `(${reason})`);
    if (preset.pipeline !== prev.pipeline || this.lost) {
      this.recreate(reason);
      return;
    }
    if (preset.pipeline === 'composer' && composerConfig(prev) !== composerConfig(preset)) {
      // High <-> Ultra: same context, a new composer chain (N8AO, bloom levels, streak, grain differ).
      this.pipeline.dispose();
      this.pipeline = new ComposerPipelineImpl(this.renderer, preset);
      this.carryGrade();
      this.warmedReset();
    }
    this.renderer.toneMapping = preset.pipeline === 'direct' ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    this.ensureShadowRig();
    this.loaders.setQuality(preset, this.caps);
    this.pacer.setTargetFps(preset.fps);
    this.dynres.reset(this.dynresOptions(preset));
    this.sizeDirty = true;
    this.emit({ kind: 'tier', reason, staleEnvironment: null });
  }

  private resetLevelControllers(): void {
    this.dynres.reset(this.dynresOptions(this.presetV));
    this.ladderChange = null;
    this.applyLadder({
      drsStep: this.dynres.drsStep,
      drsScale: this.dynres.drsScale,
      applied: [],
      ladderStep: 0,
      state: LADDER_DEFAULT,
      thermalPacing: this.dynres.thermalPacing,
      reason: 'level',
    });
    this.settle = SETTLE_FRAMES;
  }

  private ensureShadowRig(): void {
    const old = this.shadowRig;
    if (old && old.sameConfig(this.presetV.shadow)) return;
    const rig = new ShadowRig(this.presetV);
    if (old) {
      rig.setSun(old.sunDir, old.sunLight.color, old.sunLight.intensity);
      rig.follow(old.followTarget);
      const parent = old.attachedParent;
      old.dispose();
      if (parent) rig.attach(parent);
    }
    this.shadowRig = rig;
  }

  private applyLadder(c: DynresChange): void {
    this.shadowRig.setMapScale(c.state.shadowMapScale);
    this.shadowRig.setUpdateDivisor(c.state.shadowUpdateDivisor);
    this.pipeline.setLadder(c.state);
    const divisor = this.pacer.divisor;
    this.pacer.setDoubled(c.state.pacingDoubled || c.thermalPacing);
    if (this.pacer.divisor !== divisor) this.dynres.restartWindow();
    this.sizeDirty = true;
  }

  private targetPixelRatio(): number {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (this.pixelRatioOverride !== null) return Math.max(0.5, Math.min(dpr, this.pixelRatioOverride));
    return effectivePixelRatio({
      devicePixelRatio: dpr,
      cssWidth: this.cssW,
      cssHeight: this.cssH,
      pixelBudgetMP: this.presetV.pixelBudgetMP,
      drsScale: this.dynres.drsScale,
    });
  }

  private applySize(): void {
    this.sizeDirty = false;
    if (this.lost) return;
    const r = this.renderer;
    const pr = this.targetPixelRatio();
    if (r.getPixelRatio() !== pr) r.setPixelRatio(pr);
    r.setSize(this.cssW, this.cssH, false);
    this.pipeline.setSize(this.cssW, this.cssH);
    r.getDrawingBufferSize(SharedUniforms.uResolution.value);
    const w = SharedUniforms.uResolution.value.x;
    const h = SharedUniforms.uResolution.value.y;
    const attrs = r.getContext().getContextAttributes();
    // Canvas backbuffer: colour (+ depth), and the separately allocated 4x MSAA buffer case of §3.7.
    const perPixel = attrs?.antialias ? 4 + 4 * 2 * 4 : attrs?.depth ? 8 : 4;
    this.ledger.setRenderTarget('canvas', w * h * perPixel);
    this.ledger.setRenderTarget('pipeline', this.pipeline.renderTargetBytes());
  }

  private sceneShadowBytes(roots: THREE.Object3D[]): number {
    let sum = 0;
    const seen = new Set<THREE.WebGLRenderTarget>();
    for (const root of roots) {
      root.traverse((obj) => {
        const light = obj as THREE.DirectionalLight;
        const map = light.isLight ? (light.shadow?.map as THREE.WebGLRenderTarget | null | undefined) : null;
        if (map && !seen.has(map) && light.shadow !== this.shadowRig.sunLight.shadow) {
          seen.add(map);
          sum += map.width * map.height * 4;
        }
      });
    }
    return sum;
  }

  private dynresOptions(p: QualityPreset): DynresOptions {
    return {
      fps: p.fps,
      drsSteps: p.drsSteps,
      startStep: p.drsStartStep,
      composer: p.pipeline === 'composer',
      medium: p.major === 'medium',
      drsEnabled: true,
      ladderEnabled: !this.detection.overrides.ladderOff,
      throttleHint: this.detection.platform === 'ios' || this.detection.powerSave === true,
    };
  }

  private refreshDecision(): void {
    this.pending = redecide(this.detection, this.preference, this.demotions);
    void writeCache(cacheEntryFor(this.detection, redecide(this.detection, 'auto', 0, true).tier));
  }

  private warmedReset(): void {
    // WeakSet has no clear(); programs of a new context or pipeline must be warmed again.
    this.warmed = new WeakSet();
  }

  /** A new pipeline starts with the neutral LUT; carry the session's current grade over. */
  private carryGrade(): void {
    const lut = getGradeUniforms().uLut.value;
    if (lut !== getNeutralLut()) this.pipeline.setLut(lut);
  }

  private emit(c: Omit<HostChange, 'tier' | 'pipeline' | 'renderer' | 'canvas'>): void {
    const full: HostChange = { ...c, tier: this.tierId, pipeline: this.presetV.pipeline, renderer: this.renderer, canvas: this.canvas };
    for (const fn of this.listeners) {
      try {
        fn(full);
      } catch (e) {
        console.error('[gfx] change listener failed', e);
      }
    }
  }

  private startDeviceSignals(): void {
    // Authoritative cache (@capacitor/preferences): a score the localStorage mirror lost.
    void readCacheAsync().then((c) => {
      if (this.disposed || !c || this.detection.bench || this.detection.cachedScore !== null) return;
      if (c.gpu === this.detection.probe.gpu && typeof c.score === 'number') {
        this.detection.cachedScore = c.score;
        this.refreshDecision();
      }
    });
    if (!devicePerfAvailable()) return;
    void getDevicePerfInfo().then((info) => {
      if (this.disposed || !info) return;
      this.deviceInfo = info;
      this.detection.plugin = { totalMemMB: info.totalMemMB, isLowRamDevice: info.isLowRamDevice, socModel: info.socModel };
      this.refreshDecision();
      if (this.pending.tier !== this.tierId) console.info('[gfx] DevicePerf: tier', this.tierId, '->', this.pending.tier, 'at the next level load');
    });
    void setDeviceFrameRate(60).then((r) => {
      if (this.disposed) return;
      this.frameRate = r;
      if (r?.applied) setTimeout(() => this.pacer.remeasure(), 300);
    });
    void getDeviceThermal().then((t) => {
      if (this.disposed || !t) return;
      this.detection.thermalStatus = t.status;
      this.dynres.thermal(t.status, t.headroom10s);
      this.refreshDecision();
    });
    void isDevicePowerSaveMode().then((p) => {
      if (this.disposed) return;
      this.detection.powerSave = p;
      this.refreshDecision();
    });
    let headroom: number | null = null;
    this.cleanups.push(onDeviceThermalChange((status) => this.dynres.thermal(status, headroom)));
    const poll = setInterval(() => {
      void getDeviceThermal().then((t) => {
        if (this.disposed || !t) return;
        headroom = t.headroom10s;
        this.dynres.thermal(t.status, t.headroom10s);
      });
    }, 10_000);
    this.cleanups.push(() => clearInterval(poll));
  }

  /**
   * ?bench=1 (device runs, §23.5): the startup decision needs its score before the real context
   * exists, so it times with a synchronous 1x1 readback. This second run uses GPU timer queries (or
   * fence polling) in a new probe context, for the P0 calibration of the constants; the result is
   * reported in perf().detection.calibration and does not change the tier.
   */
  private async runCalibrationBenchmark(): Promise<void> {
    const probe = createProbe();
    if (!probe.gl) return;
    try {
      const r = await runBenchmark(probe.gl, 'auto');
      if (r && !this.disposed) {
        this.calibration = r;
        console.info('[gfx] calibration benchmark', r.timing, `score ${r.score.toFixed(2)}`, `A ${r.tA.toFixed(3)} ms`, `B ${r.tB.toFixed(3)} ms`);
      }
    } finally {
      probe.release();
    }
  }

  private readonly onLost = (e: Event): void => {
    e.preventDefault();
    if (this.lost || this.disposed) return;
    this.lost = true;
    console.warn('[gfx] WebGL context lost');
    this.showRestoring(true);
    this.emit({ kind: 'contextlost', reason: 'webglcontextlost', staleEnvironment: null });
    this.lossTimer = setTimeout(() => this.recoverFromLoss(0), LOSS_RECOVERY_MS);
  };

  private readonly onRestored = (): void => {
    // A new context one tier lower is made either way (§4.4); restoring early just shortens the wait.
    if (!this.lost || this.disposed) return;
    if (this.lossTimer) clearTimeout(this.lossTimer);
    this.recoverFromLoss(0);
  };

  private recoverFromLoss(attempt: number): void {
    this.lossTimer = null;
    if (!this.lost || this.disposed) return;
    if (attempt === 0) this.demotions++;
    this.pending = redecide(this.detection, this.preference, this.demotions);
    this.detection.decision = this.pending;
    this.tierId = this.pending.tier;
    this.presetV = presetFor(this.tierId);
    try {
      this.recreate('context loss');
      this.showRestoring(false);
    } catch (err) {
      console.warn('[gfx] context recreation failed, retrying', err);
      if (attempt < 6) this.lossTimer = setTimeout(() => this.recoverFromLoss(attempt + 1), 500 * (attempt + 1));
    }
  }

  private showRestoring(on: boolean): void {
    if (!on) {
      this.restoringEl?.remove();
      this.restoringEl = null;
      return;
    }
    if (this.restoringEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.className = 'stage-restoring';
    el.textContent = 'Restoring graphics…';
    el.style.cssText =
      'position:absolute;inset:0;display:grid;place-items:center;background:#fff8e9;color:#173b4b;font:600 18px system-ui,sans-serif;pointer-events:none;';
    this.container.appendChild(el);
    this.restoringEl = el;
  }
}

/** Composer chain parameters that need a new ComposerPipeline when they change. */
function composerConfig(p: QualityPreset): string {
  return [p.ao, p.bloom.levels, p.bloom.streak, p.grade.grain, p.antialias.smaaPreset, p.cinematic.godRays].join('|');
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
