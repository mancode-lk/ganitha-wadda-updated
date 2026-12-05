// coverage (DESIGN §8.3): cut-out foliage and sprites without shimmer.
//   COVERAGE_A2C  (Low, Medium: 4x MSAA canvas)  a = (a - 0.5) / max(fwidth(a), 1e-4) + 0.5, with
//                 material.alphaToCoverage = true (the factory sets it).
//   COVERAGE_TEST (High, Ultra: no MSAA)         a *= 1 + max(lod, 0) * 0.25; discard below 0.5,
//                 so distant foliage does not thin out (lod from the atlas UV in texels).

export const COVERAGE_PARS = /* glsl */ `
#ifndef G_F_COVERAGE
#define G_F_COVERAGE
float ganithaCoverage( float a, vec2 uvTexels ) {
	#if defined( COVERAGE_A2C )
		a = ( a - 0.5 ) / max( fwidth( a ), 1e-4 ) + 0.5;
		a = saturate( a );
		if ( a <= 0.0 ) discard;
	#else
		vec2 dx = dFdx( uvTexels );
		vec2 dy = dFdy( uvTexels );
		float lod = 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) + 1e-8 );
		a *= 1.0 + max( lod, 0.0 ) * 0.25;
		if ( a < 0.5 ) discard;
		a = 1.0;
	#endif
	return a;
}
#endif
`;

export const COVERAGE_MARKER = 'ganithaCoverage(';
