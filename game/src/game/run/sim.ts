// The run's rules as a fixed-step simulation (DESIGN §2.4.1): countdown, running, lane changes and
// jumps, the gate row as the question timer, coins, obstacles, hearts, scores and the finish. It is
// three.js-free and deterministic: the same seed, inputs and step count give the same run, which the
// unit tests check and the play-test bot comparison relies on.
//
// RunScene owns one RunSim: step(SIM.step) from an accumulator, input() from swipes and keys, and
// SimHooks for everything that is not a rule (clips, motion, sound, haptics, feedback, events).
// Rendering interpolates prevX/Y/Z and prevGateZ to the current values with the accumulator alpha.
// Stationary gates and the train-impact recovery follow the user's 1 December gameplay correction.
import {
  COINS,
  COUNTDOWN,
  COUNTDOWN_TOTAL,
  GATE,
  HEARTS,
  LANE_COUNT,
  LANE_X,
  OBSTACLE,
  QUESTIONS,
  RUN,
  SPAWN_WINDOW,
  START_LANE,
  starsFor,
  type GateApproach,
} from '../config';
import type { Question } from '../../data/levels';
import type { ObstacleKind } from '../entities/Obstacles';
import type { PowerUpKind } from '../events';
import type { RunnerAction } from '../input';
import { shuffled, type Rng } from '../rng';
import type { RunEntities, RunPhase } from './types';
import { RECOVERY, recoveryEnd, recoveryRate } from './recoveryTimeline';
import { TURBO, turboWeight } from './turbo';
export { RECOVERY } from './recoveryTimeline';

export interface ReviewItem {
  prompt: string; // "3 + 4 ="
  answer: string; // "7"
}

/** The four operations a question can ask (My Journey keeps accuracy per operation). */
export type MathOp = 'add' | 'sub' | 'mul' | 'div';
export const MATH_OPS: readonly MathOp[] = ['add', 'sub', 'mul', 'div'];
export type OpStats = Record<MathOp, { asked: number; correct: number }>;

export function emptyOpStats(): OpStats {
  return { add: { asked: 0, correct: 0 }, sub: { asked: 0, correct: 0 }, mul: { asked: 0, correct: 0 }, div: { asked: 0, correct: 0 } };
}

/** The operation of a question text ("6 × 3 = ?" -> 'mul'); addition when no sign is found. */
export function opOf(text: string): MathOp {
  if (/[÷/]/.test(text)) return 'div';
  if (/[×x*]/i.test(text)) return 'mul';
  if (/\d\s*[-−–]\s*\d/.test(text)) return 'sub';
  return 'add';
}

export interface RunResult {
  success: boolean;
  stars: number;
  score: number;
  coins: number;
  correct: number;
  mistakes: number;
  total: number;
  heartsLeft: number;
  bestCombo: number;
  review: ReviewItem[];
  /** Questions answered and answered right, per operation (My Journey). */
  ops: OpStats;
  /** Power-ups picked up this run and shield saves (a bump or a wrong answer's heart). */
  powerUps: { shield: number; book: number; saves: number };
}

/**
 * Power-up plan (FEATURES): rare, readable pickups, one at the start of these questions (0-based),
 * POWERUP_AHEAD m ahead in a free lane (never inside a gate row, which starts 30 or 64 m ahead).
 * 'either' gives a shield, or a book when the runner already carries a shield.
 */
export const POWERUP_PLAN: Readonly<Record<number, PowerUpKind | 'either'>> = { 1: 'shield', 4: 'book', 7: 'either' };
export const POWERUP_AHEAD = 18;

/**
 * The wrong-answer recovery moment (the original game's trains on the wrong tracks, made gentle and
 * short): stop at the fixed row, impact and fall, then get up and move to the correct lane.
 * Constants and visual pose live in recoveryTimeline.ts (shared simulation clock).
 */

export interface AnswerInfo {
  correct: boolean;
  lane: number;
  correctLane: number;
  /** The question's prompt ("3 + 4 =") and answer ("7"). */
  prompt: string;
  answer: string;
  points: number;
  combo: number;
  finalHeart: boolean;
  rowZ: number;
  /** A wrong answer whose heart the shield took instead. */
  shieldSaved: boolean;
}

