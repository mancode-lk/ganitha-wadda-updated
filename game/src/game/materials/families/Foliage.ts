// FoliageMaterial (DESIGN §8.2, §11.4): instanced vegetation (InstancedMesh per species and LOD).
// MeshStandardMaterial base. Inputs: atlas albedo + alpha (albedo_alpha.ktx2), normal + thickness
// (normal_thickness.ktx2: RG normal, B translucency), wrap diffuse, translucency
// pow(sat(V.-L), 4) x thickness, SH9 x instance skyVis (no diffuse PMREM), instance sunVis as the
// baked V of the shadowmask, vertex AO (COLOR_0.a), wind (§11.4), coverage (§8.3).
// <= 45 ALU, 2 fetches.
//
// GEOMETRY CONTRACT (WP08 InstancePool):
//   COLOR_0 (attribute 'color', vec4): R flex, G phase, B flutter, A AO (species packer). Keep
//     material.vertexColors false: the factory reads 'color' itself.
//   instanceParams (InstancedBufferAttribute, vec4): sunVis, skyVis, tint 0..1, windPhase 0..1
//     (scatter.bin SUN_VIS, SKY_VIS, TINT, WIND_PHASE). foliageInstanceAttribute(n) makes one.
//   Palm fronds: uv.x runs along the frond (wind 'palm' bends it).
import * as THREE from 'three';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { albedoPlaceholder, flatNormalTexture } from '../uniforms';
import { COTANGENT_GLSL, patchStandardShader, type Uniforms } from './standard';
import { COVERAGE_PARS, SH9_PARS, WIND_PARS, uniformDecl, varyingDecl } from '../chunks';

export type WindClass = 'none' | 'grass' | 'shrub' | 'tree' | 'palm';

export interface FoliageParams {
  albedo?: THREE.Texture | null;
  /** normal_thickness.ktx2 (RG normal, B thickness); null: flat normal, thickness 0.5. */
  normal?: THREE.Texture | null;
  roughness?: number;
  wind?: WindClass;
  /** Translucency strength (0..1.5). */
  translucency?: number;
  /** Diffuse wrap (0..0.6). */
  wrap?: number;
  doubleSided?: boolean;
  name?: string;
}

/** Wind scales per class (flex x flutter): grass bends most, trees least. */
const WIND_SCALE: Record<WindClass, number> = { none: 0, grass: 1.2, shrub: 0.8, tree: 0.55, palm: 0.9 };

export interface FoliageUniforms extends Uniforms {
  uAlbedoAlpha: THREE.IUniform<THREE.Texture>;
  uNormalThick: THREE.IUniform<THREE.Texture>;
  uTexSize: THREE.IUniform<THREE.Vector2>;
  uTranslucency: THREE.IUniform<number>;
  uWrap: THREE.IUniform<number>;
  uWindScale: THREE.IUniform<number>;
  uWindPalm: THREE.IUniform<number>;
}

const VERTEX_PARS =
  WIND_PARS +
  '#if !defined( USE_COLOR ) && !defined( USE_COLOR_ALPHA )\nattribute vec4 color;\n#endif\n' +
  'attribute vec4 instanceParams;\n' +
  uniformDecl('float', 'uWindScale') +
  varyingDecl('vec4', 'vGInst') +
  varyingDecl('float', 'vGAO') +
  varyingDecl('vec2', 'vGUv');

const VERTEX_BEGIN = /* glsl */ `
	vGInst = instanceParams;
	vGAO = color.a;
	vGUv = uv;
	#ifdef USE_INSTANCING
		vec3 gInstPos = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	#else
		vec3 gInstPos = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	#endif
	vec4 gWindVc = vec4( color.rgb * vec3( 1.0, 1.0, 1.0 ), color.a );
	gWindVc.r *= uWindScale;
	gWindVc.b *= uWindScale;
	transformed = ganithaWind( transformed, objectNormal, gWindVc, gInstPos, instanceParams.w, uv.x );
`;

const FRAGMENT_PARS =
  uniformDecl('float', 'uLeafOneSided') +
  uniformDecl('sampler2D', 'uAlbedoAlpha') +
  uniformDecl('sampler2D', 'uNormalThick') +
  uniformDecl('vec2', 'uTexSize') +
  uniformDecl('float', 'uTranslucency') +
  uniformDecl('float', 'uWrap') +
  uniformDecl('vec3', 'uSunIrradiance') +
  varyingDecl('vec4', 'vGInst') +
  varyingDecl('float', 'vGAO') +
  varyingDecl('vec2', 'vGUv') +
  COVERAGE_PARS +
  SH9_PARS +
  COTANGENT_GLSL +
  'float gThick = 0.5;\n';

