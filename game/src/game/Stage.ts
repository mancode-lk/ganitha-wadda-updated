// Owns the single WebGL canvas for the whole app (phones dislike several GL contexts), runs the frame
// loop and keeps the canvas sized to the screen. Everything about rendering lives in src/game/gfx:
// RenderHost (context and tier detection, the Direct and Composer pipelines, FramePacer, Dynres with
// the feature ladder, ShadowRig, Loaders, MemoryLedger, PerfHud). Stage delegates to it and keeps the
// SceneController contract that App.tsx, RunScene and ShowcaseScene use.
//
// Materials (WP05): the factory's session defines follow the tier (configureMaterialSession at
// start-up, after every prepareLevel and on host changes). A level scene is held behind a loading
// card until the loads it registered (materials/sceneLoads: sky, IBL, material sets) settle, then
// warmed up (host.warmUp: textures, compileAsync, one frame) before its first update, and the
// factory is locked while it runs (no material may be created during a run).
import * as THREE from 'three';
import { configureRunnerTextures } from './characters';
import { getRenderHost, RenderHost, type HostChange, type PerfReport } from './gfx/RenderHost';
import { SharedUniforms } from './gfx/SharedUniforms';
import { devOverridesAllowed } from './gfx/TierDetect';
import type { GraphicsPreference, PipelineKind, TierId } from './gfx/Quality';
import { configureMaterialSession, lockMaterialCreation } from './materials/MaterialFactory';
import { hasPendingSceneLoads, whenSceneLoaded } from './materials/sceneLoads';

/** Longest a level waits for its loads before it starts anyway (fallback looks). */
const LEVEL_HOLD_TIMEOUT_MS = 12000;

export interface SceneController {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  update(dt: number, time: number): void;
  resize?(width: number, height: number): void;
  /** Strength of the shared studio environment light for this scene (default 0.45). */
  readonly environmentIntensity?: number;
  /**
   * Fixed quality for light scenes such as the menus (one character, a few props): pixelRatio is used
   * as is (no pixel budget, no DRS) and the scene never feeds the frame-time controller. Scenes
   * without it are levels: the tier's pixel budget, DRS and the feature ladder apply.
   */
  readonly preferredQuality?: Partial<Quality>;
  /**
   * Gate cards: drawn after everything else (last in the main pass on Direct tiers, straight to the
   * canvas after the composer on Composer tiers), so no fog, grade or post effect touches them.
   */
  readonly overlay?: THREE.Scene;
  /** Nothing animates: the stage renders at 30 fps (menus). */
  readonly idle?: boolean;
  /** A new WebGL context replaced a lost one; resume from the countdown (§4.4). */
  contextRestored?(): void;
}

export interface Quality {
  pixelRatio: number;
  /** The tier has real-time sun shadows (false on Low: blob and contact decals). */
  shadows: boolean;
  tier: TierId;
  pipeline: PipelineKind;
  /** DRS step 1 (full resolution) .. 4 (0.78 linear). */
  drsStep: number;
  /** Feature-ladder step 0 (none) .. 8. */
  ladderStep: number;
}

/** Default strength of the shared studio environment light. */
const DEFAULT_ENVIRONMENT_INTENSITY = 0.45;

export class Stage {
  /** The render core (also reachable as getRenderHost()). */
  readonly gfx: RenderHost;
  private controller: SceneController | null = null;
  private frameId = 0;
  private last = 0;
  private time = 0;
  private running = false;
  /** Render on the next rAF even when the pacer skips it (resize, new scene). */
  private forceRender = true;
  /** gfx.prepareCount seen at the last level attach (a level that prepared itself bumped it). */
  private levelPrepareSeen = 0;
  /** Context lost: the scene does not advance until the new context exists. */
  private frozen = false;
  /** A level is loading or warming up: no update, no render, a loading card over the canvas. */
  private holding = false;
  private holdToken = 0;
  private holdEl: HTMLDivElement | null = null;
  private readonly resizeObserver: ResizeObserver;
  private readonly offChange: () => void;
  width = 1;
  height = 1;

  constructor(private readonly host: HTMLElement) {
    this.gfx = RenderHost.create({ container: host, canvasClass: 'stage-canvas' });
    configureMaterialSession(this.gfx.preset);
    // The runner models ship GPU-compressed (KTX2) textures; the decoder needs this renderer.
    configureRunnerTextures(this.gfx.renderer);
    this.offChange = this.gfx.onChange((c) => this.onGfxChange(c));
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    installDevHooks(this);
  }

