// Character LODs and the shadow proxy at runtime (DESIGN §14.1-14.2; packed by scripts/sync-assets.mjs).
//
// Every LOD'd primitive keeps ONE index buffer: LOD0, then LOD1-3 (50/25/12 %), with the ranges in
// primitive.extras.lods (GLTFLoader puts them in geometry.userData.lods). A LOD is a draw range on the
// shared geometry, so three's float morph texture exists once per primitive. Geometries are shared
// by every RunnerCharacter of a model (menu and run), so each instance sets its range just before
// its own draws (onBeforeRender / onBeforeShadow) instead of once on the geometry.
//
// The shadow proxy (node "ShadowProxy", extras.ganithaShadowProxy) is LOD3 of the whole runner,
// positions, joints and weights only. It lives on layer 1 only: the render core's shadow rig draws
// layer 1 (+2 on High/Ultra) into the shadow map and the main camera draws layer 0, so the proxy
// casts the runner's shadow and is never seen. In gameplay the visible meshes cast no shadow; in the
// menus (their own key light renders layer 0) the visible meshes cast as before.
//
// prepareCharacterAsset() runs once per loaded GLB, before any clone: LOD0 draw ranges as the
// default, the proxy's layer and material, and morph targets that move no vertex of a primitive are
// dropped from it (Navi's cloth, shoes and backpack carry 13 all-zero targets: 16 MB of morph
// texture and a 13-iteration vertex loop for nothing).
import * as THREE from 'three';
import type { QualityPreset } from '../gfx/Quality';

export type LodRange = readonly [start: number, count: number];
export type LodMode = 'gameplay' | 'cinematic' | 'full';
export type ShadowCasting = 'proxy' | 'meshes';

/** The shadow rig's caster layer (gfx/ShadowRig: layer 1; layer 2 is vegetation and structures). */
export const PROXY_LAYER = 1;

let proxyMaterial: THREE.MeshBasicMaterial | null = null;

