// TerrainMaterial (DESIGN §8.2): ground and track bed. MeshStandardMaterial base, world-space
// top-down tiling (uv = position.xz / tile). 2 layers (3 on High and up, TERRAIN_LAYERS_3),
// vertex-colour weights (world/pack TERRAIN_COLOR: r layer 1, g layer 2, b wetness), height blend
// from the normal_height B channel, macro noise, the planar lightmap, detail normal on High and up
// (DETAIL_NORMALS). Options: procedural weights (pack-less ground such as today's legacy plane),
// teaRows stripes (Tea Hills L3 terraces) and wetness. <= 80 ALU, 6 fetches on Medium.
import * as THREE from 'three';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { albedoPlaceholder, flatNormalTexture } from '../uniforms';
import { NORMAL_DECODE_GLSL, WORLD_TO_VIEW_NORMAL, patchStandardShader, type Uniforms } from './standard';
import { bindLightmap, lightmapUniforms, type LightmapBinding } from './World';
import { uniformDecl } from '../chunks';

export interface TerrainLayer {
  /** albedo_rough.ktx2 (sRGB RGB, roughness in A). */
  albedo?: THREE.Texture | null;
  /** normal_height.ktx2 (RG normal, B height). */
  nh?: THREE.Texture | null;
  /** Metres per repeat. */
  tile?: number;
  /** material.json factors.heightRangeMetres (sharpens the height blend of rough layers). */
  heightRange?: number;
  /** Placeholder colour until the textures load. */
  color?: THREE.ColorRepresentation;
}

export interface TerrainParams {
  layers: TerrainLayer[];
  /** 0 = weights from COLOR_0 (packs), 1 = procedural weights from the macro noise (legacy plane). */
  procedural?: number;
  /** Procedural weight scale (1/m) and bias ( > 0 favours layer 1). */
  proceduralScale?: number;
  proceduralBias?: [number, number];
  /** Macro brightness variation 0..1. */
  macro?: number;
  /** Tea Hills terrace stripes 0..1. */
  teaRows?: number;
  /** Extra wetness everywhere 0..1 (City dusk roads). */
  wetness?: number;
  lightmap?: LightmapBinding | null;
  name?: string;
}

export interface TerrainUniforms extends Uniforms, ReturnType<typeof lightmapUniforms> {
  uL0Alb: THREE.IUniform<THREE.Texture>;
  uL0Nh: THREE.IUniform<THREE.Texture>;
  uL1Alb: THREE.IUniform<THREE.Texture>;
  uL1Nh: THREE.IUniform<THREE.Texture>;
  uL2Alb: THREE.IUniform<THREE.Texture>;
  uL2Nh: THREE.IUniform<THREE.Texture>;
  uLayerTile: THREE.IUniform<THREE.Vector3>;
  uLayerSharp: THREE.IUniform<THREE.Vector3>;
  uProcMix: THREE.IUniform<number>;
  uProcScale: THREE.IUniform<number>;
  uProcBias: THREE.IUniform<THREE.Vector2>;
  uMacro: THREE.IUniform<number>;
  uTeaRows: THREE.IUniform<number>;
  uWet: THREE.IUniform<number>;
}

const PARS =
  uniformDecl('sampler2D', 'uL0Alb') +
  uniformDecl('sampler2D', 'uL0Nh') +
  uniformDecl('sampler2D', 'uL1Alb') +
  uniformDecl('sampler2D', 'uL1Nh') +
  '#ifdef TERRAIN_LAYERS_3\n' +
  uniformDecl('sampler2D', 'uL2Alb') +
  uniformDecl('sampler2D', 'uL2Nh') +
  '#endif\n' +
  uniformDecl('vec3', 'uLayerTile') +
  uniformDecl('vec3', 'uLayerSharp') +
  uniformDecl('float', 'uProcMix') +
  uniformDecl('float', 'uProcScale') +
  uniformDecl('vec2', 'uProcBias') +
  uniformDecl('float', 'uMacro') +
  uniformDecl('float', 'uTeaRows') +
  uniformDecl('float', 'uWet') +
  uniformDecl('sampler2D', 'uNoiseTex') +
  '#ifdef DETAIL_NORMALS\n' +
  uniformDecl('sampler2D', 'uDetailNormal') +
  '#endif\n' +
  NORMAL_DECODE_GLSL +
  /* glsl */ `
vec3 gTerrainN = vec3( 0.0, 0.0, 1.0 );
float gTerrainRough = 1.0;
float gTerrainWet = 0.0;
// Height-aware blend of two layers (weight w of b over a); returns b's share.
float ganithaHeightBlend( float ha, float hb, float w, float sharp ) {
	float depth = 0.2 / max( sharp, 0.25 );
	float a = ha + ( 1.0 - w );
	float b = hb + w;
	float ma = max( a, b ) - depth;
	float wa = max( a - ma, 0.0 );
	float wb = max( b - ma, 0.0 );
	return wb / max( wa + wb, 1e-4 );
}
`;

