import type { Object3D, Skeleton, SkinnedMesh } from 'three';

/** SkeletonUtils clones own their bone textures even when geometry and surface maps are cached. */
export function disposeSkeletons(root: Object3D): void {
  const seen = new Set<Skeleton>();
  root.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.isSkinnedMesh && mesh.skeleton && !seen.has(mesh.skeleton)) {
      seen.add(mesh.skeleton);
      mesh.skeleton.dispose();
    }
  });
}
