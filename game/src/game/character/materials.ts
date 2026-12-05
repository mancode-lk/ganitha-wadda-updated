// Runtime look development for the runner models (Navi, Tharu, Kavi).
//
// The GLBs come out of Blender with physically based materials that read well in Cycles but
// not on a phone: a white cloth sheen veils the outfit colours, the skin is waxy, the eyes show
// a grey smear instead of a sparkle and the hair reads brown. This module tunes each runner
// instance at load time (materials are cloned per instance, textures and shader programs are
// shared):
//   - cloth, backpack, straps, shoes: sheen tinted by the fabric colour ("low": no sheen lobe);
//   - skin: wrap lighting with a warm red scatter in the terminator, softer specular, no coat;
//   - eyes: a wet cornea (clearcoat), stronger reflections, unlit catchlight islands;
//   - hair: blue-black tint with a cool sheen;
//   - closed parts (body, outfit, backpack, soles): front faces only, when the winding is clean;
//   - every part: a soft fresnel rim, a character-only camera fill and the hit/answer cues.
// Parts are recognised by material, mesh and texture names, so a re-exported model keeps
// working; anything unrecognised keeps its exported look (plus rim and fill).
import * as THREE from 'three';
import { SPECAA_PARS, patchSpecAA } from '../materials/chunks/specaa.glsl';
import { inlineChunk } from '../materials/patch';
import { whiteTexture, flatNormalTexture } from '../materials/uniforms';
import { patchJiggle } from './motion';

export type ShadingTier = 'high' | 'low';

export type PartRole =
  | 'skin'
  | 'eyes'
  | 'catchlight'
  | 'hair'
  | 'brows'
  | 'cloth'
  | 'backpack'
  | 'sole'
  | 'hardware'
  | 'mouth'
  | 'other';

/** "low" on low-memory phones (their GPUs are slow too). `?shading=low|high` forces a path. */
export function preferredShadingTier(): ShadingTier {
  try {
    const forced = new URLSearchParams(window.location.search).get('shading');
    if (forced === 'low' || forced === 'high') return forced;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
    return memory <= 2 ? 'low' : 'high';
  } catch {
    return 'high';
  }
}

// Brows and lashes sometimes share the hair material; they are small meshes.
const BROW_MAX_VERTICES = 4000;

/** What a material on a runner is, from its material, texture and mesh names. */
export function partRole(mesh: THREE.Mesh, material: THREE.Material): PartRole {
  const name = material.name.toLowerCase();
  const std = material as THREE.MeshStandardMaterial;
  const textures = `${std.map?.name ?? ''} ${std.normalMap?.name ?? ''}`.toLowerCase();
  if (/catch ?light|glint|sparkle/.test(name)) return 'catchlight';
  if (/eye|cornea|iris|sclera|pupil/.test(name)) return 'eyes';
  if (/brow|lash/.test(name)) return 'brows';
  if (/hair|groom|locks|fringe/.test(name) || /hair|groom/.test(textures) || /hair/.test(mesh.name.toLowerCase())) {
    return (mesh.geometry.getAttribute('position')?.count ?? 0) < BROW_MAX_VERTICES ? 'brows' : 'hair';
  }
  if (/skin/.test(name)) return 'skin';
  if (/mouth|teeth|tongue|enamel|gum/.test(name)) return 'mouth';
  if (/sole|rubber/.test(name)) return 'sole';
  if (/hardware|buckle|zip|clasp|metal/.test(name)) return 'hardware';
  if (/backpack|\bbag\b|nylon/.test(name)) return 'backpack';
  if (/cloth|jersey|shirt|short|strap|webbing|shoe|upper|fabric|knit|cotton|atlas|sock|lace/.test(name)) return 'cloth';
  if (/body|face|head/.test(name)) return 'skin';
  return 'other';
}

// ---- look constants ---------------------------------------------------------------------