const MAP_FRAGMENT = /* glsl */ `
	vec2 gP = vGWorld.xz;
	vec4 gN4 = texture2D( uNoiseTex, gP * uProcScale );
	#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
		vec3 gVc = vColor.rgb;
	#else
		vec3 gVc = vec3( 0.0 );
	#endif
	float gW1 = mix( gVc.r, smoothstep( 0.32, 0.68, gN4.b + uProcBias.x ), uProcMix );
	vec2 gUv0 = gP * uLayerTile.x;
	vec2 gUv1 = gP * uLayerTile.y;
	vec4 gA0 = texture2D( uL0Alb, gUv0 );
	vec4 gH0 = texture2D( uL0Nh, gUv0 );
	vec4 gA1 = texture2D( uL1Alb, gUv1 );
	vec4 gH1 = texture2D( uL1Nh, gUv1 );
	float gB1 = ganithaHeightBlend( gH0.b, gH1.b, gW1, uLayerSharp.y );
	vec4 gAlb = mix( gA0, gA1, gB1 );
	vec4 gNh = mix( gH0, gH1, gB1 );
	#ifdef TERRAIN_LAYERS_3
		float gW2 = mix( gVc.g, smoothstep( 0.55, 0.8, gN4.g + uProcBias.y ), uProcMix );
		vec2 gUv2 = gP * uLayerTile.z;
		vec4 gA2 = texture2D( uL2Alb, gUv2 );
		vec4 gH2 = texture2D( uL2Nh, gUv2 );
		float gB2 = ganithaHeightBlend( gNh.b, gH2.b, gW2, uLayerSharp.z );
		gAlb = mix( gAlb, gA2, gB2 );
		gNh = mix( gNh, gH2, gB2 );
	#endif
	// Macro variation (breaks up tiling at distance), from the same noise fetch as the weights.
	float gMacro = mix( 1.0, 0.72 + 0.56 * gN4.r, uMacro );
	gAlb.rgb *= gMacro;
	// Tea terraces: darker furrows between rows that follow x (the terraces run along the track).
	float gRow = 0.5 + 0.5 * sin( gP.x * 4.49 + gN4.a * 1.5 );
	gAlb.rgb *= mix( 1.0, 0.55 + 0.45 * smoothstep( 0.15, 0.6, gRow ), uTeaRows );
	// Wetness: darker, glossier (vertex colour b plus a global amount).
	gTerrainWet = saturate( gVc.b + uWet );
	gAlb.rgb *= mix( 1.0, 0.62, gTerrainWet );
	gTerrainRough = gAlb.a * mix( 1.0, 0.32, gTerrainWet );
	diffuseColor.rgb *= gAlb.rgb;
	gTerrainN = ganithaDecodeNormal( gNh, 1.0, 1.0 );
	#ifdef DETAIL_NORMALS
		vec2 gDn = texture2D( uDetailNormal, gP * 0.83 ).rg * 2.0 - 1.0;
		gTerrainN = normalize( vec3( gTerrainN.xy + gDn * 0.35, gTerrainN.z ) );
	#endif
`;

// Top-down frame: T = +X, B = -Z (image up), N = +Y (see standard.ts BOX_FRAME_GLSL).
const NORMAL_FRAGMENT = /* glsl */ `
	vec3 gNW = normalize( vec3( gTerrainN.x, gTerrainN.z, -gTerrainN.y ) );
	normal = ${WORLD_TO_VIEW_NORMAL};
`;

