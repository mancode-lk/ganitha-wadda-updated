// The r187 patch points the factory relies on, and the GLSL contracts of the chunks (§7.1, §8.1,
// §8.3, §5.3). A three upgrade that moves a chunk line fails here instead of on a phone.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { R187_PATCH_POINTS, R187_STANDARD_INCLUDES } from '../../src/game/materials/patch';
import { FOG_PARS, GRADE_PARS, GRADE_FRAGMENT, SHADOWMASK_PARS, SPECAA_PARS, COVERAGE_PARS, WIND_PARS, uniformDecl } from '../../src/game/materials/chunks';
import { CURVE_GLSL } from '../../src/game/world/Curve';

describe('r187 patch points', () => {
  it('every chunk line the factory replaces exists', () => {
    for (const [chunk, line] of R187_PATCH_POINTS) {
      const text = (THREE.ShaderChunk as Record<string, string>)[chunk];
      expect(typeof text, chunk).toBe('string');
      if (line) expect(text.includes(line), `${chunk}: ${line.slice(0, 50)}`).toBe(true);
    }
  });

  it('every include the standard patcher hooks exists in meshphysical', () => {
    const src = THREE.ShaderLib.physical.vertexShader + THREE.ShaderLib.physical.fragmentShader;
    for (const inc of R187_STANDARD_INCLUDES) expect(src.includes(`#include <${inc}>`), inc).toBe(true);
  });

  it('three still provides the helpers the chunks call', () => {
    expect(THREE.ShaderChunk.common).toContain('vec2 equirectUv(');
    expect(THREE.ShaderChunk.common).toContain('transformNormalByInverseViewMatrix');
    expect(THREE.ShaderChunk.common).toContain('struct IncidentLight');
  });
});

describe('chunk contracts', () => {
  it('fog is the DESIGN §7.1 code (blurred-sky colour, Mie lobe, scale/clamp)', () => {
    expect(FOG_PARS).toContain('float d    = max( dist - uFogStart, 0.0 );');
    expect(FOG_PARS).toContain('float line = abs( k * dy ) > 1e-3 ? ( 1.0 - exp( - k * dy ) ) / ( k * dy ) : 1.0;');
    expect(FOG_PARS).toContain('uFogDensity * exp( - k * max( cameraPosition.y - uFogBaseY, 0.0 ) ) * d * line');
    expect(FOG_PARS).toContain('min( ( 1.0 - exp( - od ) ) * uFogScale, uFogClamp )');
    expect(FOG_PARS).toContain('textureLod( uFogSky, equirectUv( V ), 0.0 ).rgb * uFogExposure');
    expect(FOG_PARS).toContain('pow( max( dot( V, uSunDir ), 0.0 ), uMiePow ) * uMieStrength');
  });

  it('the grade runs on Direct only, after the colour-space conversion, guarded by TONE_MAPPING', () => {
    expect(GRADE_FRAGMENT).toContain('#if defined( TONE_MAPPING ) && defined( PIPELINE_DIRECT )');
    expect(GRADE_PARS).toContain('texture( uLut, saturate( c ) * lutScale + lutOffset )');
    expect(GRADE_PARS).toContain('ganithaVignette(');
    expect(GRADE_PARS).toContain('ganithaIGN(');
    expect(GRADE_PARS).toContain('uSatPulse');
  });

  it('shadowmask implements the three §5.3 modes', () => {
    expect(SHADOWMASK_PARS).toContain('#if defined( SHADOWMASK_DIST )');
    expect(SHADOWMASK_PARS).toContain('smoothstep( 0.8 * uShadowmaskD, uShadowmaskD, vViewPosition.z )');
    expect(SHADOWMASK_PARS).toContain('v = min( gBakedV, rt );');
    expect(SHADOWMASK_PARS).toContain('return v * gCloud;');
  });

  it('specular AA and coverage follow §8.3', () => {
    expect(SPECAA_PARS).toContain('0.25 * ( dot( ndx, ndx ) + dot( ndy, ndy ) )');
    expect(SPECAA_PARS).toContain('sqrt( r * r + min( 2.0 * v, 0.18 ) )');
    expect(SPECAA_PARS).toContain('0.08 * clamp( lod, 0.0, 4.0 )');
    expect(COVERAGE_PARS).toContain('( a - 0.5 ) / max( fwidth( a ), 1e-4 ) + 0.5');
    expect(COVERAGE_PARS).toContain('a *= 1.0 + max( lod, 0.0 ) * 0.25;');
  });

  it('wind follows §11.4', () => {
    expect(WIND_PARS).toContain('instPos.xz * 0.02 - uWindDir * uTime * 0.15');
    expect(WIND_PARS).toContain('( 0.6 * sin( uTime * 0.6 + instPhase * 6.283 ) + gust ) * vc.r * uWindStrength');
    expect(WIND_PARS).toContain('n * 0.03 * sin( uTime * 6.0 + vc.g * 20.0 ) * vc.b * uWindStrength');
  });

  it('the curve chunk is world/Curve.ts (one curve for CPU and GPU)', () => {
    expect(CURVE_GLSL.projectVertex).toContain('curveWorldPosition.y -= ganithaCurveDrop( curveWorldPosition.z );');
    expect(CURVE_GLSL.worldposVertex).toContain('worldPosition.y -= ganithaCurveDrop( worldPosition.z );');
  });

  it('uniform declarations are guarded, so two chunks never declare one twice', () => {
    const d = uniformDecl('float', 'uTime') + uniformDecl('float', 'uTime');
    expect(d.match(/uniform float uTime;/g)?.length).toBe(2);
    expect(d).toContain('#ifndef G_U_uTime');
  });
});
