import { describe, expect, it } from 'vitest';
import {
  DRS_STEPS,
  effectivePixelRatio,
  mipSkipFor,
  pipelineFor,
  presetFor,
  preferenceTier,
  QUALITY_PRESETS,
  TIERS,
} from '../../src/game/gfx/Quality';
import { FrameStats } from '../../src/game/gfx/FrameStats';

describe('Quality presets (DESIGN §3.1)', () => {
  it('Direct on Low, Medium-Lite and Medium; Composer on High and Ultra', () => {
    expect(TIERS.map(pipelineFor)).toEqual(['direct', 'direct', 'direct', 'composer', 'composer']);
    expect(presetFor('low').fps).toBe(30);
    expect(presetFor('medium').antialias.samples).toBe(4);
    expect(presetFor('ultra').ao).toBe('ssao');
    expect(presetFor('high').bloom.levels).toBe(5);
    expect(presetFor('ultra').bloom.levels).toBe(6);
    expect(presetFor('ultra').grade.grain).toBe(0.035);
  });

  it('Medium-Lite shares every program-relevant setting with Medium', () => {
    const m = QUALITY_PRESETS.medium;
    const l = QUALITY_PRESETS.lite;
    for (const key of ['pipeline', 'antialias', 'grade', 'bloom', 'shadow', 'fog', 'mie', 'runnerMaterials', 'detailNormals', 'iblSize'] as const) {
      expect(l[key]).toEqual(m[key]);
    }
    expect(l.drsStartStep).toBe(1);
    expect(l.vegetationDensity).toBe(0.55);
    expect(l.grass).toBeNull();
    expect(l.lod.treeLod0Radius).toBeCloseTo(m.lod.treeLod0Radius * 0.8, 6);
    expect(l.particleCap).toBe(1000);
  });

  it('shadows per tier (§5.3)', () => {
    expect(presetFor('low').shadow.kind).toBe('none');
    expect(presetFor('medium').shadow).toMatchObject({ kind: 'directional', mapSize: 1024, radius: 2.5, bias: -0.0005, normalBias: 0.02, layers: [1] });
    expect(presetFor('medium').shadow.frustum).toEqual({ width: 14, behind: 4, ahead: 22, height: 5 });
    expect(presetFor('high').shadow).toMatchObject({ kind: 'csm', cascades: 2, mapSize: 1024, far: 35, layers: [1, 2] });
    expect(presetFor('ultra').shadow).toMatchObject({ kind: 'csm', cascades: 2, mapSize: 2048, far: 60 });
  });

  it('DRS steps are {1, 0.85, 0.72, 0.61} of the area', () => {
    expect(DRS_STEPS.map((s) => Math.round(s * s * 100) / 100)).toEqual([1, 0.85, 0.72, 0.61]);
  });

  it('effective DPR = min(dpr, sqrt(budget / css pixels)) x step', () => {
    const base = { devicePixelRatio: 2, cssWidth: 390, cssHeight: 844, drsScale: 1 };
    expect(effectivePixelRatio({ ...base, pixelBudgetMP: 0.85 })).toBeCloseTo(1.607, 3);
    expect(effectivePixelRatio({ ...base, pixelBudgetMP: 2.0 })).toBe(2);
    expect(effectivePixelRatio({ ...base, pixelBudgetMP: 0.85, drsScale: 0.78 })).toBeCloseTo(1.607 * 0.78, 2);
  });

  it('mip skipping per class and tier (§8.5) with the device caps of §4.2', () => {
    const caps = { compressed: true, maxTextureSize: 4096 };
    expect(mipSkipFor(presetFor('low'), 'foliage', caps)).toBe(2);
    expect(mipSkipFor(presetFor('low'), 'terrain', caps)).toBe(1);
    expect(mipSkipFor(presetFor('medium'), 'skyband', caps)).toBe(1);
    expect(mipSkipFor(presetFor('medium'), 'terrain', caps)).toBe(0);
    expect(mipSkipFor(presetFor('lite'), 'foliage', caps)).toBe(1);
    expect(mipSkipFor(presetFor('ultra'), 'skyband', caps)).toBe(0);
    expect(mipSkipFor(presetFor('high'), 'prop', caps)).toBe(mipSkipFor(presetFor('high'), 'trim', caps));
    // No compressed transcode target: Low skip levels on every tier.
    expect(mipSkipFor(presetFor('ultra'), 'terrain', { compressed: false, maxTextureSize: 4096 })).toBe(1);
    // MAX_TEXTURE_SIZE below 4096: the sky band skips one more level.
    expect(mipSkipFor(presetFor('ultra'), 'skyband', { compressed: true, maxTextureSize: 2048 })).toBe(1);
  });

  it('Settings -> Graphics maps to tiers', () => {
    expect(preferenceTier('auto')).toBeNull();
    expect(preferenceTier('battery')).toBe('low');
    expect(preferenceTier('balanced')).toBe('medium');
    expect(preferenceTier('beautiful')).toBe('high');
    expect(preferenceTier('ultra')).toBe('ultra');
  });
});

describe('FrameStats', () => {
  it('reports fps and percentiles of the recorded frames', () => {
    const s = new FrameStats(100);
    for (let i = 0; i < 95; i++) s.record(16.67, 2, 5);
    for (let i = 0; i < 5; i++) s.record(33.3, 9, null);
    const r = s.summary();
    expect(r.frames).toBe(100);
    expect(r.p50).toBeCloseTo(16.67, 2);
    expect(r.p95).toBeCloseTo(33.3, 1);
    expect(r.gpuP50).toBe(5);
    expect(r.fps).toBeGreaterThan(55);
  });
});
