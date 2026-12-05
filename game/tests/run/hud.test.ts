import { describe, expect, it } from 'vitest';
import { HudEmitter, chipsVisibleFor, createHudScratch } from '../../src/game/run/hud';
import { SettingsStore, answerHelperOn } from '../../src/game/settings';

describe('answer chips (§13.4)', () => {
  it("'current' keeps the chips for the whole question; 'spec' hides them at <= 32 m", () => {
    expect(chipsVisibleFor(true, true, 'current', 2.4)).toBe(true);
    expect(chipsVisibleFor(true, true, 'current', 30)).toBe(true);
    expect(chipsVisibleFor(true, true, 'spec', 64)).toBe(true);
    expect(chipsVisibleFor(true, true, 'spec', 32.5)).toBe(true);
    expect(chipsVisibleFor(true, true, 'spec', 32)).toBe(false);
    expect(chipsVisibleFor(true, true, 'spec', 10)).toBe(false);
    expect(chipsVisibleFor(false, true, 'current', 20)).toBe(false); // no open question
    expect(chipsVisibleFor(true, false, 'current', 20)).toBe(false); // helper off
  });

  it('Answer helper Auto is on for levels 1-20 and Explorer pace; On and Off override', () => {
    expect(answerHelperOn('auto', 1, false)).toBe(true);
    expect(answerHelperOn('auto', 20, false)).toBe(true);
    expect(answerHelperOn('auto', 21, false)).toBe(false);
    expect(answerHelperOn('auto', 40, true)).toBe(true);
    expect(answerHelperOn('on', 45, false)).toBe(true);
    expect(answerHelperOn('off', 3, true)).toBe(false);
  });

  it('the settings store notifies subscribers only on change', () => {
    const s = new SettingsStore({ reduceMotion: false, colorAssist: false, answerHelper: 'auto' });
    let calls = 0;
    const off = s.subscribe(() => calls++);
    s.set({ reduceMotion: false });
    expect(calls).toBe(0);
    s.set({ reduceMotion: true });
    expect(calls).toBe(1);
    expect(s.get().reduceMotion).toBe(true);
    off();
    s.set({ colorAssist: true });
    expect(calls).toBe(1);
  });
});

describe('HUD emission (§2.4.4)', () => {
  it('emits nothing while nothing changes (no allocation per frame)', () => {
    const e = new HudEmitter(100);
    const h = createHudScratch();
    h.phase = 'running';
    const first = e.next(h, false, 0);
    expect(first).not.toBeNull();
    for (let t = 1; t < 1000; t += 16) expect(e.next(h, false, t)).toBeNull();
    expect(e.emits).toBe(1);
  });

  it('emits discrete changes at once and continuous ones at most every 100 ms', () => {
    const e = new HudEmitter(100);
    const h = createHudScratch();
    h.phase = 'running';
    e.next(h, false, 0);
    h.score = 15; // continuous
    expect(e.next(h, false, 50)).toBeNull();
    const at100 = e.next(h, false, 100);
    expect(at100?.score).toBe(15);
    h.lane = 2; // discrete
    expect(e.next(h, false, 110)?.lane).toBe(2);
    h.countdown = 0;
    h.go = true;
    expect(e.next(h, false, 111)?.go).toBe(true);
    // force always emits
    expect(e.next(h, true, 112)).not.toBeNull();
  });

  it('every emit is a fresh object (React state), the scratch is reused', () => {
    const e = new HudEmitter(0);
    const h = createHudScratch();
    const a = e.next(h, true, 0);
    h.hearts = 2.5;
    const b = e.next(h, false, 1);
    expect(a).not.toBe(b);
    expect(a).not.toBe(h);
    expect(b?.hearts).toBe(2.5);
    expect(a?.hearts).toBe(0);
  });

  it('options compare by reference (the array of a question is reused)', () => {
    const e = new HudEmitter(1000);
    const h = createHudScratch();
    const opts = ['1', '2', '3', '4'];
    h.options = opts;
    e.next(h, true, 0);
    h.options = opts;
    expect(e.next(h, false, 1)).toBeNull();
    h.options = ['5', '6', '7', '8'];
    expect(e.next(h, false, 2)).not.toBeNull();
  });
});
