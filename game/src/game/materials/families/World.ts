// WorldMaterial (DESIGN §8.2): track kit, structures and rocks. MeshStandardMaterial base.
// Inputs: albedo + roughness in A (albedo_rough.ktx2), a tangent normal (normal.ktx2, RGB) or
// normal+height (normal_height.ktx2, RG + rebuilt z), ORM only for metal props, the chunk
// lightmap (planar or UV2, one program), shadowmask, specular AA (+ roughness widening on rails,
// wet asphalt and metal), cloud shadows, height fog and the Direct grade. <= 70 ALU, 5 fetches.
//
// Uniform modes (one shared program):
//   uv 'mesh'  authored UV0 x tile repeats (pack kit pieces)
//   uv 'box'   world-space box projection by the dominant normal axis, tile in metres (the legacy
//              track kit of today's World.ts; seamless across recycled segments)
//   flat       no textures: colour (and vertex colours) only (legacy props, paint lines, rail heads)
import * as THREE from 'three';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { albedoPlaceholder, flatNormalTexture, MaterialUniforms, whiteTexture } from '../uniforms';
import { BOX_FRAME_GLSL, COTANGENT_GLSL, NORMAL_DECODE_GLSL, WORLD_TO_VIEW_NORMAL, patchStandardShader, type Uniforms } from './standard';
import { HASH_GLSL, uniformDecl, varyingDecl } from '../chunks';

export type LightmapMode = 'none' | 'planar' | 'uv2';

export interface LightmapBinding {
  texture: THREE.Texture;
  mode: LightmapMode;
  /** uLmScale: E = 2 c^2 scale. */
  scale?: number;
  /** Planar region ( xMin, xMax, u0, u1 ) (world/pack LIGHTMAP_LAYOUT.planar). */
  planar?: { xMin: number; xMax: number; u0: number; u1: number };
  /** World z of the chunk start and the chunk length (planar lookup). */
  chunkZ?: number;
  length?: number;
}

export interface WorldMaps {
  albedo?: THREE.Texture | null;
  normal?: THREE.Texture | null;
  /** 0 = RGB normal (normal.ktx2), 1 = RG + rebuilt z (normal_height / normal_thickness). */
  normalMode?: 0 | 1;
  orm?: THREE.Texture | null;
}

export interface WorldParams {
  windows?: { grid?: [number, number]; litFraction?: number; color?: THREE.ColorRepresentation; intensity?: number };
  uv?: 'mesh' | 'box';
  flat?: boolean;
  vertexColors?: boolean;
  maps?: WorldMaps;
  /** Box: metres per repeat ([u, v] or one value); mesh: UV repeats. */
  tile?: number | [number, number];
  /** Linear tint multiplied into the albedo. */
  color?: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  normalStrength?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  /** Roughness widening from normal-map minification (rails, wet asphalt, metal). */
  roughWiden?: boolean;
  lightmap?: LightmapBinding | null;
  side?: THREE.Side;
  /** Gameplay objects bind 0.55 / 0.35 fog (R6); default world 1 / 1. */
  fog?: 'world' | 'gameplay';
  name?: string;
}

/** The uniforms a WorldMaterial owns (setWorldMaps / setWorldLightmap write them). */
export interface WorldUniforms extends Uniforms {
  uSurfaceMode: THREE.IUniform<number>;
  uAlbedoRough: THREE.IUniform<THREE.Texture>;
  uNormalTex: THREE.IUniform<THREE.Texture>;
  uOrmTex: THREE.IUniform<THREE.Texture>;
  uTile: THREE.IUniform<THREE.Vector2>;
  uNormalMode: THREE.IUniform<number>;
  uNormalStrength: THREE.IUniform<number>;
  uOrmMix: THREE.IUniform<number>;
  uRoughWiden: THREE.IUniform<number>;
  uTexSize: THREE.IUniform<THREE.Vector2>;
  uLightmap: THREE.IUniform<THREE.Texture>;
  uLmMode: THREE.IUniform<number>;
  uLmScale: THREE.IUniform<number>;
  uLmPlanar: THREE.IUniform<THREE.Vector4>;
  uLmChunk: THREE.IUniform<THREE.Vector2>;
}

const PARS =
  HASH_GLSL + uniformDecl('vec2', 'uGrid') + uniformDecl('float', 'uLitFraction') +
  uniformDecl('vec3', 'uWindowColor') + uniformDecl('float', 'uWindowEnabled') + uniformDecl('float', 'uDusk') +
  uniformDecl('float', 'uSurfaceMode') +
  uniformDecl('float', 'uWorldOneSided') +
  varyingDecl('vec4', 'vSurface') +
  varyingDecl('vec4', 'vEmission') +
  uniformDecl('sampler2D', 'uAlbedoRough') +
  uniformDecl('sampler2D', 'uNormalTex') +
  uniformDecl('sampler2D', 'uOrmTex') +
  uniformDecl('vec2', 'uTile') +
  uniformDecl('float', 'uNormalMode') +
  uniformDecl('float', 'uNormalStrength') +
  uniformDecl('float', 'uOrmMix') +
  uniformDecl('vec2', 'uTexSize') +
  varyingDecl('vec2', 'vGUv') +
  BOX_FRAME_GLSL +
  COTANGENT_GLSL +
  NORMAL_DECODE_GLSL +
  /* glsl */ `
vec2 gUv = vec2( 0.0 );
mat3 gTbn = mat3( 1.0 );
float gRoughTex = 1.0;
vec4 gOrm = vec4( 1.0 );
`;

