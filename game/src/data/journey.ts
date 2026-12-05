// My Journey (FEATURES): everything the screen shows, worked out from the saved progress only
// (stars and best scores per level, coins, and the v2 lifetime stats). Pure functions, so the
// screen stays simple and the numbers are unit-tested.
import { ZONES, type Level, type Zone } from './levels';
import type { Progress } from './progress';
import { MATH_OPS, type MathOp } from '../game/run/sim';

export interface WorldSummary {
  zone: Zone;
  levels: number;
  completed: number;
  stars: number;
  maxStars: number;
  /** Highest best score of the world's levels (0 when none is finished). */
  bestScore: number;
}

export interface OpSummary {
  op: MathOp;
  asked: number;
  correct: number;
  /** 0-100, or null before the first question of that kind. */
  percent: number | null;
}

export type BadgeId =
  | 'first'
  | 'world_Jungle'
  | 'world_Beach'
  | 'world_City'
  | 'world_Tea Hills'
  | 'world_Space'
  | 'stars30'
  | 'stars90'
  | 'stars150'
  | 'coins500'
  | 'perfect'
  | 'maths100'
  | 'streak5'
  | 'shield'
  | 'book5';

export interface Badge {
  id: BadgeId;
  earned: boolean;
  /** Progress towards it, 0..1. */
  progress: number;
  /** The world of a world badge. */
  zone?: Zone;
}

export interface JourneySummary {
  worlds: WorldSummary[];
  levelsDone: number;
  levelsTotal: number;
  stars: number;
  maxStars: number;
  coins: number;
  questions: number;
  correct: number;
  /** 0-100, or null before the first question. */
  accuracy: number | null;
  ops: OpSummary[];
  runs: number;
  bestCombo: number;
  badges: Badge[];
}

const pct = (c: number, a: number): number | null => (a > 0 ? Math.round((100 * c) / a) : null);

export function journeySummary(progress: Progress, levels: readonly Level[]): JourneySummary {
  const st = progress.stats;
  const worlds: WorldSummary[] = ZONES.map((zone) => {
    const inWorld = levels.filter((l) => l.zone === zone);
    let completed = 0;
    let stars = 0;
    let best = 0;
    for (const l of inWorld) {
      const s = progress.stars[l.number] ?? 0;
      if (s > 0) completed++;
      stars += s;
      best = Math.max(best, progress.bestScore[l.number] ?? 0);
    }
    return { zone, levels: inWorld.length, completed, stars, maxStars: inWorld.length * 3, bestScore: best };
  });
  const levelsDone = worlds.reduce((n, w) => n + w.completed, 0);
  const stars = worlds.reduce((n, w) => n + w.stars, 0);
  const maxStars = levels.length * 3;
  const ops: OpSummary[] = MATH_OPS.map((op) => ({ op, asked: st.ops[op].asked, correct: st.ops[op].correct, percent: pct(st.ops[op].correct, st.ops[op].asked) }));
  const goal = (have: number, need: number): Pick<Badge, 'earned' | 'progress'> => ({ earned: have >= need, progress: Math.min(1, need > 0 ? have / need : 1) });
  const badges: Badge[] = [
    { id: 'first', ...goal(levelsDone, 1) },
    ...worlds.map((w) => ({ id: `world_${w.zone}` as BadgeId, zone: w.zone, ...goal(w.completed, Math.max(1, w.levels)) })),
    { id: 'stars30', ...goal(stars, 30) },
    { id: 'stars90', ...goal(stars, 90) },
    { id: 'stars150', ...goal(stars, Math.max(1, maxStars)) },
    { id: 'coins500', ...goal(progress.coins, 500) },
    { id: 'perfect', ...goal(Math.max(st.perfectRuns, Object.values(progress.stars).filter((s) => s >= 3).length), 1) },
    { id: 'maths100', ...goal(st.correct, 100) },
    { id: 'streak5', ...goal(st.bestCombo, 5) },
    { id: 'shield', ...goal(st.powerUps.saves, 1) },
    { id: 'book5', ...goal(st.powerUps.book, 5) },
  ];
  return {
    worlds,
    levelsDone,
    levelsTotal: levels.length,
    stars,
    maxStars,
    coins: progress.coins,
    questions: st.questions,
    correct: st.correct,
    accuracy: pct(st.correct, st.questions),
    ops,
    runs: st.runs,
    bestCombo: st.bestCombo,
    badges,
  };
}
