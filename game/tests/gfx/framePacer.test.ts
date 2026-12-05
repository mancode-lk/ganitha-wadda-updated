import { describe, expect, it } from 'vitest';
import { divisorFor, FramePacer } from '../../src/game/gfx/FramePacer';

/** Feeds `seconds` of rAF ticks at `hz`; returns the render timestamps. */
function run(p: FramePacer, hz: number, seconds = 1): number[] {
  const v = 1000 / hz;
  const out: number[] = [];
  const n = Math.round(hz * seconds);
  for (let i = 1; i <= n; i++) {
    const t = 1000 + i * v;
    if (p.onFrame(t)) out.push(t);
  }
  return out;
}

function intervals(ts: number[]): number[] {
  return ts.slice(1).map((t, i) => t - ts[i]);
}

describe('FramePacer (DESIGN §2.4.2)', () => {
  it('N is the smallest integer with N x interval >= 16.0 ms', () => {
    expect(divisorFor(1000 / 60, 60)).toBe(1);
    expect(divisorFor(1000 / 90, 60)).toBe(2); // 45 fps, even
    expect(divisorFor(1000 / 120, 60)).toBe(2); // 60 fps
    expect(divisorFor(1000 / 144, 60)).toBe(3); // 48 fps
    expect(divisorFor(1000 / 60, 30)).toBe(2); // Low and Battery saver
    expect(divisorFor(1000 / 120, 30)).toBe(4);
  });

  it.each([
    [60, 60, 1000 / 60],
    [90, 45, 2000 / 90],
    [120, 60, 2000 / 120],
  ])('%i Hz renders %i frames a second with even pacing', (hz, fps, gap) => {
    const p = new FramePacer(60);
    p.setVsyncInterval(1000 / hz);
    const ts = run(p, hz, 2);
    expect(ts.length).toBe(fps * 2);
    for (const d of intervals(ts)) expect(d).toBeCloseTo(gap, 3);
  });

  it('30 fps targets, idle menus and the doubled ladder step', () => {
    const low = new FramePacer(30);
    low.setVsyncInterval(1000 / 60);
    expect(run(low, 60).length).toBe(30);
    const idle = new FramePacer(60);
    idle.setVsyncInterval(1000 / 60);
    idle.setIdle(true);
    expect(run(idle, 60).length).toBe(30);
    const doubled = new FramePacer(60);
    doubled.setVsyncInterval(1000 / 120);
    doubled.setDoubled(true);
    expect(doubled.divisor).toBe(4);
    expect(run(doubled, 120).length).toBe(30);
  });

  it('measures the vsync interval as the median of 30 rAF deltas', () => {
    const p = new FramePacer(60, 30);
    expect(p.measuring).toBe(true);
    let t = 0;
    for (let i = 0; i < 31; i++) {
      t += i === 10 ? 50 : 1000 / 120; // one hiccup does not move the median
      p.onFrame(t);
    }
    expect(p.measuring).toBe(false);
    expect(p.vsyncMs).toBeCloseTo(1000 / 120, 3);
    expect(p.divisor).toBe(2);
  });
});
