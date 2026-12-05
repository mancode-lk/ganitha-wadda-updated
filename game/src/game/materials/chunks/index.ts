// The factory's shader chunks (DESIGN §8.1 table). Each file exports GLSL strings and, for the
// chunks that rewrite r187 code in place, a patch function. Markers are the function names a
// compiled program contains when the chunk is in it (tests/materials check them per family).
export { CURVE_GLSL, CURVE_CACHE_KEY, CURVE_FRAGMENT_PARS, CURVE_WORLD_VARYING_VERTEX } from './curve.glsl';
export { FOG_PARS, FOG_VARYING, FOG_VERTEX, FOG_MARKER, fogFragment, fogFragmentAdditive } from './fog.glsl';
export { SHADOWMASK_PARS, SHADOWMASK_MARKER, patchShadowmask } from './shadowmask.glsl';
export { LIGHTMAP_FRAGMENT_PARS, LIGHTMAP_VERTEX, LIGHTMAP_VERTEX_PARS, LIGHTMAP_MARKER, patchIndirect } from './lightmap.glsl';
export { SPECAA_PARS, SPECAA_MARKER, patchSpecAA } from './specaa.glsl';
export { COVERAGE_PARS, COVERAGE_MARKER } from './coverage.glsl';
export { GRADE_PARS, GRADE_FRAGMENT, GRADE_MARKER } from './grade.glsl';
export { CLOUD_PARS, DAPPLE_PARS, SH9_PARS } from './atmo.glsl';
export { PROBE_PARS, RIM_PARS, RIM_MARKER } from './rim.glsl';
export { WIND_PARS, WIND_MARKER } from './wind.glsl';
export { uniformDecl, varyingDecl, IGN_GLSL, HASH_GLSL, LUMA_GLSL } from './common.glsl';

/** Marker of the curve patch in a vertex shader. */
export const CURVE_MARKER = 'ganithaCurveDrop(';

/** Chunk versions in every factory cache key: bump when a chunk's GLSL changes. */
export const CHUNKS_VERSION = 'c1';
