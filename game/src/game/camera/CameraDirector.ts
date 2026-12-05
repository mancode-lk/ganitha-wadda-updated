// CameraDirector (DESIGN §16): the gameplay rig, the countdown intro shots, the celebration and
// fail shots, the lens (FOV, DOF) and the character's cinematic light. RunScene calls update() once
// per rendered frame with the interpolated runner state; nothing here touches the run's rules.
//
//   Gameplay rig (§16.1)  CAMERA offset 4.1 / 6.6, look-ahead 7, look height 1.0, followX 0.55,
//                         smoothing 7, fitFov >= 40 deg horizontal. Added (all off under Reduce motion):
//                         speed FOV, lane-change roll, landing dip, step bob (High/Ultra), bump shake
//                         (half of today's), correct-answer push-in, wrong-answer drift back. Nothing
//                         else moves in the last 2 s of a question.
//   Intro (§16.2)         High/Ultra: three shots (drone reveal, low hero dolly, crane); Low/Medium:
//                         one crane; Reduce motion: today's countdown orbit (no cuts, no letterbox).
//                         Only before the first question; a resume countdown keeps the chase camera.
//   Finish (§16.3)        Win: Medium+ a 160-degree hero orbit with 0.6x visual slow motion for 0.8 s
//                         at the cheer and DOF f/2.2 (High/Ultra); Low: today's swing. Fail: today's
//                         three-quarter swing with a gentle pull-up and 20 % desaturation (uSatPulse).
//   Lens (§16.6)          DOF only in the intro and the celebration (never while a question is open).
import * as THREE from 'three';
import { CAMERA, CAMERA_RIG, COUNTDOWN_TOTAL, QUESTIONS } from '../config';
import type { CinematicShot } from '../events';
import type { QualityPreset } from '../gfx/Quality';
import type { RenderPipeline } from '../gfx/Pipeline';
import { SharedUniforms } from '../gfx/SharedUniforms';
import type { RunPhase } from '../run/types';
import { RECOVERY, recoveryEnd, recoveryRise } from '../run/recoveryTimeline';
import {
  celebrateShot,
  countdownShot,
  createLens,
  failShot,
  finishShot,
  introCrane,
  introThreeShots,
  keepOnOrbit,
  smooth,
  type ShotLens,
} from './shots';

const DEG = Math.PI / 180;

/** What the director needs each frame (interpolated render state; RunScene fills one object). */
export interface DirectorInput {
  /** Visual dt (seconds; already slowed during slow motion). */
  dt: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  phase: RunPhase;
  /** The opening countdown (before the first question). */
  intro: boolean;
  /** Seconds since the countdown started (0 .. COUNTDOWN_TOTAL). */
  countdownElapsed: number;
  paused: boolean;
  questionActive: boolean;
  /** Seconds left on the open question (null without one). */
  questionLeft: number | null;
  /** Seconds since the last answer, and whether it was right (-1 = none yet). */
  sinceAnswer: number;
  lastCorrect: boolean;
  recoveryTime: number;
  recoveryFinal?: boolean;
  turbo?: number;
  perfect?: boolean;
  correctX: number;
  /** Frozen screen-contact ground point, available after the hit. */
  recoveryLandingX?: number;
  recoveryLandingZ?: number;
  /** Seconds since the last bump and landing (-1 = none). */
  sinceBump: number;
  sinceLand: number;
  /** Finish: won or not, and the sim's swing (0..1). */
  finishSuccess: boolean;
  turn: number;
}

export function createDirectorInput(): DirectorInput {
  return {
    dt: 0,
    x: 0,
    y: 0,
    z: 0,
    speed: 0,
    phase: 'loading',
    intro: false,
    countdownElapsed: 0,
    paused: false,
    questionActive: false,
    questionLeft: null,
    sinceAnswer: -1,
    lastCorrect: false,
    recoveryTime: -1,
    correctX: 0,
    sinceBump: -1,
    sinceLand: -1,
    finishSuccess: false,
    turn: 0,
  };
}

