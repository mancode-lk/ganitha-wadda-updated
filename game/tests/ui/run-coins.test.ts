import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PROGRESS, recordRun } from '../../src/data/progress';
import type { Translate } from '../../src/data/i18n';
import { createHudScratch } from '../../src/game/run/hud';
import { RunHud } from '../../src/ui/screens/RunHud';

const t: Translate = (key, fallback, values) => key === 'a11y_coins' ? `${values?.n} coins` : fallback ?? key;

function renderCoins(bankedCoins: number, earned: number, runRecorded: boolean) {
  const hud = { ...createHudScratch(), phase: runRecorded ? 'done' as const : 'running' as const, coins: earned };
  const html = renderToStaticMarkup(createElement(RunHud, {
    t, hud, feedback: null, levelNumber: 1, runnerName: 'Navi', bankedCoins, runRecorded,
    showTutorial: false, helperOn: false, paused: false, surfaceRef: null, onPause: () => undefined,
  }));
  return Number(/aria-label="(\d+) coins"/.exec(html)?.[1]);
}

describe('run HUD coin balance', () => {
  it.each([false, true])('keeps the same total when a completed run is recorded (success=%s)', success => {
    const before = { ...DEFAULT_PROGRESS, coins: 111 };
    const after = recordRun(before, 1, { success, stars: success ? 3 : 0, score: 285, coins: 18 }, 50);
    expect(renderCoins(before.coins, 18, false)).toBe(129);
    expect(after.coins).toBe(129);
    expect(renderCoins(after.coins, 18, true)).toBe(129);
    // Retrying a level counts only the new run's unbanked earnings.
    expect(renderCoins(after.coins, 3, false)).toBe(132);
  });

  it('does not invent a reward when the finished run earned no coins', () => {
    expect(renderCoins(111, 0, false)).toBe(111);
    expect(renderCoins(111, 0, true)).toBe(111);
  });
});