/** Everything that is not a rule; RunScene routes these to the runner, sound, HUD and the bus. */
export interface SimHooks {
  turbo?(on: boolean, streak: number): void;
  /** The countdown number changed (2, 1); not called for the first 3. */
  countdownTick?(n: number): void;
  /** Countdown number for the runner's pose: 3, 2, 1, then 0 at GO. */
  countdownPose?(n: number): void;
  /** GO: the run starts (opening = before the first question). */
  go?(opening: boolean): void;
  laneChange?(dir: -1 | 1): void;
  /** A swipe past the outer lane. */
  laneBlocked?(): void;
  jump?(): void;
  land?(): void;
  questionStart?(index: number, rowZ: number): void;
  answer?(info: AnswerInfo): void;
  coins?(count: number, x: number, y: number, z: number): void;
  hit?(kind: ObstacleKind, finalHeart: boolean, x: number, z: number): void;
  /** Obstacles removed by the §9.1 window after a stumble. */
  dissolved?(count: number): void;
  finishStart?(success: boolean): void;
  /** The win cheer starts (the runner has stopped). */
  cheer?(): void;
  finished?(result: RunResult): void;
  /** The shield takes effect immediately; the book is held until the next gate question opens. */
  powerUp?(kind: PowerUpKind, x: number, y: number, z: number): void;
  /** The shield absorbed a bump or a wrong answer's heart. */
  shieldUsed?(cause: 'bump' | 'wrong', x: number, z: number): void;
  /** The Maths Book hint turned on (two wrong lanes dim) or off. */
  hint?(on: boolean, correctLane: number, dimLanes: readonly number[]): void;
  /** The recovery moment after a wrong answer: start, the hop to the right lane, end. */
  recovery?(phase: 'start' | 'impact' | 'screen' | 'hop' | 'end', lane: number, correctLane: number, rowZ: number, final: boolean): void;
}

export interface SimConfig {
  reduceMotion?: () => boolean;
  questions: Question[];
  secondsPerQuestion: number;
  /** Full running speed at the start (m/s). */
  cruise: number;
  levelNumber: number;
  gateApproach: GateApproach;
  rng: Rng;
}

/** Exactly four distinct options (one per lane) including the answer, shuffled. */
export function laneOptions(q: Question, rng: Rng = Math.random): string[] {
  const answer = Number(q.answer);
  const picked = [q.answer];
  for (const o of q.options) {
    const n = Number(o.trim());
    if (picked.length < LANE_COUNT && Number.isSafeInteger(n) && n >= 0 && !picked.some((p) => Number(p) === n)) picked.push(String(n));
  }
  // Repair: fill with answer+1, answer-1, answer+2, ... skipping negatives and duplicates.
  for (let d = 1; picked.length < LANE_COUNT && d < 100; d++) {
    for (const c of [answer + d, answer - d]) {
      if (picked.length < LANE_COUNT && c >= 0 && !picked.some((p) => Number(p) === c)) picked.push(String(c));
    }
  }
  return shuffled(picked, rng);
}

/** "3 + 4 = ?" -> "3 + 4 =" */
export function promptOf(text: string): string {
  return text.replace(/\?\s*$/, '').trim();
}

