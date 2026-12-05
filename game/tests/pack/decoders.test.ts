import { describe, expect, it } from 'vitest';
import {
  decodeMask,
  decodePNG,
  decodeProbes,
  decodeScatter,
  encodeScatter,
  isPackId,
  isZoneId,
  MASK_GRID,
  packUrl,
  PROBE_GRID,
  readScatter,
  sampleMask,
  sampleProbes,
  SCATTER,
  scatterSunVis,
  zoneId,
} from '../../src/game/world/pack';
import { encodePNG } from './helpers';

describe('zoneId', () => {
  it('maps every game zone to its pack folder', () => {
    expect(zoneId('Jungle')).toBe('jungle');
    expect(zoneId('Beach')).toBe('beach');
    expect(zoneId('City')).toBe('city');
    expect(zoneId('Tea Hills')).toBe('tea-hills');
    expect(zoneId('Space')).toBe('space');
  });
  it('rejects unknown zones', () => {
    expect(() => zoneId('Moon' as never)).toThrow(/Unknown zone/);
  });
  it('recognises pack ids and builds folder URLs', () => {
    expect(isZoneId('tea-hills')).toBe(true);
    expect(isZoneId('testbed')).toBe(false);
    expect(isPackId('testbed')).toBe(true);
    expect(isPackId('Jungle')).toBe(false);
    expect(packUrl('jungle')).toBe('./worlds/jungle/');
  });
});

describe('scatter records', () => {
  const recs = [
    [3, 1, 6.5, 0.1, -12.25, 1.5, 1.2, 0.3, 0.7, 0.8, 0.9, 0.4],
    [0, 2, -20, 0.5, -40, 3.1, 2.0, 0.1, 0.2, 0.25, 0.5, 0.6],
  ];
  const bytes = encodeScatter(recs.flat());

  it('round-trips 12 little-endian floats per instance', () => {
    expect(bytes.byteLength).toBe(2 * SCATTER.STRIDE * 4);
    const s = decodeScatter(bytes);
    expect(s.count).toBe(2);
    expect(s.stride).toBe(12);
    const r = readScatter(s, 0);
    expect(r.species).toBe(3);
    expect(r.lodClass).toBe(1);
    expect(r.x).toBeCloseTo(6.5);
    expect(r.z).toBeCloseTo(-12.25);
    expect(r.yaw).toBeCloseTo(1.5);
    expect(r.scale).toBeCloseTo(1.2);
    expect(r.skyVis).toBeCloseTo(0.9);
    expect(readScatter(s, 1).lodClass).toBe(2);
  });

  it('reads the sun visibility of either sky (finale lives in the reserved slot)', () => {
    const s = decodeScatter(bytes);
    expect(scatterSunVis(s, 0, 'main')).toBeCloseTo(0.8);
    expect(scatterSunVis(s, 0, 'finale')).toBeCloseTo(0.4);
    expect(scatterSunVis(s, 1, 'finale')).toBeCloseTo(0.6);
  });

  it('decodes from an unaligned view and an ArrayBuffer', () => {
    const padded = new Uint8Array(bytes.byteLength + 1);
    padded.set(bytes, 1);
    const view = padded.subarray(1);
    expect(readScatter(decodeScatter(view), 1).x).toBeCloseTo(-20);
    expect(decodeScatter(bytes.buffer.slice(0)).count).toBe(2);
  });

  it('rejects truncated files and bad lengths', () => {
    expect(() => decodeScatter(bytes.subarray(0, 40))).toThrow(/multiple/);
    expect(() => encodeScatter([1, 2, 3])).toThrow();
    expect(decodeScatter(new Uint8Array(0)).count).toBe(0);
  });

  it('readScatter reuses the output object (allocation-free loop)', () => {
    const s = decodeScatter(bytes);
    const out = {};
    const a = readScatter(s, 0, out);
    const b = readScatter(s, 1, out);
    expect(a).toBe(b);
    expect(b.species).toBe(0);
  });
});

