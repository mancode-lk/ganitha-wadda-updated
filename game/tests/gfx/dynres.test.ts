import { describe, expect, it } from 'vitest';
import {
  Dynres,
  LADDER,
  LADDER_DEFAULT,
  LADDER_EFFECTS,
  ladderStages,
  ladderStateFor,
  type DynresOptions,
  type LadderState,
} from '../../src/game/gfx/Dynres';
import { DRS_STEPS } from '../../src/game/gfx/Quality';

const V60 = 1000 / 60;

function make(o: Partial<DynresOptions> = {}): Dynres {
  return new Dynres({ fps: 60, drsSteps: DRS_STEPS, startStep: 0, composer: false, medium: true, ...o });
}

/** Feeds frames for `ms` from `t`; returns the end time. */
function feed(d: Dynres, t: number, ms: number, intervalMs: number, jsMs = 2, gpuMs: number | null = null, expectedMs = V60): number {
  const end = t + ms;
  while (t < end) {
    t += intervalMs;
    d.sample({ now: t, intervalMs, jsMs, gpuMs, expectedMs });
  }
  return t;
}

describe('Dynres DRS (DESIGN §4.4)', () => {
  it('steps down after 1 s GPU-bound (p90 > 18 ms, JS < 8 ms) and back up after 4 s under 13 ms', () => {
    const d = make();
    let t = feed(d, 0, 600, 20); // not yet: under a second
    expect(d.drsStep).toBe(0);
    t = feed(d, t, 800, 20); // the first evaluation with 8 samples is at 280 ms, so the step lands at 1.32 s
    expect(d.drsStep).toBe(1);
    expect(d.drsScale).toBe(0.92);
    // The smaller backing store is fast at once (GPU 8 ms < 13): back up only after 4 s.
    t = feed(d, t, 3000, V60, 2, 8);
    expect(d.drsStep).toBe(1);
    t = feed(d, t, 2000, V60, 2, 8);
    expect(d.drsStep).toBe(0); // never above step 1 of the tier
    feed(d, t, 6000, V60, 2, 4);
    expect(d.drsStep).toBe(0);
  });

  it('does not lower quality for JS-heavy frames (that is the CPU-bound path)', () => {
    const d = make();
    feed(d, 0, 2500, 20, 8.5);
    expect(d.drsStep).toBe(0);
  });

  it('waits for a safe window before reallocating', () => {
    const d = make();
    d.setSafeWindow(false, 0);
    const t = feed(d, 0, 2500, 20);
    expect(d.drsStep).toBe(0);
    d.setSafeWindow(true, t);
    expect(d.drsStep).toBe(1);
  });

  it('throttle guard: a steady OS cap with low JS and GPU time changes nothing', () => {
    const d = make({ throttleHint: true });
    feed(d, 0, 4000, 2 * V60, 2, 3);
    expect(d.drsStep).toBe(0);
    expect(d.applied.length).toBe(0);
  });

  it('Medium-Lite starts at step 2; reset() returns to the start step', () => {
    const d = make({ startStep: 1 });
    expect(d.drsStep).toBe(1);
    d.setDrsStep(3);
    d.reset();
    expect(d.drsStep).toBe(1);
  });
});

describe('Dynres feature ladder', () => {
  it('starts only after 10 s at the lowest DRS step and moves one stage per 10 s', () => {
    const d = make();
    d.setDrsStep(DRS_STEPS.length - 1);
    let t = feed(d, 0, 9000, 20);
    expect(d.applied).toEqual([]);
    t = feed(d, t, 2500, 20);
    expect(d.applied).toEqual(['1a']);
    t = feed(d, t, 5000, 20);
    expect(d.applied).toEqual(['1a']);
    t = feed(d, t, 6000, 20);
    expect(d.applied).toEqual(['1a', '1b']);
    expect(d.state.grassScale).toBe(0);
    expect(d.ladderStep).toBe(1);
  });

  it('CPU-bound (JS p90 > 9 ms) applies steps 2, 3 and 5 first; Medium also halves shadow updates', () => {
    const d = make();
    let t = feed(d, 0, 1500, 20, 12);
    expect(d.applied).toEqual(['2']);
    expect(d.state.shadowUpdateDivisor).toBe(2);
    t = feed(d, t, 10_500, 20, 12);
    expect(d.applied).toEqual(['2', '3']);
    feed(d, t, 10_500, 20, 12);
    expect(d.applied).toEqual(['2', '3', '5']);
    expect(d.state.particleScale).toBe(0.5);
  });

  it('comes back in reverse order after 30 s under 0.7 x budget', () => {
    const d = make();
    d.setLadderLevel(2, 0);
    expect(d.applied).toEqual(['1a', '1b']);
    let t = feed(d, 0, 29_000, V60, 2, 5);
    expect(d.applied).toEqual(['1a', '1b']);
    t = feed(d, t, 2000, V60, 2, 5);
    expect(d.applied).toEqual(['1a']);
    feed(d, t, 31_000, V60, 2, 5);
    expect(d.applied).toEqual([]);
  });

  it('thermal: SEVERE steps DRS down 1 and the ladder 1; CRITICAL paces at 30 fps', () => {
    const d = make();
    d.thermal(3, null, 0);
    expect(d.drsStep).toBe(1);
    expect(d.applied).toEqual(['1a']);
    d.thermal(4, 0.9, 1);
    expect(d.thermalPacing).toBe(true);
    d.thermal(1, 0.3, 2);
    expect(d.thermalPacing).toBe(false);
    const h = make();
    h.thermal(1, 0.9, 0); // headroom forecast >= 0.85 counts as SEVERE
    expect(h.drsStep).toBe(1);
  });

  it('the 8 steps as data; step 6 exists only on the Composer', () => {
    expect(LADDER.map((s) => s.step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ladderStages(false)).not.toContain('6');
    expect(ladderStages(true)).toContain('6');
    const all = ladderStateFor(ladderStages(true));
    expect(all).toMatchObject({
      grassScale: 0,
      vegetationScale: 0.75,
      lodRadiusScale: 0.8,
      shadowMapScale: 0.5,
      particleScale: 0.5,
      lifeScale: 0.5,
      ssao: false,
      godRays: false,
      bloomLevelsDelta: -2,
      pacingDoubled: true,
      demoteNextLevel: true,
    });
  });

  it('a full ladder walk changes only counts, sizes, pass enables and pacing (never a recompile)', () => {
    const d = make({ composer: true, medium: false });
    const seen = new Set<keyof LadderState>();
    let prev: LadderState = { ...LADDER_DEFAULT };
    const n = ladderStages(true).length;
    for (let k = 0; k <= n; k++) {
      d.setLadderLevel(k, k);
      for (const key of Object.keys(d.state) as Array<keyof LadderState>) if (d.state[key] !== prev[key]) seen.add(key);
      prev = { ...d.state };
    }
    for (let k = n; k >= 0; k--) d.setLadderLevel(k, 100 + k);
    expect(d.state).toEqual({ ...LADDER_DEFAULT, shadowUpdateDivisor: 1 });
    // Every field the walk touched is classified, and none of them is a define or shadow toggle.
    for (const key of seen) expect(['count', 'size', 'pass', 'pacing', 'level']).toContain(LADDER_EFFECTS[key]);
    expect(Object.keys(LADDER_EFFECTS).sort()).toEqual(Object.keys(LADDER_DEFAULT).sort());
    expect(d.demoteAtNextLevel).toBe(false);
  });
});