/** One material for every proxy (it is never drawn in a colour pass; one cheap program at most). */
function sharedProxyMaterial(): THREE.MeshBasicMaterial {
  proxyMaterial ??= new THREE.MeshBasicMaterial({ name: 'ShadowProxy (runtime)', colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  proxyMaterial.shadowSide = THREE.DoubleSide;
  return proxyMaterial;
}

export function isShadowProxy(obj: THREE.Object3D): boolean {
  return obj.userData?.ganithaShadowProxy === true || obj.name === 'ShadowProxy';
}

/** The LOD ranges of a geometry (from the GLB), or null. */
export function lodRanges(geometry: THREE.BufferGeometry): LodRange[] | null {
  const lods = (geometry.userData as { lods?: unknown }).lods;
  if (!Array.isArray(lods) || lods.length === 0) return null;
  const out: LodRange[] = [];
  for (const r of lods) {
    if (!Array.isArray(r) || r.length < 2) return null;
    out.push([Number(r[0]), Number(r[1])]);
  }
  return out;
}

function attributeIsZero(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean {
  if (!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
    const arr = (a as THREE.BufferAttribute).array;
    for (let i = 0; i < arr.length; i++) if (arr[i] !== 0) return false;
    return true;
  }
  for (let i = 0; i < a.count; i++) {
    if (a.getX(i) !== 0 || a.getY(i) !== 0 || (a.itemSize > 2 && a.getZ(i) !== 0)) return false;
  }
  return true;
}

/**
 * Drops morph targets that move nothing on this primitive; keeps names and indices consistent in
 * the mesh's morphTargetDictionary. Returns the number of targets dropped.
 */
export function pruneMorphTargets(mesh: THREE.Mesh): number {
  const g = mesh.geometry;
  const pos = g.morphAttributes.position;
  if (!pos || pos.length === 0) return 0;
  const nor = g.morphAttributes.normal;
  const col = g.morphAttributes.color;
  const keep: number[] = [];
  for (let i = 0; i < pos.length; i++) {
    if (!attributeIsZero(pos[i]) || (nor?.[i] && !attributeIsZero(nor[i])) || (col?.[i] && !attributeIsZero(col[i]))) keep.push(i);
  }
  if (keep.length === pos.length) return 0;
  const names: string[] = [];
  for (const [name, index] of Object.entries(mesh.morphTargetDictionary ?? {})) names[index] = name;
  const influences = mesh.morphTargetInfluences ?? [];
  if (keep.length === 0) {
    delete g.morphAttributes.position;
    delete g.morphAttributes.normal;
    delete g.morphAttributes.color;
    mesh.morphTargetInfluences = undefined;
    mesh.morphTargetDictionary = undefined;
    return pos.length;
  }
  g.morphAttributes.position = keep.map((i) => pos[i]);
  if (nor) g.morphAttributes.normal = keep.map((i) => nor[i]);
  if (col) g.morphAttributes.color = keep.map((i) => col[i]);
  const dict: Record<string, number> = {};
  keep.forEach((src, j) => {
    dict[names[src] ?? String(src)] = j;
  });
  mesh.morphTargetDictionary = dict;
  mesh.morphTargetInfluences = keep.map((i) => influences[i] ?? 0);
  return pos.length - keep.length;
}

export interface CharacterAssetInfo {
  lodPrimitives: number;
  proxy: boolean;
  prunedTargets: number;
}

const PREPARED = new WeakMap<THREE.Object3D, CharacterAssetInfo>();

/** Keep a common facial morph loop size. Body parts with no morphs stay completely morph-free. */
export function shareMorphLoopSize(root: THREE.Object3D): void {
  const meshes: THREE.Mesh[] = [];
  let count = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    const n = m.geometry?.morphAttributes.position?.length ?? 0;
    if (m.isMesh && n && m.geometry.morphTargetsRelative) { meshes.push(m); count = Math.max(count, n); }
  });
  for (const m of meshes) {
    for (const attributes of Object.values(m.geometry.morphAttributes)) {
      if (!attributes?.length) continue;
      const zero = new THREE.Float32BufferAttribute(new Float32Array(attributes[0].count * attributes[0].itemSize), attributes[0].itemSize);
      while (attributes.length < count) attributes.push(zero);
    }
    while (m.morphTargetInfluences && m.morphTargetInfluences.length < count) m.morphTargetInfluences.push(0);
  }
}

/**
 * Once per loaded model (the scene every RunnerCharacter clones): LOD0 draw ranges, the proxy on
 * layer 1 with the shared proxy material, unused morph targets dropped, and the skin's dequantization
 * scale (KHR_mesh_quantization folds it into the inverse bind matrices) for the hair/backpack jiggle.
 */
export function prepareCharacterAsset(root: THREE.Object3D): CharacterAssetInfo {
  const done = PREPARED.get(root);
  if (done) return done;
  // Rigid attachments use a single identity joint so hair and the skinned outfit
  // share a vertex program. This does not change the authored rig or animation.
  const rigid: THREE.Mesh[] = [];
  root.traverse(o => {
    const m = o as THREE.SkinnedMesh;
    if (m.isMesh && !m.isSkinnedMesh && /hair/i.test(m.name)) rigid.push(m);
  });
  for (const mesh of rigid) {
    const n=mesh.geometry.getAttribute('position').count;
    mesh.geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(n*4),4));
    const weights=new Float32Array(n*4); for(let i=0;i<n;i++) weights[i*4]=1;
    mesh.geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
    const skin=new THREE.SkinnedMesh(mesh.geometry,mesh.material);
    THREE.Mesh.prototype.copy.call(skin,mesh,false);
    const joint=new THREE.Bone(); joint.name=`${mesh.name}_rigid`;
    skin.add(joint); for(const child of [...mesh.children]) skin.add(child);
    mesh.parent?.add(skin); mesh.removeFromParent();
    root.updateMatrixWorld(true); skin.bind(new THREE.Skeleton([joint]));
  }
  const info: CharacterAssetInfo = { lodPrimitives: 0, proxy: false, prunedTargets: 0 };
  root.updateMatrixWorld(true);
  const m = new THREE.Matrix4();
  const col = new THREE.Vector3();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (isShadowProxy(mesh)) {
      mesh.material = sharedProxyMaterial();
      mesh.layers.set(PROXY_LAYER);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      info.proxy = true;
      return;
    }
    const ranges = lodRanges(mesh.geometry);
    if (ranges) {
      mesh.geometry.setDrawRange(ranges[0][0], ranges[0][1]);
      info.lodPrimitives++;
    }
    info.prunedTargets += pruneMorphTargets(mesh);
    const skinned = mesh as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh && skinned.skeleton?.bones.length) {
      // At rest, bone.matrixWorld x boneInverse is the dequantization transform (identity without quantization).
      m.multiplyMatrices(skinned.skeleton.bones[0].matrixWorld, skinned.skeleton.boneInverses[0]);
      const e = m.elements;
      const s = Math.max(col.set(e[0], e[1], e[2]).length(), col.set(e[4], e[5], e[6]).length(), col.set(e[8], e[9], e[10]).length());
      mesh.userData.ganithaSkinScale = Number.isFinite(s) && s > 0 ? s : 1;
    }
  });
  shareMorphLoopSize(root);
  PREPARED.set(root, info);
  return info;
}