// Uniform modes share one shader: 0 flat, 1 authored UV, 2 box projection. Optional
// per-vertex factors let differently coloured flat primitives merge without an atlas.
const SHARED_MAP = `
 if (uWorldOneSided > 0.5 && !gl_FrontFacing) discard;
 diffuseColor.rgb *= vSurface.rgb;
 if (uSurfaceMode > 0.5) {
  if (uSurfaceMode > 1.5) { ganithaBoxFrame(vGWorld, normalize(vGWorldN), gUv, gTbn); gUv *= uTile; }
  else { gUv = vGUv * uTile; }
  vec4 gAlb = texture2D(uAlbedoRough, gUv);
  diffuseColor.rgb *= gAlb.rgb;
  gRoughTex = gAlb.a;
  gOrm = texture2D(uOrmTex, gUv);
  diffuseColor.rgb *= mix(1.0, gOrm.r, uOrmMix);
 }
`;
const SHARED_NORMAL = `
 if (uSurfaceMode > 0.5) {
  vec3 gNT = ganithaDecodeNormal(texture2D(uNormalTex, gUv), uNormalMode, uNormalStrength);
  if (uSurfaceMode > 1.5) { vec3 gNW = normalize(gTbn * gNT); normal = ${WORLD_TO_VIEW_NORMAL}; }
  else { gNT.y = -gNT.y; normal = normalize(ganithaTangentFrame(-vViewPosition, normal, gUv) * gNT); }
 }
`;

function tileVector(tile: WorldParams['tile']): THREE.Vector2 {
  if (Array.isArray(tile)) return new THREE.Vector2(1 / Math.max(1e-3, tile[0]), 1 / Math.max(1e-3, tile[1]));
  const t = typeof tile === 'number' ? tile : 1;
  return new THREE.Vector2(1 / Math.max(1e-3, t), 1 / Math.max(1e-3, t));
}

function texSize(t: THREE.Texture | null | undefined): THREE.Vector2 {
  const img = t?.image as { width?: number; height?: number } | undefined;
  return new THREE.Vector2(img?.width ?? 512, img?.height ?? 512);
}

export function worldUniformsOf(m: THREE.Material): WorldUniforms | null {
  return ((m.userData as { worldUniforms?: WorldUniforms }).worldUniforms ?? null) as WorldUniforms | null;
}

/** Swaps a WorldMaterial's textures (same program: samplers are uniforms). */
export function setWorldMaps(m: THREE.Material, maps: WorldMaps): void {
  const u = worldUniformsOf(m);
  if (!u) return;
  if (maps.albedo) u.uAlbedoRough.value = maps.albedo;
  if (maps.normal) {
    u.uNormalTex.value = maps.normal;
    u.uTexSize.value.copy(texSize(maps.normal));
  }
  if (maps.normalMode !== undefined) u.uNormalMode.value = maps.normalMode;
  if (maps.orm) {
    u.uOrmTex.value = maps.orm;
    u.uOrmMix.value = 1;
  }
}

export function setWorldLightmap(m: THREE.Material, lm: LightmapBinding | null): void {
  const u = worldUniformsOf(m);
  if (!u) return;
  bindLightmap(u, lm);
}

export function bindLightmap(u: Pick<WorldUniforms, 'uLightmap' | 'uLmMode' | 'uLmScale' | 'uLmPlanar' | 'uLmChunk'>, lm: LightmapBinding | null | undefined): void {
  if (!lm || lm.mode === 'none') {
    u.uLmMode.value = 0;
    u.uLightmap.value = MaterialUniforms.uNeutralLightmap.value;
    return;
  }
  u.uLightmap.value = lm.texture;
  u.uLmMode.value = lm.mode === 'planar' ? 1 : 2;
  u.uLmScale.value = lm.scale ?? 1;
  const p = lm.planar ?? { xMin: -14, xMax: 14, u0: 0, u1: 0.625 };
  u.uLmPlanar.value.set(p.xMin, p.xMax, p.u0, p.u1);
  u.uLmChunk.value.set(lm.chunkZ ?? 0, lm.length ?? 48);
}

export function lightmapUniforms(): Pick<WorldUniforms, 'uLightmap' | 'uLmMode' | 'uLmScale' | 'uLmPlanar' | 'uLmChunk'> {
  return {
    uLightmap: { value: MaterialUniforms.uNeutralLightmap.value },
    uLmMode: { value: 0 },
    uLmScale: { value: 1 },
    uLmPlanar: { value: new THREE.Vector4(-14, 14, 0, 0.625) },
    uLmChunk: { value: new THREE.Vector2(0, 48) },
  };
}

