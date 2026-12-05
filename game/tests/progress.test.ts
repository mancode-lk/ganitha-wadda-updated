import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROGRESS, loadProgress, normaliseProgress, recordRun, totalStars } from '../src/data/progress';
import { runSpeed, secondsPerQuestion, starsFor } from '../src/game/config';

describe('progress', () => {
  it('unlocks the next level and keeps the best stars', () => {
    let p = recordRun(DEFAULT_PROGRESS, 1, { success: true, stars: 2, score: 900, coins: 30 }, 50);
    expect(p.unlocked).toBe(2);
    expect(p.stars[1]).toBe(2);
    p = recordRun(p, 1, { success: true, stars: 1, score: 500, coins: 10 }, 50);
    expect(p.stars[1]).toBe(2);
    expect(p.bestScore[1]).toBe(900);
    expect(p.coins).toBe(40);
    expect(totalStars(p)).toBe(2);
  });

  it('does not unlock on a failed run but keeps the coins', () => {
    const p = recordRun(DEFAULT_PROGRESS, 1, { success: false, stars: 0, score: 200, coins: 12 }, 50);
    expect(p.unlocked).toBe(1);
    expect(p.coins).toBe(12);
  });

  it('takes Mithu along by default and keeps the companion through a run', () => {
    expect(DEFAULT_PROGRESS.companion).toBe('mithu');
    const p = recordRun({ ...DEFAULT_PROGRESS, companion: 'ali' }, 1, { success: true, stars: 3, score: 1000, coins: 5 }, 50);
    expect(p.companion).toBe('ali');
  });

  it('loads a save from before companions safely (it gets Mithu)', async () => {
    const old: Record<string, unknown> = { ...DEFAULT_PROGRESS, runner: 'kavi', runnerChosen: true, coins: 25 };
    delete old.companion;
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(old), setItem: () => undefined });
    try {
      const p = await loadProgress();
      expect(p.companion).toBe('mithu');
      expect(p.runner).toBe('kavi');
      expect(p.coins).toBe(25);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps "travel solo" and repairs a companion it does not know', () => {
    expect(normaliseProgress({ ...DEFAULT_PROGRESS, companion: null }).companion).toBeNull();
    expect(normaliseProgress({ ...DEFAULT_PROGRESS, companion: 'ali' }).companion).toBe('ali');
    expect(normaliseProgress({ ...DEFAULT_PROGRESS, companion: 'dragon' as never }).companion).toBe('mithu');
  });

  it('never unlocks past the last level', () => {
    const p = recordRun({ ...DEFAULT_PROGRESS, unlocked: 50 }, 50, { success: true, stars: 3, score: 1, coins: 0 }, 50);
    expect(p.unlocked).toBe(50);
  });

  it('sanitizes external saves without preserving unknown fields or invalid asset paths', () => {
    const p = normaliseProgress({ runner: '../../remote', language: 'xx', sound: 'false', unlocked: 900,
      coins: Infinity, stars: { 1: 9, 2: -3, 99: 3, bad: 3 }, bestScore: { 1: 12.9, 2: NaN }, token: 'must-not-persist' });
    expect(p.runner).toBe('navi'); expect(p.language).toBe('en'); expect(p.sound).toBe(true);
    expect(p.unlocked).toBe(50); expect(p.coins).toBe(0);
    expect(p.stars).toEqual({ 1: 3 }); expect(p.bestScore).toEqual({ 1: 12 });
    expect(p).not.toHaveProperty('token'); expect(normaliseProgress(null).unlocked).toBe(1);
  });

  it('gives stars by the number of wrong answers, as the original game did', () => {
    expect(starsFor(true, 0)).toBe(3);
    expect(starsFor(true, 1)).toBe(2);
    expect(starsFor(true, 2)).toBe(2);
    expect(starsFor(true, 3)).toBe(1);
    expect(starsFor(false, 0)).toBe(0);
  });

  it('gives the original thinking time per question', () => {
    expect(secondsPerQuestion(1, 0, 'runner')).toBeCloseTo(8.5);
    expect(secondsPerQuestion(10, 0, 'runner')).toBeCloseTo(8.095);
    expect(secondsPerQuestion(21, 15, 'runner')).toBe(15);
    expect(secondsPerQuestion(21, 15, 'explorer')).toBeCloseTo(19.5);
    expect(runSpeed(17.38, 'runner')).toBeCloseTo(17.38);
    expect(runSpeed(17.38, 'explorer')).toBeCloseTo(13.904);
  });
});
