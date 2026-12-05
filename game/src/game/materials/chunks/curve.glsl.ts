// curve (vertex): the curved world of DESIGN §9.6, from world/Curve.ts (the one CPU/GPU curve).
//   header         after #include <common> (uCurveK, uCurveOriginZ, ganithaCurveDrop)
//   projectVertex  replaces #include <project_vertex>; defines curveWorldPosition (bent)
//   worldposVertex replaces #include <worldpos_vertex> (shadow coordinates use the bent position)
// CURVE_WORLD_VARYING adds vGWorld, the UNBENT world position (UVs, triplanar, lightmap planar
// lookup, cloud shadows); the bent position is vGWorld - drop(z), recovered in the fragment.
import { CURVE_GLSL } from '../../world/Curve';

export { CURVE_GLSL };

export const CURVE_CACHE_KEY = CURVE_GLSL.cacheKey;

/** Fragment-side declarations needed to recompute the bent position. */
export const CURVE_FRAGMENT_PARS = /* glsl */ `
uniform float uCurveK;
uniform float uCurveOriginZ;
float ganithaCurveDropF( float worldZ ) {
	float curveD = max( uCurveOriginZ - worldZ, 0.0 );
	return uCurveK * curveD * curveD;
}
vec3 ganithaBent( vec3 unbent ) {
	return vec3( unbent.x, unbent.y - ganithaCurveDropF( unbent.z ), unbent.z );
}
`;

/** After the curve-patched project_vertex: the unbent world position for the fragment. */
export const CURVE_WORLD_VARYING_VERTEX = /* glsl */ `
	vGWorld = curveWorldPosition.xyz;
	vGWorld.y += ganithaCurveDrop( curveWorldPosition.z );
`;
