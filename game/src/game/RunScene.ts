// One level of the runner: countdown, ten questions answered by running through a gate, coins and
// obstacles in between, then a finish with celebrate or try-again. Scores, hearts, stars and
// question timing follow the original game (docs/rebuild-spec).
//
// Frame loop (DESIGN §2.4): update(dt) feeds an accumulator that runs RunSim.step(1/60) at most 8
// times per frame (rules, movement, collisions, the gate timer, content), then frame(dt, alpha)
// renders: runner and gate-row positions interpolated between the last two steps, the animation
// mixer, the CameraDirector (§16), the world, the run extensions, probes and the HUD (field compare,
// at most 10 emits per second except forced events). Pausing freezes the simulation clock.
//
// Level load (WAVE1 §3.1, §3.3): host.prepareLevel() first (it may switch the tier or the pipeline),
// then the world (a registered WorldAdapter or today's World), the runner, the companion, the
// entities and the run extensions; then every registered scene load, then host.warmUp(scene,
// camera, overlay) behind the app's loading card, so the countdown starts on a compiled, uploaded
// world. The first rendered frame starts the countdown: the HUD shows 3, 2, 1, GO! exactly once each.
//
// Every frame: SharedUniforms.uCurveOriginZ, host.shadowRig.follow(runner) and Dynres safe windows
// (§4.4). Wave-3 systems plug in through run/registry.ts and the event bus (RunScene.bus).
import * as THREE from 'three';
import {
  CAMERA,
  COUNTDOWN_TOTAL,
  LANE_X,
  QUESTIONS,
  RUN,
  SIM,
  gateApproach,
  runSpeed,
  secondsPerQuestion,
  type GateApproach,
  type Pace,
} from './config';
import type { SceneController } from './Stage';
import { fitFov } from './Stage';
import { createRunner, whenCharactersReady, type RunnerCharacter, type RunnerId } from './characters';
import { createRunCompanion, type RunCompanion } from './companions/behaviour';
import type { CompanionId } from './companions/Companion';
import type { RunnerAction } from './input';
import { audio } from './audio';
import { haptic } from '../platform/native';
import type { Level, Question } from '../data/levels';
import { createRunRng, shuffled, type Rng } from './rng';
import { createRunBus, type CinematicShot, type EventBus, type PowerUpKind, type RunEventMap } from './events';
import { effectiveZone } from './world/WorldRuntime';
import { answerHelperOn, settings } from './settings';
import { getRenderHost } from './gfx/RenderHost';
import type { QualityPreset } from './gfx/Quality';
import { SharedUniforms } from './gfx/SharedUniforms';
import { whenSceneLoaded } from './materials/sceneLoads';
import { zoneId } from './world/pack/decoders';
import { CameraDirector, createDirectorInput } from './camera/CameraDirector';
import { createEntities } from './entities/index';
import { RunSim, type AnswerInfo, type RunResult, type SimHooks } from './run/sim';
import { RECOVERY, recoveryEnd, recoveryRise, recoveryStand, recoveryPose, screenFlight, screenLanding } from './run/recoveryTimeline';
import { HudEmitter, chipsVisibleFor, createHudScratch, type HudState } from './run/hud';
import { createProbeSample } from './run/probeSample';
import { createRegisteredWorld, createRunExtensions } from './run/registry';
import type { RunContext, RunEntities, RunExtension, RunFrame, RunPhase, WorldAdapter } from './run/types';

export type { RunPhase } from './run/types';
export type { ReviewItem, RunResult } from './run/sim';
export { laneOptions, promptOf } from './run/sim';

/** Longest a level waits for its registered loads before it warms up anyway (fallback looks). */
const LOAD_TIMEOUT_MS = 12000;
/** HUD emits for continuous fields (score, coins, timer, row distance) at most this often. */
const HUD_INTERVAL_MS = 100;

export type { HudState } from './run/hud';

export type Feedback =
  | { kind: 'correct'; points: number; combo: number }
  /**
   * `companion`: who points the way to the right lane (the HUD shows their help bubble), if anyone.
   * `shielded`: the shield took the heart (the answer still counts as a mistake).
   */
  | { kind: 'wrong'; answer: string; equation: string; finalHeart: boolean; companion: CompanionId | null; shielded?: boolean }
  | { kind: 'obstacle'; finalHeart: boolean };

/** FEATURES: power-up moments for the HUD toasts (picked up, or the shield used). */
export type PowerFeedback =
  | { kind: 'pickup'; power: PowerUpKind }
  | { kind: 'saved'; cause: 'bump' | 'wrong' };