const HAIR_TINT = '#c9d2e6'; // multiplies a brown strand texture to blue-black
const HAIR_FLAT = '#1a191d'; // untextured hair (Tharu, Kavi)
const HAIR_SHEEN = '#7f8fae'; // cool blue-grey sheen, as in the concept art
const SKIN_WRAP = 0.35;
const SKIN_SCATTER = '#d9826a'; // red-brown light bleeding into the terminator
const EYE_REFLECTIONS = 2.5; // cornea reflections at the rim of the eye, relative to the scene
const RIM_COLOR = new THREE.Color('#ffe7c2').multiplyScalar(0.28);
const FILL_COLOR = new THREE.Color('#fff1e3');
const PULSE_COLOR = new THREE.Color('#fff1dc');
const PULSE_STRENGTH = 0.3;
const PULSE_HZ = 7;
const FLASH_COLOR = new THREE.Color('#3fe0d0');
const FLASH_STRENGTH = 0.9;
const FLASH_TIME = 0.22;

/** How much fresnel rim and camera fill each part takes. */
const RIM_WEIGHT: Record<PartRole, number> = {
  skin: 1, eyes: 0, catchlight: 0, hair: 1, brows: 0, cloth: 1, backpack: 1, sole: 1, hardware: 1, mouth: 0, other: 1,
};
const FILL_WEIGHT: Record<PartRole, number> = {
  skin: 1, eyes: 1, catchlight: 0, hair: 1, brows: 1, cloth: 1, backpack: 1, sole: 1, hardware: 1, mouth: 0.4, other: 1,
};

// ---- shader patches (three.js r187 chunks) -----------------------------------------------

const DIRECT_DIFFUSE = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
// Skin: light wraps past the terminator and the wrapped band is tinted red (cheap subsurface).
const SKIN_LIGHTS = THREE.ShaderChunk.lights_physical_pars_fragment.includes(DIRECT_DIFFUSE)
  ? THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      DIRECT_DIFFUSE,
      () => `float nlRaw = dot( geometryNormal, directLight.direction );
	float wrapNL = saturate( ( nlRaw + uSkinWrap ) / ( 1.0 + uSkinWrap ) );
	vec3 scatterLight = uSkinScatter * max( wrapNL - saturate( nlRaw ), 0.0 ) * directLight.color;
	reflectedLight.directDiffuse += ( irradiance * ( 1.0 - F ) + scatterLight ) * diffuseBRDF;`,
    )
  : null;

const DECLARATIONS = `
uniform vec3 uRunnerRim;
uniform vec3 uRunnerFill;
uniform vec3 uRunnerFillDir;
uniform vec3 uRunnerPulse;
uniform vec3 uRunnerFlash;
`;
const SKIN_DECLARATIONS = `
uniform float uSkinWrap;
uniform vec3 uSkinScatter;
`;
const EYE_DECLARATIONS = `
uniform float uEyeReflections;
uniform float uRunnerEye;
uniform float uRunnerClearcoat;
uniform float uRunnerOneSided;
`;
// Fresnel rim (separates the silhouette from the track), answer flash and grace pulse.
const EMISSIVE_CUES = `
float runnerFresnel = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
// The rim fades on faces turned to the ground (a chin's underside under a low camera read as a pale band).
float runnerRimUp = smoothstep( -0.55, 0.25, inverseTransformDirection( normal, viewMatrix ).y );
totalEmissiveRadiance += uRunnerRim * ( runnerFresnel * runnerFresnel * runnerFresnel * runnerRimUp )
	+ uRunnerFlash * ( runnerFresnel * runnerFresnel )
	+ uRunnerPulse * ( 0.45 + 0.55 * runnerFresnel );
`;
// Wet eyes: crisp cornea reflections towards the rim of the eye, a clean dark pupil in the middle
// (the catchlights sparkle there, as in the concept art) instead of grey reflected light boxes.
const EYE_CODE = `
#if defined( RE_IndirectSpecular ) && defined( USE_CLEARCOAT )
	float eyeRim = 1.0 - saturate( dot( geometryClearcoatNormal, geometryViewDir ) );
	clearcoatRadiance *= mix(1.0, uEyeReflections * eyeRim * eyeRim, uRunnerEye);
#endif
`;
// A soft diffuse fill from the camera that lights only the runner (no world light is added).
const CAMERA_FILL = `
reflectedLight.directDiffuse += uRunnerFill * saturate( dot( geometryNormal, uRunnerFillDir ) ) * BRDF_Lambert( material.diffuseContribution );
`;

