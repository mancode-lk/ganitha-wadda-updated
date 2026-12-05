import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHUNK_CAPS,
  CORRIDOR,
  emptyZoneModule,
  MASK_GRID,
  PROBE_GRID,
  resolvePackPath,
  skySlotForLevel,
  VALIDATE_LIMITS,
  validateWorldPack,
  type WorldPack,
} from '../../src/game/world/pack';
import { minimalPack } from './helpers';

const errorsOf = (p: unknown) => validateWorldPack(p).errors.join('\n');

describe('validateWorldPack', () => {
  it('accepts a minimal testbed pack', () => {
    const r = validateWorldPack(minimalPack());
    expect(r.errors).toEqual([]);
  });

  it('keeps its limits equal to the format constants', () => {
    expect(VALIDATE_LIMITS.lod0Tris).toBe(CHUNK_CAPS.lod0Tris);
    expect(VALIDATE_LIMITS.lod1Tris).toBe(CHUNK_CAPS.lod1Tris);
    expect(VALIDATE_LIMITS.meshes).toBe(CHUNK_CAPS.meshes);
    expect(VALIDATE_LIMITS.scatter).toBe(CHUNK_CAPS.scatter);
    expect(VALIDATE_LIMITS.overheadMin).toBe(CORRIDOR.overheadMin);
    expect(VALIDATE_LIMITS.probe).toEqual({ width: PROBE_GRID.width, height: PROBE_GRID.height });
    expect(VALIDATE_LIMITS.mask).toEqual({ width: MASK_GRID.width, height: MASK_GRID.height });
  });

  it('enforces the per-chunk caps of DESIGN 9.3', () => {
    const p = minimalPack();
    p.chunks.a.scatterCount = 401;
    p.chunks.a.tris.lod0 = 45001;
    p.chunks.b.tris.lod1 = 15001;
    p.chunks.b.meshes = 4;
    const e = errorsOf(p);
    expect(e).toMatch(/401 scatter instances/);
    expect(e).toMatch(/LOD0 has 45001 tris/);
    expect(e).toMatch(/LOD1 has 15001 tris/);
    expect(e).toMatch(/meshes must be 1..3/);
  });

  it('checks lightmaps, overheads and the loop', () => {
    const p = minimalPack();
    p.chunks.a.lightmaps.finale = { ...p.chunks.a.lightmaps.finale, width: 4 };
    p.chunks.a.lightmaps.main = { ...p.chunks.a.lightmaps.main, width: 128, height: 128 };
    p.chunks.b.overhead = [{ d0: 10, d1: 14, minHeight: 5.0, kind: 'bridge', dipExposure: false }];
    p.loop = ['a', 'b', 'c'];
    const e = errorsOf(p);
    expect(e).toMatch(/neutral lightmap is 1x1/);
    expect(e).toMatch(/baked lightmap is at least 256 px/);
    expect(e).toMatch(/minHeight must be >= 5.5/);
    expect(e).toMatch(/loop chunk 'c' has no chunks entry/);
  });

  it('requires 11 chunks, far strips and backdrops for a final game-world pack', () => {
    const p = minimalPack() as WorldPack;
    p.zone = 'jungle';
    const e = errorsOf(p);
    expect(e).toMatch(/loop must have 11 chunks/);
    expect(e).toMatch(/needs its 3 far strips/);
    expect(e).toMatch(/needs backdrops for both skies/);
    p.generator.neutral = true;
    expect(errorsOf(p)).not.toMatch(/far strips|backdrops/);
  });

  it('checks backdrop layers (6 degrees below the horizon, growing radii)', () => {
    const p = minimalPack();
    const layer = { url: 'backdrop/main_0.ktx2', width: 4096, height: 512, elMin: -8, elMax: 37, azimuthStart: -180, radius: 700, cameraY: 4.1, hazeBaked: true as const, projection: 'central-cylindrical' as const };
    p.backdrop = { main: { layers: [layer, { ...layer, radius: 900 }] }, finale: { layers: [{ ...layer, elMin: -4 }] } };
    expect(errorsOf(p)).toMatch(/finale.layers\[0\].elMin must be at least 6 degrees/);
    p.backdrop.finale = { layers: [{ ...layer, radius: 900 }, { ...layer, radius: 700 }] };
    expect(errorsOf(p)).toMatch(/radius must be > 0 and grow/);
    p.backdrop.finale = { layers: [layer] };
    expect(validateWorldPack(p).errors).toEqual([]);
  });

  it('rejects sky or lut entries that name a folder, and impostor rows without an atlas', () => {
    const p = minimalPack();
    p.skies.main = '../jungle/sky/';
    p.species[0].impostorFrame = 2;
    const e = errorsOf(p);
    expect(e).toMatch(/skies.main must name a file/);
    expect(e).toMatch(/impostor row but the pack has no impostors/);
  });

  it('warns when a chunk draws more primitives than merged meshes', () => {
    const p = minimalPack();
    p.chunks.a.draws = { lod0: 9, lod1: 4 };
    const r = validateWorldPack(p);
    expect(r.errors).toEqual([]);
    expect(r.warnings.join('\n')).toMatch(/draws 9 primitives at LOD0/);
  });

  it('passes on the built testbed pack when present', () => {
    const file = path.resolve(__dirname, '../../public/worlds/testbed/world.json');
    if (!fs.existsSync(file)) return;
    const r = validateWorldPack(JSON.parse(fs.readFileSync(file, 'utf8')));
    expect(r.errors).toEqual([]);
  });
});

describe('zone helpers', () => {
  it('maps levels to the main (1-7) and finale (8-10) skies of their world', () => {
    expect([1, 7, 8, 10, 11, 17, 18, 20, 41, 48, 50].map(skySlotForLevel)).toEqual([
      'main', 'main', 'finale', 'finale', 'main', 'main', 'finale', 'finale', 'main', 'finale', 'finale',
    ]);
  });
  it('provides an empty zone module', () => {
    const m = emptyZoneModule();
    expect(() => {
      m.init({} as never);
      m.update(0.016, {} as never);
      m.dispose();
    }).not.toThrow();
  });
  it('resolves pack-relative paths, including another world', () => {
    expect(resolvePackPath('./worlds/testbed/', 'chunks/a.glb')).toBe('./worlds/testbed/chunks/a.glb');
    expect(resolvePackPath('./worlds/testbed/', '../jungle/sky/main/sky.json')).toBe('./worlds/jungle/sky/main/sky.json');
  });
});
