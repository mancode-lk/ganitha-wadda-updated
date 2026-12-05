// WP10: ambient life paths never enter the camera-to-gate volume (R4), for every world, and the
// world.json 'life' block of the Jungle pack sets the counts.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GATE_VOLUME, LIFE_DEFAULTS, buildLifeInstances, inGateVolume, lifePosition, speciesFor } from '../../src/game/fx/lifePaths';
import { SPEED_LINES_CLEAR, speedLinePosition } from '../../src/game/fx/Effects';
import { EFFECTS } from '../../src/game/fx/defs';

describe('life paths (R4)', () => {
  for (const zone of Object.keys(LIFE_DEFAULTS)) {
    it(`${zone}: no instance is ever inside |x| <= 5.2 m, y <= 5.5 m`, () => {
      for (const seed of [1, 7, 4242]) {
        const list = buildLifeInstances(speciesFor(zone, null), seed);
        expect(list.length).toBeGreaterThan(0);
        for (const inst of list) {
          for (let t = 0; t < 240; t += 0.37) {
            const runnerZ = -12 * t;
            const p = lifePosition(inst, t, runnerZ);
            expect(inGateVolume(p), `${zone} ${inst.kind} at t=${t.toFixed(2)} (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`).toBe(false);
          }
        }
      }
    });
  }

  it('the wrapped window stays around the runner', () => {
    const list = buildLifeInstances(speciesFor('jungle', null), 3);
    for (const inst of list) {
      const runnerZ = -1234.5;
      const p = lifePosition(inst, 77.7, runnerZ);
      const ahead = runnerZ - p.z;
      expect(ahead).toBeGreaterThanOrEqual(-15 - 2);
      expect(ahead).toBeLessThan(150);
    }
  });

  it('uses the Jungle pack life block (WP07 world.json)', () => {
    const file = path.resolve('public/worlds/jungle/world.json');
    const pack = JSON.parse(fs.readFileSync(file, 'utf8')) as { life: Record<string, unknown> };
    const species = speciesFor('jungle', pack.life);
    const by = Object.fromEntries(species.map((s) => [s.name, s.count]));
    expect(by.parrots).toBe(24); // 2 flocks of 12
    expect(by.butterflies).toBe(12);
    expect(by.leaves).toBe(40);
    expect(by.dragonflies).toBe(8);
    expect(by.hornbills).toBe(2);
  });

  it('the gate volume constants match §9.2', () => {
    expect(GATE_VOLUME.halfX).toBe(5.2);
    expect(GATE_VOLUME.yMax).toBe(5.5);
  });
});

describe('speed lines (§15)', () => {
  it('stay outside the central 60 % of the screen, inner end included', () => {
    for (const aspect of [0.46, 0.75, 1.0, 1.78]) {
      for (let i = 0; i < 2000; i++) {
        const a = (i * 0.61803398875) % 1;
        const b = (i * 0.41421356) % 1;
        const [x, y] = speedLinePosition(a, b, aspect);
        expect(Math.abs(x) <= 1 && Math.abs(y) <= 1).toBe(true);
        // half the longest streak (from the effect data; x scaled by 1/aspect), along the outward axis
        const line = EFFECTS.speedLines.emitters[0];
        const half = (line.sizeM[1] * (line.stretch ?? 1)) / 2;
        const len = Math.hypot(x, y);
        const hx = (half / aspect) * Math.abs(x / len);
        const hy = half * Math.abs(y / len);
        const innerX = Math.abs(x) - hx;
        const innerY = Math.abs(y) - hy;
        expect(innerX >= SPEED_LINES_CLEAR - 1e-6 || innerY >= SPEED_LINES_CLEAR - 1e-6, `aspect ${aspect} (${x.toFixed(3)}, ${y.toFixed(3)})`).toBe(true);
      }
    }
  });
});