// Shared constant uniforms. The fill comes from the camera, slightly above (view space).
const FILL_DIRECTION = { value: new THREE.Vector3(0, 0.1, 1).normalize() };
const SKIN_WRAP_U = { value: SKIN_WRAP };
const SKIN_SCATTER_U = { value: new THREE.Color(SKIN_SCATTER) };
const EYE_REFLECTIONS_U = { value: EYE_REFLECTIONS };
let identityAo: THREE.Texture | undefined;
function identityAoMap(): THREE.Texture {
  if (!identityAo) { identityAo = whiteTexture().clone(); identityAo.channel = 1; }
  return identityAo;
}

function patchFragment(source: string): string {
  const declarations = DECLARATIONS + SPECAA_PARS + SKIN_DECLARATIONS + EYE_DECLARATIONS;
  let fs = source.replace('#include <common>', () => `#include <common>\n${declarations}`);
  if (SKIN_LIGHTS) fs = fs.replace('#include <lights_physical_pars_fragment>', () => SKIN_LIGHTS);
  fs = fs.replace('#include <emissivemap_fragment>', () => `#include <emissivemap_fragment>\n${EMISSIVE_CUES}`);
  fs = fs.replace('#include <lights_fragment_maps>', () => `#include <lights_fragment_maps>\n${EYE_CODE}`);
  fs = fs.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (uRunnerOneSided > 0.5 && !gl_FrontFacing) discard;');
  fs = fs.replace('#include <lights_fragment_end>', () => `#include <lights_fragment_end>\n${CAMERA_FILL}`);
  fs = patchSpecAA(inlineChunk(fs, 'lights_physical_fragment', 'RunnerShading'), null, 'RunnerShading');
  fs = fs.replace('material.clearcoat = clearcoat;', 'material.clearcoat = uRunnerClearcoat;');
  return fs;
}

// ---- material recipes ---------------------------------------------------------------------

function maxComponent(c: THREE.Color): number {
  return Math.max(c.r, c.g, c.b);
}

function toPhysical(m: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const p = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(p, m);
  p.defines = { STANDARD: '', PHYSICAL: '' };
  return p;
}

/**
 * glTF exports the cloth sheen as white, so three.js lifts a white haze over the fabric and
 * takes the same energy out of its colour (pastel jersey, pale shorts, salmon shoes). Tint the
 * sheen by the fabric itself; the "low" path drops the lobe.
 */
function tintSheen(p: THREE.MeshPhysicalMaterial, low: boolean): void {
  if (p.sheen <= 0) return;
  if (low) {
    p.sheen = 0;
    return;
  }
  if (p.sheenColorMap) return; // already tinted at the source
  const strength = Math.min(0.4, maxComponent(p.sheenColor));
  if (p.map) {
    p.sheenColorMap = p.map;
    p.sheenColor.setScalar(strength);
  } else {
    p.sheenColor.copy(p.color).multiplyScalar(strength);
  }
  p.sheenRoughness = Math.max(p.sheenRoughness, 0.8);
}