  get renderer(): THREE.WebGLRenderer {
    return this.gfx.renderer;
  }

  get canvas(): HTMLCanvasElement {
    return this.gfx.canvas;
  }

  /** The shared studio environment (RoomEnvironment PMREM), the fallback scene.environment. */
  get environment(): THREE.Texture {
    return this.gfx.environment;
  }

  get quality(): Quality {
    return this.gfx.quality;
  }

  /** Frame statistics, renderer.info, the memory ledger and tier state as JSON (window.__ganitha.perf()). */
  perf(): PerfReport {
    return this.gfx.perf();
  }

  /** Settings -> Graphics (auto, battery, balanced, beautiful, ultra); applies at the next level load. */
  setGraphicsPreference(pref: GraphicsPreference): void {
    this.gfx.setGraphicsPreference(pref);
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.width = w;
    this.height = h;
    this.gfx.setSize(w, h);
    this.controller?.resize?.(w, h);
    this.forceRender = true;
  }

  setController(controller: SceneController | null): void {
    const previous = this.controller;
    this.controller = controller;
    if (controller !== previous) {
      lockMaterialCreation(false);
      this.endHold();
    }
    if (controller && controller !== previous) {
      const level = !controller.preferredQuality;
      // A level load: a scene that calls getRenderHost().prepareLevel() in its load() (RunScene, WP06)
      // has bumped prepareCount already; otherwise the stage prepares here, so pending tier changes
      // (device plugin, Graphics setting, ladder step 8) still land at a level load.
      if (level && this.gfx.prepareCount === this.levelPrepareSeen) this.gfx.prepareLevel();
      if (level) {
        this.levelPrepareSeen = this.gfx.prepareCount;
        configureMaterialSession(this.gfx.preset);
      }
      this.gfx.setActiveScene({ level, pixelRatio: controller.preferredQuality?.pixelRatio ?? null });
      if (level) this.holdLevel(controller);
    }
    if (controller) {
      this.prepareScene(controller);
    } else {
      this.gfx.setActiveScene({ level: false, pixelRatio: null });
      this.gfx.clear(); // don't leave the last frame behind the next screen
    }
    controller?.resize?.(this.width, this.height);
    this.forceRender = true;
  }

