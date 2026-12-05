import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyCurve, bendY, crestDistance, CURVE_GLSL, CURVE_K, drop } from '../../src/game/world/Curve';
import { SharedUniforms } from '../../src/game/gfx/SharedUniforms';

/** JS port of the GLSL ganithaCurveDrop (CURVE_GLSL.header). */
function glslDrop(k: number, originZ: number, worldZ: number): number {
  const d = Math.max(originZ - worldZ, 0);
  return k * d * d;
}

describe('curved world (DESIGN §9.6)', () => {
  it('drop(d) = k * max(d, 0)^2 with k = 0.00035', () => {
    expect(CURVE_K).toBe(0.00035);
    expect(SharedUniforms.uCurveK.value).toBe(CURVE_K);
    expect(drop(0)).toBe(0);
    expect(drop(-12)).toBe(0); // behind the runner
    expect(drop(64)).toBeCloseTo(1.4336, 6); // a gate at 64 m drops 1.43 m
    expect(drop(100, 0)).toBe(0); // k = 0 is the kill switch
  });

  it('bendY matches the GLSL function for points ahead of and behind the runner', () => {
    const runnerZ = -250;
    for (const z of [-250, -251, -300, -314, -500, -200, 0]) {
      expect(bendY(z, runnerZ)).toBeCloseTo(-glslDrop(CURVE_K, runnerZ, z), 9);
    }
  });

  it('the crest seen from the 4.1 m camera sits at about 108 m', () => {
    expect(crestDistance(4.1)).toBeCloseTo(108.2, 1);
    expect(crestDistance(4.1, 0)).toBe(Infinity);
  });

  it('patches project_vertex and worldpos_vertex with the same offset, sharing the uniforms', () => {
    const shader = { vertexShader: THREE.ShaderLib.standard.vertexShader, uniforms: {} as Record<string, THREE.IUniform> };
    applyCurve(shader);
    expect(shader.vertexShader).toContain('ganithaCurveDrop');
    expect(shader.vertexShader).not.toContain('#include <project_vertex>');
    expect(shader.vertexShader).not.toContain('#include <worldpos_vertex>');
    expect(shader.vertexShader.split('ganithaCurveDrop(').length - 1).toBeGreaterThanOrEqual(3); // definition + 2 uses
    expect(shader.uniforms.uCurveK).toBe(SharedUniforms.uCurveK);
    expect(shader.uniforms.uCurveOriginZ).toBe(SharedUniforms.uCurveOriginZ);
    const depth = { vertexShader: THREE.ShaderLib.depth.vertexShader, uniforms: {} as Record<string, THREE.IUniform> };
    applyCurve(depth);
    expect(depth.vertexShader).not.toContain('#include <project_vertex>');
    expect(CURVE_GLSL.cacheKey).toBe('gcurve1');
  });
});
