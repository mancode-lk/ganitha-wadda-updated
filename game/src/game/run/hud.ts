// The run HUD's state and its emission (DESIGN §2.4.4): fields are compared one by one (no
// JSON.stringify per frame); discrete fields emit at once, continuous ones (score, coins, timer,
// row distance) at most every `interval` ms; nothing is allocated unless something is emitted (React
// needs a fresh object per emit).
import { CHIPS_FADE_DISTANCE, type GateApproach } from '../config';
import type { CinematicShot } from '../events';
import type { RunPhase } from './types';

export interface HudState {
  phase: RunPhase;
  countdown: number; // 3, 2, 1, then 0
  /** "GO!": the first COUNTDOWN.goSeconds after a count ends (the run is already moving). */
  go: boolean;
  score: number;
  coins: number; // coins earned in this run
  hearts: number; // may be a half (x.5)
  answered: number;
  questionTotal: number;
  question: string | null;
  timeLeft: number | null; // seconds; null when the level has no timer
  timeLimit: number; // seconds per question when the level is timed, else 0
  combo: number;
  /** The four answers left to right (same order as the lanes) while a question is open. */
  options: string[] | null;
  /** The lane the runner is in (or moving to), 0-3. */
  lane: number;
  /** The gate row's distance ahead (m, rounded), null without a row. */
  gateAhead: number | null;
  /** Seconds per question (the question card's timer bar runs this long). */
  questionDuration: number;
  /** §13.4: the answer chips under the question ('spec' fades them at <= 32 m; 'current' keeps them). */
  chipsVisible: boolean;
  /** A camera shot that wants the letterbox ('intro') or the finish shots; null in gameplay and under Reduce motion. */
  cinematic: CinematicShot | null;
  /** FEATURES: the runner carries a shield bubble. */
  shield: boolean;
  /** FEATURES: the Maths Book's hint for the open question: the two dimmed (wrong) lanes, or null. */
  hintLanes: readonly number[] | null;
  recoveryTime: number;
  recoveryFinal: boolean;
  impactX: number;
  impactY: number;
  turbo: number;
  turboLeft: number;
  runTime: number;
  reduceMotion: boolean;
}

/** A blank HudState (the caller's scratch object, filled in place every frame). */
export function createHudScratch(): HudState {
  return {
    phase: 'loading',
    countdown: 0,
    go: false,
    score: 0,
    coins: 0,
    hearts: 0,
    answered: 0,
    questionTotal: 0,
    question: null,
    timeLeft: null,
    timeLimit: 0,
    combo: 0,
    options: null,
    lane: 0,
    gateAhead: null,
    questionDuration: 0,
    chipsVisible: false,
    cinematic: null,
    shield: false,
    hintLanes: null,
    recoveryTime: -1,
    recoveryFinal: false,
    impactX: 50,
    impactY: 55,
    turbo: 0,
    turboLeft: 0,
    runTime: 0,
    reduceMotion: false,
  };
}

/** §13.4 visibility of the answer chips (helperOn: settings.answerHelperOn for the level and pace). */
export function chipsVisibleFor(asking: boolean, helperOn: boolean, approach: GateApproach, gateDistance: number): boolean {
  if (!asking || !helperOn) return false;
  return approach === 'current' || gateDistance > CHIPS_FADE_DISTANCE;
}

const DISCRETE: ReadonlyArray<keyof HudState> = ['phase', 'countdown', 'go', 'question', 'options', 'hearts', 'answered', 'questionTotal', 'combo', 'lane', 'chipsVisible', 'cinematic', 'timeLimit', 'questionDuration', 'shield', 'hintLanes'];
const CONTINUOUS: ReadonlyArray<keyof HudState> = ['score', 'coins', 'timeLeft', 'gateAhead', 'recoveryTime', 'reduceMotion', 'recoveryFinal', 'impactX', 'impactY', 'turbo', 'turboLeft', 'runTime'];

export class HudEmitter {
  private last: HudState | null = null;
  private lastAt = -Infinity;
  /** Emits so far (tests, debug). */
  emits = 0;

  constructor(private readonly interval = 100) {}

  /**
   * The state to emit for `src` (a scratch object the caller refills every frame), or null when
   * nothing changed (or only continuous fields, within the interval). `force` always emits.
   */
  next(src: Readonly<HudState>, force: boolean, now: number): HudState | null {
    const last = this.last;
    if (!force && last) {
      let discrete = false;
      for (let i = 0; i < DISCRETE.length; i++) {
        const k = DISCRETE[i];
        if (last[k] !== src[k]) {
          discrete = true;
          break;
        }
      }
      if (!discrete) {
        let continuous = false;
        for (let i = 0; i < CONTINUOUS.length; i++) {
          const k = CONTINUOUS[i];
          if (last[k] !== src[k]) {
            continuous = true;
            break;
          }
        }
        if (!continuous || now - this.lastAt < this.interval) return null;
      }
    }
    const state: HudState = { ...src };
    this.last = state;
    this.lastAt = now;
    this.emits++;
    return state;
  }
}
