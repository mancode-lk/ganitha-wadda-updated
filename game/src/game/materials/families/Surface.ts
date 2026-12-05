// Decal, EmissiveWindow, LaneStrip and Glass (DESIGN §8.2): the special surfaces of the worlds,
// all MeshStandardMaterial patches through families/standard.ts (curve, fog, shadowmask, grade).
//   DecalMaterial           blob shadows, contact AO, puddles, footprints, road damage, lane paint:
//                           albedo + alpha (albedo_alpha.ktx2) and normal, alpha blended over the
//                           ground, polygon offset, no depth write. <= 40 ALU.
//   EmissiveWindowMaterial  facade albedo/normal plus a window grid in UV space; random windows
//                           light up when uDusk = 1 (City finale), lit fraction per material.
//   LaneStripMaterial       violet emissive lane strips and chevrons scrolling toward the camera
//                           (Space). Never cyan (R3): a cyan colour is replaced by violet.
//   GlassMaterial           environment-reflective tower glass: low roughness, Fresnel opacity.
import * as THREE from 'three';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { albedoPlaceholder, flatNormalTexture } from '../uniforms';
import { COTANGENT_GLSL, NORMAL_DECODE_GLSL, patchStandardShader, type Uniforms } from './standard';
import { uniformDecl, varyingDecl } from '../chunks';
import { WorldMaterialFamily, worldUniformsOf, type LightmapBinding } from './World';

const UV_VERTEX = { vertexPars: varyingDecl('vec2', 'vGUv'), vertexEnd: '\tvGUv = uv;' };

const MESH_NORMAL = /* glsl */ `
	vec3 gNT = ganithaDecodeNormal( texture2D( uNormalTex, gUv ), uNormalMode, 1.0 );
	gNT.y = -gNT.y;
	normal = normalize( ganithaTangentFrame( - vViewPosition, normal, gUv ) * gNT );
`;

const COMMON_PARS =
  uniformDecl('sampler2D', 'uAlbedoTex') +
  uniformDecl('sampler2D', 'uNormalTex') +
  uniformDecl('float', 'uNormalMode') +
  uniformDecl('vec2', 'uTile') +
  varyingDecl('vec2', 'vGUv') +
  COTANGENT_GLSL +
  NORMAL_DECODE_GLSL +
  'vec2 gUv = vec2( 0.0 );\nfloat gRoughTex = 1.0;\n';

// ---------------------------------------------------------------- Decal

export interface DecalParams {
  albedo?: THREE.Texture | null;
  normal?: THREE.Texture | null;
  normalMode?: 0 | 1;
  /** Flat colour decal (blob shadow, contact AO) when no albedo: rgb and opacity. */
  color?: THREE.ColorRepresentation;
  opacity?: number;
  roughness?: number;
  tile?: [number, number];
}

function createDecal(p: DecalParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: p.color ?? 0xffffff,
    roughness: p.roughness ?? 0.6,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
    opacity: p.opacity ?? 1,
  });
  m.fog = false;
  const u: Uniforms = {
    uAlbedoTex: { value: p.albedo ?? albedoPlaceholder(0xffffff, 1) },
    uNormalTex: { value: p.normal ?? flatNormalTexture() },
    uNormalMode: { value: p.normalMode ?? 0 },
    uTile: { value: new THREE.Vector2(...(p.tile ?? [1, 1])) },
  };
  m.userData.decalUniforms = u;
  m.onBeforeCompile = (shader) =>
    patchStandardShader(shader, {
      where: 'DecalMaterial',
      curve: true,
      fog: 'world',
      lightmap: false,
      shadowmask: true,
      specAA: null,
      grade: true,
      cloud: true,
      uniforms: u,
      ...UV_VERTEX,
      fragmentPars: COMMON_PARS,
      mapFragment: '\tgUv = vGUv * uTile;\n\tvec4 gAlb = texture2D( uAlbedoTex, gUv );\n\tdiffuseColor *= gAlb;',
      normalFragment: MESH_NORMAL,
    });
  return ctx.finish(m, 'decal');
}

export const DecalMaterialFamily: MaterialFamilyDef<DecalParams> = {
  tags: ['decal'],
  worldSpace: true,
  description: 'Alpha-blended ground decals: blob shadow, contact AO, puddles, footprints, road damage',
  create: createDecal,
  precompile: () => [{ params: {}, geometry: () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2) }],
};

// ---------------------------------------------------------------- EmissiveWindow

export interface EmissiveWindowParams {
  albedo?: THREE.Texture | null;
  normal?: THREE.Texture | null;
  normalMode?: 0 | 1;
  /** Windows per UV unit (columns, rows). */
  grid?: [number, number];
  /** Share of windows lit at full dusk. */
  litFraction?: number;
  /** Warm interior colour (linear) and intensity. */
  windowColor?: THREE.ColorRepresentation;
  intensity?: number;
  tile?: [number, number];
  lightmap?: LightmapBinding | null;
}

