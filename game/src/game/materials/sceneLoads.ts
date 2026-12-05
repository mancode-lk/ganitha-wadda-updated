// Pending loads per scene. Systems that build a level asynchronously (World's sky, IBL and
// material sets today; WorldRuntime's packs in wave 3) register their promises here, and Stage
// holds a level scene behind its loading card until they settle, then warms it up (compileAsync +
// texture upload + one frame) before the first update. So the countdown never starts on a
// half-loaded world and no program compiles during play.
import type * as THREE from 'three';

const pending = new WeakMap<THREE.Object3D, Set<Promise<unknown>>>();

/** Registers a load of `scene`; failures count as settled (the system shows its fallback). */
export function registerSceneLoad(scene: THREE.Object3D, load: Promise<unknown>): void {
  let set = pending.get(scene);
  if (!set) {
    set = new Set();
    pending.set(scene, set);
  }
  const p = load.catch(() => undefined);
  set.add(p);
  void p.then(() => set!.delete(p));
}

/** True while any registered load of the scene is unsettled. */
export function hasPendingSceneLoads(scene: THREE.Object3D): boolean {
  return (pending.get(scene)?.size ?? 0) > 0;
}

/** Resolves when every load registered for the scene (including ones added meanwhile) settled. */
export async function whenSceneLoaded(scene: THREE.Object3D): Promise<void> {
  for (let guard = 0; guard < 16; guard++) {
    const set = pending.get(scene);
    if (!set || set.size === 0) return;
    await Promise.all([...set]);
  }
}
