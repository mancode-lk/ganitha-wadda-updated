// WP10: the fx and water shaders declare every uniform exactly once under every tier's session defines
// (an Ultra-only FOG_NOISE uNoiseTex once collided with the water shaders' own declaration). A small
// preprocessor resolves #ifdef / #ifndef / #if defined() / #else / #endif / #define like the GPU would.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { presetFor, type TierId } from '../../src/game/gfx/Quality';
import { configureMaterialSession, createMaterial } from '../../src/game/materials/MaterialFactory';
import { FX_FAMILY, registerFxFamily } from '../../src/game/fx/Particles';
import { OCEAN_FAMILY, registerWaterFamilies } from '../../src/game/world/water';

registerFxFamily();
registerWaterFamilies();

function preprocess(src: string, defines: Record<string, string>): string {
  const defined = new Set(Object.keys(defines));
  const out: string[] = [];
  const stack: Array<{ active: boolean; taken: boolean; parent: boolean }> = [];
  const active = (): boolean => stack.every((s) => s.active);
  const evalIf = (expr: string): boolean =>
    expr
      .split('&&')
      .map((t) => t.trim())
      .every((t) => {
        const neg = t.startsWith('!');
        const m = /defined\s*\(\s*(\w+)\s*\)/.exec(t);
        const v = m ? defined.has(m[1]) : t === '1';
        return neg ? !v : v;
      });
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    let m: RegExpExecArray | null;
    if ((m = /^#ifdef\s+(\w+)/.exec(line))) {
      const parent = active();
      const v = defined.has(m[1]);
      stack.push({ active: v, taken: v, parent });
    } else if ((m = /^#ifndef\s+(\w+)/.exec(line))) {
      const parent = active();
      const v = !defined.has(m[1]);
      stack.push({ active: v, taken: v, parent });
    } else if ((m = /^#if\s+(.*)$/.exec(line))) {
      const parent = active();
      const v = evalIf(m[1]);
      stack.push({ active: v, taken: v, parent });
    } else if (/^#else/.test(line)) {
      const top = stack[stack.length - 1];
      top.active = !top.taken;
      top.taken = true;
    } else if (/^#endif/.test(line)) {
      stack.pop();
    } else if ((m = /^#define\s+(\w+)/.exec(line))) {
      if (active()) defined.add(m[1]);
    } else if (active()) {
      out.push(raw);
    }
  }
  return out.join('\n');
}

function duplicateUniforms(src: string): string[] {
  const seen = new Map<string, number>();
  for (const m of src.matchAll(/^\s*uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?\w+\s+(\w+)/gm)) seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([k]) => k);
}

describe('fx and water shaders under every session', () => {
  for (const tier of ['low', 'lite', 'medium', 'high', 'ultra'] as TierId[]) {
    it(`no duplicate uniform declarations (${tier})`, () => {
      configureMaterialSession(presetFor(tier));
      const mats: Array<[string, THREE.ShaderMaterial]> = [
        ['fx', createMaterial<THREE.ShaderMaterial>(FX_FAMILY, { blending: 'add' })],
        ['river', createMaterial<THREE.ShaderMaterial>('WaterRiverMaterial', {})],
        ['waterfall', createMaterial<THREE.ShaderMaterial>('WaterfallMaterial', {})],
        ['puddle', createMaterial<THREE.ShaderMaterial>('WaterPuddleMaterial', {})],
        ['ocean', createMaterial<THREE.ShaderMaterial>(OCEAN_FAMILY, {})],
        ['ocean wet', createMaterial<THREE.ShaderMaterial>(OCEAN_FAMILY, { mode: 'wet' })],
      ];
      for (const [name, m] of mats) {
        const defs = (m.defines ?? {}) as Record<string, string>;
        // three always defines these for WebGL2 builds of ShaderMaterials with tone mapping
        const all = { ...defs, TONE_MAPPING: '' };
        for (const stage of ['vertexShader', 'fragmentShader'] as const) {
          const src = preprocess(m[stage], all);
          expect(duplicateUniforms(src), `${name} ${stage} (${tier})`).toEqual([]);
        }
        // every uniform the source declares has a value object on the material
        const used = new Set<string>();
        for (const stage of ['vertexShader', 'fragmentShader'] as const) {
          for (const u of preprocess(m[stage], all).matchAll(/^\s*uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?\w+\s+(\w+)/gm)) used.add(u[1]);
        }
        for (const u of used) expect(m.uniforms[u], `${name}: uniform ${u} has no value (${tier})`).toBeDefined();
      }
    });
  }
});