export interface RunEvents {
  hud(state: HudState): void;
  feedback(f: Feedback | null): void;
  finish(result: RunResult): void;
  /** FEATURES: a power-up was picked up or the shield was used (optional). */
  power?(f: PowerFeedback): void;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The run's per-frame state for world, extensions and the camera (updated in place). */
class FrameState implements RunFrame {
  dt = 0;
  time = 0;
  readonly runnerPos = new THREE.Vector3();
  speed = 0;
  lane = 0;
  phase: RunPhase = 'loading';
  gateRowZ: number | null = null;
  questionActive = false;
  questionElapsed = 0;
  questionDuration = 0;
  gateApproach: GateApproach = 'current';
  intro = false;
  cinematic: CinematicShot | null = null;
  reduceMotion = false;
  paused = false;
  recoveryTime = -1;
  recoveryFinal = false;
  readonly recoveryBody = new THREE.Vector3();
  readonly recoveryHead = new THREE.Vector3();
  turbo = 0;
}

export class RunScene implements SceneController {
  private readonly impactPoint = new THREE.Vector3();
  private readonly impactRotation = new THREE.Quaternion();
  private readonly impactRootRotation = new THREE.Quaternion();
  private readonly impactAnchor = new THREE.Vector3();
  private readonly contactRotation = new THREE.Quaternion();
  private readonly landingRotation = new THREE.Quaternion();
  private readonly landingEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private impactLocked = false;
  private impactX = 50;
  private impactY = 55;
  private coinChain = 0;
  private lastCoinAt = -10;
  private lastNearMiss = -10;
  readonly scene = new THREE.Scene();
  /** Gate cards: drawn after everything else (after the composer on Composer tiers; WP09). */
  readonly overlay = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 260);
  /** Less studio environment light than the default: the sun and sky light the run. */
  readonly environmentIntensity = 0.3;
  /** Gameplay moments for wave-3 systems (events.ts). */
  readonly bus: EventBus<RunEventMap> = createRunBus();
  private world: WorldAdapter | null = null;
  private runner: RunnerCharacter | null = null;
  /** Mithu or Ali beside the runner (companions/behaviour), or null when travelling solo. */
  private companion: RunCompanion | null = null;
  private rescueCompanion: RunCompanion | null = null;
  private entities: RunEntities | null = null;
  private extensions: RunExtension[] = [];
  private sim: RunSim | null = null;
  private readonly questions: Question[];
  private readonly secondsPerQuestion: number;
  private readonly cruise: number;
  private readonly explorer: boolean;
  private readonly approach: GateApproach;
  /** Content randomness (rng.ts): ?seed=N replays a level exactly in dev and play-test builds. */
  private readonly rng: Rng = createRunRng();
  private readonly director: CameraDirector;
  private readonly directorInput = createDirectorInput();
  private readonly frameState = new FrameState();
  private readonly probe = createProbeSample();
  private readonly followPos = new THREE.Vector3();
  private preset: QualityPreset | null = null;
  private shadows: boolean;
  private ctx: RunContext | null = null;

  private paused = false;
  /** A recreated WebGL context is being refilled (textures, warm-up): the run waits. */
  private restoring = false;
  private started = false;
  private disposed = false;
  private acc = 0;
  /** Visual clock (s): animation and camera time (slowed during the celebration's slow motion). */
  private visualTime = 0;
  private smileTimer = 0;
  private lodMode: 'gameplay' | 'cinematic' = 'gameplay';
  private keepBehind = 1;
  private safe: boolean | null = null;
  private lastCinematic: CinematicShot | null = null;
  private readonly hud = new HudEmitter(HUD_INTERVAL_MS);
  private readonly hudScratch = createHudScratch();

  constructor(
    private readonly level: Level,
    private readonly runnerId: RunnerId,
    pace: Pace,
    private readonly events: RunEvents,
    shadows: boolean,
    private readonly companionId: CompanionId | null = null,
  ) {
    this.shadows = shadows;
    this.questions = shuffled(level.questions, this.rng).slice(0, Math.max(1, Math.min(50, level.questionCount)));
    this.secondsPerQuestion = secondsPerQuestion(level.number, level.timeLimit, pace);
    this.cruise = runSpeed(level.speed, pace);
    this.explorer = pace === 'explorer';
    this.approach = gateApproach();
    this.director = new CameraDirector(this.camera, {
      preset: null,
      pipeline: () => getRenderHost()?.pipeline ?? null,
      reduceMotion: () => settings.get().reduceMotion,
    });
  }

  /** The simulation's phase ('loading' until the level has loaded). */
  get phase(): RunPhase {
    return this.sim?.phase ?? 'loading';
  }

  /** The seams wave 3 plugs into (run/types.ts), valid after load(). */
  get context(): RunContext | null {
    return this.ctx;
  }

  private makeContext(): RunContext {
    const self = this;
    return {
      scene: this.scene,
      overlay: this.overlay,
      camera: this.camera,
      level: this.level,
      // G27: the ?zone= dev override (dev and play-test builds) reaches every system of the run:
      // gate and obstacle skins, footsteps and dust, the ocean, not only the world.
      zoneId: effectiveZone({ zoneId: zoneId(this.level.zone) }),
      quality: this.preset,
      host: getRenderHost(),
      bus: this.bus,
      settings,
      get runner() {
        return self.runner;
      },
      frame: this.frameState,
      get world() {
        return self.world;
      },
      get entities() {
        return self.entities;
      },
      shadows: this.shadows,
    };
  }

