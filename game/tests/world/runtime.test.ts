// WP08 world runtime: loop sequencing and seeded offsets, culling buckets and crossfade ranges,
// probe bilinear sampling, the curve (CPU drop vs the GLSL drop), dressing corridor rules.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { chunkIndexAt, chunkStartZ, loopIndexOf, loopOffsetForLevel, windowRange, START_DISTANCE } from '../../src/game/world/ChunkStreamer';
import { CROSSFADE_BAND, lodBucketFor, positionHash, writeInstanceMatrix } from '../../src/game/world/InstancePool';
import { Probes } from '../../src/game/world/Probes';
import { CURVE_GLSL, CURVE_K, cpuBendingDeclared, declareCpuBending, drop } from '../../src/game/world/Curve';
import { farSlotAt, farSlotStart, farVariantFor } from '../../src/game/world/FarStrips';
import { backdropRadii, landmarkDistance } from '../../src/game/world/Backdrop';
import { pointOnPath } from '../../src/game/world/Movers';
import { grassColumns, GRASS_PATCH } from '../../src/game/world/GrassField';
import { archUndersideAt } from '../../src/game/world/dressing/procgeo';
import { DRESS_RECIPES } from '../../src/game/world/dressing/recipes';
import { lodPolicy } from '../../src/game/world/WorldRuntime';
import { bakedFloatGeometry } from '../../src/game/world/SpeciesLibrary';
import { CORRIDOR, PROBE_GRID, ZONE_IDS } from '../../src/game/world/pack/types';

const L = 48;

describe('loop sequencing', () => {
  it('maps world z to sequence chunks and back', () => {
    for (const k of [-3, -1, 0, 1, 2, 7, 40]) {
      const z0 = chunkStartZ(k, L);
      expect(chunkIndexAt(z0 - 0.01, L)).toBe(k);
      expect(chunkIndexAt(z0 - L + 0.01, L)).toBe(k);
    }
    // The runner (z = 0) starts 100 m into the sequence.
    expect(START_DISTANCE).toBe(100);
    expect(chunkIndexAt(0, L)).toBe(2);
    expect(chunkStartZ(2, L)).toBe(4);
  });

  it('wraps the loop for negative and large indices', () => {
    expect(loopIndexOf(-1, 0, 11)).toBe(10);
    expect(loopIndexOf(11, 0, 11)).toBe(0);
    expect(loopIndexOf(3, 9, 11)).toBe(1);
  });

  it('seeded offsets are deterministic, in range and vary between levels', () => {
    const offs = new Set<number>();
    for (let level = 1; level <= 10; level++) {
      const o = loopOffsetForLevel(level, 11);
      expect(o).toBe(loopOffsetForLevel(level, 11));
      expect(o).toBeGreaterThanOrEqual(0);
      expect(o).toBeLessThan(11);
      offs.add(o);
    }
    expect(offs.size).toBeGreaterThanOrEqual(5);
  });

  it('no chunk repeats within 480 m (10 consecutive chunks are distinct)', () => {
    for (let level = 1; level <= 10; level++) {
      const off = loopOffsetForLevel(level, 11);
      for (let start = -5; start < 30; start++) {
        const ids = new Set<number>();
        for (let k = start; k < start + 10; k++) ids.add(loopIndexOf(k, off, 11));
        expect(ids.size).toBe(10);
      }
    }
  });

  it('window ranges follow ahead and keep-behind', () => {
    expect(windowRange(5, 3, 1)).toEqual([4, 8]);
    expect(windowRange(5, 4, 2)).toEqual([3, 9]);
  });
});