function tune(m: THREE.MeshStandardMaterial, role: PartRole, low: boolean): void {
  const p = (m as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial ? (m as THREE.MeshPhysicalMaterial) : null;
  switch (role) {
    case 'skin':
      // Matte warm skin (no waxy streak along the crease under the eyes); the 0.03 clearcoat
      // was invisible but still cost a shader lobe.
      m.roughness = Math.min(m.roughness * 1.35, 1.35);
      if (p) {
        p.specularIntensity = Math.min(p.specularIntensity, 0.4);
        p.clearcoat = 0;
      }
      break;
    case 'eyes':
      // The cornea (clearcoat) carries the sharp highlights; a rougher iris below no longer
      // smears the key light into a grey patch across the pupil.
      m.roughness = Math.min(m.roughness * 2.2, 2.2);
      if (p) {
        p.clearcoat = 0.4;
        p.clearcoatRoughness = 0.06;
        p.specularIntensity = 0.5;
        p.sheen = 0;
      }
      break;
    case 'hair':
    case 'brows': {
      const textured = !!m.map;
      m.color.set(textured ? HAIR_TINT : HAIR_FLAT);
      m.roughness = textured ? 0.68 : 0.55; // with a roughness map this multiplies it
      if (p) {
        p.specularIntensity = textured ? 0.55 : 0.5;
        p.clearcoat = 0;
        p.sheenColorMap = null;
        if (low) {
          p.sheen = 0;
        } else {
          p.sheen = textured ? 0.5 : 0.6;
          p.sheenColor.set(HAIR_SHEEN);
          p.sheenRoughness = 0.45;
        }
      }
      return;
    }
    case 'backpack':
      // Nylon: less plastic shine so the orange stays orange from behind.
      m.roughness = Math.max(m.roughness, 0.8);
      if (p) p.specularIntensity = Math.min(p.specularIntensity, 0.5);
      break;
    case 'mouth':
    case 'hardware':
      if (p && low) p.clearcoat = 0;
      break;
    default:
      break;
  }
  if (p) tintSheen(p, low);
}

// ---- per-instance shading -------------------------------------------------------------------

interface Entry {
  rim: THREE.IUniform<THREE.Color>;
  fill: THREE.IUniform<THREE.Color>;
  rimWeight: number;
  fillWeight: number;
}

const SPLIT = new WeakMap<THREE.BufferGeometry, boolean>();
const WINDING = new WeakMap<THREE.BufferGeometry, number>();

// Closed parts (body, outfit, backpack, soles) only need their front faces. The shared painted
// atlas of Tharu and Kavi also holds thin single-sided pieces, so it stays double-sided, as do
// hair, brows, lashes, eyes and mouth.
const MAX_FLIPPED = 0.005;

function closedPart(mesh: THREE.Mesh, material: THREE.Material): boolean {
  const role = partRole(mesh, material);
  return role === 'skin' || role === 'backpack' || role === 'sole' || (role === 'cloth' && !/atlas/i.test(material.name));
}

/**
 * Share of triangles whose winding disagrees with their vertex normals, from a sample of about
 * 4000 triangles (cached per geometry). Front-face culling would punch holes where it is high.
 */
function flippedShare(geometry: THREE.BufferGeometry): number {
  let share = WINDING.get(geometry);
  if (share !== undefined) return share;
  share = 1;
  const index = geometry.getIndex();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  if (position && normal) {
    const triangles = Math.floor((index ? index.count : position.count) / 3);
    const step = Math.max(1, Math.floor(triangles / 4000));
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const n = new THREE.Vector3();
    const s = new THREE.Vector3();
    let flipped = 0;
    let sampled = 0;
    for (let t = 0; t < triangles; t += step) {
      const i0 = index ? index.getX(3 * t) : 3 * t;
      const i1 = index ? index.getX(3 * t + 1) : 3 * t + 1;
      const i2 = index ? index.getX(3 * t + 2) : 3 * t + 2;
      a.fromBufferAttribute(position, i0);
      b.fromBufferAttribute(position, i1).sub(a);
      c.fromBufferAttribute(position, i2).sub(a);
      s.fromBufferAttribute(normal, i0).add(n.fromBufferAttribute(normal, i1)).add(n.fromBufferAttribute(normal, i2));
      if (b.cross(c).dot(s) < 0) flipped++;
      sampled++;
    }
    share = sampled > 0 ? flipped / sampled : 1;
  }
  WINDING.set(geometry, share);
  return share;
}

/**
 * Moves the small catchlight islands of an eye mesh into a second geometry group so they can be
 * drawn unlit white (crisp sparkles instead of a grey, lit smear). Done once per geometry, which
 * every clone of the model shares. Returns whether the geometry now has the two groups.
 */
export function splitCatchlights(geometry: THREE.BufferGeometry): boolean {
  let done = SPLIT.get(geometry);
  if (done === undefined) {
    done = splitGeometry(geometry);
    SPLIT.set(geometry, done);
  }
  return done;
}

function splitGeometry(geometry: THREE.BufferGeometry): boolean {
  const index = geometry.getIndex();
  const position = geometry.getAttribute('position');
  if (!index || !position || geometry.groups.length > 0) return false;
  const count = position.count;
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const idx = index.array;
  for (let t = 0; t + 2 < idx.length; t += 3) {
    unite(idx[t], idx[t + 1]);
    unite(idx[t + 1], idx[t + 2]);
  }
  const all = new THREE.Box3();
  const islands = new Map<number, { n: number; box: THREE.Box3 }>();
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(position, i);
    all.expandByPoint(v);
    const root = find(i);
    let island = islands.get(root);
    if (!island) {
      island = { n: 0, box: new THREE.Box3() };
      islands.set(root, island);
    }
    island.n++;
    island.box.expandByPoint(v);
  }
  // Catchlights: islands of a few vertices, tiny next to the eyes (Navi: 117 vertices, 1-3 cm).
  const limit = all.getSize(new THREE.Vector3()).length() * 0.06;
  const size = new THREE.Vector3();
  const sparkles = new Set<number>();
  let sparkleVertices = 0;
  for (const [root, island] of islands) {
    island.box.getSize(size);
    if (island.n <= 200 && Math.max(size.x, size.y, size.z) < limit) {
      sparkles.add(root);
      sparkleVertices += island.n;
    }
  }
  if (sparkles.size === 0 || sparkles.size > 8 || sparkleVertices > count * 0.2) return false;
  const out = count > 65535 ? new Uint32Array(idx.length) : new Uint16Array(idx.length);
  const moved: number[] = [];
  let head = 0;
  for (let t = 0; t + 2 < idx.length; t += 3) {
    if (sparkles.has(find(idx[t]))) {
      moved.push(t);
    } else {
      out[head++] = idx[t];
      out[head++] = idx[t + 1];
      out[head++] = idx[t + 2];
    }
  }
  const split = head;
  for (const t of moved) {
    out[head++] = idx[t];
    out[head++] = idx[t + 1];
    out[head++] = idx[t + 2];
  }
  geometry.setIndex(new THREE.BufferAttribute(out, 1));
  geometry.clearGroups();
  geometry.addGroup(0, split, 0);
  geometry.addGroup(split, head - split, 1);
  return true;
}

