// The curved world (DESIGN §9.6): a vertical drop only, drop(d) = k * max(d, 0)^2 where d is the
// distance ahead of the runner (the runner runs towards -z, so d = originZ - z). Behind the runner
// the drop is 0. This is the one curve function for CPU and GPU:
//   - GPU: CURVE_GLSL patches project_vertex and worldpos_vertex with the same world-space offset,
//     in normal and depth materials alike, so shadow coordinates, fog and the planar lightmap all use
//     the bent position and CPU-bent casters agree with GPU-bent receivers.
//   - CPU: scene-graph entities (runner, gates, coins, obstacles, finish arch) add bendY(z, runnerZ)
//     to their y. Never both on one object.
// uCurveK = 0 is the kill switch (the static-gate fallback of §13.2 must set it).
import type * as THREE from 'three';
import { SharedUniforms } from '../gfx/SharedUniforms';

/** Curve strength. Tune between 0.0003 and 0.00048 on the contact sheets; 0 disables the curve. */
export const CURVE_K = 0.00035;

/** Drop (m, >= 0) at distance d ahead of the runner. Uses the live uCurveK unless k is given. */
export function drop(d: number, k: number = SharedUniforms.uCurveK.value): number {
  const a = d > 0 ? d : 0;
  return k * a * a;
}

/** The y offset (<= 0) for a world point at z when the runner is at runnerZ. */
export function bendY(z: number, runnerZ: number, k: number = SharedUniforms.uCurveK.value): number {
  return -drop(runnerZ - z, k);
}

// ---- the curve switch (WP08 x WP09) --------------------------------------------------------------
// The GPU bends every world-space family as soon as uCurveK > 0, but scene-graph entities (gates,
// coins, obstacles, the finish arch) must be bent on the CPU with bendY() at the same time, or they
// float above a bent track. The world runtime (WP08) therefore turns the curve on only while some
// owner has declared that its entities bend on the CPU:
//   declareCpuBending('entities', true)    WP09, when its entities apply bendY() every frame
//   declareCpuBending('entities', false)   on dispose
// Dev and play-test builds can force it with ?curve=1 (or off with ?curve=0).
const cpuBenders = new Set<string>();

/** An owner (e.g. 'entities') says its scene-graph objects are bent on the CPU (bendY) from now on. */
export function declareCpuBending(owner: string, on: boolean): void {
  if (on) cpuBenders.add(owner);
  else cpuBenders.delete(owner);
}

/** True when at least one owner bends its entities on the CPU, so the world may turn the curve on. */
export function cpuBendingDeclared(): boolean {
  return cpuBenders.size > 0;
}

/** Distance of the ground crest seen from a camera `height` m above the track: sqrt(height / k). */
export function crestDistance(height: number, k: number = CURVE_K): number {
  return k > 0 ? Math.sqrt(height / k) : Infinity;
}

const HEADER = /* glsl */ `
uniform float uCurveK;
uniform float uCurveOriginZ;
float ganithaCurveDrop( float worldZ ) {
	float curveD = max( uCurveOriginZ - worldZ, 0.0 );
	return uCurveK * curveD * curveD;
}
`;

// r187 project_vertex with the bend applied between the model and the view transform.
const PROJECT_VERTEX = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
	mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
vec4 curveWorldPosition = modelMatrix * mvPosition;
curveWorldPosition.y -= ganithaCurveDrop( curveWorldPosition.z );
mvPosition = viewMatrix * curveWorldPosition;
gl_Position = projectionMatrix * mvPosition;
`;

// r187 worldpos_vertex with the same world-space offset (shadow coords, env, transmission).
const WORLDPOS_VERTEX = /* glsl */ `
#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
	vec4 worldPosition = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		worldPosition = batchingMatrix * worldPosition;
	#endif
	#ifdef USE_INSTANCING
		worldPosition = instanceMatrix * worldPosition;
	#endif
	worldPosition = modelMatrix * worldPosition;
	worldPosition.y -= ganithaCurveDrop( worldPosition.z );
#endif
`;

/**
 * The vertex patch, for material chunks (WP05's chunks/curve) and onBeforeCompile hooks:
 * header goes after `#include <common>`; projectVertex and worldposVertex replace the r187 chunks.
 */
export const CURVE_GLSL = {
  header: HEADER,
  projectVertex: PROJECT_VERTEX,
  worldposVertex: WORLDPOS_VERTEX,
  /** Stable fragment for customProgramCacheKey. */
  cacheKey: 'gcurve1',
} as const;

interface PatchableShader {
  vertexShader: string;
  uniforms: Record<string, THREE.IUniform>;
}

/**
 * Applies the curve to a built-in or depth material in onBeforeCompile:
 *   material.onBeforeCompile = (shader) => applyCurve(shader);
 * The uniforms are the shared { value } objects, so the kill switch and origin update every program.
 */
export function applyCurve(shader: PatchableShader): void {
  shader.uniforms.uCurveK = SharedUniforms.uCurveK;
  shader.uniforms.uCurveOriginZ = SharedUniforms.uCurveOriginZ;
  let vs = shader.vertexShader;
  vs = vs.includes('#include <common>')
    ? vs.replace('#include <common>', `#include <common>\n${HEADER}`)
    : `${HEADER}\n${vs}`;
  vs = vs.replace('#include <project_vertex>', PROJECT_VERTEX).replace('#include <worldpos_vertex>', WORLDPOS_VERTEX);
  shader.vertexShader = vs;
}
