import { describe, expect, it } from 'vitest';
import { classifyGpu } from '../../src/game/gfx/GpuTable';
import { BENCH_THRESHOLDS, benchScore, benchTier, BENCH_CONSTANTS } from '../../src/game/gfx/Benchmark';
import {
  cacheMatches,
  decideTier,
  memoryCapFromDeviceMemory,
  memoryCapFromPlugin,
  parseDevOverrides,
  webViewVersion,
  type GfxCacheEntry,
  type TierInputs,
} from '../../src/game/gfx/TierDetect';

function inputs(o: Partial<TierInputs> & { gpu?: string }): TierInputs {
  const { gpu, ...rest } = o;
  return {
    platform: 'android',
    gpu: classifyGpu(gpu ?? 'Adreno (TM) 618'),
    software: false,
    bench: null,
    benchCalibrated: true,
    halfFloat: true,
    plugin: null,
    deviceMemory: null,
    thermalStatus: null,
    powerSave: null,
    preference: 'auto',
    forced: null,
    demotions: 0,
    ...rest,
  };
}

describe('benchmark score -> tier (§4.3)', () => {
  it('maps the provisional thresholds', () => {
    expect(benchTier(0.3)).toBe('low');
    expect(benchTier(BENCH_THRESHOLDS.low)).toBe('lite');
    expect(benchTier(0.9)).toBe('lite');
    expect(benchTier(1.5)).toBe('medium');
    expect(benchTier(3)).toBe('high');
    expect(benchTier(4.5)).toBe('ultra');
  });

  it('normalises the reference device (Adreno 618 guess) to 1.0', () => {
    expect(benchScore(BENCH_CONSTANTS.refA, BENCH_CONSTANTS.refB)).toBeCloseTo(1, 6);
    expect(benchScore(BENCH_CONSTANTS.refA / 2, BENCH_CONSTANTS.refB / 2)).toBeCloseTo(2, 6);
  });

  it('clamps the benchmark to +-1 tier around the GPU table', () => {
    // Table Medium, benchmark Ultra -> High; table High, benchmark Low -> the Medium class (and,
    // with a score under 1.0, its Medium-Lite preset).
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 618', bench: { score: 9 } })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 660', bench: { score: 0.2 } })).tier).toBe('lite');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 740', bench: { score: 0.2 } })).tier).toBe('high');
    // Inside the window the benchmark wins; Medium with a score under 1.0 becomes Medium-Lite.
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 618', bench: { score: 3 } })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 610', bench: { score: 0.7 } })).tier).toBe('lite');
  });

  it('uses the table alone until the constants are calibrated', () => {
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 618', bench: { score: 9 }, benchCalibrated: false })).tier).toBe('medium');
  });

  it('uses the benchmark alone without a table entry, iOS defaults to High', () => {
    expect(decideTier(inputs({ gpu: 'ANGLE (NVIDIA, GeForce)', bench: { score: 3 } })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Apple GPU', platform: 'ios', bench: null })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Apple GPU', platform: 'ios', bench: { score: 5 } })).tier).toBe('ultra');
  });
});

describe('memory caps (§4.2)', () => {
  it('plugin RAM: <= 2.2 GB Low, <= 3.2 GB Medium-Lite, <= 4.5 GB High, more none', () => {
    expect(memoryCapFromPlugin(2048, false)).toBe('low');
    expect(memoryCapFromPlugin(3000, false)).toBe('lite');
    expect(memoryCapFromPlugin(4096, false)).toBe('high');
    expect(memoryCapFromPlugin(8192, false)).toBeNull();
    expect(memoryCapFromPlugin(8192, true)).toBe('low');
    expect(memoryCapFromPlugin(null, null)).toBeNull();
  });

  it('deviceMemory fallback uses only the boundaries 2 and 4 (never 3 or 6)', () => {
    expect(memoryCapFromDeviceMemory(0.5)).toBe('low');
    expect(memoryCapFromDeviceMemory(1)).toBe('low');
    expect(memoryCapFromDeviceMemory(2)).toBe('lite');
    expect(memoryCapFromDeviceMemory(4)).toBeNull();
    expect(memoryCapFromDeviceMemory(8)).toBeNull();
    // Chrome never reports 3 or 6; if it did, they fall in the 2 and 4 buckets (no rule keyed on them).
    expect(memoryCapFromDeviceMemory(3)).toBe(memoryCapFromDeviceMemory(2));
    expect(memoryCapFromDeviceMemory(6)).toBe(memoryCapFromDeviceMemory(4));
    expect(memoryCapFromDeviceMemory(undefined)).toBeNull();
  });

  it('caps the decided tier; the plugin wins over deviceMemory', () => {
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 740', plugin: { totalMemMB: 3000, isLowRamDevice: false } })).tier).toBe('lite');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 740', plugin: { totalMemMB: 4096, isLowRamDevice: false }, deviceMemory: 2 })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 740', deviceMemory: 2 })).tier).toBe('lite');
  });
});

describe('caps, thermal, battery saver, overrides', () => {
  it('without EXT_color_buffer_half_float the tier is capped at Medium (no Composer)', () => {
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 740', halfFloat: false })).tier).toBe('medium');
    expect(decideTier(inputs({ forced: 'ultra', halfFloat: false })).tier).toBe('medium');
  });

  it('thermal SEVERE at launch lowers one tier; battery saver picks Low', () => {
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 660', thermalStatus: 3 })).tier).toBe('medium');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 660', thermalStatus: 2 })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 660', powerSave: true })).tier).toBe('low');
  });

  it('Graphics setting and session demotions', () => {
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 618', preference: 'beautiful' })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 618', preference: 'battery' })).tier).toBe('low');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 740', demotions: 1 })).tier).toBe('high');
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 740', demotions: 2 })).tier).toBe('medium');
  });

  it('parses ?tier, ?ladder=off and ?bench=1 only in dev builds', () => {
    expect(parseDevOverrides('?tier=lite&ladder=off&bench=1', true)).toEqual({ tier: 'lite', ladderOff: true, bench: true });
    expect(parseDevOverrides('?tier=ultra', false)).toEqual({ tier: null, ladderOff: false, bench: false });
    expect(parseDevOverrides('?tier=huge', true).tier).toBeNull();
    expect(decideTier(inputs({ gpu: 'Adreno (TM) 506', forced: 'high' })).tier).toBe('high');
  });

  it('cache keys: appVersion, webView, gpu (and soc when known)', () => {
    const entry: GfxCacheEntry = {
      v: 1,
      appVersion: '3.0.0',
      webView: 'chrome-113.0.5672.136',
      gpu: 'Adreno (TM) 618',
      soc: 'SM7150',
      score: 1.1,
      timing: 'readback',
      tier: 'medium',
      totalMemMB: 5800,
      isLowRamDevice: false,
      savedAt: 0,
    };
    const keys = { appVersion: '3.0.0', webView: 'chrome-113.0.5672.136', gpu: 'Adreno (TM) 618' };
    expect(cacheMatches(entry, keys)).toBe(true);
    expect(cacheMatches(entry, { ...keys, webView: 'chrome-130.0.0.0' })).toBe(false);
    expect(cacheMatches(entry, { ...keys, appVersion: '3.0.1' })).toBe(false);
    expect(cacheMatches(entry, { ...keys, soc: 'SM8550' })).toBe(false);
    expect(webViewVersion('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/113.0.5672.136 Mobile Safari/537.36')).toBe(
      'chrome-113.0.5672.136',
    );
  });
});
