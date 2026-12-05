// MaterialFactory (DESIGN §8.1-8.2): session defines per tier, stable program keys, every world-space
// family carries the curve and fog chunks, every family patches cleanly against r187.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { presetFor, TIERS } from '../../src/game/gfx/Quality';
import {
  configureMaterialSession,
  createMaterial,
  factoryInfo,
  familyDef,
  familyForTag,
  materialFamilies,
  materialForTag,
  precompileFamilies,
  programKeyFor,
  registerMaterialFamily,
  sessionDefinesFor,
  lockMaterialCreation,
  factoryStats,
} from '../../src/game/materials/MaterialFactory';
import { FAMILY } from '../../src/game/materials/families';
import { setStrictPatching, patchFailures } from '../../src/game/materials/patch';
import { CURVE_MARKER, FOG_MARKER, GRADE_MARKER, SHADOWMASK_MARKER, SPECAA_MARKER } from '../../src/game/materials/chunks';
import { compileText } from './helpers';

beforeAll(() => {
  setStrictPatching(true);
});

afterEach(() => {
  configureMaterialSession(presetFor('medium'));
  lockMaterialCreation(false);
});

describe('session defines', () => {
  it('follow the tier table', () => {
    expect(sessionDefinesFor(presetFor('low'))).toEqual(['COVERAGE_A2C', 'FOG_PER_VERTEX', 'PIPELINE_DIRECT']);
    expect(sessionDefinesFor(presetFor('medium'))).toEqual(['CLOUD_SHADOWS', 'COVERAGE_A2C', 'FOG_PER_PIXEL', 'PIPELINE_DIRECT', 'SHADOWMASK_MIN']);
    expect(sessionDefinesFor(presetFor('high'))).toEqual(['CLOUD_SHADOWS', 'COVERAGE_TEST', 'DETAIL_NORMALS', 'FOG_PER_PIXEL', 'PIPELINE_COMPOSER', 'SHADOWMASK_DIST', 'TERRAIN_LAYERS_3']);
    const ultra = sessionDefinesFor(presetFor('ultra'));
    expect(ultra).toContain('FOG_NOISE');
    expect(ultra).toContain('SKY_DRIFT');
    expect(ultra).toContain('SHADOWMASK_DIST');
  });

  it('Lite compiles exactly the programs of Medium', () => {
    expect(sessionDefinesFor(presetFor('lite'))).toEqual(sessionDefinesFor(presetFor('medium')));
  });

  it('every tier has exactly one pipeline, fog mode and coverage mode', () => {
    for (const t of TIERS) {
      const d = sessionDefinesFor(presetFor(t));
      expect(d.filter((x) => x.startsWith('PIPELINE_')).length).toBe(1);
      expect(d.filter((x) => x === 'FOG_PER_VERTEX' || x === 'FOG_PER_PIXEL').length).toBe(1);
      expect(d.filter((x) => x.startsWith('COVERAGE_')).length).toBe(1);
      expect(d.filter((x) => x.startsWith('SHADOWMASK_')).length).toBeLessThanOrEqual(1);
    }
  });

  it('configureMaterialSession accepts Stage.quality ({tier}) and re-defines live materials', () => {
    configureMaterialSession({ tier: 'medium' });
    const m = createMaterial(FAMILY.World, { uv: 'box' });
    const v0 = m.version;
    expect((m as THREE.MeshStandardMaterial & { defines: Record<string, string> }).defines.PIPELINE_DIRECT).toBe('');
    configureMaterialSession({ tier: 'high' });
    const d = (m as THREE.MeshStandardMaterial & { defines: Record<string, string> }).defines;
    expect(d.PIPELINE_COMPOSER).toBe('');
    expect(d.PIPELINE_DIRECT).toBeUndefined();
    expect(d.SHADOWMASK_DIST).toBe('');
    expect(m.version).toBeGreaterThan(v0);
    // The program key follows.
    expect(m.customProgramCacheKey()).toContain('PIPELINE_COMPOSER');
  });
});

describe('program keys', () => {
  it('are stable: family + variant + sorted defines, no instance data', () => {
    const a = programKeyFor('WorldMaterial', 'box', { B: '', A: '', C: '1' });
    const b = programKeyFor('WorldMaterial', 'box', { C: '1', A: '', B: '' });
    expect(a).toBe(b);
    expect(a).toContain('A,B,C=1');
    expect(programKeyFor('WorldMaterial', 'mesh', { A: '' })).not.toBe(programKeyFor('WorldMaterial', 'box', { A: '' }));
  });

  it('two instances of a family variant share one key whatever their textures and factors', () => {
    const m1 = createMaterial(FAMILY.World, { uv: 'box', roughness: 0.3, color: '#ff0000' });
    const m2 = createMaterial(FAMILY.World, { uv: 'box', roughness: 0.9, tile: 4, maps: { albedo: new THREE.DataTexture(new Uint8Array(4), 1, 1) } });
    expect(m1.customProgramCacheKey()).toBe(m2.customProgramCacheKey());
    const m3 = createMaterial(FAMILY.World, { uv: 'mesh' });
    expect(m3.customProgramCacheKey()).toBe(m1.customProgramCacheKey());
    expect(compileText(m1).uniforms.uSurfaceMode.value).toBe(2);
    expect(compileText(m3).uniforms.uSurfaceMode.value).toBe(1);
    expect(compileText(m1).fragmentShader).toBe(compileText(m3).fragmentShader);
  });

  it('the five sprite families share one program', () => {
    const keys = [FAMILY.Mist, FAMILY.Shaft, FAMILY.GlowSprite, FAMILY.ParticleBase, FAMILY.Flare].map((f) => createMaterial(f).customProgramCacheKey());
    expect(new Set(keys).size).toBe(1);
  });

  it('keys do not depend on creation order', () => {
    const order1 = [FAMILY.Terrain, FAMILY.Foliage, FAMILY.Sky].map((f) => createMaterial(f, f === FAMILY.Terrain ? { layers: [{}, {}] } : {}).customProgramCacheKey());
    const order2 = [FAMILY.Sky, FAMILY.Foliage, FAMILY.Terrain].map((f) => createMaterial(f, f === FAMILY.Terrain ? { layers: [{}, {}] } : {}).customProgramCacheKey()).reverse();
    expect(order1).toEqual(order2);
  });
});