function createEmissiveWindow(p: EmissiveWindowParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  const m = WorldMaterialFamily.create({
    uv: 'mesh', maps: { albedo: p.albedo ?? albedoPlaceholder(0x6a6a70, 0.6), normal: p.normal, normalMode: p.normalMode },
    roughness: 1, lightmap: p.lightmap,
    windows: { grid: p.grid, litFraction: p.litFraction, color: p.windowColor, intensity: p.intensity },
    name: 'EmissiveWindowMaterial:windows',
  }, { ...ctx, finish: (material, variant, defs) => ctx.finish(material, variant, defs, 'WorldMaterial') }) as THREE.MeshStandardMaterial;
  const u = worldUniformsOf(m)!;
  u.uTile.value.set(...(p.tile ?? [1, 1]));
  m.userData.windowUniforms = u;
  return m;
}
export const EmissiveWindowMaterialFamily: MaterialFamilyDef<EmissiveWindowParams> = {
  tags: ['emissiveWindow'],
  worldSpace: true,
  description: 'Facades with a window grid; random windows light up at dusk (uDusk)',
  create: createEmissiveWindow,
  precompile: () => [{ params: {} }],
};

// ---------------------------------------------------------------- LaneStrip

export interface LaneStripParams {
  /** Strip colour (linear). Violet by default; cyan hues are replaced (R3). */
  color?: THREE.ColorRepresentation;
  intensity?: number;
  /** Scroll speed toward the camera (m/s) and chevron spacing (m). */
  speed?: number;
  spacing?: number;
  /** 0 = continuous strip with pulses, 1 = chevrons. */
  chevrons?: number;
}

/** Reserved gate cyan (#5AD7FF) and its neighbourhood must never be a scenery emissive (R3). */
export function isReservedCyan(c: THREE.Color): boolean {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const hue = hsl.h * 360;
  return hsl.s > 0.25 && hue >= 165 && hue <= 215;
}

const STRIP_PARS = uniformDecl('vec3', 'uStripColor') + uniformDecl('float', 'uStripSpeed') + uniformDecl('float', 'uStripSpacing') + uniformDecl('float', 'uChevrons') + uniformDecl('float', 'uTime');

const STRIP_EMISSIVE = /* glsl */ `
	{
		// Scrolls toward the camera: the runner runs to -z, so the pattern moves to +z.
		float z = vGWorld.z - uTime * uStripSpeed;
		float ph = fract( z / uStripSpacing );
		float pulse = 0.55 + 0.45 * smoothstep( 0.0, 0.25, ph ) * ( 1.0 - smoothstep( 0.35, 0.6, ph ) );
		float across = fract( vGWorld.x * 1.7 );
		float chev = smoothstep( 0.0, 0.08, fract( z / uStripSpacing + abs( across - 0.5 ) * 0.6 ) ) * ( 1.0 - smoothstep( 0.18, 0.26, fract( z / uStripSpacing + abs( across - 0.5 ) * 0.6 ) ) );
		float k = mix( pulse, 0.35 + 0.65 * chev, uChevrons );
		totalEmissiveRadiance += uStripColor * k;
	}
`;

function createLaneStrip(p: LaneStripParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  let color = new THREE.Color(p.color ?? 0x8a5cff);
  if (isReservedCyan(color)) {
    console.warn('[materials] LaneStrip colour is in the reserved gate cyan; using violet (R3)');
    color = new THREE.Color(0x8a5cff);
  }
  const m = new THREE.MeshStandardMaterial({ color: 0x15121f, roughness: 0.35, metalness: 0.2 });
  m.fog = false;
  const u: Uniforms = {
    uStripColor: { value: color.multiplyScalar(p.intensity ?? 3.2) },
    uStripSpeed: { value: p.speed ?? 6 },
    uStripSpacing: { value: p.spacing ?? 4 },
    uChevrons: { value: p.chevrons ?? 0 },
  };
  m.userData.stripUniforms = u;
  m.onBeforeCompile = (shader) =>
    patchStandardShader(shader, {
      where: 'LaneStripMaterial',
      curve: true,
      fog: 'world',
      lightmap: false,
      shadowmask: true,
      specAA: null,
      grade: true,
      cloud: false,
      uniforms: u,
      fragmentPars: STRIP_PARS,
      emissiveFragment: STRIP_EMISSIVE,
    });
  return ctx.finish(m, 'strip');
}

export const LaneStripMaterialFamily: MaterialFamilyDef<LaneStripParams> = {
  tags: ['laneStrip'],
  worldSpace: true,
  description: 'Space lane strips: violet emissive, scrolling toward the camera, never cyan (R3)',
  create: createLaneStrip,
  precompile: () => [{ params: {} }],
};

// ---------------------------------------------------------------- Glass

export interface GlassParams {
  tint?: THREE.ColorRepresentation;
  roughness?: number;
  /** Opacity facing the camera; grazing angles go to 1. */
  opacity?: number;
}

function createGlass(p: GlassParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: p.tint ?? 0x9fb4c4, roughness: p.roughness ?? 0.06, metalness: 0.1, transparent: true, depthWrite: false });
  m.forceSinglePass = true;
  m.fog = false;
  const u: Uniforms = { uGlassOpacity: { value: p.opacity ?? 0.55 } };
  m.onBeforeCompile = (shader) =>
    patchStandardShader(shader, {
      where: 'GlassMaterial',
      curve: true,
      fog: 'world',
      lightmap: false,
      shadowmask: true,
      specAA: null,
      grade: true,
      cloud: false,
      uniforms: u,
      fragmentPars: uniformDecl('float', 'uGlassOpacity'),
      beforeFog: '\t{ float fr = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 5.0 ); gl_FragColor.a = mix( uGlassOpacity, 1.0, fr ); }',
    });
  return ctx.finish(m, 'glass');
}

export const GlassMaterialFamily: MaterialFamilyDef<GlassParams> = {
  tags: ['glass'],
  worldSpace: true,
  description: 'Tower glass: PMREM reflections, Fresnel opacity',
  create: createGlass,
  precompile: () => [{ params: {} }],
};