/**
 * The tuned, per-instance materials of one runner, and the cues driven through them.
 * `update(dt)` once per frame; `dispose()` when the runner goes.
 */
export class RunnerShading {
  readonly tier: ShadingTier;
  private readonly entries: Entry[] = [];
  private readonly owned: THREE.Material[] = [];
  private readonly pulse: THREE.IUniform<THREE.Color> = { value: new THREE.Color(0, 0, 0) };
  private readonly flashColor: THREE.IUniform<THREE.Color> = { value: new THREE.Color(0, 0, 0) };
  private rimStrength = 1;
  private fillStrength = 0;
  private grace = 0;
  private graceClock = 0;
  private flashLeft = 0;
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpToCamera = new THREE.Vector3();
  private readonly tmpPosition = new THREE.Vector3();
  private readonly tmpQuaternion = new THREE.Quaternion();

  constructor(model: THREE.Object3D, tier: ShadingTier = preferredShadingTier()) {
    this.tier = tier;
    // Own shadow programs with this instance; three's default depth material retains every menu
    // morph variant for the renderer lifetime, even after the runner leaves the menu.
    const depth = new THREE.MeshDepthMaterial();
    this.owned.push(depth);
    const clones = new Map<THREE.Material, THREE.Material>();
    // Front faces only for closed parts, unless a mesh using the material has flipped faces.
    const oneSided = new Map<THREE.Material, boolean>();
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const ok = (oneSided.get(m) ?? true) && closedPart(mesh, m) && flippedShare(mesh.geometry) < MAX_FLIPPED;
        oneSided.set(m, ok);
      }
    });
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.customDepthMaterial = depth;
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => this.adopt(mesh, m, clones, oneSided.get(m) === true));
        return;
      }
      const source = mesh.material;
      const material = this.adopt(mesh, source, clones, oneSided.get(source) === true);
      if (partRole(mesh, source) === 'eyes' && splitCatchlights(mesh.geometry)) {
        const sparkle = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, name: 'Catchlight (runtime)' });
        this.owned.push(sparkle);
        mesh.material = [material, sparkle];
      } else {
        mesh.material = material;
      }
    });
    this.applyUniforms();
  }

  private adopt(mesh: THREE.Mesh, original: THREE.Material, clones: Map<THREE.Material, THREE.Material>, oneSided: boolean): THREE.Material {
    let material = clones.get(original);
    if (material) return material;
    const role = partRole(mesh, original);
    if (role === 'catchlight') {
      material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, name: original.name });
    } else if ((original as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
      const std = original as THREE.MeshStandardMaterial;
      const physical = (std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial;
      const wantsPhysical = true;
      const tuned = physical ? std.clone() : wantsPhysical ? toPhysical(std) : std.clone();
      tune(tuned, role, this.tier === 'low');
      // A white identity map lets the small coloured face pieces share the textured face program.
      // Zero UVs suffice for the identity map and do not change authored coordinates elsewhere.
      if (!tuned.map) {
        if (!mesh.geometry.getAttribute('uv')) mesh.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(mesh.geometry.getAttribute('position').count * 2), 2));
        tuned.map = whiteTexture();
      }
      // The lobes and texture slots are one shader; their original strengths stay uniforms.
      // Identity textures preserve untextured face details without separate programs.
      const p = tuned as THREE.MeshPhysicalMaterial;
      p.userData.runnerSurface = { clearcoat: p.clearcoat, sheen: p.sheen, oneSided: oneSided || p.side === THREE.FrontSide };
      p.sheenColor.multiplyScalar(p.sheen);
      p.sheen = 1;
      p.clearcoat = 1;
      p.sheenColorMap ??= whiteTexture();
      if (!p.normalMap) { p.normalMap = flatNormalTexture(); p.normalScale.set(0, 0); }
      p.roughnessMap ??= whiteTexture();
      p.metalnessMap ??= whiteTexture();
      p.aoMap ??= identityAoMap();
      if (!mesh.geometry.getAttribute('uv1')) mesh.geometry.setAttribute('uv1', mesh.geometry.getAttribute('uv'));
      p.side = THREE.DoubleSide;
      this.patch(tuned, role);
      patchJiggle(tuned, new THREE.Vector4(0, 1, 0, 1));
      if (oneSided) {
        // Back faces of a closed part are never seen; shadows keep both sides as before.
        tuned.shadowSide = THREE.DoubleSide;
      }
      material = tuned;
    } else {
      material = original.clone();
    }
    this.owned.push(material);
    clones.set(original, material);
    return material;
  }

  private patch(m: THREE.MeshStandardMaterial, role: PartRole): void {
    const rim: THREE.IUniform<THREE.Color> = { value: new THREE.Color() };
    const fill: THREE.IUniform<THREE.Color> = { value: new THREE.Color() };
    const skin = role === 'skin' && SKIN_LIGHTS !== null;
    const eyes = role === 'eyes';
    const surface = m.userData.runnerSurface;
    const { pulse, flashColor } = this;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uRunnerRim = rim;
      shader.uniforms.uRunnerFill = fill;
      shader.uniforms.uRunnerFillDir = FILL_DIRECTION;
      shader.uniforms.uRunnerPulse = pulse;
      shader.uniforms.uRunnerFlash = flashColor;
      shader.uniforms.uSkinWrap = skin ? SKIN_WRAP_U : { value: 0 };
      shader.uniforms.uSkinScatter = SKIN_SCATTER_U;
      shader.uniforms.uEyeReflections = EYE_REFLECTIONS_U;
      shader.uniforms.uRunnerEye = { value: eyes ? 1 : 0 };
      shader.uniforms.uRunnerClearcoat = { value: surface.clearcoat };
      shader.uniforms.uRunnerOneSided = { value: surface.oneSided ? 1 : 0 };
      shader.fragmentShader = patchFragment(shader.fragmentShader);
    };
    // Same key for the same patch, so every runner instance shares the compiled programs.
    const key = 'ganitha-runner-2';
    m.customProgramCacheKey = () => key;
    m.needsUpdate = true;
    this.entries.push({ rim, fill, rimWeight: RIM_WEIGHT[role], fillWeight: FILL_WEIGHT[role] });
  }

  private applyUniforms(): void {
    for (const e of this.entries) {
      e.rim.value.copy(RIM_COLOR).multiplyScalar(this.rimStrength * e.rimWeight);
      e.fill.value.copy(FILL_COLOR).multiplyScalar(this.fillStrength * e.fillWeight);
    }
  }

  /** Fresnel rim strength (1 = gameplay default; menus with real rim lights use less). */
  setRim(strength: number): void {
    if (strength === this.rimStrength) return;
    this.rimStrength = strength;
    this.applyUniforms();
  }

  /** Intensity of the character-only fill light that comes from the camera. */
  setFill(intensity: number): void {
    if (Math.abs(intensity - this.fillStrength) < 0.002) return;
    this.fillStrength = intensity;
    this.applyUniforms();
  }

  /** Fill that is soft while the camera is behind `root` and stronger when it sees the face. */
  fillFromCamera(camera: THREE.Camera, root: THREE.Object3D, behind: number, front: number): void {
    const forward = this.tmpForward.set(0, 0, 1).applyQuaternion(root.getWorldQuaternion(this.tmpQuaternion));
    const toCamera = this.tmpToCamera.copy(camera.position).sub(root.getWorldPosition(this.tmpPosition)).normalize();
    this.setFill(behind + (front - behind) * Math.max(0, forward.dot(toCamera)));
  }

  /** Seconds of invulnerability left; the runner pulses warm white while it lasts. */
  setGrace(seconds: number): void {
    if (seconds > 0 && this.grace <= 0) this.graceClock = 0;
    this.grace = Math.max(0, seconds);
  }

  /** A quick teal rim flash, e.g. for a correct answer. */
  flash(): void {
    this.flashLeft = FLASH_TIME;
  }

  update(dt: number): void {
    if (this.grace > 0) {
      this.graceClock += dt;
      const wave = 0.5 + 0.5 * Math.cos(this.graceClock * Math.PI * 2 * PULSE_HZ);
      this.pulse.value.copy(PULSE_COLOR).multiplyScalar(PULSE_STRENGTH * wave);
    } else {
      this.pulse.value.setRGB(0, 0, 0);
    }
    if (this.flashLeft > 0) {
      this.flashLeft = Math.max(0, this.flashLeft - dt);
      const k = this.flashLeft / FLASH_TIME;
      this.flashColor.value.copy(FLASH_COLOR).multiplyScalar(FLASH_STRENGTH * k);
    } else {
      this.flashColor.value.setRGB(0, 0, 0);
    }
  }

  dispose(): void {
    for (const m of this.owned) m.dispose();
    this.owned.length = 0;
    this.entries.length = 0;
  }
}

