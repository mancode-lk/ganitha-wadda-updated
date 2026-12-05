// FEATURES: the save schema v2 (My Journey stats) with its v1 migration, the My Journey summary and
// badges, and the app strings in English, Sinhala and Tamil.
import { describe, expect, it, vi } from 'vitest';
import { APP_STRINGS, emphasisParts, fillVars, makeTranslator } from '../src/data/i18n';
import { journeySummary } from '../src/data/journey';
import { DEFAULT_PROGRESS, PROGRESS_VERSION, loadProgress, normaliseProgress, recordRun, type Progress } from '../src/data/progress';
import { emptyOpStats } from '../src/game/run/sim';
import { LEVELS } from './run/helpers';

describe('save schema v2 (My Journey)', () => {
  it('migrates a v1 save: empty stats, 3-star levels count as perfect runs, everything else kept', async () => {
    const v1: Record<string, unknown> = { ...DEFAULT_PROGRESS, version: 1, stars: { 1: 3, 2: 2 }, bestScore: { 1: 1200, 2: 900 }, coins: 77, runner: 'tharu' };
    delete v1.stats;
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(v1), setItem: () => undefined });
    try {
      const p = await loadProgress();
      expect(p.version).toBe(PROGRESS_VERSION);
      expect(p.stats.questions).toBe(0);
      expect(p.stats.perfectRuns).toBe(1);
      expect(p.stars).toEqual({ 1: 3, 2: 2 });
      expect(p.coins).toBe(77);
      expect(p.runner).toBe('tharu');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('repairs damaged stats field by field', () => {
    const bad = { ...DEFAULT_PROGRESS, coins: -5, stats: { runs: 'x', questions: 10, correct: 99, ops: { add: { asked: 4, correct: 9 } }, powerUps: { shield: 2.7 } } } as unknown as Progress;
    const p = normaliseProgress(bad);
    expect(p.coins).toBe(0);
    expect(p.stats.runs).toBe(0);
    expect(p.stats.correct).toBe(10); // never more than asked
    expect(p.stats.ops.add).toEqual({ asked: 4, correct: 4 });
    expect(p.stats.ops.div).toEqual({ asked: 0, correct: 0 });
    expect(p.stats.powerUps).toEqual({ shield: 2, book: 0, saves: 0 });
  });

  it('adds a run to the stats: questions per operation, streak, power-ups, perfect runs', () => {
    const ops = emptyOpStats();
    ops.add = { asked: 6, correct: 5 };
    ops.mul = { asked: 4, correct: 4 };
    let p = recordRun(DEFAULT_PROGRESS, 1, { success: true, stars: 2, score: 900, coins: 40, correct: 9, mistakes: 1, bestCombo: 7, ops, powerUps: { shield: 1, book: 1, saves: 1 } }, 50);
    p = recordRun(p, 2, { success: true, stars: 3, score: 1000, coins: 10, bestCombo: 3, ops }, 50);
    expect(p.stats.runs).toBe(2);
    expect(p.stats.wins).toBe(2);
    expect(p.stats.questions).toBe(20);
    expect(p.stats.correct).toBe(18);
    expect(p.stats.ops.add).toEqual({ asked: 12, correct: 10 });
    expect(p.stats.bestCombo).toBe(7);
    expect(p.stats.perfectRuns).toBe(1);
    expect(p.stats.powerUps).toEqual({ shield: 1, book: 1, saves: 1 });
    expect(p.coins).toBe(50);
  });
});

describe('My Journey summary', () => {
  it('counts levels, stars and best scores per world, accuracy per operation and badges', () => {
    const stars: Record<number, number> = {};
    const bestScore: Record<number, number> = {};
    for (let n = 1; n <= 10; n++) {
      stars[n] = n === 1 ? 3 : 2;
      bestScore[n] = 800 + n;
    }
    stars[11] = 1;
    bestScore[11] = 500;
    const ops = emptyOpStats();
    ops.add = { asked: 50, correct: 45 };
    ops.sub = { asked: 50, correct: 40 };
    const p = normaliseProgress({ ...DEFAULT_PROGRESS, stars, bestScore, coins: 520, stats: { ...DEFAULT_PROGRESS.stats, questions: 100, correct: 85, ops, bestCombo: 6, powerUps: { shield: 2, book: 5, saves: 1 } } });
    const s = journeySummary(p, LEVELS);
    expect(s.levelsTotal).toBe(50);
    expect(s.levelsDone).toBe(11);
    expect(s.stars).toBe(22);
    expect(s.worlds[0]).toMatchObject({ zone: 'Jungle', completed: 10, stars: 21, maxStars: 30, bestScore: 810 });
    expect(s.worlds[1]).toMatchObject({ zone: 'Beach', completed: 1, stars: 1, bestScore: 500 });
    expect(s.accuracy).toBe(85);
    expect(s.ops.find((o) => o.op === 'add')?.percent).toBe(90);
    expect(s.ops.find((o) => o.op === 'div')?.percent).toBeNull();
    const earned = s.badges.filter((b) => b.earned).map((b) => b.id);
    expect(earned).toEqual(expect.arrayContaining(['first', 'world_Jungle', 'coins500', 'perfect', 'streak5', 'shield', 'book5']));
    expect(earned).not.toContain('world_Beach');
    expect(earned).not.toContain('maths100');
    expect(s.badges.find((b) => b.id === 'stars30')?.progress).toBeCloseTo(22 / 30, 5);
  });
});

describe('app strings (English, Sinhala, Tamil)', () => {
  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  it('every key exists in all three languages with the same placeholders', () => {
    const keys = Object.keys(APP_STRINGS.en);
    for (const lang of ['si', 'ta'] as const) {
      expect(Object.keys(APP_STRINGS[lang]).sort()).toEqual([...keys].sort());
      for (const k of keys) {
        expect(APP_STRINGS[lang][k].trim().length, `${lang}.${k}`).toBeGreaterThan(0);
        expect(placeholders(APP_STRINGS[lang][k]), `${lang}.${k}`).toBe(placeholders(APP_STRINGS.en[k]));
        expect(APP_STRINGS[lang][k].split('*').length, `${lang}.${k} emphasis`).toBe(APP_STRINGS.en[k].split('*').length);
      }
    }
  });

  it('Sinhala and Tamil strings are written in their own scripts (no English left behind)', () => {
    const latinOnly = /^[\s\x20-\x7e…–·’“”←→↑]*$/;
    // Brand-like words that stay as they are.
    const keep = new Set(['map_levels_range', 'helper_auto_hint', 'q_of', 'gfx_ultra']);
    for (const [lang, range] of [
      ['si', /[඀-෿]/],
      ['ta', /[஀-௿]/],
    ] as const) {
      for (const [k, v] of Object.entries(APP_STRINGS[lang])) {
        if (keep.has(k)) continue;
        expect(range.test(v) || !latinOnly.test(v), `${lang}.${k}: ${v}`).toBe(true);
        expect(range.test(v), `${lang}.${k} has its script`).toBe(true);
      }
    }
  });

  it('looks up the shared file first, then the app strings, then English, and fills placeholders', () => {
    const t = makeTranslator({ en: { level: 'Level' }, si: { level: 'අදියර' }, ta: {} }, 'si');
    expect(t('level')).toBe('අදියර');
    expect(t('home_next', undefined, { n: 4 })).toBe('ඔබේ ඊළඟ චාරිකාව: අදියර 4');
    expect(makeTranslator(null, 'ta')('journey_title')).toBe('என் பயணம்');
    expect(makeTranslator(null, 'en')('missing_key', 'Fallback')).toBe('Fallback');
    expect(fillVars('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    expect(emphasisParts('Well *done!*')).toEqual([
      { text: 'Well ', em: false },
      { text: 'done!', em: true },
    ]);
  });
});