describe('instance culling buckets and crossfade', () => {
  const ends = [40, 75];
  it('picks LOD0, LOD1, impostor, culled by distance', () => {
    expect(lodBucketFor(10, 0.5, ends, 1, true, 400)).toBe(0);
    expect(lodBucketFor(50, 0.5, ends, 1, true, 400)).toBe(1);
    expect(lodBucketFor(100, 0.5, ends, 1, true, 400)).toBe(-1);
    expect(lodBucketFor(500, 0.5, ends, 1, true, 400)).toBe(-2);
    expect(lodBucketFor(100, 0.5, ends, 1, false, 400)).toBe(-2);
  });

  it('scales the radii (tier and ladder)', () => {
    expect(lodBucketFor(35, 0.5, ends, 0.75, true, 400)).toBe(1);
    expect(lodBucketFor(45, 0.5, ends, 1.375, true, 400)).toBe(0);
  });

  it('dithers the switch over a 3-5 m band', () => {
    expect(CROSSFADE_BAND).toBeGreaterThanOrEqual(3);
    expect(CROSSFADE_BAND).toBeLessThanOrEqual(5);
    // Inside the band the bucket depends on the instance hash; outside it never does.
    expect(lodBucketFor(39, 0.05, ends, 1, true, 400)).toBe(0);
    expect(lodBucketFor(39, 0.95, ends, 1, true, 400)).toBe(1);
    for (const h of [0, 0.25, 0.5, 0.75, 0.999]) {
      expect(lodBucketFor(40 - CROSSFADE_BAND / 2 - 0.01, h, ends, 1, true, 400)).toBe(0);
      expect(lodBucketFor(40 + CROSSFADE_BAND / 2 + 0.01, h, ends, 1, true, 400)).toBe(1);
    }
  });

  it('hashes positions stably into 0..1', () => {
    const a = positionHash(3.2, -17.5, 4);
    expect(a).toBe(positionHash(3.2, -17.5, 4));
    let lo = 1;
    let hi = 0;
    for (let i = 0; i < 2000; i++) {
      const h = positionHash(i * 0.37, -i * 1.13, 1);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
    }
    expect(lo).toBeLessThan(0.05);
    expect(hi).toBeGreaterThan(0.95);
  });

  it('writes the same matrix as three (translation, yaw, scale)', () => {
    const a = new Float32Array(16);
    writeInstanceMatrix(a, 0, 1, 2, -3, 0.7, 1.5, 2, 0.5);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(1, 2, -3), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.7), new THREE.Vector3(1.5, 2, 0.5));
    for (let i = 0; i < 16; i++) expect(a[i]).toBeCloseTo(m.elements[i], 5);
  });

  it('tier policy: small undergrowth draws one LOD on Low and Medium', () => {
    const fern = { impostorRow: null, lodDistances: { lod0: [0, 8] as [number, number], lod1: [8, 30] as [number, number] }, height: 0.4, radius: 0.5, kind: 'plant' };
    expect(lodPolicy(fern, 2, 'medium').useLods).toEqual([1]);
    expect(lodPolicy(fern, 2, 'high').useLods).toEqual([0, 1]);
    const palm = { impostorRow: 1, lodDistances: null, height: 15, radius: 6, kind: 'tree' };
    const p = lodPolicy(palm, 2, 'medium');
    expect(p.ends).toEqual([40, 75]);
    expect(p.thin).toBe(false);
  });
});

describe('probes', () => {
  // Synthetic strip: R = column / 8, G = row / 95, B = 0.5, A = 1.
  const strip = new Float32Array(PROBE_GRID.width * PROBE_GRID.height * 4);
  for (let r = 0; r < PROBE_GRID.height; r++) {
    for (let c = 0; c < PROBE_GRID.width; c++) {
      const i = (r * PROBE_GRID.width + c) * 4;
      strip[i] = c / 8;
      strip[i + 1] = r / 95;
      strip[i + 2] = 0.5;
      strip[i + 3] = 1;
    }
  }
  const out = { sunVis: 0, skyVis: 0, local: new THREE.Color(), bounce: new THREE.Color() };
  const probes = new Probes({ stripAt: (z) => (z <= 4 && z > -44 ? { strip, localLight: [1, 0.5, 0.25], z0: 4 } : null) }, { bounceScale: 0.25, localScale: 2, csmRange: 0 });

  it('samples bilinearly in x and d', () => {
    // x = -8 is column 0, x = 8 column 8; d = z0 - z.
    probes.sample(-8, 1.2, 4 - 0.25, out);
    expect(out.sunVis).toBeCloseTo(0, 5);
    expect(out.skyVis).toBeCloseTo(0, 5);
    probes.sample(-7, 1.2, 4 - 0.5, out); // half way between columns 0 and 1, row 0.5
    expect(out.sunVis).toBeCloseTo(0.5 / 8, 5);
    expect(out.skyVis).toBeCloseTo(0.5 / 95, 5);
    probes.sample(8, 1.2, 4 - 47.75, out);
    expect(out.sunVis).toBeCloseTo(1, 5);
    expect(out.skyVis).toBeCloseTo(1, 5);
  });

  it('scales local light and bounce', () => {
    probes.sample(0, 1.2, -10, out);
    expect(out.local.r).toBeCloseTo(1, 5); // 0.5 x localScale 2 x colour 1
    expect(out.local.g).toBeCloseTo(0.5, 5);
    expect(out.bounce.r).toBeCloseTo(0.25, 5);
  });

  it('answers open sky outside the strips and sunVis 1 inside the CSM range', () => {
    probes.sample(0, 1.2, 50, out);
    expect(out.sunVis).toBe(1);
    const csm = new Probes({ stripAt: () => ({ strip, localLight: [1, 1, 1], z0: 4 }) }, { bounceScale: 1, localScale: 1, csmRange: 28 });
    csm.runnerZ = 0;
    csm.sample(-8, 1.2, 3, out);
    expect(out.sunVis).toBe(1);
    csm.sample(-8, 1.2, -40, out);
    expect(out.sunVis).toBeCloseTo(0, 5);
  });
});

