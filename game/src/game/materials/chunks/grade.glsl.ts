// grade (DESIGN §8.1, §16.6): the in-material colour grade of the Direct pipeline (Low, Medium).
// After colorspace_fragment, guarded by TONE_MAPPING (render-target captures such as the ocean
// probe skip it) and PIPELINE_DIRECT (the Composer grades in its effect pass):
//   1. 32^3 LUT (Data3DTexture from public/common/luts/<mood>.png; sRGB codes in and out):
//        color = texture( uLut, color * 31/32 + 0.5/32 )
//   2. saturation pulse uSatPulse (0 normal .. 1 grey): wrong answer, fail pull-up
//   3. vignette 0.3 with the shape of the Composer's VignetteEffect (gfx/Pipeline VIGNETTE_GLSL)
//   4. interleaved-gradient-noise dither, uDither in 1/255 units
// The uniforms are gfx/Pipeline's session-wide grade objects (getGradeUniforms), so a pipeline
// recreate or a LUT swap reaches every program without a recompile. Gate cards never take it (R2).
import { VIGNETTE_GLSL } from '../../gfx/Pipeline';
import { IGN_GLSL, uniformDecl } from './common.glsl';

export const GRADE_PARS =
  '#if defined( PIPELINE_DIRECT )\n' +
  uniformDecl('highp sampler3D', 'uLut') +
  uniformDecl('float', 'uLutSize') +
  uniformDecl('float', 'uVignette') +
  uniformDecl('float', 'uVignetteOffset') +
  uniformDecl('float', 'uDither') +
  uniformDecl('float', 'uSatPulse') +
  uniformDecl('vec2', 'uResolution') +
  IGN_GLSL +
  '#ifndef G_F_VIGNETTE\n#define G_F_VIGNETTE\n' +
  VIGNETTE_GLSL +
  '#endif\n' +
  /* glsl */ `
#ifndef G_F_GRADE
#define G_F_GRADE
vec3 ganithaGrade( vec3 c ) {
	float lutScale = ( uLutSize - 1.0 ) / uLutSize;
	float lutOffset = 0.5 / uLutSize;
	c = texture( uLut, saturate( c ) * lutScale + lutOffset ).rgb;
	float grey = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = mix( c, vec3( grey ), saturate( uSatPulse ) );
	c *= ganithaVignette( gl_FragCoord.xy / uResolution, uVignette, uVignetteOffset );
	c += ( ganithaIGN( gl_FragCoord.xy ) - 0.5 ) * ( uDither / 255.0 );
	return c;
}
#endif
` +
  '#endif\n';

/** After #include <colorspace_fragment>. */
export const GRADE_FRAGMENT = /* glsl */ `
#if defined( TONE_MAPPING ) && defined( PIPELINE_DIRECT )
	gl_FragColor.rgb = ganithaGrade( gl_FragColor.rgb );
#endif
`;

export const GRADE_MARKER = 'ganithaGrade(';
