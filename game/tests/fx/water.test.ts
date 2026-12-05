// WP10: water families resolve the pack tags, the ocean stays inside its triangle budget (§12.1:
// ~12k, 30k on Ultra), placement from world.json, and the water attributes of pack meshes.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { presetFor } from '../../src/game/gfx/Quality';
import { configureMaterialSession, familyForTag, factoryInfo, materialForTag } from '../../src/game/materials/MaterialFactory';
import { CURVE_MARKER, FOG_MARKER, GRADE_MARKER } from '../../src/game/materials/chunks';
import { LEGACY_BEACH_SHORE, Ocean, gridTris, oceanFromPack, oceanGridAxes, oceanGridSpec, prepareWaterGeometry, registerWaterFamilies } from '../../src/game/world/water';
import { compileText } from '../materials/helpers';

registerWaterFamilies();

describe('water families', () => {
  for (const tier of ['low', 'medium', 'high', 'ultra'] as const) {
    it(`resolve water_river, waterfall, puddle, water_ocean with curve, fog and grade (${tier})`, () => {
      configureMaterialSession(presetFor(tier));
      const keys = new Set<string>();
      for (const tag of ['water_river', 'waterfall', 'puddle', 'water_ocean']) {
        expect(familyForTag(tag), tag).not.toBeNull();
        const m = materialForTag(tag, {});
        const info = factoryInfo(m);
        expect(info, tag).not.toBeNull();
        keys.add(info!.key);
        const s = compileText(m);
        expect(s.vertexShader, tag).toContain(CURVE_MARKER);
        expect(s.vertexShader + s.fragmentShader, tag).toContain(FOG_MARKER);
        expect(s.fragmentShader, tag).toContain(GRADE_MARKER);
      }
      // river, waterfall and puddle share one program; the ocean has its own: 2 programs
      expect(keys.size).toBe(2);
    });
  }

  it('the ocean follows the tier: waves 1/2/3/4', () => {
    const waves: number[] = [];
    for (const tier of ['low', 'medium', 'high', 'ultra'] as const) {
      configureMaterialSession(presetFor(tier));
      const m = materialForTag<THREE.ShaderMaterial>('water_ocean', {});
      waves.push(Number((m.defines as Record<string, string>).WAVES));
    }
    expect(waves).toEqual([1, 2, 3, 4]);
  });
});

describe('ocean mesh budget (§12.1)', () => {
  it('<= 12k tris on Low/Medium/High and <= 30k on Ultra', () => {
    for (const major of ['low', 'medium', 'high', 'ultra']) {
      const { xs, zs } = oceanGridAxes(oceanGridSpec(major));
      const tris = gridTris(xs, zs);
      expect(tris, major).toBeLessThanOrEqual(major === 'ultra' ? 30000 : 12000);
      expect(tris, major).toBeGreaterThan(major === 'ultra' ? 12000 : 3000);
      // reaches the horizon and covers the shore overlap
      expect(xs[0]).toBeLessThan(-5);
      expect(xs[xs.length - 1]).toBeGreaterThanOrEqual(800);
    }
  });
});

describe('ocean placement', () => {
  it('reads an ocean block or shore entries; null without either', () => {
    expect(oceanFromPack({ ocean: { shoreX: 20, side: -1, level: 0.1 } })).toEqual({ shoreX: 20, side: -1, level: [0.1, 0.1] });
    expect(oceanFromPack({ water: [{ tag: 'shore', outline: [[18, 0, 0], [26, 0, -48]], level: -0.2 }] })).toEqual({ shoreX: 18, side: 1, level: [-0.2, -0.2] });
    expect(oceanFromPack({ water: [{ tag: 'river', outline: [[1, 0, 0]] }] })).toBeNull();
    expect(oceanFromPack(null)).toBeNull();
    // the legacy Beach keeps its props (x <= ~31 m) on dry sand
    expect(LEGACY_BEACH_SHORE.shoreX).toBeGreaterThan(31);
  });
});

describe('pack water attributes', () => {
  it('follows both banks of a level-offset, looping packed shoreline, including rows behind the origin', () => {
    const pack = {
      loop: ['inlet', 'cape'],
      ocean: { shoreX: 24, side: 1, shore: { chunkLength: 48, samples: [
        { chunk: 'cape', d: [0, 12, 48], x: [20, 32, 20] },
        { chunk: 'inlet', d: [0, 24, 48], x: [20, 16, 20] },
      ] } },
    };
    const sample = oceanFromPack(pack, 1)!.shoreAtZ!;
    expect(sample(100)).toBe(20);
    expect(sample(94)).toBe(26);
    expect(sample(52)).toBe(20);
    expect(sample(28)).toBe(16);
    expect(sample(124)).toBe(16);
    expect(sample(-2)).toBe(26);
    expect(oceanFromPack({ ...pack, loop: ['missing'] })!.shoreAtZ).toBeUndefined();
    const preset = presetFor('low');
    configureMaterialSession(preset);
    const ocean = new Ocean(new THREE.Scene(), { ...oceanFromPack(pack, 1)!, preset });
    const camera = new THREE.PerspectiveCamera();
    camera.position.z = 52;
    ocean.update(camera);
    const gridZ = ocean.material.uniforms.uGridZ.value;
    for (const mesh of [ocean.mesh, ocean.wet]) {
      const pos = mesh.geometry.getAttribute('position');
      const i = Math.floor(pos.count / 2);
      expect(pos.getY(i) + 24).toBeCloseTo(sample(gridZ + pos.getZ(i)), 3);
    }
    ocean.dispose();
  });

  it('puddle: radial edge 0 at the centre and 1 at the rim', () => {
    const g = new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2).scale(0.44, 1, 1);
    prepareWaterGeometry(g, 'puddle', null);
    const a = g.getAttribute('aWater');
    expect(a.getX(0)).toBeCloseTo(0, 3);
    expect(a.getX(5)).toBeCloseTo(1, 1);
    expect(a.getW(0)).toBe(1);
  });

  it('river: edge across the long axis, flow along it', () => {
    const g = new THREE.PlaneGeometry(100, 10).rotateX(-Math.PI / 2);
    const obj = new THREE.Mesh(g);
    obj.updateMatrixWorld();
    prepareWaterGeometry(g, 'river', new THREE.Vector2(0, -1), obj);
    const a = g.getAttribute('aWater');
    const f = g.getAttribute('aWaterFlow');
    for (let i = 0; i < a.count; i++) expect(a.getX(i)).toBeCloseTo(1, 3); // plane corners are on the banks
    expect(Math.abs(f.getX(0))).toBeCloseTo(1, 3); // long axis is x
  });

  it('waterfall: along runs from the bottom (0) to the lip (1)', () => {
    const g = new THREE.PlaneGeometry(6, 12);
    prepareWaterGeometry(g, 'waterfall', null);
    const a = g.getAttribute('aWater');
    const pos = g.getAttribute('position');
    for (let i = 0; i < a.count; i++) expect(a.getY(i)).toBeCloseTo(pos.getY(i) > 0 ? 1 : 0, 3);
  });
});
