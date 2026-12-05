// Gameplay material families (DESIGN §8.2, §13; WP09). Registered with the WP05 factory on import,
// so warm-up compiles them and every program key is stable. Gameplay objects are bent on the CPU
// (world/Curve.ts bendY on each instance), so none of these programs contains the curve chunk.
//
//   GameplayMaterial       lit PBR for gate frames, coins, obstacles and the finish arch. Always an
//                          InstancedMesh, vertexColors (albedo) plus per-vertex aMat
//                          (roughness, metalness, class, detail) and per-instance iGlow (state
//                          glow rgb HDR, amber pulse) and iProbe (sunVis, skyVis, saturation,
//                          dissolve). Gameplay fog 0.55x clamped at 35 % and a Fresnel rim (R6).
//                          Variant 'coin' adds the emblem normal map.
//   GameplayGlowMaterial   one unlit program for every gameplay glow: beacons, ground glows, strip
//                          halos (the Direct bloom stand-in), lane rings, coin sparkles (additive)
//                          and contact shadows (alpha). World-space quads written on the CPU.
//   GateCardMaterial       the SDF number cards (§13.3): unlit, constant colour, no fog, no tone
//                          mapping, no grade (R2). Drawn in ctx.overlay; on Composer it does the
//                          manual depth test against the composer depth (gfx/CardOverlay).
//   GameplayMatcapMaterial Low-tier coins (MeshMatcapMaterial with a baked gold matcap).
//
// Classes in aMat.z (the fragment picks emission and patterns by it):
//   0 plain   1 state glow (iGlow.rgb)   2 amber glow (steady)   3 accent glow (uAccent)
//   4 pad underside (iGlow.rgb x 0.35)   5 amber/black chevrons   6 red/white vertical bands
//   7 amber beacon (uAmber x uAmberPulse, <= 2 Hz)
import * as THREE from 'three';
import { getCardOverlayUniforms, CARD_DEPTH_GLSL } from '../gfx/CardOverlay';
import { getGradeUniforms } from '../gfx/Pipeline';
import { SharedUniforms } from '../gfx/SharedUniforms';
import { registerMaterialFamily, type FamilyContext, type MaterialFamilyDef } from '../materials/MaterialFactory';
import { FOG_PARS, GRADE_FRAGMENT, GRADE_PARS, uniformDecl, varyingDecl } from '../materials/chunks';
import { patchStandardShader } from '../materials/families/standard';
import { MaterialUniforms, whiteTexture } from '../materials/uniforms';
import { CARD_COLORS, STATE_COLORS } from './skins';

export const GAMEPLAY_FAMILY = {
  Lit: 'GameplayMaterial',
  Glow: 'GameplayGlowMaterial',
  Card: 'GateCardMaterial',
  Matcap: 'GameplayMatcapMaterial',
} as const;

/** Fog scale and clamp of every gameplay object (R6). */
export const GAMEPLAY_FOG = { scale: 0.55, clamp: 0.35 } as const;
/** Fresnel rim strength of gameplay objects (R6: 0.12-0.18). */
export const GAMEPLAY_RIM = 0.15;

export const MAT_CLASS = {
  plain: 0,
  stateGlow: 1,
  amber: 2,
  accent: 3,
  pad: 4,
  chevron: 5,
  bands: 6,
  beacon: 7,
} as const;

// ---------------------------------------------------------------- GameplayMaterial

export interface GameplayParams {
  /** Tangent-space normal map on UV0 (coins). Selects the 'coin' variant. */
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  /** Fresnel rim colour (sRGB) and strength. */
  rimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  /** Accent emission (class 3), linear HDR multiplier on the colour. */
  accent?: THREE.ColorRepresentation;
  accentIntensity?: number;
  /** Amber glow intensity (classes 2 and 7). */
  amberIntensity?: number;
  side?: THREE.Side;
  name?: string;
}

export interface GameplayUniforms {
  [k: string]: THREE.IUniform;
  uFogScale: THREE.IUniform<number>;
  uFogClamp: THREE.IUniform<number>;
  uRimColor: THREE.IUniform<THREE.Color>;
  uRimStrength: THREE.IUniform<number>;
  uAccent: THREE.IUniform<THREE.Color>;
  uAmber: THREE.IUniform<THREE.Color>;
  /** 0..1, the crate beacons' blink (class 7). */
  uAmberPulse: THREE.IUniform<number>;
}