export class RunSim {
  readonly questions: Question[];
  readonly secondsPerQuestion: number;
  readonly gateApproach: GateApproach;
  phase: RunPhase = 'loading';
  countdownLeft = 0;
  /** Seconds of the "GO!" HUD beat left after the count. */
  goLeft = 0;
  /** Simulation clock (s): advances only while the sim steps (never while paused). */
  time = 0;
  steps = 0;
  z = 0;
  x = LANE_X[START_LANE];
  y = 0;
  prevZ = 0;
  prevX = LANE_X[START_LANE];
  prevY = 0;
  lane = START_LANE;
  laneFrom = LANE_X[START_LANE];
  laneT = 1;
  jumpT = -1;
  speed = 0;
  cruise: number;
  accelerate = 0;
  stumble = 0;
  grace = 0;
  score = 0;
  coinCount = 0;
  hearts: number = HEARTS.start;
  correct = 0;
  mistakes = 0;
  combo = 0;
  turboLeft = 0;
  get turbo(): number { return turboWeight(this.turboLeft); }
  get recoveryIsFinal(): boolean { return this.recoveryFinal; }
  get clockRate(): number { return this.phase === 'running' ? recoveryRate(this.recoveryT, this.config.reduceMotion?.() ?? false, this.recoveryFinal) : 1; }
  bestCombo = 0;
  readonly review: ReviewItem[] = [];
  questionIndex = -1;
  answered = 0;
  options: string[] = [];
  questionElapsed = 0;
  private questionDistance = 1;
  nextQuestionIn = 0;
  gateHold = 0;
  spawnedTo = 0;
  /** The gate row's z (and the previous step's, for interpolation). */
  gateZ = 0;
  prevGateZ = 0;
  finishTimer = 0;
  finishSuccess = false;
  /** Camera swing at the finish: 0 = chase camera, 1 = in front of the runner. */
  turn = 0;
  /** Sim time of the last answer (s) and whether it was right; -1 before the first. */
  lastAnswerAt = -1;
  lastAnswerCorrect = false;
  /** Sim time when the last bump happened (-1 = none). */
  lastHitAt = -1;
  /** Sim time of the last landing (-1 = none). */
  lastLandAt = -1;
  result: RunResult | null = null;
  // ---- power-ups (FEATURES) ----
  /** The runner carries a shield bubble (it lasts until a bump or a wrong answer uses it). */
  shield = false;
  /** A collected book waits for the next question, including when collected during a question. */
  hintPending = false;
  /** The two dimmed (wrong) lanes of the open question while the book's hint is on, else null. */
  hintLanes: number[] | null = null;
  readonly powerUpsTaken = { shield: 0, book: 0, saves: 0 };
  readonly ops: OpStats = emptyOpStats();
  // ---- the recovery moment after a wrong answer ----
  /** Seconds since the wrong answer (-1 = no recovery). */
  recoveryT = -1;
  private recoveryLane = 0;
  private recoveryCorrect = 0;
  private recoveryRowZ = 0;
  private recoveryFinal = false;
  private hopped = false;
  private impacted = false;
  private screenHit = false;
  private recoveryLanding: { x: number; z: number } | null = null;
  /** Seconds into the hop across to the right lane, normalised 0..1 (-1 = none). */
  hopT = -1;
  /** Seconds a lane move takes (a swipe: RUN.laneChangeTime; the recovery hop: RECOVERY.hopTime). */
  private laneDur: number = RUN.laneChangeTime;

  constructor(
    private readonly config: SimConfig,
    private readonly entities: RunEntities,
    private readonly hooks: SimHooks = {},
  ) {
    this.questions = config.questions;
    this.secondsPerQuestion = config.secondsPerQuestion;
    this.cruise = config.cruise;
    this.gateApproach = config.gateApproach;
  }

  /** After the level loaded: the opening countdown (the first question comes 0.35 s after GO). */
  start(): void {
    this.spawnedTo = -10;
    this.nextQuestionIn = 0.35;
    this.phase = 'countdown';
    this.countdownLeft = COUNTDOWN_TOTAL;
    this.syncPrev();
  }

  /** The opening 3-2-1 is running (before the first question): intro shots. */
  get intro(): boolean {
    return this.phase === 'countdown' && this.questionIndex < 0;
  }

  /** 0 at "3" .. 1 at GO, for the countdown camera. */
  get countdownProgress(): number {
    return 1 - Math.max(0, Math.min(1, this.countdownLeft / COUNTDOWN_TOTAL));
  }

  /** The countdown numeral: 3, 2, 1 (0 outside the countdown). */
  get countdownNumber(): number {
    return this.phase === 'countdown' ? Math.max(1, Math.min(COUNTDOWN.beats, Math.ceil(this.countdownLeft / COUNTDOWN.beat - 1e-9))) : 0;
  }

  get asking(): boolean {
    return this.entities.gates.active && !this.entities.gates.answered;
  }

  /** Physical distance to the fixed gate; it never follows the runner. */
  gateDistance(): number {
    return this.z - this.gateZ;
  }

  get timeLeft(): number | null {
    return this.asking ? this.arrivalTime(Math.max(0, this.gateDistance())) : null;
  }

  /** Resume after a pause (or a restored context) with a fresh 3-2-1. */
  resumeWithCountdown(): boolean {
    if (this.phase !== 'running') return false;
    this.phase = 'countdown';
    this.countdownLeft = COUNTDOWN_TOTAL;
    return true;
  }

  input(action: RunnerAction): void {
    if (this.phase !== 'running') return;
    // The recovery hop carries the runner across; it is not interrupted.
    if (this.recoveryT >= 0 || this.hopT >= 0) return;
    if (action === 'jump') {
      if (this.jumpT < 0) {
        this.jumpT = 0;
        this.hooks.jump?.();
      }
      return;
    }
    const dir = action === 'left' ? -1 : 1;
    const next = this.lane + dir;
    if (next < 0 || next >= LANE_COUNT) {
      this.hooks.laneBlocked?.();
      return;
    }
    this.laneFrom = this.x;
    this.lane = next;
    this.laneT = 0;
    this.laneDur = RUN.laneChangeTime;
    this.hooks.laneChange?.(dir);
  }