  /**
   * Holds a level until its registered loads settle (or LEVEL_HOLD_TIMEOUT_MS), warms it up, then
   * lets it run: the countdown starts on a finished world and no program compiles during play.
   * A level that warmed itself (WP06: RunScene.load ends with host.warmUp) only waits for its loads.
   */
  private holdLevel(c: SceneController): void {
    const token = ++this.holdToken;
    const pending = hasPendingSceneLoads(c.scene);
    const needsWarm = !this.gfx.isWarmed(c.scene);
    if (!pending && !needsWarm) {
      lockMaterialCreation(true, 'level');
      return;
    }
    this.holding = true;
    this.showHold(true);
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, LEVEL_HOLD_TIMEOUT_MS));
    void Promise.race([whenSceneLoaded(c.scene), timeout])
      .then(async () => {
        if (token !== this.holdToken || this.controller !== c) return;
        this.prepareScene(c);
        c.resize?.(this.width, this.height);
        if (!this.gfx.isWarmed(c.scene)) await this.gfx.warmUp(c.scene, c.camera, c.overlay ?? null);
      })
      .catch((e) => console.warn('[stage] level warm-up failed', e))
      .finally(() => {
        if (token !== this.holdToken) return;
        this.endHold();
        if (this.controller === c) lockMaterialCreation(true, 'level');
        this.last = performance.now();
        this.forceRender = true;
      });
  }

  private endHold(): void {
    if (!this.holding && !this.holdEl) return;
    this.holding = false;
    this.showHold(false);
  }

  /** The app's own loading card look ('.loading' + '.spinner' of styles.css) over the HUD. */
  private showHold(on: boolean): void {
    if (!on) {
      this.holdEl?.remove();
      this.holdEl = null;
      return;
    }
    if (this.holdEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.className = 'loading stage-hold';
    el.innerHTML = '<div><div class="spinner"></div>Getting ready…</div>';
    (this.host.parentElement ?? this.host).appendChild(el);
    this.holdEl = el;
  }

  /** Shared studio environment and, for scenes without a background, today's page gradient (opaque canvas). */
  private prepareScene(c: SceneController): void {
    this.gfx.prepareScene(c.scene, c.environmentIntensity ?? DEFAULT_ENVIRONMENT_INTENSITY);
  }

  private onGfxChange(c: HostChange): void {
    if (c.kind === 'contextlost') {
      this.frozen = true;
      return;
    }
    configureMaterialSession(this.gfx.preset);
    if (c.kind === 'recreate') {
      this.resize();
      const ctl = this.controller;
      if (ctl) this.prepareScene(ctl);
      if (this.frozen) {
        this.frozen = false;
        if (ctl?.contextRestored) ctl.contextRestored();
        else resumeFromCountdown(ctl);
      }
    }
    this.forceRender = true;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.forceRender = true;
    const tick = (now: number): void => {
      if (!this.running) return;
      this.frameId = requestAnimationFrame(tick);
      const gfx = this.gfx;
      const c = this.controller;
      gfx.pacer.setIdle(!!c?.idle);
      // Even pacing: render every N-th vsync (60 fps on 60/120 Hz, 45 on 90 Hz, 30 on Low and idle).
      const due = gfx.shouldRender(now);
      if (!due && !this.forceRender) return;
      this.forceRender = false;
      // Clamp long gaps (tab switch, breakpoint) so physics never jumps. Never negative: holdLevel's
      // finally sets `last` from performance.now() after the warm-up, and the next rAF timestamp can
      // be older than that (a -0.85 s dt once added time to the countdown: "3, 4, 3, 2, 1").
      const dt = Math.max(0, Math.min((now - this.last) / 1000, 1 / 20));
      this.last = now;
      if (this.frozen || gfx.isContextLost || this.holding) return;
      this.time += dt;
      gfx.beginFrame();
      if (!c) {
        gfx.clear();
        gfx.endFrame(now);
        return;
      }
      c.update(dt, this.time);
      SharedUniforms.uTime.value = this.time;
      gfx.renderer.getDrawingBufferSize(SharedUniforms.uResolution.value);
      gfx.render(c.scene, c.camera, c.overlay ?? null, dt);
      gfx.endFrame(now);
    };
    this.frameId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.frameId);
  }

  dispose(): void {
    this.stop();
    this.holdToken++;
    this.endHold();
    lockMaterialCreation(false);
    this.resizeObserver.disconnect();
    this.offChange();
    this.gfx.dispose();
    if (activeStage === this) activeStage = null;
  }
}

/**
 * Bridge until RunScene implements SceneController.contextRestored (WP06): a run that is playing (not
 * paused behind the pause menu) restarts from its 3-2-1 after a context loss.
 */
function resumeFromCountdown(ctl: SceneController | null): void {
  const run = ctl as unknown as { resumeWithCountdown?: () => void; paused?: boolean } | null;
  if (run?.resumeWithCountdown && run.paused !== true) run.resumeWithCountdown();
}

let activeStage: Stage | null = null;

/**
 * DEV and VITE_PLAYTEST builds: window.__ganithaPerf() and window.__ganitha.perf() return stage.perf().
 * App.tsx assigns window.__ganitha = { state, act, quality } after the stage exists, so an accessor
 * adds perf() to whatever object is assigned; quality() keeps working as before.
 */
function installDevHooks(stage: Stage): void {
  activeStage = stage;
  if (typeof window === 'undefined' || !devOverridesAllowed()) return;
  const w = window as unknown as Record<string, unknown>;
  const perf = (): PerfReport | null => activeStage?.perf() ?? null;
  w.__ganithaPerf = perf;
  w.__ganithaGfx = () => getRenderHost();
  if (Object.getOwnPropertyDescriptor(window, '__ganitha')?.set) return; // already installed (StrictMode remount)
  let value = w.__ganitha;
  const attach = (v: unknown): void => {
    if (v && typeof v === 'object' && !('perf' in v)) (v as Record<string, unknown>).perf = perf;
  };
  attach(value);
  Object.defineProperty(window, '__ganitha', {
    configurable: true,
    enumerable: true,
    get: () => value,
    set: (v: unknown) => {
      value = v;
      attach(v);
    },
  });
}

/** Vertical field of view that keeps at least `minHorizontal` degrees visible on narrow screens. */
export function fitFov(aspect: number, base: number, minHorizontal: number, max = 80): number {
  const needed = (2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(minHorizontal) / 2) / aspect) * 180) / Math.PI;
  return Math.min(max, Math.max(base, needed));
}
