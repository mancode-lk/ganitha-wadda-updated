// The player's saved state: settings, chosen runner and companion, stars and best scores per level, coins.
import { loadJSON, saveJSON } from '../platform/storage';
import { accountProgressKey, embeddedHost } from '../platform/hostBridge';
import type { Language } from './i18n';
import type { RunnerId } from '../game/characters';
import type { CompanionId } from '../game/companions/Companion';
import type { Pace } from '../game/config';
import type { GraphicsPreference } from '../game/gfx/Quality';
import type { AnswerHelper } from '../game/settings';
import { isCompanionId } from './companions';
import { MATH_OPS, emptyOpStats, type OpStats } from '../game/run/sim';

/** Lifetime numbers for My Journey (save schema v2; a v1 save migrates with zeros). */
export interface JourneyStats {
  /** Runs finished (won or not) and runs won. */
  runs: number;
  wins: number;
  /** Questions answered and answered right, in all, and per operation. */
  questions: number;
  correct: number;
  ops: OpStats;
  /** Longest run of right answers in a row. */
  bestCombo: number;
  /** Runs finished with 3 stars. */
  perfectRuns: number;
  /** Power-ups picked up, and how often the shield saved a heart. */
  powerUps: { shield: number; book: number; saves: number };
}

export function emptyStats(): JourneyStats {
  return { runs: 0, wins: 0, questions: 0, correct: 0, ops: emptyOpStats(), bestCombo: 0, perfectRuns: 0, powerUps: { shield: 0, book: 0, saves: 0 } };
}

/** The current save schema. v1 (before 30 Nov 2026) had no `stats`. */
export const PROGRESS_VERSION = 2;

export interface Progress {
  version: typeof PROGRESS_VERSION;
  runner: RunnerId;
  /** False until the player confirms a runner on the crew screen (first launch goes there). */
  runnerChosen: boolean;
  /** Who runs along (Mithu the parrot, Ali the elephant), or null to travel solo. */
  companion: CompanionId | null;
  language: Language;
  sound: boolean;
  music: boolean;
  haptics: boolean;
  /** Explorer: 0.8x speed and 1.3x thinking time. */
  pace: Pace;
  /** Best stars per level number (0-3). */
  stars: Record<number, number>;
  bestScore: Record<number, number>;
  /** Highest level number the player may start. */
  unlocked: number;
  coins: number;
  /** The swipe tutorial is shown until the first run is finished. */
  seenTutorial: boolean;
  /** Settings -> Graphics (§4.5): applied at the next level load. */
  graphics: GraphicsPreference;
  /** R8: no shake, bob, roll, cuts, slow motion or flyovers. Default: the OS prefers-reduced-motion. */
  reduceMotion: boolean;
  /** Gate and feedback states in blue/orange instead of mint/coral (still with ✓ and ✗). */
  colorAssist: boolean;
  /** §13.4 answer chips: auto (levels 1-20 and Explorer pace), on, off. */
  answerHelper: AnswerHelper;
  /** My Journey's lifetime numbers (v2). */
  stats: JourneyStats;
}

export const GRAPHICS_PREFERENCES: readonly GraphicsPreference[] = ['auto', 'battery', 'balanced', 'beautiful', 'ultra'];
const ANSWER_HELPERS: readonly AnswerHelper[] = ['auto', 'on', 'off'];

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export const DEFAULT_PROGRESS: Progress = {
  version: PROGRESS_VERSION,
  runner: 'navi',
  runnerChosen: false,
  companion: 'mithu',
  language: 'en',
  sound: true,
  music: true,
  haptics: true,
  pace: 'runner',
  stars: {},
  bestScore: {},
  unlocked: 1,
  coins: 0,
  seenTutorial: false,
  graphics: 'auto',
  reduceMotion: prefersReducedMotion(),
  colorAssist: false,
  answerHelper: 'auto',
  stats: emptyStats(),
};

/** A count from a save: a finite, non-negative whole number, else 0. */
function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(v)) : 0;
}

/** Saved stats repaired field by field (a v1 save has none; a damaged one keeps what is valid). */
export function normaliseStats(raw: unknown, stars: Record<number, number> = {}): JourneyStats {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof JourneyStats, unknown>>;
  const rawOps = (s.ops && typeof s.ops === 'object' ? s.ops : {}) as Record<string, unknown>;
  const ops = emptyOpStats();
  for (const op of MATH_OPS) {
    const o = (rawOps[op] && typeof rawOps[op] === 'object' ? rawOps[op] : {}) as { asked?: unknown; correct?: unknown };
    ops[op].asked = count(o.asked);
    ops[op].correct = Math.min(ops[op].asked, count(o.correct));
  }
  const pu = (s.powerUps && typeof s.powerUps === 'object' ? s.powerUps : {}) as Record<string, unknown>;
  const questions = count(s.questions);
  const perfectLevels = Object.values(stars).filter((v) => v >= 3).length;
  const wins = count(s.wins);
  return {
    runs: Math.max(count(s.runs), wins),
    wins,
    questions,
    correct: Math.min(questions, count(s.correct)),
    ops,
    bestCombo: count(s.bestCombo),
    // A v1 save still knows its 3-star levels.
    perfectRuns: Math.max(count(s.perfectRuns), perfectLevels),
    powerUps: { shield: count(pu.shield), book: count(pu.book), saves: count(pu.saves) },
  };
}

export async function loadProgress(): Promise<Progress> {
  const bridge = embeddedHost();
  const init = bridge ? await bridge.start() : null;
  const key = accountProgressKey(init?.accountId ?? null);
  const progress = normaliseProgress(init?.progress ?? await loadJSON<Progress>(key, DEFAULT_PROGRESS));
  if (init?.language) progress.language = init.language;
  // A host-provided save is authoritative; never import another account's or a guest's save.
  if (init?.progress !== undefined || init?.language) await saveJSON(key, progress);
  return progress;
}