  private syncPrev(): void {
    this.prevX = this.x;
    this.prevY = this.y;
    this.prevZ = this.z;
    this.prevGateZ = this.gateZ;
  }

  /** One fixed step of `h` seconds. */
  step(h: number): void {
    h *= this.clockRate;
    this.syncPrev();
    if (this.phase === 'loading') return;
    this.steps++;
    this.time += h;
    if (this.goLeft > 0) this.goLeft = Math.max(0, this.goLeft - h);
    switch (this.phase) {
      case 'countdown':
        this.stepCountdown(h);
        break;
      case 'running':
        this.stepRunning(h);
        break;
      case 'finishing':
        this.stepFinishing(h);
        break;
    }
    // Entity timers that rules depend on: the row's sink ends the question (gates.active), and
    // obstacles behind the runner return to their pool.
    this.entities.gates.update(h, this.time);
    this.entities.obstacles.update(h, this.z);
    this.entities.powerUps?.update(h, this.z);
  }

  private stepCountdown(h: number): void {
    const beat = COUNTDOWN.beat;
    const before = Math.ceil(this.countdownLeft / beat);
    // Never more than the full count (a stray negative step once counted "3, 4, 3, 2, 1").
    this.countdownLeft = Math.min(COUNTDOWN_TOTAL, this.countdownLeft - Math.max(0, h));
    const after = Math.ceil(this.countdownLeft / beat);
    if (after !== before && after > 0) this.hooks.countdownTick?.(after);
    this.hooks.countdownPose?.(Math.max(0, after));
    if (this.countdownLeft <= 0) {
      this.countdownLeft = 0;
      this.phase = 'running';
      this.goLeft = COUNTDOWN.goSeconds;
      const opening = this.questionIndex < 0;
      if (opening) this.accelerate = 0;
      this.hooks.go?.(opening);
    }
  }

  private stepRunning(h: number): void {
    const gates = this.entities.gates;
    if (this.recoveryT >= 0) {
      // Hold the runner and the fixed answer row while the impact is shown. No extra
      // obstacle/coin collisions, input or question can interrupt this sequence.
      this.speed = 0;
      this.moveSideways(h);
      this.nextQuestionIn = Math.max(0, this.nextQuestionIn - h);
      this.stepRecovery(h);
      return;
    }
    // Speed: ease in after GO, dip after a stumble.
    this.accelerate = Math.min(1, this.accelerate + h / RUN.accelerateTime);
    this.stumble = Math.max(0, this.stumble - h);
    this.grace = Math.max(0, this.grace - h);
    const slow = this.stumble > 0 ? RUN.stumbleSlow : 1;
    if (this.turboLeft > 0) {
      this.turboLeft = Math.max(0, this.turboLeft - h);
      if (this.turboLeft === 0) this.hooks.turbo?.(false, this.combo);
    }
    const target = this.cruise * this.accelerate * slow * (1 + TURBO.boost * this.turbo);
    this.speed += (target - this.speed) * Math.min(1, h * 6);
    this.z -= this.speed * h;
    this.moveSideways(h);

    // Resolve at the actual track plane, including high-speed crossings. The HUD
    // progress measures distance covered, so a stumble cannot expire it early.
    if (gates.active && !gates.answered) {
      this.questionElapsed = this.secondsPerQuestion * Math.max(0, Math.min(1, 1 - this.gateDistance() / this.questionDistance));
      if (this.z <= this.gateZ) {
        this.z = this.gateZ;
        this.answerAtGate();
        if (this.recoveryT >= 0) return;
      }
    } else if (gates.active) {
      // The row remains planted in the track after the runner passes it.
      this.gateHold -= h;
      if (this.gateHold <= 0) gates.dismiss();
    }
    if (this.nextQuestionIn > 0) this.nextQuestionIn -= h;
    if (this.questionIndex < this.questions.length - 1 && !gates.active && this.nextQuestionIn <= 0) {
      this.showQuestion();
    }

    // Coins.
    const got = this.entities.coins.collect(this.x, this.y, this.z);
    if (got) {
      this.coinCount += got * COINS.value;
      this.score += got * COINS.points;
      this.hooks.coins?.(got, this.x, this.y, this.z);
    }

    // Power-ups.
    const power = this.entities.powerUps?.collect(this.x, this.y, this.z) ?? null;
    if (power) this.pickUp(power);

    // Obstacles. A shield takes the bump instead of half a heart (and the obstacle is knocked aside).
    const hit = this.entities.obstacles.checkHit(this.x, this.y, this.z);
    if (hit && this.grace <= 0) {
      if (this.shield) {
        this.shield = false;
        this.powerUpsTaken.saves++;
        this.grace = 1.0;
        this.hooks.shieldUsed?.('bump', this.x, this.z);
      } else this.hitObstacle(hit);
    }
    this.stepRecovery(h);

    // Win once the last question is answered and its feedback has played.
    if (this.answered >= this.questions.length && this.hearts > 0 && !gates.active && this.nextQuestionIn <= 0) {
      this.startFinish(true);
    }
  }

