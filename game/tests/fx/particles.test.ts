// WP10: ring-buffer spawn maths, the live-particle caps per tier (§3.6) under the Dynres ladder, and a
// simulated 3-minute run of every event effect that must never exceed the cap.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { presetFor, type TierId } from '../../src/game/gfx/Quality';
import { configureMaterialSession, factoryInfo } from '../../src/game/materials/MaterialFactory';
import { EFFECTS, effectPeak } from '../../src/game/fx/defs';
import { FOOTSTEP_LIVE_MAX, Footsteps } from '../../src/game/fx/Footsteps';
import { Particles, countLive, particleCapFor, ringRanges, blankRecord } from '../../src/game/fx/Particles';
import { FX_STRIDE } from '../../src/game/fx/shader';
import { CURVE_MARKER, FOG_MARKER, GRADE_MARKER } from '../../src/game/materials/chunks';

describe('ring buffer', () => {
  it('splits a write that wraps into two ranges', () => {
    expect(ringRanges(0, 10, 100)).toEqual([[0, 10]]);
    expect(ringRanges(95, 10, 100)).toEqual([
      [95, 5],
      [0, 5],
    ]);
    expect(ringRanges(50, 500, 100)).toEqual([
      [50, 50],
      [0, 50],
    ]);
    expect(ringRanges(3, 0, 100)).toEqual([]);
  });

  it('counts live particles by death time', () => {
    const d = new Float32Array([1, 2, 3, 4, -1]);
    expect(countLive(d, 2.5)).toBe(2);
    expect(countLive(d, 0)).toBe(4);
    expect(countLive(d, 2.5, 2)).toBe(0);
  });

  it('writes 32-float records and wraps over the oldest slot', () => {
    const scene = new THREE.Scene();
    const p = new Particles(scene, { cap: 64, capacity: 64 });
    const r = blankRecord();
    r.life = 10;
    for (let i = 0; i < 70; i++) {
      r.x = i;
      p.alpha.write(r, 0);
    }
    const data = (p.alpha.mesh.geometry.getAttribute('aP') as THREE.InterleavedBufferAttribute).data.array as Float32Array;
    expect(data.length).toBe(64 * FX_STRIDE);
    // slots 0..5 were overwritten by records 64..69
    expect(data[0]).toBe(64);
    expect(data[5 * FX_STRIDE]).toBe(69);
    expect(data[6 * FX_STRIDE]).toBe(6);
    p.dispose();
  });
});

describe('caps per tier (§3.6)', () => {
  const expected: Record<TierId, number> = { low: 300, lite: 1000, medium: 1500, high: 3000, ultra: 5000 };
  for (const [tier, cap] of Object.entries(expected) as Array<[TierId, number]>) {
    it(`${tier}: ${cap}, halved by ladder step 5`, () => {
      const preset = presetFor(tier);
      expect(preset.particleCap).toBe(cap);
      expect(particleCapFor(preset.particleCap, 1)).toBe(cap);
      expect(particleCapFor(preset.particleCap, 0.5)).toBe(cap / 2);
    });
  }

  it('the two blend modes share one program per session', () => {
    configureMaterialSession(presetFor('medium'));
    const p = new Particles(new THREE.Scene(), { cap: 100 });
    const [a, b] = p.materials;
    expect(factoryInfo(a)?.key).toBe(factoryInfo(b)?.key);
    // world-space family: bent by the curve, fogged, graded on Direct
    expect(a.vertexShader).toContain(CURVE_MARKER);
    expect(a.vertexShader + a.fragmentShader).toContain(FOG_MARKER);
    expect(a.fragmentShader).toContain(GRADE_MARKER);
    p.dispose();
  });
});

describe('a 3-minute run never exceeds the cap', () => {
  for (const tier of ['low', 'lite', 'medium', 'high', 'ultra'] as TierId[]) {
    for (const scale of [1, 0.5]) {
      it(`${tier} at particleScale ${scale}`, () => {
        configureMaterialSession(presetFor(tier));
        const cap = presetFor(tier).particleCap;
        const p = new Particles(new THREE.Scene(), { cap });
        p.setLadderScale(scale);
        p.reserveLife(Math.floor(cap * 0.3));
        const steps = new Footsteps(p, 'jungle', EFFECTS);
        const limit = particleCapFor(cap, scale);
        const o = { x: 0, y: 0, z: 0 };
        let maxLive = 0;
        const dt = 1 / 60;
        for (let f = 0; f < 180 * 60; f++) {
          const t = f * dt;
          p.update(t, { x: 0, y: 0, z: -12 * t }, -12 * t - 20);
          // worst case: every event far more often than the game emits them
          if (f % 3 === 0) steps.step(0, -12 * t, f % 6 === 0 ? -1 : 1, 12);
          if (f % 20 === 0) for (const e of EFFECTS.coin.emitters) p.emit(e, o);
          if (f % 90 === 0) for (const e of EFFECTS.correct.emitters) p.emit(e, o);
          if (f % 120 === 45) for (const e of EFFECTS.wrong.emitters) p.emit(e, o);
          if (f % 150 === 10) for (const e of EFFECTS.bump.emitters) p.emit(e, o);
          if (f % 60 === 30) for (const e of [...EFFECTS.jump.emitters, ...EFFECTS.land.emitters]) p.emit(e, o);
          if (f % 30 === 0) for (const e of EFFECTS.waterfallMist.emitters) p.emit(e, o);
          const s = p.stats();
          maxLive = Math.max(maxLive, s.live);
          expect(s.live).toBeLessThanOrEqual(limit);
          expect(steps.live).toBeLessThanOrEqual(FOOTSTEP_LIVE_MAX);
        }
        expect(maxLive).toBeGreaterThan(0);
        p.dispose();
      });
    }
  }
});

describe('effect data', () => {
  it('every effect stays inside its declared budget and the atlas', () => {
    for (const [id, def] of Object.entries(EFFECTS)) {
      expect(def.id).toBe(id);
      expect(effectPeak(def), id).toBeLessThanOrEqual(def.budget);
      for (const e of def.emitters) {
        expect(e.cells[0], `${id}.${e.name}`).toBeGreaterThanOrEqual(0);
        expect(e.cells[1], `${id}.${e.name}`).toBeLessThan(64);
        expect(e.cells[1]).toBeGreaterThanOrEqual(e.cells[0]);
        expect(e.lifeS[0]).toBeGreaterThan(0);
        expect(e.lifeS[1]).toBeLessThanOrEqual(def.durationS + 1e-6);
      }
    }
  });

  it('reserved colours keep their meaning (R3)', () => {
    const uses = (hex: string): string[] =>
      Object.values(EFFECTS).flatMap((d) => d.emitters.filter((e) => e.colors.includes(hex) || e.colorEnd === hex).map((e) => `${d.id}.${e.name}`));
    // coral = wrong only; gate cyan = the gate's own beams and dissolve only
    expect(uses('#FF6B5A').every((n) => n.startsWith('wrong.'))).toBe(true);
    expect(uses('#5AD7FF').every((n) => n.startsWith('gateOn.') || n.startsWith('gateOff.'))).toBe(true);
    // mint = correct, or the hint pointing at the correct gate
    expect(uses('#3EE6A0').every((n) => n.startsWith('correct.') || n === 'wrong.hint')).toBe(true);
    // Space energy prints are violet, never cyan
    expect(EFFECTS.footEnergy.emitters.every((e) => !e.colors.includes('#5AD7FF'))).toBe(true);
  });
});
