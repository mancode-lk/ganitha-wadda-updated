// Shared GLSL helpers for the factory chunks. Every chunk declares the uniforms it needs through
// uniformDecl(), which wraps the declaration in a guard macro, so two chunks that both read uTime
// (fog noise and wind, say) never declare it twice in one stage.

/** `uniform <type> <name>;` guarded by G_U_<name> (safe to repeat within a stage). */
export function uniformDecl(type: string, name: string, arraySize?: number): string {
  const guard = `G_U_${name}`;
  return `#ifndef ${guard}\n#define ${guard}\nuniform ${type} ${name}${arraySize ? `[ ${arraySize} ]` : ''};\n#endif\n`;
}

/** `varying <type> <name>;` with the same guard scheme. */
export function varyingDecl(type: string, name: string): string {
  const guard = `G_V_${name}`;
  return `#ifndef ${guard}\n#define ${guard}\nvarying ${type} ${name};\n#endif\n`;
}

/** Interleaved gradient noise (Jimenez 2014): blue-ish per-pixel noise in [0, 1). */
export const IGN_GLSL = /* glsl */ `
#ifndef G_F_IGN
#define G_F_IGN
float ganithaIGN( vec2 fragCoord ) {
	return fract( 52.9829189 * fract( dot( fragCoord, vec2( 0.06711056, 0.00583715 ) ) ) );
}
#endif
`;

/** Cheap hash for per-window / per-instance randomness. */
export const HASH_GLSL = /* glsl */ `
#ifndef G_F_HASH
#define G_F_HASH
float ganithaHash12( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
#endif
`;

/** Luminance (Rec. 709 linear). */
export const LUMA_GLSL = /* glsl */ `
#ifndef G_F_LUMA
#define G_F_LUMA
float ganithaLuma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
#endif
`;