  private moveSideways(h: number): void {
    this.laneT = Math.min(1, this.laneT + h / this.laneDur);
    const e = this.hopT >= 0 ? this.laneT * this.laneT * (3 - 2 * this.laneT) : 1 - Math.pow(1 - this.laneT, 3);
    this.x = this.laneFrom + (LANE_X[this.lane] - this.laneFrom) * e;
    if (this.jumpT >= 0) {
      this.jumpT += h / RUN.jumpTime;
      if (this.jumpT >= 1) {
        this.jumpT = -1;
        this.y = 0;
        this.lastLandAt = this.time;
        this.hooks.land?.();
      } else {
        this.y = 4 * RUN.jumpHeight * this.jumpT * (1 - this.jumpT);
      }
    } else if (this.hopT >= 0) {
      // The recovery hop: a low arc across to the right lane.
      this.hopT += h / RECOVERY.hopTime;
      if (this.hopT >= 1) {
        this.hopT = -1;
        this.y = 0;
        this.laneDur = RUN.laneChangeTime;
      } else {
        this.y = 4 * RECOVERY.hopHeight * this.hopT * (1 - this.hopT);
      }
    }
  }

  // ---- power-ups and the recovery moment (FEATURES) ---------------------------------------------

  /** Places the planned power-up of this question (see POWERUP_PLAN): deterministic, no rng. */
  private placePowerUp(): void {
    const pickups = this.entities.powerUps;
    const plan = POWERUP_PLAN[this.questionIndex];
    if (!pickups || !plan || this.questionIndex >= this.questions.length - 1) return;
    const kind: PowerUpKind = plan === 'either' ? (this.shield ? 'book' : 'shield') : plan;
    const z = this.z - POWERUP_AHEAD;
    // The runner's lane if it is free, else the nearest free one.
    const order = [this.lane, this.lane - 1, this.lane + 1, this.lane - 2, this.lane + 2, this.lane - 3, this.lane + 3].filter((l) => l >= 0 && l < LANE_COUNT);
    const lane = order.find((l) => !this.entities.obstacles.occupied(l, z - 3, z + 3));
    if (lane === undefined) return;
    if (pickups.add(kind, lane, z)) this.entities.coins.removeBetween(z - 1.3, z + 1.3, lane, LANE_X);
  }

  private pickUp(kind: PowerUpKind): void {
    this.powerUpsTaken[kind]++;
    if (kind === 'shield') {
      this.shield = true;
    } else {
      this.hintPending = true;
    }
    this.hooks.powerUp?.(kind, this.x, this.y, this.z);
  }

  private correctLaneNow(): number {
    const q = this.questions[this.questionIndex];
    return q ? this.options.indexOf(q.answer) : -1;
  }

  /** The book's hint: two of the three wrong lanes dim (which one stays lit is fixed per question). */
  private applyHint(): void {
    const correct = this.correctLaneNow();
    if (correct < 0) return;
    const wrong = [0, 1, 2, 3].filter((l) => l !== correct);
    const keep = wrong[(this.questionIndex * 7 + correct) % wrong.length];
    this.hintLanes = wrong.filter((l) => l !== keep);
  }

  private clearHint(): void {
    if (!this.hintLanes) return;
    this.hintLanes = null;
    this.hooks.hint?.(false, -1, []);
  }

