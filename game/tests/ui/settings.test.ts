// WP11: the Glass & Gold settings in the saved progress, the menu pixel ratio (G3) and the answer helper.
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROGRESS, GRAPHICS_PREFERENCES, loadProgress, normaliseProgress, recordRun } from '../../src/data/progress';
import { answerHelperOn } from '../../src/game/settings';
import { menuPixelRatio } from '../../src/game/MenuScene';
import { CARD_MAX_BOTTOM } from '../../src/ui/hud/QuestionCard';

describe('progress: Glass & Gold settings', () => {
  it('defaults: graphics auto, colour assist off, answer helper auto, reduce motion from the OS (off in node)', () => {
    expect(DEFAULT_PROGRESS.graphics).toBe('auto');
    expect(DEFAULT_PROGRESS.colorAssist).toBe(false);
    expect(DEFAULT_PROGRESS.answerHelper).toBe('auto');
    expect(DEFAULT_PROGRESS.reduceMotion).toBe(false);
    expect(GRAPHICS_PREFERENCES).toEqual(['auto', 'battery', 'balanced', 'beautiful', 'ultra']);
  });

  it('loads a save from before these settings existed (defaults merged in, the rest kept)', async () => {
    const old: Record<string, unknown> = { version: 1, runner: 'tharu', runnerChosen: true, companion: 'ali', coins: 40, stars: { 1: 3, 2: 2 }, bestScore: {}, unlocked: 3 };
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(old), setItem: () => undefined });
    try {
      const p = await loadProgress();
      expect(p.graphics).toBe('auto');
      expect(p.reduceMotion).toBe(false);
      expect(p.colorAssist).toBe(false);
      expect(p.answerHelper).toBe('auto');
      expect(p.runner).toBe('tharu');
      expect(p.companion).toBe('ali');
      expect(p.coins).toBe(40);
      expect(p.stars[2]).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps chosen values and repairs unknown ones', () => {
    const kept = normaliseProgress({ ...DEFAULT_PROGRESS, graphics: 'beautiful', reduceMotion: true, colorAssist: true, answerHelper: 'off' });
    expect([kept.graphics, kept.reduceMotion, kept.colorAssist, kept.answerHelper]).toEqual(['beautiful', true, true, 'off']);
    const fixed = normaliseProgress({ ...DEFAULT_PROGRESS, graphics: 'max' as never, reduceMotion: 'yes' as never, colorAssist: 1 as never, answerHelper: 'sometimes' as never });
    expect([fixed.graphics, fixed.reduceMotion, fixed.colorAssist, fixed.answerHelper]).toEqual(['auto', false, false, 'auto']);
  });

  it('a finished run keeps the settings', () => {
    const p = recordRun({ ...DEFAULT_PROGRESS, graphics: 'ultra', answerHelper: 'on' }, 1, { success: true, stars: 2, score: 900, coins: 10 }, 50);
    expect(p.graphics).toBe('ultra');
    expect(p.answerHelper).toBe('on');
  });
});

describe('answer helper (§13.4)', () => {
  it('auto: levels 1-20 or Explorer pace; on and off are absolute', () => {
    expect(answerHelperOn('auto', 1, false)).toBe(true);
    expect(answerHelperOn('auto', 20, false)).toBe(true);
    expect(answerHelperOn('auto', 21, false)).toBe(false);
    expect(answerHelperOn('auto', 35, true)).toBe(true);
    expect(answerHelperOn('on', 50, false)).toBe(true);
    expect(answerHelperOn('off', 1, true)).toBe(false);
  });
});

describe('menu pixel ratio (G3)', () => {
  const css = 390 * 844;
  it('is 2 on Medium, High and Ultra', () => {
    for (const tier of ['medium', 'high', 'ultra']) expect(menuPixelRatio(tier, 1.3, css)).toBe(2);
  });
  it('follows the pixel budget on Low and Lite, between 1 and 2', () => {
    const low = menuPixelRatio('low', 0.42, css);
    expect(low).toBeCloseTo(Math.sqrt(0.42e6 / css), 5);
    expect(low).toBeLessThan(2);
    expect(menuPixelRatio('lite', 0.42, 320 * 480)).toBeLessThanOrEqual(2);
    expect(menuPixelRatio('low', 0.01, css)).toBe(1);
  });
  it('falls back to 2 without a host', () => {
    expect(menuPixelRatio(null, null, css)).toBe(2);
  });
});

describe('question card', () => {
  it('keeps its bottom edge above 30 % of the viewport', () => {
    expect(CARD_MAX_BOTTOM).toBe(0.3);
  });
});