  async load(): Promise<void> {
    // 1. A pending tier first: it may recreate the context and replace the shadow rig and composer,
    //    so everything tier-dependent is built after it (WAVE1 §3.1).
    const host = getRenderHost();
    if (host) {
      host.prepareLevel();
      this.shadows = host.quality.shadows;
      this.preset = host.preset;
    }
    this.director.setPreset(this.preset);
    this.ctx = this.makeContext();
    // 2. World, runner, companion (alongside; the level starts without it if its model fails),
    //    entities and the run extensions.
    this.world = createRegisteredWorld(this.ctx);
    if (!this.world) throw new Error('No world provider is registered');
    // Attach rejection handling immediately while the runner loads, then surface it to the UI.
    const worldLoad = this.world.load().then(() => ({ ok: true as const }), (error: unknown) => ({ ok: false as const, error }));
    const companion = this.companionId ? createRunCompanion(this.companionId).catch(() => null) : null;
    const rescuer = this.companionId ? createRunCompanion(this.companionId === 'mithu' ? 'ali' : 'mithu').catch(() => null) : null;
    const runner = await createRunner(this.runnerId, { run: true });
    this.runner = runner;
    this.companion = await companion;
    if (this.companion) this.scene.add(this.companion.root);
    this.rescueCompanion = await rescuer;
    if (this.rescueCompanion) { this.rescueCompanion.root.visible = false; this.scene.add(this.rescueCompanion.root); }
    runner.root.rotation.y = Math.PI; // the models face +z; turn them to run away from the camera
    runner.setLoop('idle', 0);
    runner.onFootstep = (side) => {
      const e = this.footstep;
      e.side = side;
      e.x = runner.root.position.x;
      e.z = runner.root.position.z;
      this.bus.emit('footstep', e);
    };
    this.scene.add(runner.root);
    this.entities = createEntities(this.ctx);
    this.sim = new RunSim(
      { questions: this.questions, secondsPerQuestion: this.secondsPerQuestion, cruise: this.cruise, levelNumber: this.level.number, gateApproach: this.approach, rng: this.rng, reduceMotion: () => settings.get().reduceMotion },
      this.entities,
      this.simHooks(),
    );
    this.director.setLight(runner.lighting);
    this.extensions = createRunExtensions(this.ctx);
    const loadedWorld = await worldLoad;
    if (!loadedWorld.ok) throw loadedWorld.error;
    this.placeFrame(0);
    // 3. Everything the scene registered (sky, IBL, material sets, packs), then compile and upload
    //    behind the app's loading card: Stage finds the level warmed and starts it at once.
    await Promise.race([whenSceneLoaded(this.scene), new Promise<void>((r) => setTimeout(r, LOAD_TIMEOUT_MS))]);
    if (host && !this.disposed) {
      // The warm-up frame must cast what the run casts, or the companion's and the obstacles'
      // shadow-depth programs compile mid-run (a 67-117 ms frame after GO): the shadow frustum on the
      // start, every caster on the shadow rig's caster layer (World only syncs that on its first
      // update), and the pooled entities, hidden until they spawn, shown for the warm-up only (they sit
      // at the start, behind the loading card).
      const start = this.frameState.runnerPos;
      host.shadowRig.follow(this.followPos.set(start.x, 0, start.z));
      this.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.castShadow && !mesh.layers.isEnabled(1) && !mesh.layers.isEnabled(2)) mesh.layers.enable(1);
      });
      const shown: THREE.Object3D[] = [];
      const roots: THREE.Object3D[] = [this.entities.obstacles.group, this.entities.coins.mesh, this.entities.gates.group];
      if (this.entities.powerUps) roots.push(this.entities.powerUps.group);
      if (this.rescueCompanion) roots.push(this.rescueCompanion.root);
      for (const root of roots) {
        root.traverse((o) => {
          if (!o.visible) {
            o.visible = true;
            shown.push(o);
          }
        });
      }
      try {
        await host.warmUp(this.scene, this.camera, this.overlay).catch((e) => console.warn('[run] warm-up failed', e));
      } finally {
        for (const o of shown) o.visible = false;
      }
    }
    this.emitHud(true);
  }

  resize(width: number, height: number): void {
    const aspect = width / height;
    this.camera.aspect = aspect;
    const fov = fitFov(aspect, CAMERA.fov, CAMERA.minHorizontalFov);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.director.setBaseFov(fov);
    // The opening shot depends on the fov: until the first frame runs, snap the camera again, so
    // it never starts from a wide, wrong framing.
    if (!this.started && this.sim) this.placeFrame(0);
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) audio.suspend(); else audio.resume();
    this.emitHud(true);
  }

  /** Resume after a pause with a fresh 3-2-1 (as the original did). */
  resumeWithCountdown(): void {
    this.paused = false;
    audio.resume();
    const sim = this.sim;
    if (sim && this.runner && sim.resumeWithCountdown()) {
      if (sim.jumpT < 0) this.runner.setLoop('idle', 0.2); // stand ready, not run in place
    }
    this.emitHud(true);
  }

  /**
   * A new WebGL context replaced a lost one (Stage, §4.4): wait for the characters' textures and a
   * new warm-up, then resume from the countdown (unless the pause menu is open: its Resume does).
   */
  contextRestored(): void {
    this.restoring = true;
    void (async () => {
      await whenCharactersReady();
      const host = getRenderHost();
      await host?.loaders.whenRestored();
      if (host && !this.disposed) await host.warmUp(this.scene, this.camera, this.overlay).catch(() => undefined);
      this.restoring = false;
      if (!this.paused && !this.disposed) this.resumeWithCountdown();
    })();
  }

  handle(action: RunnerAction): void {
    if (this.paused || this.restoring || !this.sim) return;
    this.sim.input(action);
  }

  // ---- what is not a rule: clips, motion, sound, haptics, feedback, events -----------------------

  private readonly footstep: RunEventMap['footstep'] = { side: 1, x: 0, z: 0 };
  private readonly coinEvent: RunEventMap['coin'] = { x: 0, y: 0, z: 0, count: 0 };
  private readonly answerEvent: RunEventMap['gateAnswered'] = { correct: false, lane: 0, correctLane: 0, rowZ: 0 };
  private readonly hitEvent: RunEventMap['obstacleHit'] = { kind: 'barrier', x: 0, z: 0 };
  private readonly moveEvent = { x: 0, z: 0 };
  private readonly questionEvent: RunEventMap['questionStart'] = { index: 0, total: 0, duration: 0, rowZ: 0, options: [] };
  private readonly finishEvent: RunEventMap['finishStart'] = { success: false };
  private readonly cinematicEvent: RunEventMap['cinematic'] = { shot: null };
  private readonly powerEvent: RunEventMap['powerUp'] = { kind: 'shield', x: 0, y: 0, z: 0 };
  private readonly shieldEvent: RunEventMap['shieldUsed'] = { cause: 'bump', x: 0, z: 0 };
  private readonly hintEvent: RunEventMap['hint'] = { on: false, correctLane: -1, dimLanes: [] };
  private readonly recoveryEvent: RunEventMap['recovery'] = { phase: 'start', lane: 0, correctLane: 0, rowZ: 0, final: false };
  /** Bumps of this run, for play-test diagnostics (debugState().hits). */
  private readonly hitLog: Array<Record<string, unknown>> = [];

  private simHooks(): SimHooks {
    const runner = (): RunnerCharacter => this.runner!;
    const towardCamera = (): number => this.camera.position.x - (this.sim?.x ?? 0);
    return {
      turbo: (on, streak) => {
        if (on) { audio.play('turbo'); audio.voice(streak % 6 === 0 ? 'woohoo' : 'huHuuu', this.sim!.time); haptic.success(); }
        else audio.setTurbo(0);
        this.emitHud(true);
      },
      countdownTick: () => audio.play('respawnTick'),
      countdownPose: (n) => runner().motion.countdown(n), // Ready pose, set crouch on "1", burst at GO
      go: () => {
        const r = runner();
        r.setLoop('run', 0.3);
        r.fist = 1;
        audio.play('respawn');
        this.emitHud(true);
      },
      laneChange: (dir) => {
        // Procedural bank, turn and hop (character/motion) instead of the full-body lane clips.
        runner().motion.laneChange(dir, RUN.laneChangeTime);
        audio.play('swipe');
      },
      laneBlocked: () => haptic.tap(),
      jump: () => {
        const r = runner();
        // The clip's airborne part spans the physics airtime: an authored clip (Navi's 30 fps Jump)
        // starts at its own take-off frame, after its crouch, so the feet leave the ground with the
        // physics, and it touches down when the sim lands. Older clips span the whole airtime.
        const w = r.motion.jumpWindow();
        r.play('jump', w.fade, (w.touchdown - w.takeoff) / RUN.jumpTime, w.takeoff);
        r.motion.jumpStart(RUN.jumpTime);
        audio.play('jump');
        audio.voice('whoa', this.sim!.time);
        this.moveEvent.x = this.sim!.x;
        this.moveEvent.z = this.sim!.z;
        this.bus.emit('jump', this.moveEvent);
      },
      land: () => {
        audio.play('land');
        runner().land(); // squash, and back into the run at foot contact
        this.moveEvent.x = this.sim!.x;
        this.moveEvent.z = this.sim!.z;
        this.bus.emit('land', this.moveEvent);
      },
      questionStart: (index, rowZ) => {
        const e = this.questionEvent;
        e.index = index;
        e.total = this.questions.length;
        e.duration = this.secondsPerQuestion;
        e.rowZ = rowZ;
        e.options = this.sim!.options;
        this.bus.emit('questionStart', e);
        this.emitHud(true);
      },
      answer: (a: AnswerInfo) => {
        const r = runner();
        if (a.correct) {
          r.smile = 1;
          this.smileTimer = 1.5;
          if (!settings.get().reduceMotion) r.shading.flash();
          r.motion.react('correct', towardCamera()); // look-back grin, fist pump, hop
          this.companion?.react('correct');
          audio.play('correct');
          if (a.combo % 3 !== 0) audio.voice('yay', this.sim!.time);
          haptic.success();
          this.events.feedback({ kind: 'correct', points: a.points, combo: a.combo });
        } else {
          r.motion.react('wrong', towardCamera()); // "oops" stumble
          this.companion?.help(LANE_X[a.correctLane], a.rowZ); // Mithu lands on the fixed correct gate
          audio.play('trainWarning'); // the toy trains' toot (recovery moment)
          audio.voice('uhoh', this.sim!.time);
          haptic.error();
          this.events.feedback({
            kind: 'wrong',
            answer: a.answer,
            equation: `${a.prompt} ${a.answer}`,
            finalHeart: a.finalHeart,
            companion: this.companion?.id ?? null,
            shielded: a.shieldSaved,
          });
        }
        const e = this.answerEvent;
        e.correct = a.correct;
        e.lane = a.lane;
        e.correctLane = a.correctLane;
        e.rowZ = a.rowZ;
        this.bus.emit('gateAnswered', e);
        this.emitHud(true);
      },
      coins: (count, x, y, z) => {
        const now = this.sim!.time;
        this.coinChain = now - this.lastCoinAt < .8 ? this.coinChain + count : count;
        this.lastCoinAt = now;
        audio.coinStreak(this.coinChain);
        if (this.coinChain >= 8) audio.voice('giggle', now);
        audio.play('coin');
        const e = this.coinEvent;
        e.count = count;
        e.x = x;
        e.y = y;
        e.z = z;
        this.bus.emit('coin', e);
      },
      hit: (kind, finalHeart, x, z) => {
        const s = this.sim!;
        if (this.hitLog.length < 32) this.hitLog.push({ t: +s.time.toFixed(2), kind, lane: s.lane, x: +x.toFixed(2), y: +s.y.toFixed(2), q: s.questionIndex, asking: s.asking, left: s.timeLeft === null ? null : +s.timeLeft.toFixed(2), speed: +s.speed.toFixed(1) });
        runner().motion.react('bump', towardCamera()); // "bonk"
        this.companion?.react('bump');
        audio.play('wrong');
        audio.voice('oof', this.sim!.time);
        haptic.bump();
        this.events.feedback({ kind: 'obstacle', finalHeart });
        const e = this.hitEvent;
        e.kind = kind;
        e.x = x;
        e.z = z;
        this.bus.emit('obstacleHit', e);
        this.emitHud(true);
      },
      finishStart: (success) => {
        audio.setTurbo(0);
        const r = runner();
        r.fist = 0;
        r.motion.finish(success); // skid and celebration loop, or the try-again scratch and nod
        this.companion?.finish(success);
        if (!success) r.play('tryAgain', 0.15);
        this.finishEvent.success = success;
        this.bus.emit('finishStart', this.finishEvent);
        this.emitHud(true);
      },
      cheer: () => {
        runner().play('cheer', 0.25);
        audio.play('win');
      },
      finished: (result: RunResult) => {
        if (!result.success) audio.play('encourage');
        this.emitHud(true);
        this.events.finish(result);
      },
      // ---- FEATURES: power-ups and the recovery moment ----
      powerUp: (kind, x, y, z) => {
        audio.play('correct');
        haptic.success();
        runner().motion.react('correct', towardCamera()); // a happy look back
        const e = this.powerEvent;
        e.kind = kind;
        e.x = x;
        e.y = y;
        e.z = z;
        this.bus.emit('powerUp', e);
        this.events.power?.({ kind: 'pickup', power: kind });
        this.emitHud(true);
      },
      shieldUsed: (cause, x, z) => {
        audio.play('correct');
        haptic.bump();
        const e = this.shieldEvent;
        e.cause = cause;
        e.x = x;
        e.z = z;
        this.bus.emit('shieldUsed', e);
        this.events.power?.({ kind: 'saved', cause });
        this.emitHud(true);
      },
      hint: (on, correctLane, dimLanes) => {
        const e = this.hintEvent;
        e.on = on;
        e.correctLane = correctLane;
        e.dimLanes = dimLanes;
        this.bus.emit('hint', e);
        this.emitHud(true);
      },
      recovery: (phase, lane, correctLane, rowZ, final) => {
        if (phase === 'start') {
          this.impactLocked = false;
          runner().smile = 0;
          runner().land();
          runner().setLoop('idle', 0.1);
          runner().play('idle', 0.1);
        }
        if (phase === 'impact') {
          runner().motion.react('bump', towardCamera());
          audio.play('trainImpact');
          audio.voice('oof', this.sim!.time);
          haptic.bump();
        }
        if (phase === 'screen' && !settings.get().reduceMotion) { audio.play('glassImpact'); haptic.error(); }
        if (phase === 'end') {
          runner().smile = .6;
          this.events.feedback(null);
          runner().setLoop(final ? 'idle' : 'run', 0.18);
        }
        if (phase === 'hop') {
          audio.play('jump');
          runner().motion.laneChange(Math.sign(LANE_X[correctLane] - LANE_X[lane]) || 1, 0.42);
        }
        const e = this.recoveryEvent;
        e.phase = phase;
        e.lane = lane;
        e.correctLane = correctLane;
        e.rowZ = rowZ;
        e.final = final;
        this.bus.emit('recovery', e);
        this.emitHud(true); // impact/glass cues land on this beat, not the next 10 Hz HUD refresh
      },
    };
  }

  // ---- loop ------------------------------------------------------------------

  /** Stage's frame: fixed simulation steps from the accumulator, then the rendered frame. */
  update(dt: number, time: number): void {
    const sim = this.sim;
    if (!sim || !this.runner || this.disposed) return;
    // Never step backwards in time: a negative dt after the loading card once added a beat to the
    // countdown ("3, 4, 3, 2, 1"). Stage clamps long gaps to 1/20 s.
    if (!(dt > 0)) dt = 0;
    if (!this.started) {
      // The first rendered frame of the level starts the countdown, so "3" shows for a full beat.
      this.started = true;
      this.acc = 0;
      sim.start();
      this.emitHud(true);
    }
    const frozen = this.paused || this.restoring;
    if (!frozen) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= SIM.step && n < SIM.maxSteps) {
        sim.step(SIM.step);
        this.acc -= SIM.step;
        n++;
      }
      // A frame longer than SIM.maxSteps steps: drop the rest rather than spiral.
      if (n === SIM.maxSteps && this.acc > SIM.step) this.acc = 0;
    }
    this.frame(frozen ? 0 : dt, time, frozen ? 1 : Math.min(1, this.acc / SIM.step), frozen);
  }

  /** The rendered frame: interpolated positions, animation, camera, world, extensions, HUD. */
  private frame(dt: number, time: number, alpha: number, frozen: boolean): void {
    const sim = this.sim!;
    const runner = this.runner!;
    const entities = this.entities!;
    const host = getRenderHost();
    // Visual time: slowed during the celebration's slow motion (animation, particles, camera).
    const vdt = dt * this.director.timeScale * sim.clockRate;
    this.visualTime += vdt;
    this.placeFrame(alpha);
    const p = this.frameState.runnerPos;
    if (!frozen) {
      if (sim.phase === 'running' || sim.phase === 'finishing') runner.setGroundSpeed(sim.speed);
      // The runner reads the gate row, then looks towards the gate of the lane he is heading for.
      if (sim.phase === 'running') runner.motion.watchGate(sim.asking ? sim.gateDistance() : null, LANE_X[sim.lane] - p.x);
      if (this.smileTimer > 0) {
        this.smileTimer -= vdt;
        if (this.smileTimer <= 0) runner.smile = 0.6; // resting smile (see RunnerCharacter.smile)
      }
      // The runner pulses while a bump or wrong gate keeps them invulnerable.
      runner.shading.setGrace(sim.phase === 'running' && sim.recoveryT < 0 ? sim.grace : 0);
      runner.motion.screenBrace = screenFlight(sim.recoveryT, settings.get().reduceMotion);
      runner.motion.dizzy = sim.recoveryT >= RECOVERY.downAt && sim.recoveryT < recoveryStand(sim.recoveryIsFinal) && !settings.get().reduceMotion ? Math.max(0, 1 - screenLanding(sim.recoveryT, sim.recoveryIsFinal).stand) : 0;
      runner.update(vdt);
      this.companion?.update(vdt, sim.phase, p.x, p.y, p.z, sim.speed, sim.lane, sim.questionIndex < 0, sim.recoveryT, sim.recoveryIsFinal ? (this.impactLocked ? this.impactAnchor : p) : undefined);
      audio.setTurbo(sim.phase === 'running' ? sim.turbo : 0);
      if (sim.phase === 'running' && sim.recoveryT < 0 && sim.time - this.lastNearMiss > 1) {
        const near = entities.obstacles.ahead(sim.z, 2).some(o => o.distance < .8 && ((o.lane === sim.lane && sim.y > .9) || Math.abs(LANE_X[o.lane] - sim.x) > .9 && Math.abs(LANE_X[o.lane] - sim.x) < 1.35));
        if (near) { this.lastNearMiss = sim.time; audio.play('nearMiss'); haptic.tap(); }
      }
      entities.coins.update(vdt, time, p.z);
    }

    // Camera (§16), then the LOD the shot wants (§14.2) and the character fill from the camera.
    this.updateCamera(dt, vdt, frozen);
    // Launch into the glass, capture contact once, then fall vertically at that world position.
    // Never lerp back to the gate. The simulation adopts the landing before the wrapper clears.
    const flight = screenFlight(sim.recoveryT, settings.get().reduceMotion);
    const fall = recoveryPose(sim.recoveryT, settings.get().reduceMotion, sim.recoveryIsFinal);
    runner.recoveryPose.scale.set(1, 1, 1);
    runner.recoveryPose.rotation.set(fall.pitch, 0, 0);
    runner.recoveryPose.position.set(0, fall.lift, -fall.back);
    if (!settings.get().reduceMotion && sim.recoveryT >= RECOVERY.impactAt && sim.recoveryT < recoveryEnd(sim.recoveryIsFinal)) {
      this.camera.updateMatrixWorld(); runner.root.updateWorldMatrix(true, false);
      runner.root.getWorldQuaternion(this.impactRootRotation).invert();
      if (!this.impactLocked) {
        this.impactAnchor.set(0, -.95, -2.25).applyMatrix4(this.camera.matrixWorld);
        this.contactRotation.copy(this.camera.quaternion);
        if (sim.recoveryT >= RECOVERY.screenAt) {
          this.impactLocked = true;
          sim.setRecoveryLanding(this.impactAnchor.x, this.impactAnchor.z);
          this.impactPoint.set(0, .05, -2.25).applyMatrix4(this.camera.matrixWorld).project(this.camera);
          this.impactX = (this.impactPoint.x * .5 + .5) * 100;
          this.impactY = (-this.impactPoint.y * .5 + .5) * 100;
        }
      }
      if (!this.impactLocked) {
        this.impactPoint.copy(this.impactAnchor); runner.root.worldToLocal(this.impactPoint);
        runner.recoveryPose.position.lerp(this.impactPoint, flight);
        this.impactRotation.copy(this.impactRootRotation).multiply(this.contactRotation);
        runner.recoveryPose.quaternion.slerp(this.impactRotation, flight);
      } else {
        const landing = screenLanding(sim.recoveryT, sim.recoveryIsFinal);
        const hop = sim.hearts > 0 ? landing.hop : 0;
        const correctX = LANE_X[sim.options.indexOf(sim.questions[sim.questionIndex].answer)];
        this.impactPoint.copy(this.impactAnchor);
        this.impactPoint.x = lerp(this.impactAnchor.x, correctX, hop);
        this.impactPoint.y = lerp(this.impactAnchor.y, .14 * (1 - landing.stand), landing.drop) + p.y + landing.bounce;
        runner.root.worldToLocal(this.impactPoint);
        runner.recoveryPose.position.copy(this.impactPoint);
        this.landingEuler.setFromQuaternion(this.contactRotation, 'YXZ');
        this.landingEuler.set(-1.38 * (1 - landing.stand), this.landingEuler.y * (1 - landing.stand), 0, 'YXZ');
        this.landingRotation.setFromEuler(this.landingEuler);
        this.impactRotation.copy(this.contactRotation).slerp(this.landingRotation, landing.drop);
        runner.recoveryPose.quaternion.copy(this.impactRootRotation).multiply(this.impactRotation);
        const squash = Math.max(0, 1 - Math.abs(sim.recoveryT - RECOVERY.screenAt) / .24);
        runner.recoveryPose.scale.set(1 + .16 * squash, 1 - .12 * squash, 1 - .34 * squash);
      }
    }
    runner.contactShadow.mesh.visible = flight < .15;
    if (this.impactLocked && sim.recoveryT >= 0 && !settings.get().reduceMotion) {
      runner.contactShadow.mesh.position.x = runner.recoveryPose.position.x;
      runner.contactShadow.mesh.position.z = runner.recoveryPose.position.z;
    } else {
      runner.contactShadow.mesh.position.x = runner.contactShadow.mesh.position.z = 0;
    }
    // The grounded recovery is a wide shot. Keep close-up detail for glass contact, then use the
    // existing gameplay LOD once the camera pulls back to include both helping companions.
    const wideRecovery = sim.recoveryT >= RECOVERY.downAt;
    const mode = this.director.shot === 'chase' || wideRecovery ? 'gameplay' : 'cinematic';
    if (mode !== this.lodMode) {
      this.lodMode = mode;
      runner.setLodMode(mode);
    }
    runner.shading.fillFromCamera(this.camera, runner.root, 0.25, 1.5);
    this.companion?.fillFromCamera(this.camera);
    runner.recoveryPose.getWorldPosition(this.frameState.recoveryBody);
    runner.motion.headWorldPosition(this.frameState.recoveryHead);
    if (this.rescueCompanion) {
      const helping = sim.recoveryIsFinal && sim.recoveryT >= RECOVERY.downAt;
      this.rescueCompanion.root.visible = helping;
      if (helping) { this.rescueCompanion.update(frozen ? 0 : vdt, sim.phase, p.x, p.y, p.z, 0, sim.lane, false, sim.recoveryT, this.impactLocked ? this.impactAnchor : p); this.rescueCompanion.fillFromCamera(this.camera); }
    }

    // Session uniforms and the shadow rig follow the runner; the world and the extensions update.
    SharedUniforms.uCurveOriginZ.value = p.z;
    host?.shadowRig.follow(this.followPos.set(p.x, 0, p.z));
    const keep = sim.intro || sim.phase === 'finishing' || sim.phase === 'done' || sim.answered >= this.questions.length ? 2 : 1;
    if (keep !== this.keepBehind) {
      this.keepBehind = keep;
      this.world?.setKeepBehind(keep);
    }
    this.world?.update(this.frameState);
    for (const ext of this.extensions) ext.update(this.frameState);
    // Light probes (§5.4) at the runner's chest.
    if (runner.lighting && this.world) {
      const s = this.world.sampleProbe(p.x, p.y + 1, p.z, this.probe);
      runner.lighting.setProbe(s.sunVis, s.skyVis, s.local, s.bounce);
    }
    this.updateSafeWindow(host);
    if (this.director.cinematic !== this.lastCinematic) {
      this.lastCinematic = this.director.cinematic;
      this.cinematicEvent.shot = this.lastCinematic;
      this.bus.emit('cinematic', this.cinematicEvent);
    }
    this.emitHud();
  }

  /** Interpolated runner and gate-row positions (alpha 0..1 between the last two steps). */
  private placeFrame(alpha: number): void {
    const sim = this.sim!;
    const f = this.frameState;
    f.runnerPos.set(lerp(sim.prevX, sim.x, alpha), lerp(sim.prevY, sim.y, alpha), lerp(sim.prevZ, sim.z, alpha));
    this.runner?.root.position.copy(f.runnerPos);
    const gates = this.entities?.gates;
    const rowZ = gates?.active ? lerp(sim.prevGateZ, sim.gateZ, alpha) : null;
    if (gates && rowZ !== null) gates.setZ(rowZ);
    f.dt = 0;
    f.gateRowZ = rowZ;
    f.speed = sim.speed;
    f.lane = sim.lane;
    f.phase = sim.phase;
    f.questionActive = sim.asking;
    f.questionElapsed = sim.questionElapsed;
    f.questionDuration = this.secondsPerQuestion;
    f.gateApproach = this.approach;
    f.intro = sim.intro || (!this.started && sim.phase === 'loading');
    f.reduceMotion = settings.get().reduceMotion;
    f.paused = this.paused;
    f.recoveryTime = sim.recoveryT;
    f.recoveryFinal = sim.recoveryIsFinal;
    f.turbo = sim.phase === 'running' ? sim.turbo : 0;
    if (!this.started) {
      // Before the first frame: the intro's opening pose (or the chase camera), snapped.
      this.fillDirectorInput(0);
      this.directorInput.intro = true;
      this.directorInput.countdownElapsed = 0;
      this.director.snap(this.directorInput);
    }
  }

  private fillDirectorInput(dt: number): void {
    const sim = this.sim!;
    const i = this.directorInput;
    const p = this.frameState.runnerPos;
    i.dt = dt;
    i.x = p.x;
    i.y = p.y;
    i.z = p.z;
    if (this.impactLocked && sim.recoveryT >= recoveryRise(sim.recoveryIsFinal) && !settings.get().reduceMotion) {
      const reframe = screenLanding(sim.recoveryT, sim.recoveryIsFinal).stand;
      i.z = lerp(p.z, this.impactAnchor.z, reframe);
      i.x = lerp(p.x, this.impactAnchor.x, reframe * (1 - screenLanding(sim.recoveryT, sim.recoveryIsFinal).hop));
    }
    i.speed = sim.speed;
    i.phase = sim.phase;
    i.intro = sim.intro;
    // Locked to the simulation's count (plus the accumulator's part-step), so the shots change
    // exactly with the numerals.
    i.countdownElapsed = sim.phase === 'countdown' ? COUNTDOWN_TOTAL - sim.countdownLeft + this.acc : 0;
    i.paused = this.paused || this.restoring;
    i.questionActive = sim.asking;
    i.questionLeft = sim.timeLeft;
    i.sinceAnswer = sim.lastAnswerAt >= 0 ? sim.time - sim.lastAnswerAt : -1;
    i.lastCorrect = sim.lastAnswerCorrect;
    i.recoveryTime = sim.recoveryT;
    i.recoveryFinal = sim.recoveryIsFinal;
    i.turbo = sim.turbo;
    i.perfect = sim.mistakes === 0;
    i.recoveryLandingX = this.impactLocked && sim.recoveryT >= 0 ? this.impactAnchor.x : undefined;
    i.recoveryLandingZ = this.impactLocked && sim.recoveryT >= 0 ? this.impactAnchor.z : undefined;
    i.correctX = sim.options.length ? LANE_X[sim.options.indexOf(sim.questions[sim.questionIndex]?.answer)] ?? p.x : p.x;
    i.sinceBump = sim.lastHitAt >= 0 ? sim.time - sim.lastHitAt : -1;
    i.sinceLand = sim.lastLandAt >= 0 ? sim.time - sim.lastLandAt : -1;
    i.finishSuccess = sim.finishSuccess;
    i.turn = sim.turn;
  }

  private updateCamera(dt: number, vdt: number, frozen: boolean): void {
    // The intro runs on the countdown's own clock (exact shots); everything else on visual time.
    this.fillDirectorInput(frozen ? 0 : this.sim!.intro ? dt : vdt);
    this.director.update(this.directorInput);
    this.frameState.cinematic = this.director.cinematic;
    this.frameState.dt = frozen ? 0 : vdt;
    this.frameState.time = this.visualTime;
  }

  /**
   * Dynres safe windows (§4.4): the countdown, the feedback window after an answer, the first 2 s
   * of a question while the row is at least 45 m away ('spec' rows), the finish and the pause menu.
   * Never in the last 3 s of a question.
   */
  private safeNow(): boolean {
    const sim = this.sim!;
    if (this.paused || sim.phase !== 'running') return true;
    if (sim.asking) {
      const left = this.secondsPerQuestion - sim.questionElapsed;
      if (left <= 3) return false;
      return sim.questionElapsed <= 2 && sim.gateDistance() >= 45;
    }
    if (sim.lastAnswerAt >= 0) {
      const window = sim.lastAnswerCorrect ? QUESTIONS.afterCorrect : QUESTIONS.afterWrong;
      if (sim.time - sim.lastAnswerAt <= window) return true;
    }
    return false;
  }

  private updateSafeWindow(host: ReturnType<typeof getRenderHost>): void {
    if (!host) return;
    const on = this.safeNow();
    if (on !== this.safe) {
      this.safe = on;
      host.dynres.setSafeWindow(on);
    }
  }

  // ---- HUD ---------------------------------------------------------------------------------

  /**
   * Emits the HUD when a field changed (field compare, no JSON): at once for discrete fields
   * (phase, countdown, question, hearts, lane...), at most every HUD_INTERVAL_MS for the continuous
   * ones (score, coins, timer, row distance). `force` emits now. Nothing is allocated unless it emits.
   */
  emitHud(force = false, now = typeof performance !== 'undefined' ? performance.now() : Date.now()): void {
    const sim = this.sim;
    if (!sim) return;
    const h = this.hudScratch;
    const asking = sim.asking;
    const timed = this.level.timeLimit > 0;
    h.phase = sim.phase;
    h.countdown = sim.phase === 'countdown' ? sim.countdownNumber : 0;
    h.go = sim.phase === 'running' && sim.goLeft > 0;
    h.score = sim.score;
    h.coins = sim.coinCount;
    h.hearts = sim.hearts;
    h.answered = sim.answered;
    h.questionTotal = this.questions.length;
    h.question = asking && sim.questionIndex >= 0 ? this.questions[sim.questionIndex].text : null;
    h.timeLeft = timed && asking ? Math.round(Math.max(0, this.secondsPerQuestion - sim.questionElapsed) * 10) / 10 : null;
    h.timeLimit = timed ? this.secondsPerQuestion : 0;
    h.combo = sim.combo;
    h.options = asking ? sim.options : null;
    h.lane = sim.lane;
    h.gateAhead = this.entities?.gates.active ? Math.round(sim.gateDistance()) : null;
    h.questionDuration = this.secondsPerQuestion;
    h.chipsVisible = chipsVisibleFor(asking, answerHelperOn(settings.get().answerHelper, this.level.number, this.explorer), this.approach, asking ? sim.gateDistance() : 0);
    h.cinematic = this.director.cinematic;
    h.shield = sim.shield;
    h.hintLanes = asking ? sim.hintLanes : null;
    h.recoveryTime = sim.recoveryT;
    h.recoveryFinal = sim.recoveryIsFinal;
    h.impactX = this.impactX;
    h.impactY = this.impactY;
    h.turbo = sim.phase === 'running' ? sim.turbo : 0;
    h.turboLeft = sim.turboLeft;
    h.runTime = sim.time;
    h.reduceMotion = settings.get().reduceMotion;
    const state: HudState | null = this.hud.next(h, force || sim.recoveryT >= 0, now);
    if (state) this.events.hud(state);
  }

  /** Snapshot for automated play-testing (development builds only). */
  debugState() {
    const sim = this.sim;
    if (!sim) return { phase: 'loading' as RunPhase };
    const q = sim.questionIndex >= 0 ? this.questions[sim.questionIndex] : null;
    const gates = this.entities?.gates;
    return {
      phase: sim.phase,
      lane: sim.lane,
      z: sim.z,
      y: sim.y,
      speed: sim.speed,
      gateActive: sim.asking,
      // Actual distance to the row's fixed world position.
      gateDistance: sim.asking ? sim.gateDistance() : null,
      gateZ: gates?.active ? sim.gateZ : null,
      recoveryPitch: this.runner?.recoveryPose.rotation.x ?? 0,
      timeLeft: sim.timeLeft,
      correctLane: q && gates?.active ? sim.options.indexOf(q.answer) : -1,
      obstacles: this.entities?.obstacles.ahead(sim.z, 14) ?? [],
      hearts: sim.hearts,
      answered: sim.answered,
      companion: this.companion?.debugState() ?? null,
      // Bot comparison (scripts/bot-compare.mjs).
      score: sim.score,
      coins: sim.coinCount,
      correct: sim.correct,
      mistakes: sim.mistakes,
      // WP06 probes.
      countdown: sim.phase === 'countdown' ? sim.countdownNumber : 0,
      gateApproach: this.approach,
      cinematic: this.director.cinematic,
      shot: this.director.shot,
      steps: sim.steps,
      simTime: sim.time,
      lod: this.runner?.lod.level ?? null,
      lodTris: this.runner?.lod.triangles ?? null,
      hits: this.hitLog,
      camera: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      fov: this.camera.fov,
      // FEATURES probes: power-ups, the hint and the recovery moment.
      shield: sim.shield,
      hintLanes: sim.hintLanes,
      powerUps: this.entities?.powerUps?.ahead(sim.z, 40) ?? [],
      powerUpsTaken: { ...sim.powerUpsTaken },
      recoveryT: sim.recoveryT,
      recoveryFinal: sim.recoveryIsFinal,
      turbo: sim.turbo,
      turboLeft: sim.turboLeft,
      combo: sim.combo,
      hopT: sim.hopT,
      zone: this.ctx?.zoneId ?? null,
      clip: this.runner?.motion.debug() ?? null,
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const ext of this.extensions) {
      try {
        ext.dispose();
      } catch (e) {
        console.warn('[run] extension dispose failed', e);
      }
    }
    this.extensions = [];
    this.director.dispose();
    this.runner?.dispose();
    this.companion?.dispose();
    this.rescueCompanion?.dispose();
    audio.setTurbo(0);
    this.world?.dispose();
    if (this.entities) {
      this.entities.gates.dispose();
      this.entities.coins.dispose();
      this.entities.obstacles.dispose();
    }
    this.bus.clear();
  }
}
