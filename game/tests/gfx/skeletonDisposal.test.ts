import { Group, Skeleton, SkinnedMesh, DataTexture } from 'three';
import { expect, it, vi } from 'vitest';
import { disposeSkeletons } from '../../src/game/character/disposeSkeletons';
import { Mesh, BufferGeometry, Float32BufferAttribute } from 'three';
import { shareMorphLoopSize } from '../../src/game/character/lod';

it('releases every instance bone texture once, including a skeleton shared by meshes', () => {
  const group = new Group();
  const skeleton = new Skeleton([]);
  skeleton.boneTexture = new DataTexture();
  const release = vi.spyOn(skeleton.boneTexture, 'dispose');
  for (let i = 0; i < 3; i++) { const mesh = new SkinnedMesh(); mesh.skeleton = skeleton; group.add(mesh); }
  disposeSkeletons(group);
  expect(release).toHaveBeenCalledTimes(1);
  expect(skeleton.boneTexture).toBe(null);
  disposeSkeletons(group);
  expect(release).toHaveBeenCalledTimes(1);
});

it('shares facial morph loop sizes without changing names, weights or morph-free body parts', () => {
  const root = new Group();
  for (const count of [0, 2, 4]) {
    const geometry = new BufferGeometry();
    geometry.morphTargetsRelative = true;
    geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
    if (count) geometry.morphAttributes.position = Array.from({ length: count }, () => new Float32BufferAttribute([1, 0, 0], 3));
    const mesh = new Mesh(geometry);
    if (count) { mesh.morphTargetDictionary = { Smile: 0 }; mesh.morphTargetInfluences![0] = 0.3; }
    root.add(mesh);
  }
  shareMorphLoopSize(root);
  expect((root.children[0] as Mesh).geometry.morphAttributes.position).toBeUndefined();
  const face = root.children[1] as Mesh;
  expect(face.geometry.morphAttributes.position.length).toBe(4);
  expect(face.morphTargetDictionary).toEqual({ Smile: 0 });
  expect(face.morphTargetInfluences).toEqual([0.3, 0, 0, 0]);
  expect(face.geometry.morphAttributes.position[3].getX(0)).toBe(0);
});