function createWorld(p: WorldParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  const uv = p.uv ?? 'mesh';
  const flat = p.flat === true;
  const m = new THREE.MeshStandardMaterial({
    color: p.color ?? 0xffffff,
    roughness: p.roughness ?? 1,
    metalness: p.metalness ?? 0,
    vertexColors: p.vertexColors === true,
    side: THREE.DoubleSide,
    emissive: p.emissive ?? 0x000000,
    emissiveIntensity: p.emissiveIntensity ?? 1,
  });
  m.fog = false;
  (m as unknown as THREE.Material & { defaultAttributeValues: Record<string, number[]> }).defaultAttributeValues = { surface: [1, 1, 1, 1], emission: [1, 1, 1, 1], widen: [1] };
  if (p.name) m.name = p.name;
  const maps = p.maps ?? {};
  const fallback = !flat && !maps.albedo ? albedoPlaceholder(0x8a8a8a, 0.8) : null;
  if (fallback) m.addEventListener('dispose', () => fallback.dispose());
  const u: WorldUniforms = {
    uGrid: { value: new THREE.Vector2(...(p.windows?.grid ?? [6, 10])) },
    uLitFraction: { value: p.windows?.litFraction ?? 0.45 },
    uWindowColor: { value: new THREE.Color(p.windows?.color ?? 0xffc477).multiplyScalar(p.windows?.intensity ?? 3) },
    uWindowEnabled: { value: p.windows ? 1 : 0 },
    uSurfaceMode: { value: flat ? 0 : uv === 'box' ? 2 : 1 },
    uWorldOneSided: { value: p.side === THREE.DoubleSide ? 0 : 1 },
    uAlbedoRough: { value: maps.albedo ?? fallback ?? whiteTexture() },
    uNormalTex: { value: maps.normal ?? flatNormalTexture() },
    uOrmTex: { value: maps.orm ?? whiteTexture() },
    uTile: { value: tileVector(p.tile) },
    uNormalMode: { value: maps.normalMode ?? 0 },
    uNormalStrength: { value: p.normalStrength ?? 1 },
    uOrmMix: { value: maps.orm ? 1 : 0 },
    uRoughWiden: { value: p.roughWiden ? 1 : 0 },
    uTexSize: { value: texSize(maps.normal) },
    ...lightmapUniforms(),
  };
  bindLightmap(u, p.lightmap);
  if (p.fog === 'gameplay') {
    u.uFogScale = { value: 0.55 };
    u.uFogClamp = { value: 0.35 };
  }
  m.userData.worldUniforms = u;
  const widenUv = 'gUv * uTexSize';
  m.onBeforeCompile = (shader) => {
    patchStandardShader(shader, {
      where: 'WorldMaterial',
      curve: true,
      fog: p.fog === 'gameplay' ? 'gameplay' : 'world',
      lightmap: true,
      shadowmask: true,
      specAA: widenUv,
      grade: true,
      cloud: true,
      uniforms: u,
      vertexPars: varyingDecl('vec2', 'vGUv') + '\nattribute vec4 surface; attribute vec4 emission; attribute float widen; varying vec4 vSurface; varying vec4 vEmission; varying float vWiden;',
      vertexEnd: '\tvGUv = uv; vSurface = surface; vEmission = emission; vWiden = widen;',
      fragmentPars: PARS,
      mapFragment: SHARED_MAP,
      roughnessFragment: '\tfloat roughnessFactor = roughness * vSurface.a * mix( gRoughTex, gOrm.g, uOrmMix );',
      metalnessFragment: '\tfloat metalnessFactor = metalness * vEmission.a * mix( 1.0, gOrm.b, uOrmMix );',
      emissiveFragment: `totalEmissiveRadiance *= vEmission.rgb;
       if (uWindowEnabled > 0.5) {
        vec2 cell=vGUv*uGrid, id=floor(cell), f=fract(cell);
        float pane=step(0.12,f.x)*step(f.x,0.88)*step(0.18,f.y)*step(f.y,0.86);
        float lit=step(ganithaHash12(id),uLitFraction)*uDusk;
        totalEmissiveRadiance+=uWindowColor*pane*lit*(0.85+0.15*ganithaHash12(id+7.31));
       }`,
      normalFragment: SHARED_NORMAL,
    });
    shader.fragmentShader = 'varying float vWiden;\n' + shader.fragmentShader.replace('* uRoughWiden', '* uRoughWiden * vWiden');
  };
  return ctx.finish(m, 'surface');
}

export const WorldMaterialFamily: MaterialFamilyDef<WorldParams> = {
  tags: ['track', 'structure'],
  worldSpace: true,
  description: 'Track kit, structures, rocks: albedo+roughness, normal, ORM (metal), lightmap planar/UV2',
  create: createWorld,
  precompile: () => [{ params: { uv: 'mesh' } }],
};