/**
 * A save merged over the defaults: saves from before companions existed get the default one
 * (Mithu); a value this version does not know falls back to it too. null (travel solo) is kept.
 * Saves from before the Glass & Gold settings get graphics 'auto', reduceMotion from the OS,
 * colorAssist false and answerHelper 'auto'; unknown values are repaired the same way.
 */
export function normaliseProgress(p: unknown): Progress {
  const raw = (p && typeof p === 'object' && !Array.isArray(p) ? p : {}) as Partial<Record<keyof Progress, unknown>>;
  const companion = raw.companion;
  const levelCounts = (source: unknown, max: number): Record<number, number> => {
    const values: Record<number, number> = {};
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [key, value] of Object.entries(source)) {
        if (/^(?:[1-9]|[1-4][0-9]|50)$/.test(key) && typeof value === 'number' && Number.isFinite(value) && value >= 0) values[Number(key)] = Math.min(max, count(value));
      }
    }
    return values;
  };
  const stars = levelCounts(raw.stars, 3);
  return {
    ...DEFAULT_PROGRESS,
    // Schema v2 (My Journey): a v1 save gets empty stats (3-star levels count as perfect runs).
    version: PROGRESS_VERSION,
    runner: ['navi', 'tharu', 'kavi'].includes(raw.runner as string) ? raw.runner as RunnerId : 'navi',
    runnerChosen: raw.runnerChosen === true,
    language: ['en', 'si', 'ta'].includes(raw.language as string) ? raw.language as Language : 'en',
    sound: typeof raw.sound === 'boolean' ? raw.sound : DEFAULT_PROGRESS.sound,
    music: typeof raw.music === 'boolean' ? raw.music : DEFAULT_PROGRESS.music,
    haptics: typeof raw.haptics === 'boolean' ? raw.haptics : DEFAULT_PROGRESS.haptics,
    pace: raw.pace === 'explorer' ? 'explorer' : 'runner',
    seenTutorial: raw.seenTutorial === true,
    unlocked: Math.max(1, Math.min(50, count(raw.unlocked))),
    stars,
    bestScore: levelCounts(raw.bestScore, Number.MAX_SAFE_INTEGER),
    coins: count(raw.coins),
    stats: normaliseStats(raw.stats, stars),
    companion: companion === null || isCompanionId(companion) ? companion : DEFAULT_PROGRESS.companion,
    graphics: GRAPHICS_PREFERENCES.includes(raw.graphics as GraphicsPreference) ? (raw.graphics as GraphicsPreference) : 'auto',
    reduceMotion: typeof raw.reduceMotion === 'boolean' ? raw.reduceMotion : prefersReducedMotion(),
    colorAssist: raw.colorAssist === true,
    answerHelper: ANSWER_HELPERS.includes(raw.answerHelper as AnswerHelper) ? (raw.answerHelper as AnswerHelper) : 'auto',
  };
}

export function saveProgress(p: Progress): Promise<void> {
  const bridge = embeddedHost();
  if (bridge && !bridge.accountId) return Promise.reject(new Error('Game account has not initialized'));
  const next = normaliseProgress(p);
  const saved = saveJSON(accountProgressKey(bridge?.accountId ?? null), next);
  bridge?.save(next);
  return saved;
}

/** What recordRun reads from a finished run (RunResult has all of it; tests pass the first four). */
export interface RunRecord {
  success: boolean;
  stars: number;
  score: number;
  coins: number;
  correct?: number;
  mistakes?: number;
  bestCombo?: number;
  ops?: OpStats;
  powerUps?: { shield: number; book: number; saves: number };
}

/** Apply a finished run. A successful run unlocks the next level; My Journey's stats add up. */
export function recordRun(p: Progress, levelNumber: number, result: RunRecord, totalLevels: number): Progress {
  const before = normaliseStats(p.stats, p.stars);
  const stats: JourneyStats = {
    ...before,
    ops: emptyOpStats(),
    powerUps: { ...before.powerUps },
    runs: before.runs + 1,
    wins: before.wins + (result.success ? 1 : 0),
    bestCombo: Math.max(before.bestCombo, count(result.bestCombo)),
    perfectRuns: before.perfectRuns + (result.success && result.stars >= 3 ? 1 : 0),
  };
  let asked = 0;
  let right = 0;
  for (const op of MATH_OPS) {
    const a = count(result.ops?.[op]?.asked);
    const c = Math.min(a, count(result.ops?.[op]?.correct));
    stats.ops[op] = { asked: before.ops[op].asked + a, correct: before.ops[op].correct + c };
    asked += a;
    right += c;
  }
  stats.questions = before.questions + asked;
  stats.correct = before.correct + right;
  if (result.powerUps) {
    stats.powerUps.shield += count(result.powerUps.shield);
    stats.powerUps.book += count(result.powerUps.book);
    stats.powerUps.saves += count(result.powerUps.saves);
  }
  const next: Progress = {
    ...p,
    stars: { ...p.stars },
    bestScore: { ...p.bestScore },
    coins: p.coins + result.coins,
    seenTutorial: true,
    stats,
  };
  if (result.success) {
    next.stars[levelNumber] = Math.max(next.stars[levelNumber] ?? 0, result.stars);
    next.bestScore[levelNumber] = Math.max(next.bestScore[levelNumber] ?? 0, result.score);
    next.unlocked = Math.min(totalLevels, Math.max(next.unlocked, levelNumber + 1));
  }
  return next;
}

export function totalStars(p: Progress): number {
  return Object.values(p.stars).reduce((sum, s) => sum + s, 0);
}