describe('families', () => {
  const PARAMS: Record<string, object> = {
    [FAMILY.Terrain]: { layers: [{}, {}, {}] },
  };

  it('every WP05 family is registered and resolves its pack tags', () => {
    for (const f of Object.values(FAMILY)) expect(materialFamilies()).toContain(f);
    for (const tag of ['terrain', 'track', 'structure', 'foliage', 'impostor', 'grass', 'decal', 'backdrop', 'sky', 'emissiveWindow', 'laneStrip', 'glass', 'mist', 'shaft', 'glowSprite', 'particleBase']) {
      expect(familyForTag(tag), tag).not.toBeNull();
      expect(factoryInfo(materialForTag(tag, PARAMS[familyForTag(tag)!] ?? {}))).not.toBeNull();
    }
  });

  it('water tags are reserved for WP10 until they register', () => {
    expect(() => materialForTag('water_ocean')).toThrow(/WP10/);
    registerMaterialFamily('water_ocean', { worldSpace: true, create: (_p, ctx) => ctx.finish(new THREE.MeshBasicMaterial(), 'test') });
    expect(factoryInfo(materialForTag('water_ocean'))?.family).toBe('water_ocean');
  });

  for (const tier of ['low', 'medium', 'high', 'ultra'] as const) {
    it(`every world-space family includes the curve and fog chunks, and patches cleanly (${tier})`, () => {
      configureMaterialSession(presetFor(tier));
      patchFailures.clear();
      for (const name of Object.values(FAMILY)) {
        const def = familyDef(name)!;
        const m = createMaterial(name, PARAMS[name] ?? {});
        const s = compileText(m);
        if (def.worldSpace) {
          expect(s.vertexShader, `${name} curve`).toContain(CURVE_MARKER);
          expect(s.vertexShader + s.fragmentShader, `${name} fog`).toContain(FOG_MARKER);
        }
        if (name !== FAMILY.Depth) expect(s.fragmentShader, `${name} grade`).toContain(GRADE_MARKER);
      }
      expect([...patchFailures]).toEqual([]);
    });
  }

  it('lit families carry the shadowmask and specular AA', () => {
    for (const name of [FAMILY.World, FAMILY.Terrain, FAMILY.Foliage, FAMILY.Decal]) {
      const s = compileText(createMaterial(name, PARAMS[name] ?? {}));
      expect(s.fragmentShader, name).toContain(SHADOWMASK_MARKER);
      expect(s.fragmentShader, name).toContain(SPECAA_MARKER);
    }
  });

  it('the sky is never bent and never fogged', () => {
    const s = compileText(createMaterial(FAMILY.Sky));
    expect(s.vertexShader).not.toContain(CURVE_MARKER);
    expect(s.fragmentShader).not.toContain(FOG_MARKER);
    expect(s.vertexShader).toContain('p.xyww');
  });

  it('shared uniforms are the session objects (one write updates every program)', () => {
    const a = compileText(createMaterial(FAMILY.World, { uv: 'box' }));
    const b = compileText(createMaterial(FAMILY.Terrain, { layers: [{}, {}] }));
    expect(a.uniforms.uFogDensity).toBe(b.uniforms.uFogDensity);
    expect(a.uniforms.uCurveK).toBe(b.uniforms.uCurveK);
    expect(a.uniforms.uLut).toBe(b.uniforms.uLut);
    expect(a.uniforms.uSH9).toBe(b.uniforms.uSH9);
  });

  it('LaneStrip never uses the reserved gate cyan (R3)', () => {
    const m = createMaterial(FAMILY.LaneStrip, { color: '#5AD7FF' });
    const c = (m.userData.stripUniforms.uStripColor.value as THREE.Color).clone();
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    expect(hsl.h * 360).toBeGreaterThan(230);
  });
});

describe('creation during a run', () => {
  it('is counted (and warned) while the factory is locked', () => {
    const before = factoryStats().createdWhileLocked;
    lockMaterialCreation(true, 'test');
    const warn = console.warn;
    console.warn = () => undefined;
    createMaterial(FAMILY.World);
    console.warn = warn;
    lockMaterialCreation(false);
    expect(factoryStats().createdWhileLocked).toBe(before + 1);
  });

  it('precompileFamilies adds one mesh per variant and keeps programs alive after detach', () => {
    const scene = new THREE.Scene();
    const h = precompileFamilies(scene);
    expect(h.count).toBeGreaterThanOrEqual(12);
    expect(scene.getObjectByName('precompileFamilies')).toBeTruthy();
    h.detach();
    expect(scene.getObjectByName('precompileFamilies')).toBeUndefined();
    h.dispose();
  });
});
