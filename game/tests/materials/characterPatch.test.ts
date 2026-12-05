// CharacterPatch (DESIGN §14.2-14.3): chains RunnerShading's onBeforeCompile and cache key (motion.ts
// patchJiggle chains after it), adds the lighting rig, never fog; Low converts Physical to Standard.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { presetFor } from '../../src/game/gfx/Quality';
import { applyCharacterPatch, applyGradeToMaterial, CHARACTER_PATCH_MARKER } from '../../src/game/materials/CharacterPatch';
import { configureMaterialSession } from '../../src/game/materials/MaterialFactory';
import { FOG_MARKER, GRADE_MARKER, SHADOWMASK_MARKER } from '../../src/game/materials/chunks';
import { compileText } from './helpers';

function runnerLike(physical = true): { root: THREE.Group; mat: THREE.MeshStandardMaterial; calls: string[] } {
  const calls: string[] = [];
  const mat = physical ? new THREE.MeshPhysicalMaterial({ roughness: 0.5, clearcoat: 0.4, sheen: 0 }) : new THREE.MeshStandardMaterial({ roughness: 0.5 });
  mat.name = 'Skin';
  mat.onBeforeCompile = (shader) => {
    calls.push('runner');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uRunnerRim;');
  };
  mat.customProgramCacheKey = () => 'ganitha-runner-1-skin';
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
  return { root, mat, calls };
}

describe('CharacterPatch', () => {
  it('chains the previous hook and key, adds the rig, no fog', () => {
    configureMaterialSession(presetFor('medium'));
    const { root, mat, calls } = runnerLike();
    const h = applyCharacterPatch(root, { preset: presetFor('medium') });
    expect(h.materials).toContain(mat);
    expect(mat.customProgramCacheKey()).toBe('ganitha-runner-1-skin|gcp1');
    const s = compileText(mat);
    expect(calls).toEqual(['runner']);
    expect(s.fragmentShader).toContain('uniform vec3 uRunnerRim;');
    expect(s.fragmentShader).toContain(CHARACTER_PATCH_MARKER);
    expect(s.fragmentShader).toContain(SHADOWMASK_MARKER);
    expect(s.fragmentShader).toContain(GRADE_MARKER);
    expect(s.fragmentShader).toContain('ganithaRim(');
    expect(s.fragmentShader).toContain('ganithaSH9(');
    expect(s.fragmentShader).not.toContain(FOG_MARKER);
    expect(s.uniforms.uSunVis).toBe(h.uniforms.uSunVis);
    expect((mat as THREE.MeshStandardMaterial & { defines: Record<string, string> }).defines.PIPELINE_DIRECT).toBe('');
  });

  it('is idempotent and lets a later patch (patchJiggle) chain after it', () => {
    const { root, mat } = runnerLike();
    applyCharacterPatch(root);
    applyCharacterPatch(root);
    expect(mat.customProgramCacheKey()).toBe('ganitha-runner-1-skin|gcp1');
    const prev = mat.customProgramCacheKey;
    mat.customProgramCacheKey = () => `${prev.call(mat)}|runner-jiggle-1`;
    expect(mat.customProgramCacheKey()).toBe('ganitha-runner-1-skin|gcp1|runner-jiggle-1');
  });

  it('setProbe, setCinematicFill and setBacklit drive the uniforms', () => {
    const { root } = runnerLike();
    const h = applyCharacterPatch(root);
    h.setProbe(0.4, 0.7, [0.1, 0.2, 0.3], 0.05);
    expect(h.uniforms.uSunVis.value).toBeCloseTo(0.4);
    expect(h.uniforms.uSkyVis.value).toBeCloseTo(0.7);
    expect(h.uniforms.uLocalLight.value.g).toBeCloseTo(0.2);
    expect(h.uniforms.uBounce.value.r).toBeCloseTo(0.05);
    h.setCinematicFill(1);
    expect(h.uniforms.uCineFill.value).toBeCloseTo(0.5);
    h.setBacklit(1);
    expect(h.uniforms.uRimStrength.value).toBeCloseTo(0.45 * 1.6);
  });

  it('follows a later session change (pipeline, shadowmask) until dispose', () => {
    configureMaterialSession(presetFor('medium'));
    const { root, mat } = runnerLike(false);
    const h = applyCharacterPatch(root, { preset: presetFor('medium') });
    const defs = (): Record<string, string> => (mat as THREE.MeshStandardMaterial & { defines: Record<string, string> }).defines;
    expect(defs().PIPELINE_DIRECT).toBe('');
    expect(defs().SHADOWMASK_MIN).toBe('');
    const v0 = mat.version;
    configureMaterialSession(presetFor('high'));
    expect(defs().PIPELINE_DIRECT).toBeUndefined();
    expect(defs().PIPELINE_COMPOSER).toBe('');
    expect(defs().SHADOWMASK_DIST).toBe('');
    expect(defs().SHADOWMASK_MIN).toBeUndefined();
    expect(mat.version).toBeGreaterThan(v0);
    const v1 = mat.version;
    configureMaterialSession(presetFor('ultra')); // same patch defines as High: no recompile
    expect(mat.version).toBe(v1);
    h.dispose();
    configureMaterialSession(presetFor('medium'));
    expect(defs().PIPELINE_COMPOSER).toBe('');
    expect(mat.version).toBe(v1);
  });

  it('Low converts Physical to Standard (clearcoat -> roughness - 0.05) and keeps the hooks', () => {
    configureMaterialSession(presetFor('low'));
    const { root, mat, calls } = runnerLike(true);
    const h = applyCharacterPatch(root, { preset: presetFor('low') });
    const mesh = root.children[0] as THREE.Mesh;
    const std = mesh.material as THREE.MeshStandardMaterial;
    expect(std).not.toBe(mat);
    expect((std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial).toBeFalsy();
    expect(std.roughness).toBeCloseTo(0.45);
    compileText(std);
    expect(calls).toEqual(['runner']);
    expect(std.customProgramCacheKey()).toBe('ganitha-runner-1-skin|gcp1');
    h.dispose();
    configureMaterialSession(presetFor('medium'));
  });

  it('applyGradeToMaterial adds the Direct grade to a built-in material', () => {
    configureMaterialSession(presetFor('medium'));
    const m = new THREE.MeshStandardMaterial();
    applyGradeToMaterial(m);
    expect(compileText(m).fragmentShader).toContain(GRADE_MARKER);
    expect(m.customProgramCacheKey()).toContain('ggrade1');
  });
});