// ---- once per loaded model ----------------------------------------------------------------

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'specularIntensityMap',
  'specularColorMap',
];

function texturesOf(material: THREE.Material): THREE.Texture[] {
  const slots = material as unknown as Record<string, unknown>;
  const out: THREE.Texture[] = [];
  for (const slot of TEXTURE_SLOTS) {
    const t = slots[slot] as THREE.Texture | null | undefined;
    if (t && t.isTexture) out.push(t);
  }
  return out;
}

function uvInsideUnitSquare(uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean {
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const w = uv.getY(i);
    if (u < -0.001 || u > 1.001 || w < -0.001 || w > 1.001) return false;
  }
  return true;
}

const PREPARED = new WeakSet<THREE.Object3D>();

/**
 * Texture sampling for a freshly loaded runner model, before anything draws it: anisotropic
 * filtering (clamped to what the GPU supports) and clamped edges on the painted atlas, so
 * filtering never bleeds the opposite edge of the atlas into border tiles.
 */
export function prepareRunnerAsset(scene: THREE.Object3D, tier: ShadingTier = preferredShadingTier()): void {
  if (PREPARED.has(scene)) return;
  PREPARED.add(scene);
  const anisotropy = tier === 'high' ? 8 : 4;
  const clampable = new Map<THREE.Texture, boolean>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const uv = mesh.geometry.getAttribute('uv');
    const inside = uv ? uvInsideUnitSquare(uv) : false;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      // Hair strand maps may tile across their UV seams; leave them repeating.
      const role = partRole(mesh, material);
      const clamp = inside && role !== 'hair' && role !== 'brows';
      for (const tex of texturesOf(material)) {
        tex.anisotropy = Math.max(tex.anisotropy, anisotropy);
        clampable.set(tex, (clampable.get(tex) ?? true) && clamp);
      }
    }
  });
  for (const [tex, clamp] of clampable) {
    if (clamp) {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
    }
    if (tex.image) tex.needsUpdate = true;
  }
}
