// WP10: flash envelopes stay at or under 3 Hz (R4), and the +0.1 EV / desaturation pulses have the
// shapes §15 asks for.
import { describe, expect, it } from 'vitest';
import { FlashEnvelope, FlashGate, maxFlashesPerSecond, minFlashInterval } from '../../src/game/fx/flash';

describe('3 Hz rule', () => {
  it('a gate refuses flashes closer than 1/3 s', () => {
    const g = new FlashGate(3);
    let allowed = 0;
    for (let t = 0; t < 10; t += 0.05) if (g.allow(t)) allowed++;
    // 10 s at most 3 per second -> 30 (+1 for the window edge)
    expect(allowed).toBeLessThanOrEqual(31);
    expect(minFlashInterval(3)).toBeCloseTo(1 / 3);
  });

  it('an envelope spammed at 20 Hz flashes at most 3 times in any second', () => {
    const ev = new FlashEnvelope({ attack: 0.03, hold: 0.07, release: 0.05 });
    const samples: Array<[number, number]> = [];
    for (let i = 0; i < 600; i++) {
      const t = i / 120;
      if (i % 6 === 0) ev.trigger(t, 0.1);
      samples.push([t, ev.value(t)]);
    }
    expect(maxFlashesPerSecond(samples)).toBeLessThanOrEqual(3);
  });

  it('coin ring flashes along a coin row (5 Hz pickups) stay <= 3 Hz', () => {
    const g = new FlashGate(3);
    const samples: Array<[number, number]> = [];
    let lit = -1;
    for (let i = 0; i < 1200; i++) {
      const t = i / 240;
      if (i % 48 === 0 && g.allow(t)) lit = t; // a coin every 0.2 s
      samples.push([t, t - lit < 0.12 ? 1 : 0]);
    }
    expect(maxFlashesPerSecond(samples)).toBeLessThanOrEqual(3);
  });
});

describe('pulse shapes', () => {
  it('correct answer: +0.1 EV for about 0.15 s', () => {
    const ev = new FlashEnvelope({ attack: 0.03, hold: 0.07, release: 0.05 });
    ev.trigger(1, 0.1);
    expect(ev.value(1.05)).toBeCloseTo(0.1);
    expect(ev.duration).toBeCloseTo(0.15);
    expect(ev.value(1.16)).toBe(0);
    expect(ev.value(0.99)).toBe(0);
  });

  it('wrong answer: a 0.8 s desaturation pulse', () => {
    const sat = new FlashEnvelope({ attack: 0.12, hold: 0.25, release: 0.43 });
    sat.trigger(0, 0.4);
    expect(sat.duration).toBeCloseTo(0.8);
    expect(sat.value(0.2)).toBeCloseTo(0.4);
    expect(sat.active(0.79)).toBe(true);
    expect(sat.active(0.81)).toBe(false);
  });

  it('a retrigger never jumps (starts from the current value)', () => {
    const ev = new FlashEnvelope({ attack: 0.1, hold: 0.1, release: 0.2 });
    ev.trigger(0, 1);
    const before = ev.value(0.35);
    ev.trigger(0.35, 1);
    expect(Math.abs(ev.value(0.3500001) - before)).toBeLessThan(0.01);
  });
});