export function terrainUniformsOf(m: THREE.Material): TerrainUniforms | null {
  return ((m.userData as { terrainUniforms?: TerrainUniforms }).terrainUniforms ?? null) as TerrainUniforms | null;
}

/** Swaps a layer's textures (same program). */
export function setTerrainLayer(m: THREE.Material, index: 0 | 1 | 2, layer: TerrainLayer): void {
  const u = terrainUniformsOf(m);
  if (!u) return;
  const alb = (['uL0Alb', 'uL1Alb', 'uL2Alb'] as const)[index];
  const nh = (['uL0Nh', 'uL1Nh', 'uL2Nh'] as const)[index];
  if (layer.albedo) u[alb].value = layer.albedo;
  if (layer.nh) u[nh].value = layer.nh;
  if (layer.tile) u.uLayerTile.value.setComponent(index, 1 / layer.tile);
  if (layer.heightRange !== undefined) u.uLayerSharp.value.setComponent(index, Math.max(0.25, Math.min(4, layer.heightRange / 0.05)));
}

function createTerrain(p: TerrainParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true });
  m.fog = false;
  if (p.name) m.name = p.name;
  const L = [0, 1, 2].map((i) => p.layers[i] ?? p.layers[p.layers.length - 1] ?? {});
  const u: TerrainUniforms = {
    uL0Alb: { value: L[0].albedo ?? albedoPlaceholder(L[0].color ?? 0x6a5a45, 0.9) },
    uL0Nh: { value: L[0].nh ?? flatNormalTexture() },
    uL1Alb: { value: L[1].albedo ?? albedoPlaceholder(L[1].color ?? 0x5d6a3a, 0.9) },
    uL1Nh: { value: L[1].nh ?? flatNormalTexture() },
    uL2Alb: { value: L[2].albedo ?? albedoPlaceholder(L[2].color ?? 0x6d6b57, 0.9) },
    uL2Nh: { value: L[2].nh ?? flatNormalTexture() },
    uLayerTile: { value: new THREE.Vector3(1 / (L[0].tile ?? 2), 1 / (L[1].tile ?? 2), 1 / (L[2].tile ?? 2)) },
    uLayerSharp: { value: new THREE.Vector3(...L.map((l) => Math.max(0.25, Math.min(4, (l.heightRange ?? 0.05) / 0.05)))) },
    uProcMix: { value: p.procedural ?? 0 },
    uProcScale: { value: p.proceduralScale ?? 1 / 37 },
    uProcBias: { value: new THREE.Vector2(...(p.proceduralBias ?? [0, 0])) },
    uMacro: { value: p.macro ?? 0.6 },
    uTeaRows: { value: p.teaRows ?? 0 },
    uWet: { value: p.wetness ?? 0 },
    ...lightmapUniforms(),
  };
  bindLightmap(u, p.lightmap);
  m.userData.terrainUniforms = u;
  m.onBeforeCompile = (shader) => {
    patchStandardShader(shader, {
      where: 'TerrainMaterial',
      curve: true,
      fog: 'world',
      lightmap: true,
      shadowmask: true,
      specAA: null,
      grade: true,
      cloud: true,
      uniforms: u,
      fragmentPars: PARS,
      mapFragment: MAP_FRAGMENT,
      roughnessFragment: '\tfloat roughnessFactor = roughness * gTerrainRough;',
      normalFragment: NORMAL_FRAGMENT,
    });
    // The vertex colours are layer weights, not a tint.
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '');
  };
  return ctx.finish(m, 'layers');
}

function precompileGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const n = g.getAttribute('position').count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('uv1', g.getAttribute('uv').clone());
  return g;
}

export const TerrainMaterialFamily: MaterialFamilyDef<TerrainParams> = {
  tags: ['terrain'],
  worldSpace: true,
  description: 'Ground and track bed: 2-3 height-blended layers by vertex colour, macro noise, planar lightmap',
  create: createTerrain,
  precompile: () => [{ params: { layers: [{}, {}] }, geometry: precompileGeometry }],
};