describe('curve', () => {
  it('the GLSL drop and the CPU drop agree (shader body evaluated in JS)', () => {
    // Turn the GLSL helper into JS: float -> let, max( a, b ) -> Math.max.
    const body = CURVE_GLSL.header
      .replace(/uniform float \w+;/g, '')
      .replace(/float ganithaCurveDrop\( float worldZ \)/, 'function ganithaCurveDrop(worldZ)')
      .replace(/float /g, 'let ')
      .replace(/max\(/g, 'Math.max(');
    const glslDrop = new Function('uCurveK', 'uCurveOriginZ', 'z', `${body}; return ganithaCurveDrop(z);`) as (k: number, o: number, z: number) => number;
    for (const [origin, z] of [
      [0, -64],
      [0, -108],
      [-500, -560],
      [10, 20],
    ]) {
      expect(glslDrop(CURVE_K, origin, z)).toBeCloseTo(drop(origin - z, CURVE_K), 9);
    }
    // A gate at 64 m drops about 1.43 m; behind the runner nothing drops.
    expect(drop(64, CURVE_K)).toBeCloseTo(1.4336, 3);
    expect(drop(-5, CURVE_K)).toBe(0);
  });

  it('the curve switch follows CPU bending declarations', () => {
    expect(cpuBendingDeclared()).toBe(false);
    declareCpuBending('entities', true);
    expect(cpuBendingDeclared()).toBe(true);
    declareCpuBending('entities', false);
    expect(cpuBendingDeclared()).toBe(false);
  });
});

describe('far strips, backdrop, movers, grass', () => {
  it('far slots tile the sequence and never repeat a variant twice in a row', () => {
    expect(farSlotAt(farSlotStart(3, 64) - 1, 64)).toBe(3);
    for (let level = 1; level <= 10; level++) for (let j = -3; j < 40; j++) expect(farVariantFor(level, j, 3)).not.toBe(farVariantFor(level, j - 1, 3));
  });

  it('backdrop cylinders stay inside the far plane, far layer behind the near one', () => {
    const r = backdropRadii(260, 2);
    expect(r[0]).toBeLessThan(r[1]);
    expect(r[1]).toBeLessThan(260);
  });

  it('landmarks approach through the level', () => {
    expect(landmarkDistance({ distance: 650, approach: 0.25 }, 0)).toBe(650);
    expect(landmarkDistance({ distance: 650, approach: 0.25 }, 1)).toBeCloseTo(487.5, 5);
  });

  it('movers follow their polyline by arc length', () => {
    const p = new THREE.Vector3();
    const d = new THREE.Vector3();
    pointOnPath([[-27, 1, 330], [-27, 1, -378]], 0.5, p, d);
    expect(p.z).toBeCloseTo(-24, 5);
    expect(d.z).toBeCloseTo(-1, 5);
  });

  it('grass columns follow the tier blade budget; patches start outside the corridor', () => {
    expect(grassColumns(8000)).toBe(1);
    expect(grassColumns(20000)).toBe(3);
    expect(grassColumns(36000)).toBe(6);
    expect(GRASS_PATCH.firstCentre - GRASS_PATCH.size / 2).toBeGreaterThanOrEqual(CORRIDOR.innerHalf);
  });
});

describe('procedural dressing (R7)', () => {
  it('every rule stays outside the corridor (the Space arches are overhead >= 5.5 m)', () => {
    for (const zone of ZONE_IDS) {
      for (const rule of DRESS_RECIPES[zone].rules) {
        if (rule.use.includes('proc:arch')) continue;
        expect(rule.x[0], `${zone} ${rule.use.join(',')}`).toBeGreaterThan(CORRIDOR.edgeHalf);
      }
    }
    for (let x = 0; x <= CORRIDOR.edgeHalf; x += 0.2) expect(archUndersideAt(x)).toBeGreaterThanOrEqual(CORRIDOR.overheadMin);
  });
});

describe('species geometry', () => {
  it('bakes node transforms into float attributes (quantised input)', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([0, 0, 0, 32767, 0, 0, 0, 32767, 0]), 3, true));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127]), 3, true));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(1, 2, 3), new THREE.Quaternion(), new THREE.Vector3(2, 2, 2));
    const out = bakedFloatGeometry(g, m, true);
    const p = out.getAttribute('position');
    expect(p.array).toBeInstanceOf(Float32Array);
    expect(p.getX(1)).toBeCloseTo(3, 3);
    expect(p.getY(2)).toBeCloseTo(4, 3);
    expect(out.getAttribute('normal').getZ(0)).toBeCloseTo(1, 3);
    // Wind colour added (rigid, AO 1).
    const c = out.getAttribute('color');
    expect(c.itemSize).toBe(4);
    expect(c.getW(0)).toBe(1);
    expect(c.getX(0)).toBe(0);
  });
});
