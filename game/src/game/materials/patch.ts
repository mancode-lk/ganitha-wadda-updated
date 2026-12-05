// Shader-source patching for the material factory (DESIGN §8.1). Every factory material is a three
// r187 base material (or a ShaderMaterial) plus chunk patches applied in onBeforeCompile. A patch
// point that is missing (a three upgrade moved a chunk) must never break the game: the patch is
// skipped, the problem is logged once per point, and tests/materials/patchPoints.test.ts fails on
// the same text so the upgrade is caught in CI instead of on a phone.
import * as THREE from 'three';

/** Patch points that did not match, as "family:point" (read by tests and the lookdev page). */
export const patchFailures = new Set<string>();

/** Throw instead of logging (tests set this). */
let strict = false;

export function setStrictPatching(on: boolean): void {
  strict = on;
}

function fail(where: string, point: string): void {
  const key = `${where}:${point}`;
  if (strict) throw new Error(`[materials] shader patch point missing: ${key}`);
  if (!patchFailures.has(key)) {
    patchFailures.add(key);
    console.warn('[materials] shader patch point missing, patch skipped:', key);
  }
}

/** Replaces the first occurrence of `find` (a string, never a pattern). */
export function replaceOnce(src: string, find: string, replacement: string, where: string): string {
  const i = src.indexOf(find);
  if (i < 0) {
    fail(where, find.slice(0, 60));
    return src;
  }
  return src.slice(0, i) + replacement + src.slice(i + find.length);
}

/** Replaces every occurrence of `find`; fails when there is none. */
export function replaceAll(src: string, find: string, replacement: string, where: string): string {
  if (!src.includes(find)) {
    fail(where, find.slice(0, 60));
    return src;
  }
  return src.split(find).join(replacement);
}

/** `#include <name>` -> text. */
export function replaceInclude(src: string, chunk: string, text: string, where: string): string {
  return replaceOnce(src, `#include <${chunk}>`, text, where);
}

export function insertAfterInclude(src: string, chunk: string, text: string, where: string): string {
  const inc = `#include <${chunk}>`;
  return replaceOnce(src, inc, `${inc}\n${text}`, where);
}

export function insertBeforeInclude(src: string, chunk: string, text: string, where: string): string {
  const inc = `#include <${chunk}>`;
  return replaceOnce(src, inc, `${text}\n${inc}`, where);
}

/**
 * Inlines `#include <chunk>` with the r187 chunk text, so exact lines inside it can be patched.
 * Used for lights_fragment_begin (shadow lines) and lights_fragment_maps (IBL diffuse).
 */
export function inlineChunk(src: string, chunk: keyof typeof THREE.ShaderChunk, where: string): string {
  const text = THREE.ShaderChunk[chunk];
  if (typeof text !== 'string') {
    fail(where, `ShaderChunk.${String(chunk)}`);
    return src;
  }
  return replaceInclude(src, String(chunk), text, where);
}

// ---- r187 lines the factory patches (kept here so the patch-point test can check them) --------

/** lights_fragment_begin: the directional-light shadow term (Medium's DirectionalLight). */
export const R187_DIR_SHADOW_LINE =
  'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
/** lights_fragment_begin: the SunLight (CSM) shadow term (High/Ultra). */
export const R187_SUN_SHADOW_LINE =
  'directLight.color *= ( directLight.visible && receiveShadow ) ? getSunShadow( sunShadowMap[ i ], sunLightShadow, UNROLLED_LOOP_INDEX ) : 1.0;';
/** lights_fragment_begin: where the directional light's incident light is read. */
export const R187_DIR_INFO_LINE = 'getDirectionalLightInfo( directionalLight, directLight );';
/** lights_fragment_begin: where the sun light's incident light is read. */
export const R187_SUN_INFO_LINE = 'getSunLightInfo( sunLight, directLight );';
/** lights_fragment_maps: diffuse IBL (turned off on lightmapped surfaces). */
export const R187_IBL_IRRADIANCE_LINE = 'iblIrradiance += getIBLIrradiance( geometryNormal );';
/** lights_physical_fragment: the end of roughness setup (specular AA goes after it). */
export const R187_ROUGHNESS_CLAMP_LINE = 'material.roughness = min( material.roughness, 1.0 );';

/** Every chunk and line a factory patch relies on: [chunk, text inside it or null for the include]. */
export const R187_PATCH_POINTS: ReadonlyArray<[keyof typeof THREE.ShaderChunk, string | null]> = [
  ['lights_fragment_begin', R187_DIR_SHADOW_LINE],
  ['lights_fragment_begin', R187_SUN_SHADOW_LINE],
  ['lights_fragment_begin', R187_DIR_INFO_LINE],
  ['lights_fragment_begin', R187_SUN_INFO_LINE],
  ['lights_fragment_maps', R187_IBL_IRRADIANCE_LINE],
  ['lights_physical_fragment', R187_ROUGHNESS_CLAMP_LINE],
  ['project_vertex', 'gl_Position = projectionMatrix * mvPosition;'],
  ['worldpos_vertex', 'worldPosition = modelMatrix * worldPosition;'],
];

/** The includes of meshphysical (Standard) the factory hooks into. */
export const R187_STANDARD_INCLUDES: readonly string[] = [
  'common',
  'project_vertex',
  'worldpos_vertex',
  'fog_vertex',
  'defaultnormal_vertex',
  'map_fragment',
  'roughnessmap_fragment',
  'metalnessmap_fragment',
  'normal_fragment_maps',
  'emissivemap_fragment',
  'lights_physical_fragment',
  'lights_fragment_begin',
  'lights_fragment_maps',
  'tonemapping_fragment',
  'colorspace_fragment',
  'alphatest_fragment',
];