describe('PNG decoder', () => {
  it('decodes RGBA with every filter type exactly', () => {
    const w = 7, h = 6;
    const px = new Uint8Array(w * h * 4).map((_, i) => (i * 37 + (i >> 3) * 11) & 255);
    const img = decodePNG(encodePNG(w, h, 4, px));
    expect(img.width).toBe(w);
    expect(img.height).toBe(h);
    expect(Array.from(img.data)).toEqual(Array.from(px));
  });
  it('expands RGB, grey and grey+alpha to RGBA', () => {
    const rgb = decodePNG(encodePNG(2, 1, 3, new Uint8Array([10, 20, 30, 40, 50, 60])));
    expect(Array.from(rgb.data)).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
    const grey = decodePNG(encodePNG(2, 1, 1, new Uint8Array([7, 200])));
    expect(Array.from(grey.data)).toEqual([7, 7, 7, 255, 200, 200, 200, 255]);
    const ga = decodePNG(encodePNG(1, 1, 2, new Uint8Array([90, 128])));
    expect(Array.from(ga.data)).toEqual([90, 90, 90, 128]);
  });
  it('rejects non-PNG data', () => {
    expect(() => decodePNG(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow(/not a PNG/);
  });
});

describe('probe strips', () => {
  const { width: w, height: h } = PROBE_GRID;
  // R = column * 30, G = row, B = 0, A = 255: lets bilinear results be checked analytically
  const px = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) px.set([c * 30, r, 0, 255], (r * w + c) * 4);
  const png = encodePNG(w, h, 4, px);

  it('decodes a 9 x 96 strip to floats in 0..1', () => {
    expect(w).toBe(9);
    expect(h).toBe(96);
    const strip = decodeProbes(png);
    expect(strip.length).toBe(9 * 96 * 4);
    expect(strip[(5 * w + 2) * 4]).toBeCloseTo(60 / 255);
    expect(strip[(5 * w + 2) * 4 + 1]).toBeCloseTo(5 / 255);
    expect(strip[3]).toBe(1);
  });

  it('samples bilinearly in chunk x and distance d', () => {
    const strip = decodeProbes(png);
    const out = new Float32Array(4);
    // x = -8 + 2c, d = 0.25 + 0.5r
    sampleProbes(strip, -8, 0.25, out);
    expect(out[0]).toBeCloseTo(0);
    expect(out[1]).toBeCloseTo(0);
    sampleProbes(strip, -3, 10.5, out); // c = 2.5, r = 20.5
    expect(out[0] * 255).toBeCloseTo(75, 3);
    expect(out[1] * 255).toBeCloseTo(20.5, 3);
    sampleProbes(strip, 100, 1000, out); // clamped to the last texel
    expect(out[0] * 255).toBeCloseTo(240, 3);
    expect(out[1] * 255).toBeCloseTo(95, 3);
  });

  it('rejects a strip of the wrong size', () => {
    expect(() => decodeProbes(encodePNG(8, 96, 4, new Uint8Array(8 * 96 * 4)))).toThrow(/9x96/);
  });
});

describe('chunk masks', () => {
  const { width: w, height: h } = MASK_GRID;
  const px = new Uint8Array(w * h * 4);
  // grass = 255 for x < 0 (columns 0..31); flowers = 128 in the first 10 rows; debris = column index
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) px.set([c < 32 ? 255 : 0, r < 10 ? 128 : 0, c, 255], (r * w + c) * 4);

  it('decodes 64 x 128 and samples by x and d', () => {
    expect(w).toBe(64);
    expect(h).toBe(128);
    const m = decodeMask(encodePNG(w, h, 4, px));
    expect(sampleMask(m, -10, 20, 'grass')).toBe(1);
    expect(sampleMask(m, 10, 20, 'grass')).toBe(0);
    expect(sampleMask(m, 0, 1, 'flowers')).toBeCloseTo(128 / 255);
    expect(sampleMask(m, 0, 40, 'flowers')).toBe(0);
    // x = 0.4 -> column floor((0.4 + 24) / 0.75) = 32
    expect(sampleMask(m, 0.4, 5, 'debris') * 255).toBeCloseTo(32);
  });
  it('is zero outside the grid', () => {
    const m = decodeMask(encodePNG(w, h, 4, px));
    expect(sampleMask(m, -30, 5, 'grass')).toBe(0);
    expect(sampleMask(m, 5, -1, 'debris')).toBe(0);
    expect(sampleMask(m, 5, 48, 'debris')).toBe(0);
  });
  it('rejects a mask of the wrong size', () => {
    expect(() => decodeMask(encodePNG(32, 128, 4, new Uint8Array(32 * 128 * 4)))).toThrow(/64x128/);
  });
});