export function gameplayUniformsOf(m: THREE.Material): GameplayUniforms | null {
  return ((m.userData as { gameplayUniforms?: GameplayUniforms }).gameplayUniforms ?? null) as GameplayUniforms | null;
}

const LIT_VERTEX_PARS =
  'attribute vec4 aMat;\n' +
  '#ifdef USE_INSTANCING\nattribute vec4 iGlow;\nattribute vec4 iProbe;\n#endif\n' +
  varyingDecl('vec4', 'vGMat') +
  varyingDecl('vec4', 'vGGlow') +
  varyingDecl('vec4', 'vGProbe') +
  varyingDecl('vec3', 'vGObj') +
  varyingDecl('vec3', 'vGObjN');

const LIT_VERTEX_BEGIN = /* glsl */ `
	vGMat = aMat;
	vGObj = position;
	vGObjN = normal;
	#ifdef USE_INSTANCING
		vGGlow = iGlow;
		vGProbe = iProbe;
	#else
		vGGlow = vec4( 0.0 );
		vGProbe = vec4( 1.0, 1.0, 1.0, 0.0 );
	#endif
`;

const LIT_FRAGMENT_PARS =
  varyingDecl('vec4', 'vGMat') +
  varyingDecl('vec4', 'vGGlow') +
  varyingDecl('vec4', 'vGProbe') +
  varyingDecl('vec3', 'vGObj') +
  varyingDecl('vec3', 'vGObjN') +
  uniformDecl('sampler2D', 'uNoiseTex') +
  uniformDecl('vec3', 'uRimColor') +
  uniformDecl('float', 'uRimStrength') +
  uniformDecl('vec3', 'uAccent') +
  uniformDecl('vec3', 'uAmber') +
  uniformDecl('float', 'uAmberPulse') +
  /* glsl */ `
int gpClass = 0;
float gpNoise( vec3 p, vec3 n ) {
	vec3 a = abs( n );
	vec2 q = a.y > max( a.x, a.z ) ? p.xz : ( a.x > a.z ? p.zy : p.xy );
	return texture2D( uNoiseTex, q * 0.41 ).a * 0.6 + texture2D( uNoiseTex, q * 1.73 + 0.31 ).a * 0.4;
}
`;

/** Replaces map_fragment: probe light and the dissolve. */
const LIT_MAP = /* glsl */ `
	#include <map_fragment>
	gpClass = int( vGMat.z + 0.5 );
	gBakedV = vGProbe.x;
	gIblDiffuse = vGProbe.y;
	gSpecOcc = mix( 1.0, vGProbe.y, 0.7 );
	if ( vGProbe.w > 0.001 ) {
		float gpD = fract( sin( dot( floor( vGObj * 9.0 ), vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
		if ( gpD < vGProbe.w ) discard;
	}
`;

/** Replaces roughnessmap_fragment (after color_fragment): patterns, detail, saturation, roughness. */
const LIT_ROUGHNESS = /* glsl */ `
	if ( gpClass == 5 ) {
		float gpS = step( 0.5, fract( ( abs( vGObj.x ) + vGObj.y ) * 2.4 ) );
		diffuseColor.rgb = mix( vec3( 0.012, 0.012, 0.014 ), vec3( 1.0, 0.48, 0.03 ), gpS );
	} else if ( gpClass == 6 ) {
		float gpS = step( 0.5, fract( ( vGObj.x + vGObj.z ) * 2.6 ) );
		diffuseColor.rgb = mix( vec3( 0.75, 0.04, 0.03 ), vec3( 0.86 ), gpS );
	}
	if ( vGMat.w > 0.0 ) {
		float gpN = gpNoise( vGObj, vGObjN );
		diffuseColor.rgb *= mix( 1.0, 0.72 + 0.56 * gpN, vGMat.w );
	}
	float gpGrey = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
	diffuseColor.rgb = mix( vec3( gpGrey ), diffuseColor.rgb, vGProbe.z );
	float roughnessFactor = roughness * vGMat.x;
	#ifdef USE_ROUGHNESSMAP
		roughnessFactor *= texture2D( roughnessMap, vRoughnessMapUv ).g;
	#endif
`;