export interface DirectorOptions {
  preset: QualityPreset | null;
  /** The render pipeline (DOF); re-read every frame (a context recreate replaces it). */
  pipeline?: () => RenderPipeline | null;
  reduceMotion: () => boolean;
}

/** Character light hooks the director drives (RunnerCharacter.lighting / shading). */
export interface DirectorLight {
  setCinematicFill?(v: number): void;
  setBacklit?(v: number): void;
}

/** Critically damped scalar spring. */
class Damped {
  x = 0;
  v = 0;
  step(target: number, omega: number, dt: number): number {
    if (dt <= 0) return this.x;
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (omega * omega * (target - this.x) - 2 * omega * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  reset(x = 0): void {
    this.x = x;
    this.v = 0;
  }
}

export class CameraDirector {
  /** The letterbox / HUD cue: 'intro', 'celebrate', 'fail' or null (always null under Reduce motion's intro). */
  cinematic: CinematicShot | null = null;
  /** Visual time scale for animation, particles and camera (0.6 during the win's slow motion). */
  timeScale = 1;
  /** The shot of the last frame (debug, screenshots). */
  shot: ShotLens['shot'] | 'chase' | 'recovery' = 'chase';
  private baseFov: number = CAMERA.fov;
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly lookTarget = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly lens = createLens();
  private readonly roll = new Damped();
  private lastX = 0;
  private vx = 0;
  private time = 0;
  private cheerT = -1;
  private failT = -1;
  private satPulse = 0;
  private dofOn = false;
  private snapped = false;
  private wasIntro = false;
  private fovApplied = -1;
  private light: DirectorLight | null = null;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly opts: DirectorOptions,
  ) {}

  /** The tier's preset (after prepareLevel): intro shots, DOF, step bob, Low's simpler finish. */
  setPreset(preset: QualityPreset | null): void {
    this.opts.preset = preset;
  }

  /** The vertical FOV of the gameplay rig (from resize: fitFov for the screen's aspect). */
  setBaseFov(fov: number): void {
    this.baseFov = fov;
    this.fovApplied = -1;
  }

  setLight(light: DirectorLight | null): void {
    this.light = light;
  }

  /** The camera pose of `input` without smoothing (level start, resize before the countdown). */
  snap(input: DirectorInput): void {
    this.snapped = false;
    this.update({ ...input, dt: 0 }, true);
  }

  private get reduce(): boolean {
    return this.opts.reduceMotion();
  }

  private tierShots(): 1 | 3 {
    return this.opts.preset?.cinematic.introShots ?? 1;
  }

  private dofAllowed(): boolean {
    return !!this.opts.preset?.cinematic.dof;
  }

  /** The chase pose (§16.1 base) into target / lookTarget. */
  private chasePose(i: DirectorInput): void {
    const cx = i.x * CAMERA.followX;
    this.target.set(cx + CAMERA.offset.x, CAMERA.offset.y + i.y * 0.35, i.z + CAMERA.offset.z);
    this.lookTarget.set(cx, CAMERA.lookHeight + i.y * 0.2, i.z - CAMERA.lookAhead);
  }

  update(i: DirectorInput, snap = false): void {
    const dt = i.paused ? 0 : Math.max(0, i.dt);
    this.time += dt;
    this.chasePose(i);
    const reduce = this.reduce;
    const lens = this.lens;
    let fov = this.baseFov;
    let direct = false; // the shot is the pose (no smoothing)
    let orbit = 0;
    let cinematic: CinematicShot | null = null;
    let dof = false;
    let fill = 0;
    let rim = 0;
    this.shot = 'chase';

    // Lateral velocity of the runner (for the roll).
    if (dt > 0) {
      const v = (i.x - this.lastX) / dt;
      this.vx += (v - this.vx) * Math.min(1, dt * 20);
    }
    this.lastX = i.x;

    // ---- shots ---------------------------------------------------------------------------------
    if (i.intro) {
      const tSec = Math.max(0, Math.min(COUNTDOWN_TOTAL, i.countdownElapsed));
      if (reduce) {
        orbit = countdownShot(tSec / COUNTDOWN_TOTAL, i.x, i.z, this.baseFov, this.target, this.lookTarget);
        this.shot = 'countdown';
        fill = 0.8;
      } else {
        const l = this.tierShots() === 3 ? introThreeShots(tSec, i.x, i.z, this.baseFov, this.target, this.lookTarget, this.tmp, lens) : introCrane(tSec / COUNTDOWN_TOTAL, i.x, i.z, this.baseFov, this.target, this.lookTarget, this.tmp, lens);
        direct = true;
        fov = l.fov;
        dof = l.dof && this.dofAllowed();
        fill = l.fill;
        rim = l.rim;
        cinematic = 'intro';
        this.shot = l.shot;
      }
      this.wasIntro = true;
    } else if (i.recoveryTime >= 0) {
      // Keep the collision, fallen runner and Mithu's correct gate in one shot.
      // No camera shake or cut under Reduce Motion; the gameplay still pauses.
      const t = i.recoveryTime;
      const end = recoveryEnd(i.recoveryFinal);
      const weight = reduce ? 0 : smooth(t / 0.28) * (1 - smooth((t - (end - .4)) / .4));
      const midX = (i.x + i.correctX) * 0.25;
      const separation = Math.abs(i.x - i.correctX);
      const back = 10.8 + Math.max(0, separation - 2) * .7;
      this.target.lerp(this.tmp.set(midX + (midX > 0 ? -1.8 : 1.8), 3.6, i.z + back), weight);
      this.lookTarget.lerp(this.tmp.set(midX, 1.55, i.z - 0.8), weight);
      if (!reduce && i.recoveryLandingX !== undefined && i.recoveryLandingZ !== undefined) {
        // Tilt down with the vertical fall; do not send the body back to the distant gate.
        const follow = smooth((t - RECOVERY.releaseAt) / (RECOVERY.downAt - RECOVERY.releaseAt));
        const release = 1 - smooth((t - recoveryRise(i.recoveryFinal)) / (end - recoveryRise(i.recoveryFinal)));
        this.lookTarget.lerp(this.tmp.set(i.recoveryLandingX, .65, i.recoveryLandingZ), follow * release * .8);
      }
      if (!reduce) {
        fov -= 3 * smooth(t / RECOVERY.impactAt) * (1 - smooth((t - RECOVERY.impactAt) / .15));
        const trainShock = t >= RECOVERY.impactAt ? Math.max(0, 1 - (t - RECOVERY.impactAt) / .24) : 0;
        this.target.x += Math.sin(t * 67) * .16 * trainShock;
        this.target.y += Math.cos(t * 83) * .09 * trainShock;
        const shock = Math.max(0, 1 - (t - RECOVERY.screenAt) / .3);
        if (t >= RECOVERY.screenAt && shock > 0) {
          this.target.x += Math.sin((t - RECOVERY.screenAt) * 78) * .15 * shock;
          this.target.y += Math.cos((t - RECOVERY.screenAt) * 65) * .1 * shock;
          fov += 3.5 * shock;
        }
        if (i.recoveryFinal && t >= RECOVERY.downAt && i.recoveryLandingX !== undefined && i.recoveryLandingZ !== undefined) {
          const orbitW = smooth((t - RECOVERY.downAt) / .35) * (1 - smooth((t - 4.4) / .6));
          const angle = -.35 + (t - RECOVERY.downAt) * .5;
          this.target.lerp(this.tmp.set(i.recoveryLandingX + Math.sin(angle)*6.5, 3.7, i.recoveryLandingZ + Math.cos(angle)*6.5), orbitW);
          this.lookTarget.lerp(this.tmp.set(i.recoveryLandingX, .65, i.recoveryLandingZ), orbitW);
        }
      }
      direct = !reduce;
      this.shot = 'recovery';
      fill = 0.8;
      this.timeScale = 1;
    } else if (i.phase === 'finishing' || i.phase === 'done') {
      if (i.finishSuccess) {
        if (i.turn > 0 && this.cheerT < 0) this.cheerT = 0;
        if (this.cheerT >= 0) {
          this.cheerT += dt;
          const tiered = (this.opts.preset?.major ?? 'medium') !== 'low';
          if (tiered && !reduce) {
            orbit = celebrateShot(this.cheerT, i.x, i.z, this.target, this.lookTarget, lens);
            dof = this.dofAllowed();
          } else {
            orbit = finishShot(i.turn, 1, i.x, i.z, this.target, this.lookTarget);
          }
          cinematic = reduce ? null : 'celebrate';
          fill = 1;
          rim = 1;
          this.shot = 'celebrate';
          if (i.perfect && !reduce) {
            const a = this.cheerT * 1.6;
            this.target.set(i.x + Math.sin(a) * 6, 3.5, i.z + Math.cos(a) * 6);
            this.lookTarget.set(i.x, 1.1, i.z);
            direct = true;
          }
          // §16.3: 0.6x visual slow motion for 0.8 s at the cheer (animation, particles, camera).
          this.timeScale = !reduce && this.cheerT < 0.8 ? 0.6 : 1;
        }
      } else if (i.turn > 0) {
        if (this.failT < 0) this.failT = 0;
        this.failT += dt;
        orbit = reduce ? finishShot(i.turn, 0.8, i.x, i.z, this.target, this.lookTarget) : failShot(i.turn, this.failT, i.x, i.z, this.target, this.lookTarget, lens);
        cinematic = reduce ? null : 'fail';
        fill = 0.6;
        this.shot = 'fail';
      }
    } else {
      this.timeScale = 1;
    }
    if (!(i.phase === 'finishing' || i.phase === 'done')) {
      this.cheerT = -1;
      this.failT = -1;
    }

    // ---- gameplay rig additions (§16.1), off under Reduce motion and in shots ---------------------
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let rollTarget = 0;
    const chase = this.shot === 'chase' && (i.phase === 'running' || i.phase === 'countdown');
    if (chase && !reduce) {
      fov += 5 * (i.turbo ?? 0);
      // Quiet in the last 2 s of a question: only the base follow.
      const quiet = i.questionActive && i.questionLeft !== null ? smooth((i.questionLeft - CAMERA_RIG.quietSeconds) / 0.4) : 1;
      fov += Math.min(CAMERA_RIG.speedFovMax, Math.max(0, (i.speed - CAMERA_RIG.speedFovFrom) * CAMERA_RIG.speedFovPerMs)) * quiet;
      rollTarget = -Math.sign(this.vx) * Math.min(1, Math.abs(this.vx) / 12) * CAMERA_RIG.laneRollDeg * DEG * quiet;
      if (i.sinceLand >= 0 && i.sinceLand < 0.3) dy -= CAMERA_RIG.landingDip * Math.sin((Math.PI * i.sinceLand) / 0.3) * quiet;
      const major = this.opts.preset?.major;
      if ((major === 'high' || major === 'ultra') && i.y < 0.05 && i.speed > 2) {
        const cps = Math.min(2.3, Math.max(1, 0.95 + 0.07 * i.speed));
        dy += CAMERA_RIG.stepBob * Math.sin(this.time * cps * 2 * Math.PI * 2) * quiet;
      }
      if (i.sinceBump >= 0 && i.sinceBump < 0.25 && dt > 0) {
        dx += (Math.random() - 0.5) * 2 * CAMERA_RIG.bumpShake * quiet;
        dy += (Math.random() - 0.5) * 2 * CAMERA_RIG.bumpShake * quiet;
      }
      if (i.sinceAnswer >= 0) {
        if (i.lastCorrect && i.sinceAnswer < CAMERA_RIG.pushIn.seconds) {
          const L = Math.sin((Math.PI * i.sinceAnswer) / CAMERA_RIG.pushIn.seconds);
          dy += CAMERA_RIG.pushIn.y * L;
          dz += CAMERA_RIG.pushIn.z * L;
          fov += CAMERA_RIG.pushIn.fov * L;
        } else if (!i.lastCorrect && i.sinceAnswer < 2 * CAMERA_RIG.driftBack.seconds) {
          dz += CAMERA_RIG.driftBack.z * Math.sin((Math.PI * i.sinceAnswer) / (2 * CAMERA_RIG.driftBack.seconds));
        }
      }
    }
    // Reduce motion and the shots: no additions (rollTarget 0 lets a running roll settle).
    const roll = this.roll.step(rollTarget, CAMERA_RIG.laneRollRate, dt);

    // ---- smoothing (today's) and apply ------------------------------------------------------------
    if (snap || !this.snapped || direct) {
      this.camPos.copy(this.target);
      this.camLook.copy(this.lookTarget);
      this.snapped = true;
    } else if (dt > 0) {
      const a = 1 - Math.exp(-CAMERA.smoothing * dt);
      this.camPos.lerp(this.target, a);
      this.camLook.lerp(this.lookTarget, a);
      if (orbit > 0) keepOnOrbit(this.camPos, i.x, i.z, orbit);
    }
    if (!i.intro && this.wasIntro) this.wasIntro = false;
    const cam = this.camera;
    cam.position.set(this.camPos.x + dx, this.camPos.y + dy, this.camPos.z + dz);
    cam.lookAt(this.camLook);
    if (Math.abs(roll) > 1e-5) cam.rotateZ(roll);
    if (!reduce && i.recoveryTime >= RECOVERY.impactAt && i.recoveryTime < RECOVERY.screenAt + .3) {
      const beat = i.recoveryTime < RECOVERY.screenAt ? RECOVERY.impactAt : RECOVERY.screenAt;
      cam.rotateZ(.075 * Math.exp(-(i.recoveryTime - beat) * 9) * (beat === RECOVERY.impactAt ? -1 : 1));
    }
    if (Math.abs(fov - this.fovApplied) > 1e-3) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
      this.fovApplied = fov;
    }

    // ---- lens, light, grade ----------------------------------------------------------------------
    const dofNow = dof && !i.questionActive;
    const pipe = this.opts.pipeline?.() ?? null;
    if (dofNow) {
      pipe?.setDof(true, lens.focus, lens.fstop);
      this.dofOn = true;
    } else if (this.dofOn) {
      pipe?.setDof(false);
      this.dofOn = false;
    }
    this.light?.setCinematicFill?.(fill);
    this.light?.setBacklit?.(rim);
    // Fail: 20 % desaturation while TryAgain plays (eases in over 0.6 s).
    // Written only while the fail shot runs or fades, so other writers (WP10's wrong-answer pulse)
    // own the uniform the rest of the time.
    const satTarget = !reduce && (this.shot === 'fail' || i.recoveryFinal && i.recoveryTime >= RECOVERY.downAt) ? 0.2 : 0;
    if (satTarget > 0 || this.satPulse > 0) {
      this.satPulse += (satTarget - this.satPulse) * Math.min(1, dt / 0.3);
      if (satTarget === 0 && this.satPulse < 0.002) this.satPulse = 0;
      SharedUniforms.uSatPulse.value = this.satPulse;
    }
    this.cinematic = cinematic;
  }

  /** A correct answer's push-in lasts QUESTIONS.afterCorrect; exposed for tests. */
  static readonly pushInSeconds = QUESTIONS.afterCorrect;

  dispose(): void {
    if (this.dofOn) this.opts.pipeline?.()?.setDof(false);
    this.dofOn = false;
    SharedUniforms.uSatPulse.value = 0;
    this.light?.setCinematicFill?.(0);
    this.light?.setBacklit?.(0);
  }
}