/** The LOD index a tier uses for a mode (§14.2: Low 3/2, Medium 2/0, High and Ultra 1/0). */
export function lodLevelFor(preset: Pick<QualityPreset, 'runnerLod'> | null | undefined, mode: LodMode): number {
  if (mode === 'full' || !preset) return 0;
  return mode === 'gameplay' ? preset.runnerLod.gameplay : preset.runnerLod.cinematic;
}

interface LodMesh {
  mesh: THREE.Mesh;
  ranges: LodRange[];
}

/** One character instance's LOD and shadow casting (per instance, on shared geometry). */
export class CharacterLod {
  /** 0 = full detail .. 3 = 12 %. */
  level = 0;
  mode: LodMode = 'full';
  readonly proxy: THREE.SkinnedMesh | null = null;
  private readonly meshes: LodMesh[] = [];
  private readonly visible: THREE.Mesh[] = [];
  private casting: ShadowCasting = 'meshes';

  constructor(model: THREE.Object3D) {
    let proxy: THREE.SkinnedMesh | null = null;
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (isShadowProxy(mesh)) {
        proxy = mesh as THREE.SkinnedMesh;
        return;
      }
      this.visible.push(mesh);
      const ranges = lodRanges(mesh.geometry);
      if (!ranges) return;
      const entry: LodMesh = { mesh, ranges };
      this.meshes.push(entry);
      const apply = (): void => {
        const r = entry.ranges[Math.min(this.level, entry.ranges.length - 1)];
        const d = mesh.geometry.drawRange;
        d.start = r[0];
        d.count = r[1];
      };
      mesh.onBeforeRender = apply;
      mesh.onBeforeShadow = apply;
    });
    this.proxy = proxy;
  }

  /** Primitives with LOD ranges. */
  get lodMeshCount(): number {
    return this.meshes.length;
  }

  /** Triangles drawn per frame at the current level (main pass). */
  get triangles(): number {
    let n = 0;
    for (const e of this.meshes) n += e.ranges[Math.min(this.level, e.ranges.length - 1)][1] / 3;
    return n;
  }

  setLevel(level: number): void {
    this.level = Math.max(0, Math.min(3, Math.round(level)));
  }

  /** Gameplay or cinematic LOD of the tier (§14.2), or full detail (menus). */
  setMode(mode: LodMode, preset: Pick<QualityPreset, 'runnerLod'> | null | undefined): void {
    this.mode = mode;
    this.setLevel(lodLevelFor(preset, mode));
  }

  /**
   * 'proxy' (runs): only the proxy casts (layer 1, the shadow rig's casters); the visible meshes do
   * not. 'meshes' (menus): the visible meshes cast for the menu's own lights, the proxy stays out.
   * Without a proxy, 'proxy' keeps the visible meshes casting.
   */
  setShadowCasting(mode: ShadowCasting): void {
    this.casting = mode;
    const proxyCasts = mode === 'proxy' && !!this.proxy;
    for (const mesh of this.visible) mesh.castShadow = !proxyCasts;
    if (this.proxy) {
      this.proxy.castShadow = proxyCasts;
      this.proxy.visible = proxyCasts;
    }
  }

  get shadowCasting(): ShadowCasting {
    return this.casting;
  }
}