const LIT_METALNESS = '\tfloat metalnessFactor = metalness * vGMat.y;';

/** After emissivemap_fragment: class emission and the Fresnel rim (R6). */
const LIT_EMISSIVE = /* glsl */ `
	vec3 gpE = vec3( 0.0 );
	if ( gpClass == 1 ) gpE = vGGlow.rgb;
	else if ( gpClass == 2 ) gpE = uAmber;
	else if ( gpClass == 3 ) gpE = uAccent;
	else if ( gpClass == 4 ) gpE = vGGlow.rgb * 0.35;
	else if ( gpClass == 7 ) gpE = uAmber * ( 0.15 + 0.85 * uAmberPulse );
	float gpEGrey = dot( gpE, vec3( 0.2126, 0.7152, 0.0722 ) );
	totalEmissiveRadiance += mix( vec3( gpEGrey ), gpE, vGProbe.z );
	vec3 gpV = normalize( vViewPosition );
	float gpF = 1.0 - saturate( dot( normal, gpV ) );
	totalEmissiveRadiance += uRimColor * ( gpF * gpF * gpF ) * uRimStrength * ( 0.55 + 0.45 * vGProbe.y );
`;

function createLit(p: GameplayParams, ctx: FamilyContext): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 1,
    vertexColors: true,
    side: p.side ?? THREE.FrontSide,
  });
  m.fog = false;
  if (p.name) m.name = p.name;
  if (p.normalMap) {
    m.normalMap = p.normalMap;
    m.normalScale.setScalar(p.normalScale ?? 1);
  }
  const amber = new THREE.Color(STATE_COLORS.amber).multiplyScalar(p.amberIntensity ?? 1.6);
  const u: GameplayUniforms = {
    uFogScale: { value: GAMEPLAY_FOG.scale },
    uFogClamp: { value: GAMEPLAY_FOG.clamp },
    uRimColor: { value: new THREE.Color(p.rimColor ?? '#ffffff') },
    uRimStrength: { value: p.rimStrength ?? GAMEPLAY_RIM },
    uAccent: { value: new THREE.Color(p.accent ?? '#000000').multiplyScalar(p.accentIntensity ?? 1) },
    uAmber: { value: amber },
    uAmberPulse: { value: 1 },
    uNoiseTex: MaterialUniforms.uNoiseTex,
  };
  m.userData.gameplayUniforms = u;
  m.onBeforeCompile = (shader) => {
    patchStandardShader(shader, {
      where: 'GameplayMaterial',
      curve: false,
      fog: 'gameplay',
      lightmap: false,
      shadowmask: true,
      specAA: null,
      grade: true,
      cloud: true,
      uniforms: u,
      vertexPars: LIT_VERTEX_PARS,
      vertexBegin: LIT_VERTEX_BEGIN,
      fragmentPars: LIT_FRAGMENT_PARS,
      mapFragment: LIT_MAP,
      roughnessFragment: LIT_ROUGHNESS,
      metalnessFragment: LIT_METALNESS,
      emissiveFragment: LIT_EMISSIVE,
    });
  };
  return ctx.finish(m, p.normalMap ? 'coin' : 'lit');
}

/** Geometry attributes the lit family reads (precompile and the entity builders). */
export function withGameplayAttributes(g: THREE.BufferGeometry, instances = 1): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  if (!g.getAttribute('color')) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  if (!g.getAttribute('aMat')) {
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) a.set([0.5, 0, 0, 0], i * 4);
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(a, 4));
  }
  addInstanceAttributes(g, instances);
  return g;
}

/** Per-instance iGlow and iProbe (InstancedBufferAttribute, dynamic). */
export function addInstanceAttributes(g: THREE.BufferGeometry, instances: number): void {
  if (!g.getAttribute('iGlow')) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(instances * 4), 4);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iGlow', a);
  }
  if (!g.getAttribute('iProbe')) {
    const p = new Float32Array(instances * 4);
    for (let i = 0; i < instances; i++) p.set([1, 1, 1, 0], i * 4);
    const a = new THREE.InstancedBufferAttribute(p, 4);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iProbe', a);
  }
}

let precompileNormal: THREE.DataTexture | null = null;