const MAP_FRAGMENT = /* glsl */ `
	if (uLeafOneSided > 0.5 && !gl_FrontFacing) discard;
	vec4 gA = texture2D( uAlbedoAlpha, vGUv );
	vec3 gTint = mix( vec3( 0.86, 0.94, 0.8 ), vec3( 1.08, 1.04, 0.92 ), vGInst.z );
	diffuseColor.rgb *= gA.rgb * gTint;
	diffuseColor.a = ganithaCoverage( gA.a, vGUv * uTexSize );
	gBakedV = vGInst.x;
`;

const NORMAL_FRAGMENT = /* glsl */ `
	vec4 gNt = texture2D( uNormalThick, vGUv );
	gThick = gNt.b;
	vec3 gNT = vec3( gNt.xy * 2.0 - 1.0, 0.0 );
	gNT.z = sqrt( saturate( 1.0 - dot( gNT.xy, gNT.xy ) ) );
	gNT.y = -gNT.y;
	normal = normalize( ganithaTangentFrame( - vViewPosition, normal, vGUv ) * gNT );
	// SH9 ambient x sky visibility x vertex AO replaces the diffuse PMREM (§5.4).
	vec3 gNWorld = transformNormalByInverseViewMatrix( normal, viewMatrix );
	gLmIrradiance = ganithaSH9( gNWorld ) * vGInst.y * mix( 0.35, 1.0, vGAO );
	gIblDiffuse = 0.0;
	gSpecOcc = vGInst.y * vGAO;
`;

const AFTER_LIGHTS = /* glsl */ `
	reflectedLight.directSpecular = clamp( reflectedLight.directSpecular, 0.0, 1.5 );
	{
		vec3 gVw = normalize( cameraPosition - ganithaBent( vGWorld ) );
		float gBack = pow( saturate( dot( gVw, -uSunDir ) ), 4.0 );
		reflectedLight.directDiffuse += diffuseColor.rgb * uSunIrradiance * gBack * gThick * uTranslucency * ganithaSunVis( 1.0 ) * RECIPROCAL_PI;
	}
`;

/** An instanceParams attribute for n instances (sunVis 1, skyVis 1, tint 0.5, phase by index). */
export function foliageInstanceAttribute(n: number): THREE.InstancedBufferAttribute {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  for (let i = 0; i < n; i++) a.setXYZW(i, 1, 1, 0.5, (i * 0.618034) % 1);
  return a;
}

function createFoliage(p: FoliageParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: p.roughness ?? 0.55, metalness: 0, side: THREE.DoubleSide });
  m.fog = false;
  m.alphaToCoverage = 'COVERAGE_A2C' in ctx.session.defines;
  if (p.name) m.name = p.name;
  const wind = p.wind ?? 'shrub';
  const img = p.albedo?.image as { width?: number; height?: number } | undefined;
  const u: FoliageUniforms = {
    uLeafOneSided: { value: p.doubleSided === false ? 1 : 0 },
    uAlbedoAlpha: { value: p.albedo ?? albedoPlaceholder(0x4f7a2a, 1) },
    uNormalThick: { value: p.normal ?? flatNormalTexture() },
    uTexSize: { value: new THREE.Vector2(img?.width ?? 1024, img?.height ?? 1024) },
    uTranslucency: { value: p.translucency ?? 0.8 },
    uWrap: { value: p.wrap ?? 0.35 },
    uWindScale: { value: WIND_SCALE[wind] },
    uWindPalm: { value: wind === 'palm' ? 1 : 0 },
  };
  m.userData.foliageUniforms = u;
  m.onBeforeCompile = (shader) => {
    patchStandardShader(shader, {
      where: 'FoliageMaterial',
      curve: true,
      fog: 'world',
      lightmap: false,
      shadowmask: true,
      specAA: null,
      grade: true,
      cloud: true,
      uniforms: u,
      vertexPars: VERTEX_PARS,
      vertexBegin: VERTEX_BEGIN,
      fragmentPars: FRAGMENT_PARS,
      mapFragment: MAP_FRAGMENT,
      roughnessFragment: '\tfloat roughnessFactor = roughness;',
      normalFragment: NORMAL_FRAGMENT,
      afterLights: AFTER_LIGHTS,
      lightsParsEdits: [
        [
          'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
          'float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + uWrap ) / ( 1.0 + uWrap ) );',
        ],
      ],
    });
  };
  return ctx.finish(m, 'foliage');
}

function precompileGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.5, 0.5);
  const n = g.getAttribute('position').count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 4).fill(0.5), 4));
  g.setAttribute('instanceParams', foliageInstanceAttribute(1));
  return g;
}

export const FoliageMaterialFamily: MaterialFamilyDef<FoliageParams> = {
  tags: ['foliage'],
  worldSpace: true,
  description: 'Instanced vegetation: atlas albedo+alpha, normal+thickness, wrap and translucency, SH9 x skyVis, wind',
  create: createFoliage,
  precompile: () => [{ params: {}, object: 'instanced', geometry: precompileGeometry }],
};
