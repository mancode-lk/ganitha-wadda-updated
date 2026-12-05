import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CharacterLod, PROXY_LAYER, lodLevelFor, prepareCharacterAsset, pruneMorphTargets } from '../../src/game/character/lod';
import { QUALITY_PRESETS } from '../../src/game/gfx/Quality';

function lodGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12 * 3), 3));
  // LOD0 6 triangles, LOD1 3, LOD2 2, LOD3 1 (index units: 18, 9, 6, 3).
  g.setIndex(new Array(18 + 9 + 6 + 3).fill(0));
  g.userData.lods = [
    [0, 18],
    [18, 9],
    [27, 6],
    [33, 3],
  ];
  return g;
}

describe('runner LODs (§14.1-14.2)', () => {
  it('keeps a rigid hair attachment fixed to its animated parent with the shared skinning path', () => {
    const root=new THREE.Group(),head=new THREE.Group();root.add(head);
    head.position.set(2,3,4);
    const hair=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());hair.name='Hair';hair.position.y=0.2;head.add(hair);
    prepareCharacterAsset(root);
    const skin=root.getObjectByName('Hair') as THREE.SkinnedMesh;
    expect(skin.isSkinnedMesh).toBe(true);
    head.rotation.y=0.7;head.position.x=7;root.updateMatrixWorld(true);skin.skeleton.update();
    const local=new THREE.Vector3().fromBufferAttribute(skin.geometry.getAttribute('position'),0);
    expect(skin.applyBoneTransform(0,local.clone()).distanceTo(local)).toBeLessThan(1e-5);
  });
  it('uses the §14.2 LOD per tier: Low 3/2, Medium 2/0, High and Ultra 1/0', () => {
    expect(lodLevelFor(QUALITY_PRESETS.low, 'gameplay')).toBe(3);
    expect(lodLevelFor(QUALITY_PRESETS.low, 'cinematic')).toBe(2);
    expect(lodLevelFor(QUALITY_PRESETS.medium, 'gameplay')).toBe(2);
    expect(lodLevelFor(QUALITY_PRESETS.lite, 'gameplay')).toBe(2);
    expect(lodLevelFor(QUALITY_PRESETS.medium, 'cinematic')).toBe(0);
    expect(lodLevelFor(QUALITY_PRESETS.high, 'gameplay')).toBe(1);
    expect(lodLevelFor(QUALITY_PRESETS.ultra, 'cinematic')).toBe(0);
    expect(lodLevelFor(QUALITY_PRESETS.ultra, 'full')).toBe(0);
  });

  it('defaults to LOD0 at load and switches per instance by draw range before each draw', () => {
    const geometry = lodGeometry();
    const root = new THREE.Group();
    root.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
    prepareCharacterAsset(root);
    expect(geometry.drawRange.start).toBe(0);
    expect(geometry.drawRange.count).toBe(18); // never all LODs at once
    // Two instances share the geometry (menu and run): each sets its own range before drawing.
    const a = root.clone(true);
    const b = root.clone(true);
    const lodA = new CharacterLod(a);
    const lodB = new CharacterLod(b);
    lodA.setMode('gameplay', QUALITY_PRESETS.medium); // LOD2
    lodB.setMode('full', null);
    const meshA = a.children[0] as THREE.Mesh;
    const meshB = b.children[0] as THREE.Mesh;
    const call = (m: THREE.Mesh) => (m.onBeforeRender as unknown as () => void)();
    call(meshA);
    expect([geometry.drawRange.start, geometry.drawRange.count]).toEqual([27, 6]);
    call(meshB);
    expect([geometry.drawRange.start, geometry.drawRange.count]).toEqual([0, 18]);
    (meshA.onBeforeShadow as unknown as () => void)();
    expect(geometry.drawRange.count).toBe(6);
    expect(lodA.triangles).toBe(2);
    expect(lodB.triangles).toBe(6);
  });

  it('puts the shadow proxy on layer 1 only; runs cast with the proxy, menus with the meshes', () => {
    const root = new THREE.Group();
    const body = new THREE.Mesh(lodGeometry(), new THREE.MeshStandardMaterial());
    const proxy = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
    proxy.name = 'ShadowProxy';
    proxy.userData.ganithaShadowProxy = true;
    root.add(body, proxy);
    prepareCharacterAsset(root);
    expect(proxy.layers.mask).toBe(1 << PROXY_LAYER);
    expect((proxy.material as THREE.Material).type).toBe('MeshBasicMaterial');
    const lod = new CharacterLod(root);
    lod.setShadowCasting('proxy');
    expect(body.castShadow).toBe(false);
    expect(proxy.castShadow).toBe(true);
    expect(proxy.visible).toBe(true);
    lod.setShadowCasting('meshes');
    expect(body.castShadow).toBe(true);
    expect(proxy.castShadow).toBe(false);
    // The main camera (layer 0) never sees the proxy.
    expect(proxy.layers.test(new THREE.Camera().layers)).toBe(false);
  });

  it('drops morph targets that move nothing and keeps the names of the rest', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    const zero = () => new THREE.Float32BufferAttribute(new Float32Array(9), 3);
    const moved = () => new THREE.Float32BufferAttribute(new Float32Array([0, 0.1, 0, 0, 0, 0, 0, 0, 0]), 3);
    g.morphAttributes.position = [zero(), moved(), zero(), moved()];
    g.morphAttributes.normal = [zero(), zero(), zero(), zero()];
    g.morphTargetsRelative = true;
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
    mesh.morphTargetDictionary = { Blink: 0, Smile: 1, Fist: 2, Happy: 3 };
    mesh.morphTargetInfluences = [0, 0.5, 0, 0];
    expect(pruneMorphTargets(mesh)).toBe(2);
    expect(g.morphAttributes.position.length).toBe(2);
    expect(mesh.morphTargetDictionary).toEqual({ Smile: 0, Happy: 1 });
    expect(mesh.morphTargetInfluences).toEqual([0.5, 0]);

    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    g2.morphAttributes.position = [zero(), zero()];
    const cloth = new THREE.Mesh(g2, new THREE.MeshBasicMaterial());
    cloth.morphTargetDictionary = { Blink: 0, Smile: 1 };
    cloth.morphTargetInfluences = [0, 0];
    expect(pruneMorphTargets(cloth)).toBe(2);
    expect(g2.morphAttributes.position).toBeUndefined();
    expect(cloth.morphTargetInfluences).toBeUndefined();
  });
});