export const GameplayMaterialFamily: MaterialFamilyDef<GameplayParams> = {
  worldSpace: false,
  description: 'Gate frames, coins, obstacles, finish arch: lit PBR, gameplay fog, rim, per-instance glow and probe (CPU-bent)',
  create: createLit,
  precompile: () => {
    precompileNormal ??= new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    precompileNormal.needsUpdate = true;
    return [
      { params: {}, object: 'instanced', geometry: () => withGameplayAttributes(new THREE.BoxGeometry(0.2, 0.2, 0.2)) },
      { params: { normalMap: precompileNormal }, object: 'instanced', geometry: () => withGameplayAttributes(new THREE.BoxGeometry(0.2, 0.2, 0.2)) },
    ];
  },
};

// ---------------------------------------------------------------- GameplayGlowMaterial

export type GlowShape = 0 | 1 | 2 | 3 | 4;
/** 0 soft disc, 1 vertical beam, 2 ring, 3 bar halo, 4 star sparkle. */
export const GLOW_SHAPE = { disc: 0, beam: 1, ring: 2, bar: 3, star: 4 } as const;

export interface GlowParams {
  /** 'additive' (glows, sparkles) or 'alpha' (contact shadows). */
  blending?: 'additive' | 'alpha';
  intensity?: number;
  name?: string;
}

export interface GlowUniforms {
  [k: string]: THREE.IUniform;
  uIntensity: THREE.IUniform<number>;
}

export function glowUniformsOf(m: THREE.Material): GlowUniforms | null {
  return ((m.userData as { glowUniforms?: GlowUniforms }).glowUniforms ?? null) as GlowUniforms | null;
}

const GLOW_VERTEX = /* glsl */ `
#include <common>
${FOG_PARS}
attribute vec2 aUv;
attribute vec4 aColor;
attribute float aShape;
varying vec2 vUv;
varying vec4 vColor;
varying float vShape;
varying float vFogA;
void main() {
	vUv = aUv;
	vColor = aColor;
	vShape = aShape;
	vec4 w = modelMatrix * vec4( position, 1.0 );
	vFogA = ganithaFog( w.xyz ).a;
	gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const GLOW_FRAGMENT = /* glsl */ `