  /** Capture the cinematic's actual ground location once; the fixed gate never moves. */
  setRecoveryLanding(x: number, z: number): void {
    if (this.recoveryT < RECOVERY.screenAt || this.recoveryT >= RECOVERY.hopAt || this.recoveryLanding || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.recoveryLanding = { x, z };
  }

  /** The recovery moment's timeline: the hop across at RECOVERY.hopAt, the end at RECOVERY.end. */
  private stepRecovery(h: number): void {
    if (this.recoveryT < 0) return;
    this.recoveryT += h;
    if (!this.impacted && this.recoveryT >= RECOVERY.impactAt) {
      this.impacted = true;
      this.hooks.recovery?.('impact', this.recoveryLane, this.recoveryCorrect, this.recoveryRowZ, this.recoveryFinal);
    }
    if (!this.screenHit && this.recoveryT >= RECOVERY.screenAt) {
      this.screenHit = true;
      this.hooks.recovery?.('screen', this.recoveryLane, this.recoveryCorrect, this.recoveryRowZ, this.recoveryFinal);
    }
    if (!this.hopped && this.recoveryT >= RECOVERY.hopAt && !this.recoveryFinal && this.phase === 'running' && this.jumpT < 0) {
      this.hopped = true;
      if (this.lane !== this.recoveryCorrect) {
        this.laneFrom = this.x;
        this.lane = this.recoveryCorrect;
        this.laneT = 0;
        this.laneDur = RECOVERY.hopTime;
        this.hopT = 0;
        this.hooks.recovery?.('hop', this.recoveryLane, this.recoveryCorrect, this.recoveryRowZ, false);
      }
    }
    if (this.recoveryT >= recoveryEnd(this.recoveryFinal)) {
      if (this.recoveryLanding) {
        this.z = this.prevZ = this.recoveryLanding.z;
        if (this.recoveryFinal) this.x = this.prevX = this.recoveryLanding.x;
      }
      this.recoveryT = -1;
      this.hooks.recovery?.('end', this.recoveryLane, this.recoveryCorrect, this.recoveryRowZ, this.recoveryFinal);
      this.entities.gates.dismiss();
      this.grace = RUN.graceTime;
      this.stumble = 0;
      if (this.recoveryFinal) this.startFinish(false, 0.25);
    }
  }

  // ---- content --------------------------------------------------------------------------------

  private showQuestion(): void {
    this.questionIndex++;
    const q = this.questions[this.questionIndex];
    this.options = laneOptions(q, this.config.rng);
    this.questionElapsed = 0;
    // Give the full thinking distance, then leave the row fixed in world space.
    // The HUD carries the choices while the physical signs are still distant.
    this.questionDistance = this.cruise * this.secondsPerQuestion;
    this.gateZ = this.z - this.questionDistance;
    this.prevGateZ = this.gateZ; // a new row: nothing to interpolate from
    this.entities.gates.show(this.gateZ, this.options);
    // Fill the track up to where the runner will be when time runs out, keeping the final approach
    // clear so the choice is easy to read.
    const resolveZ = this.gateZ;
    this.generateContent(this.spawnedTo, resolveZ + OBSTACLE.clearBeforeGate);
    this.spawnedTo = resolveZ - OBSTACLE.clearAfterGate;
    this.placePowerUp();
    this.hintLanes = null;
    if (this.hintPending) {
      this.hintPending = false;
      this.applyHint();
    }
    this.hooks.questionStart?.(this.questionIndex, this.gateZ);
    if (this.hintLanes) this.hooks.hint?.(true, this.correctLaneNow(), this.hintLanes);
  }

  /**
   * Seconds the runner needs to cover `d` metres from now: at cruise speed, plus what the ease-in
   * after GO and a stumble still cost (for the §9.1 window).
   */
  arrivalTime(d: number): number {
    const cruise = Math.max(1, this.cruise);
    // The ramp after GO, the rest of a stumble, and the current speed deficit (speed follows its
    // target at a rate of 6/s), each as seconds of delay.
    const easeIn = ((1 - this.accelerate) * RUN.accelerateTime) / 2;
    const stumble = this.stumble * (1 - RUN.stumbleSlow);
    const recover = Math.max(0, cruise * this.accelerate - this.speed) / (6 * cruise);
    return d / cruise + easeIn + stumble + recover;
  }

  /** Fill the stretch from zNear to zFar (zFar < zNear) with obstacle patterns and coin trails. */
  private generateContent(zNear: number, zFar: number): void {
    const rng = this.config.rng;
    const difficulty = Math.min(1, (this.config.levelNumber - 1) / 40);
    // §9.1: nothing that would arrive within 2 s (obstacles) or 0.5 s (coins) of the resolve.
    const limit = this.secondsPerQuestion;
    const obstacleOk = (z: number): boolean => this.arrivalTime(this.z - z) <= limit - SPAWN_WINDOW.obstacle;
    const coinOk = (z: number): boolean => this.arrivalTime(this.z - z) <= limit - SPAWN_WINDOW.coin;
    const obstacles = this.entities.obstacles;
    const coins = this.entities.coins;
    // One obstacle pattern every ~3 s of running, as in the original game (a little tighter later on).
    const gap = (3 - difficulty * 0.8) * this.cruise;
    for (let z = zNear - 6; z > zFar; z -= gap * (0.8 + rng() * 0.4)) {
      const blockedCount = rng() < 0.2 + difficulty * 0.35 ? 2 : 1;
      const lanes = shuffled([0, 1, 2, 3], rng);
      const blocked = lanes.slice(0, blockedCount);
      const free = lanes.slice(blockedCount);
      for (const lane of blocked) {
        const roll = rng();
        const kind: ObstacleKind = roll < 0.45 ? 'barrier' : roll < 0.75 ? 'cone' : 'crate';
        const place = obstacleOk(z);
        if (place) obstacles.add(kind, lane, z);
        if (kind === 'barrier' && rng() < 0.5 && place) {
          // A coin arc over the barrier rewards a well-timed jump.
          for (let i = -2; i <= 2; i++) {
            const t = (i + 2) / 4;
            const cz = z + i * 1.1;
            if (coinOk(cz)) coins.add(LANE_X[lane], cz, COINS.height + Math.sin(t * Math.PI) * 1.2);
          }
        }
      }
      // A 9-coin trail along one free lane, leading up to the pattern (original game).
      const trailLane = free[Math.floor(rng() * free.length)];
      const length = 9;
      for (let i = 0; i < length; i++) {
        const cz = z + 3 + i * COINS.spacing;
        if (cz < zNear && coinOk(cz) && !obstacles.occupied(trailLane, cz - 1, cz + 1)) coins.add(LANE_X[trailLane], cz);
      }
    }
  }

  // ---- answers, hits, finish --------------------------------------------------------------------------

  private answerAtGate(): void {
    const q = this.questions[this.questionIndex];
    // The answer is the lane the runner is physically nearest to.
    const lane = Math.max(0, Math.min(LANE_COUNT - 1, Math.round((this.x - LANE_X[0]) / (LANE_X[1] - LANE_X[0]))));
    const correctLane = this.options.indexOf(q.answer);
    this.entities.gates.markAnswer(lane, correctLane);
    this.answered++;
    const prompt = promptOf(q.text);
    const ok = this.options[lane] === q.answer;
    this.lastAnswerAt = this.time;
    this.lastAnswerCorrect = ok;
    const op = this.ops[opOf(q.text)];
    op.asked++;
    if (ok) op.correct++;
    this.clearHint();
    let shieldSaved = false;
    if (ok) {
      this.correct++;
      this.combo++;
      if (this.combo % TURBO.streak === 0) { this.turboLeft = TURBO.duration; this.hooks.turbo?.(true, this.combo); }
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      this.score += QUESTIONS.correctPoints;
      this.coinCount += QUESTIONS.correctCoins;
      this.cruise = Math.min(RUN.maxSpeed, this.cruise + RUN.speedPerCorrect);
      this.nextQuestionIn = QUESTIONS.afterCorrect;
    } else {
      this.mistakes++;
      this.combo = 0;
      if (this.turboLeft > 0) { this.turboLeft = 0; this.hooks.turbo?.(false, 0); }
      this.review.push({ prompt, answer: q.answer });
      // The shield takes the heart; the answer still counts as a mistake (stars stay honest).
      if (this.shield) {
        this.shield = false;
        this.powerUpsTaken.saves++;
        shieldSaved = true;
      } else {
        this.hearts = Math.max(0, this.hearts - HEARTS.wrongAnswer);
      }
      this.stumble = RUN.stumbleTime;
      this.grace = RUN.graceTime;
      this.nextQuestionIn = QUESTIONS.afterWrong;
    }
    this.gateHold = GATE.holdSeconds;
    this.hooks.answer?.({
      correct: ok,
      lane,
      correctLane,
      prompt,
      answer: q.answer,
      points: QUESTIONS.correctPoints,
      combo: this.combo,
      finalHeart: this.hearts <= 0,
      rowZ: this.gateZ,
      shieldSaved,
    });
    if (shieldSaved) this.hooks.shieldUsed?.('wrong', this.x, this.z);
    if (!ok) {
      // Freeze at the physical row for the train impact, fall and correct-answer reveal.
      this.recoveryT = 0;
      this.speed = 0;
      this.jumpT = -1;
      this.y = 0;
      this.lane = lane;
      this.laneFrom = this.x;
      this.laneT = 0;
      this.laneDur = RUN.laneChangeTime;
      this.recoveryLane = lane;
      this.recoveryCorrect = correctLane;
      this.recoveryRowZ = this.gateZ;
      this.recoveryFinal = this.hearts <= 0;
      this.hopped = false;
      this.impacted = false;
      this.screenHit = false;
      this.recoveryLanding = null;
      this.hooks.recovery?.('start', lane, correctLane, this.gateZ, this.recoveryFinal);
    }
    // A final-heart mistake still shows the complete impact before Try Again.
  }

  private hitObstacle(kind: ObstacleKind): void {
    this.stumble = RUN.stumbleTime;
    this.grace = RUN.graceTime;
    this.score = Math.max(0, this.score - OBSTACLE.penalty);
    this.hearts = Math.max(0, this.hearts - HEARTS.obstacle);
    this.lastHitAt = this.time;
    this.hooks.hit?.(kind, this.hearts <= 0, this.x, this.z);
    // §9.1: the stumble moves the runner's arrival; obstacles it pushes into the 2 s before the
    // resolve dissolve.
    if (this.asking && this.entities.obstacles.dissolveBetween) {
      const left = this.secondsPerQuestion - this.questionElapsed;
      const lag = this.arrivalTime(0);
      const cruise = Math.max(1, this.cruise);
      const dNear = Math.max(0, (left - SPAWN_WINDOW.obstacle - lag) * cruise);
      const dFar = Math.max(0, (left + 0.5 - lag) * cruise);
      if (dFar > dNear) {
        const n = this.entities.obstacles.dissolveBetween(this.z - dFar, this.z - dNear - 0.5);
        if (n) this.hooks.dissolved?.(n);
      }
    }
    if (this.hearts <= 0) this.startFinish(false, 1.0);
  }

  private startFinish(success: boolean, holdSeconds = 0): void {
    if (this.phase === 'finishing' || this.phase === 'done') return;
    if (this.turboLeft > 0) { this.turboLeft = 0; this.hooks.turbo?.(false, this.combo); }
    this.phase = 'finishing';
    this.finishSuccess = success;
    this.finishTimer = -holdSeconds;
    this.hooks.finishStart?.(success);
  }

  private stepFinishing(h: number): void {
    const gates = this.entities.gates;
    this.finishTimer += h;
    // Glide to a stop, then (on a win) turn to face the camera and celebrate.
    const brake = this.finishSuccess ? 0.9 : 3;
    this.speed = Math.max(0, this.speed - h * this.cruise * brake);
    this.z -= this.speed * h;
    // A last-heart cinematic has already planted the body at its captured landing point.
    // Do not apply the old wrong-lane interpolation again during Try Again.
    if (!(this.recoveryFinal && this.recoveryLanding)) this.moveSideways(h);
    this.stepRecovery(h);
    if (gates.active) {
      if (gates.answered) {
        this.gateHold -= h;
        if (this.gateHold <= 0) gates.dismiss();
      } else {
        // The run ended (last heart lost to an obstacle) while a question was open: send it away.
        gates.dismiss();
      }
    }
    if (this.finishSuccess && this.speed < 1 && this.turn === 0) {
      this.turn = 0.0001;
      this.hooks.cheer?.();
    }
    // Try again: once the answer has been shown, a gentle swing to a three-quarter front view.
    if (!this.finishSuccess && this.speed < 1 && this.turn === 0 && this.finishTimer > -0.9 && !gates.active) this.turn = 0.0001;
    // The runner keeps facing down the track; the camera circles round in front of them.
    if (this.turn > 0) this.turn = Math.min(1, this.turn + h * (this.finishSuccess ? 1.1 : 0.8));
    const end = this.finishSuccess ? 3.4 : 1.6;
    if (this.finishTimer > end) {
      this.phase = 'done';
      this.result = {
        success: this.finishSuccess,
        stars: starsFor(this.finishSuccess, this.mistakes),
        score: this.score,
        coins: this.coinCount,
        correct: this.correct,
        mistakes: this.mistakes,
        total: this.questions.length,
        heartsLeft: this.hearts,
        bestCombo: this.bestCombo,
        review: this.review,
        ops: this.ops,
        powerUps: { ...this.powerUpsTaken },
      };
      this.hooks.finished?.(this.result);
    }
  }
}
