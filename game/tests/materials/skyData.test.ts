// sky.json parsing with the G4 defaults, against every shipped sky slot.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { effectiveMie, parseSkyJson, skyFolderUrl, skySlotForLevel, sunDiscCentre, WORLD_BLOOM, WORLD_SKIES } from '../../src/game/materials/skyData';
import { ZONE_IDS } from '../../src/game/world/pack/types';

const WORLDS = path.resolve(__dirname, '../../public/worlds');

const finite = (v: number[]): boolean => v.every((x) => Number.isFinite(x));

describe('parseSkyJson', () => {
  it('defaults the G4 nulls', () => {
    const d = parseSkyJson({
      sun: { dir: [0, 2, 0], color: [1, 1, 1], intensity: 1, disc: { visible: true, radianceMean: [100, 100, 100] }, glow: { power: 256, intensity: 2, fitRelErr: null } },
      exposure: { ev: 0.5 },
      fog: { horizonColor: [null, null, null], baseY: null, density: 0.002 },
      irradiance: { horizonMean: [0.3, 0.32, 0.34] },
      calibration: { referenceScale: null, referenceOffsetEV: null },
      validation: { curveFit: null },
    });
    expect(d.fog.baseY).toBe(0);
    expect(d.fog.horizonColor).toEqual([0.3, 0.32, 0.34]);
    expect(d.sun.dir).toEqual([0, 1, 0]);
    expect(d.exposure.multiplier).toBeCloseTo(Math.SQRT2, 5);
    expect(d.encoding.exposure).toBeCloseTo(Math.SQRT2, 5);
    expect(d.band.skipLevels).toEqual({ low: 1, medium: 0, high: 0, ultra: 0 });
    expect(d.sun.disc.radiusDeg).toBe(0.27);
    expect(sunDiscCentre(d)[0]).toBeCloseTo(100 / 0.8, 5);
  });

  it('a sky without a visible sun has no disc and no Mie lobe', () => {
    const d = parseSkyJson({ sun: { intensity: 0.002, disc: { visible: false, radianceMean: [5, 5, 5] }, glow: { intensity: 0 } }, fog: { mieStrength: 0.5 } });
    expect(d.sun.disc.radianceMean).toEqual([0, 0, 0]);
    expect(effectiveMie(d)).toBeLessThan(0.01);
  });

  it('every shipped sky slot parses to finite values', () => {
    let n = 0;
    for (const zone of ZONE_IDS) {
      for (const slot of WORLD_SKIES[zone]) {
        const file = path.join(WORLDS, zone, 'sky', slot, 'sky.json');
        if (!fs.existsSync(file)) continue;
        const d = parseSkyJson(JSON.parse(fs.readFileSync(file, 'utf8')), file);
        n++;
        expect(finite([...d.sun.dir, ...d.sun.color, d.sun.intensity]), file).toBe(true);
        expect(finite([d.fog.density, d.fog.falloff, d.fog.baseY, d.fog.start, ...d.fog.horizonColor]), file).toBe(true);
        expect(finite([d.exposure.multiplier, d.environment.intensity, d.encoding.exposure]), file).toBe(true);
        expect(d.sh9.length).toBe(9);
        expect(d.band.width).toBeGreaterThan(0);
        expect(Math.hypot(...d.sun.dir)).toBeCloseTo(1, 4);
        expect(d.gradeId.length).toBeGreaterThan(0);
        expect(fs.existsSync(path.resolve(__dirname, '../../public/common/luts', `${d.gradeId}.png`)), `${file} grade ${d.gradeId}`).toBe(true);
      }
    }
    expect(n).toBe(9);
  });
});

describe('sky slots', () => {
  it('levels 1-7 of a world use main, 8-10 the finale', () => {
    expect([1, 7, 8, 10, 11, 17, 18, 20, 41, 50].map(skySlotForLevel)).toEqual(['main', 'main', 'finale', 'finale', 'main', 'main', 'finale', 'finale', 'main', 'finale']);
  });

  it('Space has no finale: its folder falls back to main', () => {
    expect(skyFolderUrl('space', 'finale')).toBe('./worlds/space/sky/main/');
    expect(skyFolderUrl('jungle', 'finale')).toBe('./worlds/jungle/sky/finale/');
  });

  it('bloom strengths follow §10', () => {
    expect(WORLD_BLOOM.jungle.main).toBe(0.6);
    expect(WORLD_BLOOM.beach.main).toBe(0.8);
    expect(WORLD_BLOOM.city.finale).toBe(1.0);
    expect(WORLD_BLOOM['tea-hills'].main).toBe(0.7);
    expect(WORLD_BLOOM.space.main).toBe(1.2);
  });
});
