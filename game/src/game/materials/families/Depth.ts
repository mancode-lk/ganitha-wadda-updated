// Depth variants (DESIGN §5.3, §8.2): customDepthMaterial for shadow casters with the same curve
// and wind code as their visible material, so CPU-bent and GPU-bent casters agree with receivers
// and swaying vegetation (layer 2 on High/Ultra) casts swaying shadows. Skinning is three's own.
//   createMaterial('DepthMaterial', { wind: 'tree' })   -> mesh.customDepthMaterial
import * as THREE from 'three';
import { applyCurve } from '../../world/Curve';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { WIND_PARS } from '../chunks';
import { MaterialUniforms, whiteTexture } from '../uniforms';
import { insertAfterInclude } from '../patch';

export interface DepthParams {
  /** Wind class of the caster ('none' = curve only). */
  wind?: 'none' | 'grass' | 'shrub' | 'tree' | 'palm';
  /** Cut-out casters: alpha map (A) tested at 0.5. */
  alphaMap?: THREE.Texture | null;
}

const WIND_SCALE = { none: 0, grass: 1.2, shrub: 0.8, tree: 0.55, palm: 0.9 } as const;

function createDepth(p: DepthParams, ctx: FamilyContext): THREE.MeshDepthMaterial {
  const wind = p.wind ?? 'none';
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.map = p.alphaMap ?? whiteTexture();
  m.alphaTest = 0.5;
  const scale = { value: WIND_SCALE[wind] };
  const palm = { value: wind === 'palm' ? 1 : 0 };
  m.onBeforeCompile = (shader) => {
    applyCurve(shader);
    if (wind === 'none') return;
    Object.assign(shader.uniforms, {
      uWindDir: SharedUniforms.uWindDir,
      uWindStrength: SharedUniforms.uWindStrength,
      uTime: SharedUniforms.uTime,
      uNoiseTex: MaterialUniforms.uNoiseTex,
      uWindScale: scale,
      uWindPalm: palm,
    });
    let vs = shader.vertexShader;
    vs = insertAfterInclude(
      vs,
      'common',
      `${WIND_PARS}\nuniform float uWindScale;\n#if !defined( USE_COLOR ) && !defined( USE_COLOR_ALPHA )\nattribute vec4 color;\n#endif\nattribute vec4 instanceParams;`,
      'DepthMaterial',
    );
    vs = insertAfterInclude(
      vs,
      'begin_vertex',
      `	#ifdef USE_INSTANCING
		vec3 gInstPos = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	#else
		vec3 gInstPos = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	#endif
	vec4 gWindVc = color;
	gWindVc.r *= uWindScale;
	gWindVc.b *= uWindScale;
	transformed = ganithaWind( transformed, normal, gWindVc, gInstPos, instanceParams.w, uv.x );`,
      'DepthMaterial',
    );
    shader.vertexShader = vs;
  };
  return ctx.finish(m, `depth-${wind === 'none' ? 'curve' : 'wind'}`);
}

export const DepthMaterialFamily: MaterialFamilyDef<DepthParams> = {
  worldSpace: false,
  description: 'Shadow-caster depth variants with curve and wind (customDepthMaterial)',
  create: createDepth,
  precompile: () => [],
};