#include <common>
${GRADE_PARS}
uniform float uAdditive;
uniform float uIntensity;
varying vec2 vUv;
varying vec4 vColor;
varying float vShape;
varying float vFogA;
void main() {
	vec2 q = vUv;
	int s = int( vShape + 0.5 );
	float m;
	if ( s == 0 ) {
		float r = min( length( q ), 1.0 );
		m = 1.0 - r * r * ( 3.0 - 2.0 * r );
		m *= m;
	} else if ( s == 1 ) {
		float a = 1.0 - min( abs( q.x ), 1.0 );
		m = a * a * a * smoothstep( 1.0, -0.4, q.y ) * smoothstep( -1.0, -0.82, q.y );
	} else if ( s == 2 ) {
		float r = length( q );
		m = exp( -pow( ( r - 0.78 ) / 0.13, 2.0 ) );
	} else if ( s == 3 ) {
		float a = 1.0 - min( abs( q.x ), 1.0 );
		m = a * a * ( 1.0 - smoothstep( 0.6, 1.0, abs( q.y ) ) );
	} else {
		float ax = abs( q.x );
		float ay = abs( q.y );
		m = max( exp( -ax * 16.0 ) * ( 1.0 - ay ), exp( -ay * 16.0 ) * ( 1.0 - ax ) );
		m = max( m, pow( 1.0 - min( length( q ), 1.0 ), 5.0 ) );
	}
	m *= 1.0 - vFogA;
	if ( m * vColor.a <= 0.002 ) discard;
	gl_FragColor = uAdditive > 0.5 ? vec4( vColor.rgb * m * uIntensity, vColor.a ) : vec4( vColor.rgb, vColor.a * m );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

function createGlow(p: GlowParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const additive = (p.blending ?? 'additive') === 'additive';
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const own: GlowUniforms = { uIntensity: { value: p.intensity ?? 1 } };
  const m = new THREE.ShaderMaterial({
    name: p.name ?? `GameplayGlow:${additive ? 'add' : 'alpha'}`,
    uniforms: {
      ...own,
      uAdditive: { value: additive ? 1 : 0 },
      uFogDensity: s.uFogDensity,
      uFogFalloff: s.uFogFalloff,
      uFogBaseY: s.uFogBaseY,
      uFogStart: s.uFogStart,
      uFogScale: { value: GAMEPLAY_FOG.scale },
      uFogClamp: { value: GAMEPLAY_FOG.clamp },
      uFogSky: s.uFogSky as THREE.IUniform,
      uFogExposure: s.uFogExposure,
      uMieStrength: s.uMieStrength,
      uMiePow: s.uMiePow,
      uSunDir: s.uSunDir,
      uSunColor: s.uSunColor,
      uNoiseTex: MaterialUniforms.uNoiseTex,
      uTime: s.uTime,
      uResolution: s.uResolution,
      uSatPulse: s.uSatPulse,
      uLut: g.uLut,
      uLutSize: g.uLutSize,
      uVignette: g.uVignette,
      uVignetteOffset: g.uVignetteOffset,
      uDither: g.uDither,
    },
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: true,
  });
  m.userData.glowUniforms = own;
  return ctx.finish(m, 'glow');
}

export const GameplayGlowFamily: MaterialFamilyDef<GlowParams> = {
  worldSpace: false,
  description: 'Gameplay glows: beacons, ground glows, strip halos, lane rings, coin sparkles, contact shadows (CPU-bent quads)',
  create: createGlow,
  precompile: () => [{ params: {}, geometry: () => glowGeometry(1) }],
};

/** A dynamic quad batch for the glow family: position, aUv, aColor, aShape, index (n quads). */
export function glowGeometry(quads: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const v = quads * 4;
  const dyn = (name: string, size: number): void => {
    const a = new THREE.BufferAttribute(new Float32Array(v * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(name, a);
  };
  dyn('position', 3);
  dyn('aUv', 2);
  dyn('aColor', 4);
  dyn('aShape', 1);
  const idx = new (v > 65535 ? Uint32Array : Uint16Array)(quads * 6);
  for (let i = 0; i < quads; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  g.setDrawRange(0, 0);
  return g;
}

// ---------------------------------------------------------------- GateCardMaterial

/** Plate half size (m) and corner radius of the card's rounded rectangle (§13.3). */
export const CARD_PLATE = { halfW: 0.92, halfH: 0.76, radius: 0.17 } as const;
/** SDF outline threshold for the 0.05 em outline (atlas metrics: outlineSdf). */
export const CARD_OUTLINE_SDF = 0.184;

export interface CardUniforms {
  [k: string]: THREE.IUniform;
  uSdf: THREE.IUniform<THREE.Texture>;
  uManualDepth: THREE.IUniform<number>;
}

export function cardUniformsOf(m: THREE.Material): CardUniforms | null {
  return ((m.userData as { cardUniforms?: CardUniforms }).cardUniforms ?? null) as CardUniforms | null;
}

/** sRGB hex -> 'vec3( r, g, b )' of the raw sRGB code values (the card writes them unconverted). */
function srgbVec3(hex: string): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const f = (v: number) => (v / 255).toFixed(5);
  return `vec3( ${f((n >> 16) & 255)}, ${f((n >> 8) & 255)}, ${f(n & 255)} )`;
}

const CARD_VERTEX = /* glsl */ `
attribute vec2 aUv;
attribute vec4 aColor;
attribute float aMode;
varying vec2 vUv;
varying vec4 vColor;
varying float vMode;
varying float vViewZ;
void main() {
	vUv = aUv;
	vColor = aColor;
	vMode = aMode;
	vec4 mv = modelViewMatrix * vec4( position, 1.0 );
	vViewZ = mv.z;
	gl_Position = projectionMatrix * mv;
}
`;

const CARD_FRAGMENT = /* glsl */ `
uniform sampler2D uSdf;
uniform float uManualDepth;
${CARD_DEPTH_GLSL}
varying vec2 vUv;
varying vec4 vColor;
varying float vMode;
varying float vViewZ;
const vec2 PLATE_HALF = vec2( ${CARD_PLATE.halfW.toFixed(4)}, ${CARD_PLATE.halfH.toFixed(4)} );
const float PLATE_RADIUS = ${CARD_PLATE.radius.toFixed(4)};
const vec3 PLATE = ${srgbVec3(CARD_COLORS.plate)};
const vec3 PLATE_TOP = ${srgbVec3(CARD_COLORS.plateTop)};
const vec3 OUTLINE = ${srgbVec3(CARD_COLORS.outline)};
const float OUTLINE_SDF = ${CARD_OUTLINE_SDF.toFixed(4)};
float cardRoundRect( vec2 p, vec2 b, float r ) {
	vec2 q = abs( p ) - b + r;
	return length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - r;
}
void main() {
	if ( uManualDepth > 0.5 && cardSceneViewZ( gl_FragCoord.xy ) > vViewZ + 0.05 ) discard;
	vec4 c;
	if ( vMode < 0.75 ) {
		float d = cardRoundRect( vUv, PLATE_HALF, PLATE_RADIUS );
		float aa = max( fwidth( d ), 1e-5 );
		float inside = 1.0 - smoothstep( -aa, aa, d );
		if ( inside <= 0.001 ) discard;
		float t = clamp( vUv.y / ( 2.0 * PLATE_HALF.y ) + 0.5, 0.0, 1.0 );
		vec3 plate = mix( PLATE, PLATE_TOP, smoothstep( 0.62, 1.0, t ) );
		float bw = vMode > 0.25 ? 0.06 : 1.25 * aa;
		float border = 1.0 - smoothstep( bw - aa, bw + aa, -d );
		float ba = vMode > 0.25 ? 0.95 : 0.4;
		c = vec4( mix( plate, vColor.rgb, border * ba ), inside * vColor.a );
	} else {
		float d = texture2D( uSdf, vUv ).r;
		float w = 0.7 * fwidth( d );
		float glyph = smoothstep( 0.5 - w, 0.5 + w, d );
		float outline = smoothstep( 0.5 - OUTLINE_SDF - w, 0.5 - OUTLINE_SDF + w, d );
		if ( outline <= 0.001 ) discard;
		c = vec4( mix( OUTLINE, vColor.rgb, glyph ), outline * vColor.a );
	}
	gl_FragColor = c;
}
`;

function createCard(_p: Record<string, never>, ctx: FamilyContext): THREE.ShaderMaterial {
  const over = getCardOverlayUniforms();
  const own: CardUniforms = {
    uSdf: { value: whiteTexture() },
    uManualDepth: { value: 0 },
  };
  const m = new THREE.ShaderMaterial({
    name: 'GateCard',
    uniforms: { ...own, tDepth: over.tDepth, cameraNear: over.cameraNear, cameraFar: over.cameraFar, resolution: over.resolution },
    vertexShader: CARD_VERTEX,
    fragmentShader: CARD_FRAGMENT,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  m.userData.cardUniforms = own;
  return ctx.finish(m, 'card');
}

export const GateCardFamily: MaterialFamilyDef<Record<string, never>> = {
  worldSpace: false,
  description: 'Gate number cards: SDF digits on a dark plate, unlit, no fog, tone map or grade (R2)',
  create: createCard,
  precompile: () => [{ params: {} }],
};

// ---------------------------------------------------------------- GameplayMatcapMaterial (Low)

export interface MatcapParams {
  matcap: THREE.Texture;
  normalMap?: THREE.Texture | null;
}

export const GameplayMatcapFamily: MaterialFamilyDef<MatcapParams> = {
  worldSpace: false,
  description: 'Low-tier coins: baked gold matcap with the emblem normal map',
  create: (p, ctx) => {
    const m = new THREE.MeshMatcapMaterial({ matcap: p.matcap, normalMap: p.normalMap ?? null, color: 0xffffff });
    m.fog = false;
    return ctx.finish(m, p.normalMap ? 'matcap-n' : 'matcap');
  },
  precompile: () => [],
};

let registered = false;

/** Registers the gameplay families (idempotent; importing this module does it). */
export function registerGameplayFamilies(): void {
  if (registered) return;
  registered = true;
  registerMaterialFamily(GAMEPLAY_FAMILY.Lit, GameplayMaterialFamily);
  registerMaterialFamily(GAMEPLAY_FAMILY.Glow, GameplayGlowFamily);
  registerMaterialFamily(GAMEPLAY_FAMILY.Card, GateCardFamily);
  registerMaterialFamily(GAMEPLAY_FAMILY.Matcap, GameplayMatcapFamily);
}

registerGameplayFamilies();
