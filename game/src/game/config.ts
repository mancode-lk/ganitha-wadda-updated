// Every gameplay tuning number lives here, so the feel of the game can be adjusted in one place.
// Rules (scores, hearts, stars, timing) follow the original game, see docs/rebuild-spec.
// World units are metres; the runner runs towards negative z.

export const LANE_COUNT = 4;
export const LANE_WIDTH = 2.0;
/** x position of each lane centre, left to right. */
export const LANE_X = Array.from({ length: LANE_COUNT }, (_, i) => (i - (LANE_COUNT - 1) / 2) * LANE_WIDTH);
export const TRACK_WIDTH = LANE_COUNT * LANE_WIDTH + 0.9;
export const START_LANE = 1;

export type Pace = 'runner' | 'explorer';

export const RUN = {
  /** Seconds to slide from one lane to the next. */
  laneChangeTime: 0.16,
  jumpHeight: 2.0,
  jumpTime: 0.8,
  /** Time for the runner to reach full speed after "GO". */
  accelerateTime: 0.9,
  maxSpeed: 18,
  /** Speed gained per correct answer. */
  speedPerCorrect: 0.32,
  /** Brief slow-down after hitting an obstacle or a wrong gate (fraction of speed, seconds). */
  stumbleSlow: 0.45,
  stumbleTime: 0.8,
  /** Invulnerable after a hit or a wrong answer, so one mistake can't cost twice. */
  graceTime: 1.8,
} as const;

export const QUESTIONS = {
  /** Running time after a correct answer before the next question appears. */
  afterCorrect: 0.65,
  /** Running time the right answer stays on screen after a wrong one. */
  afterWrong: 3.65,
  correctPoints: 100,
  correctCoins: 5,
} as const;

/** Answer rows stay fixed at their spawn position, until passed and dismissed. */
export const GATE = {
  /** Seconds the answered row stays in view, showing green or red, before it goes. */
  holdSeconds: 0.65,
} as const;

/**
 * Legacy dev URL names retained for answer-chip comparison: 'spec' fades chips near the row,
 * 'current' keeps the selected helper visible. Both now use stationary physical gates.
 */
export type GateApproach = 'spec' | 'current';
export const GATE_APPROACH_DEFAULT: GateApproach = 'current';
/** 'spec': the answer chips fade once the row is this close (§13.4, the 3D digits are ~18 CSS px). */
export const CHIPS_FADE_DISTANCE = 32;

/** The approach mode of this page (default 'current'; ?gate= in dev and play-test builds). */
export function gateApproach(search: string | null = typeof location !== 'undefined' ? location.search : null): GateApproach {
  try {
    const dev = !!import.meta.env?.DEV || import.meta.env?.VITE_PLAYTEST === '1';
    const v = dev && search ? new URLSearchParams(search).get('gate') : null;
    return v === 'spec' || v === 'current' ? v : GATE_APPROACH_DEFAULT;
  } catch {
    return GATE_APPROACH_DEFAULT;
  }
}

/** The 3-2-1 before a run (and after a pause): three beats of 0.85 s (original game). */
export const COUNTDOWN = {
  beat: 0.85,
  beats: 3,
  /** The HUD shows "GO!" this long after the count ends (the run is already moving). */
  goSeconds: 0.6,
} as const;
export const COUNTDOWN_TOTAL = COUNTDOWN.beat * COUNTDOWN.beats;

/** The fixed simulation step (DESIGN §2.4): rules, movement, collisions and the gate timer. */
export const SIM = {
  step: 1 / 60,
  /** Steps per rendered frame at most; the rest of a long frame is dropped. */
  maxSteps: 8,
} as const;

/**
 * Spawn rule of the original game (gameplay-scene.md §9.1, DESIGN §13.1): nothing is placed that
 * would arrive within these seconds before the gate resolves; obstacles that a stumble pushes into
 * that window dissolve.
 */
export const SPAWN_WINDOW = { obstacle: 2, coin: 0.5 } as const;

export const HEARTS = {
  start: 3,
  wrongAnswer: 1,
  obstacle: 0.5,
} as const;

export const COINS = {
  value: 1,
  points: 15,
  spacing: 1.6,
  height: 0.75,
  pickupRadius: 0.75,
} as const;

export const OBSTACLE = {
  penalty: 10,
  /** Distance kept free of obstacles before each gate row so the choice is readable. */
  clearBeforeGate: 14,
  clearAfterGate: 6,
  /** Hit box half-depth along the run direction. */
  depth: 0.45,
} as const;

export const CAMERA = {
  fov: 58,
  /** Offset from the runner: above and behind. */
  offset: { x: 0, y: 4.1, z: 6.6 },
  lookAhead: 7,
  lookHeight: 1.0,
  /** How much the camera follows the runner sideways (0 = fixed centre, 1 = locked to runner). */
  followX: 0.55,
  smoothing: 7,
  /** Minimum horizontal field of view on narrow (portrait) screens, degrees. */
  minHorizontalFov: 40,
} as const;

/** Gameplay rig additions (DESIGN §16.1); all off under Reduce motion. */
export const CAMERA_RIG = {
  /** Speed FOV: +0.46 degrees per m/s above 11.5 m/s, at most +3 degrees. */
  speedFovPerMs: 0.46,
  speedFovFrom: 11.5,
  speedFovMax: 3,
  /** Lane-change roll, degrees, critically damped at this rate (1/s). */
  laneRollDeg: 1.2,
  laneRollRate: 8,
  /** Landing dip (m) and step micro-bob (m, High and Ultra). */
  landingDip: 0.04,
  stepBob: 0.012,
  /** Bump shake amplitude (half of the original 0.12). */
  bumpShake: 0.06,
  /** Correct-answer push-in over QUESTIONS.afterCorrect: y +0.06 L, z -0.14 L, FOV -0.9 L, L = sin(pi t / 0.65). */
  pushIn: { y: 0.06, z: -0.14, fov: -0.9, seconds: 0.65 },
  /** Wrong answer: a soft 0.4 s drift back. */
  driftBack: { z: 0.15, seconds: 0.4 },
  /** No other camera move in the last seconds of a question. */
  quietSeconds: 2,
} as const;

/** Distances ahead of the runner where scenery is spawned and behind where it is recycled. */
export const WORLD = {
  viewAhead: 120,
  recycleBehind: 18,
  segmentLength: 24,
  fogNear: 45,
  fogFar: 115,
} as const;

/** Seconds the player has for each question (the gates approach over this time). */
export function secondsPerQuestion(levelNumber: number, timeLimit: number, pace: Pace): number {
  const base = timeLimit > 0 ? timeLimit : Math.max(6.5, 8.5 - (levelNumber - 1) * 0.045);
  return base * (pace === 'explorer' ? 1.3 : 1);
}

export function runSpeed(levelSpeed: number, pace: Pace): number {
  return Math.min(RUN.maxSpeed, (levelSpeed || 11.5) * (pace === 'explorer' ? 0.8 : 1));
}

/** Stars for a finished run: 3 with no wrong answers, 2 with one or two, 1 otherwise. */
export function starsFor(won: boolean, mistakes: number): number {
  if (!won) return 0;
  return mistakes === 0 ? 3 : mistakes <= 2 ? 2 : 1;
}
