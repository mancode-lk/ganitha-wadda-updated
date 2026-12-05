// Movers (DESIGN §10 "Life", §9.4; WP08): data-driven paths from world.json movers[] (e.g. the Jungle's
// blue passenger train on the parallel line at x = -27 m, every 40 s). A mover's path is a polyline in
// the frame of one loop chunk; each cycle (period s, phase 0..1) is anchored to the occurrence of that
// chunk nearest the runner when the cycle starts, so the mover never jumps mid-run. Movers are scene
// objects with factory materials made at load time, hidden when more than 260 m from the runner.
import * as THREE from 'three';
import type { RenderHost } from '../gfx/RenderHost';
import { createMaterial } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import type { WorldParams } from '../materials/families/World';
import { resolvePackPath } from './pack/load';
import type { PackMover, WorldPack } from './pack/types';

/** Point on a polyline at t (0..1) by arc length, plus the direction there. */
export function pointOnPath(path: ReadonlyArray<readonly [number, number, number]>, t: number, out: THREE.Vector3, dir?: THREE.Vector3): THREE.Vector3 {
  if (path.length === 0) return out.set(0, 0, 0);
  if (path.length === 1) return out.set(path[0][0], path[0][1], path[0][2]);
  let total = 0;
  for (let i = 1; i < path.length; i++) total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]);
  let left = Math.max(0, Math.min(1, t)) * total;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (left <= len || i === path.length - 1) {
      const f = len > 0 ? Math.min(1, left / len) : 0;
      dir?.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      return out.set(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
    }
    left -= len;
  }
  return out;
}

interface Mover {
  def: PackMover;
  root: THREE.Group;
  anchorZ: number | null;
  cycle: number;
}

export class Movers {
  private readonly movers: Mover[] = [];
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly p = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();

  constructor(
    private readonly o: {
      host: RenderHost;
      scene: THREE.Scene;
      pack: WorldPack;
      baseUrl: string;
      /** World z of the start of the occurrence of a loop chunk nearest to z, or null. */
      chunkStartNear(id: string, z: number): number | null;
      texture(url: string, cls: 'prop'): Promise<THREE.Texture | null>;
    },
  ) {}

  async load(): Promise<void> {
    const R = (p: string): string => resolvePackPath(this.o.baseUrl, p);
    await Promise.all(
      (this.o.pack.movers ?? []).map(async (def) => {
        if (!def.url || def.path.length < 2) return;
        try {
          const gltf = await this.o.host.loaders.loadGLTF(R(def.url), 'prop');
          const jobs: Promise<void>[] = [];
          gltf.scene.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.frustumCulled = false;
            const src = mesh.material as THREE.MeshStandardMaterial;
            const ex = src.userData?.ganitha as { material?: string } | undefined;
            const pm = ex?.material ? this.o.pack.materials[ex.material] : undefined;
            jobs.push(
              (async () => {
                const t = pm?.textures ?? {};
                const [albedo, normal, orm] = await Promise.all([
                  t.albedo ? this.o.texture(R(t.albedo), 'prop') : Promise.resolve(null),
                  t.nh ? this.o.texture(R(t.nh), 'prop') : t.normal ? this.o.texture(R(t.normal), 'prop') : Promise.resolve(null),
                  t.orm ? this.o.texture(R(t.orm), 'prop') : Promise.resolve(null),
                ]);
                const m = createMaterial(FAMILY.World, {
                  uv: 'mesh',
                  flat: !albedo,
                  tile: 1,
                  maps: albedo ? { albedo, normal, normalMode: t.nh ? 1 : 0, orm } : undefined,
                  color: albedo ? 0xffffff : src.color,
                  roughness: pm?.roughness ?? 0.6,
                  metalness: pm?.metalness ?? 0,
                  side: THREE.DoubleSide,
                  name: `mover ${def.asset}`,
                } satisfies WorldParams);
                src.dispose();
                mesh.material = m;
                this.owned.push(m, mesh.geometry);
              })(),
            );
          });
          await Promise.all(jobs);
          const root = new THREE.Group();
          root.name = `mover:${def.asset}`;
          root.add(gltf.scene);
          root.visible = false;
          this.o.scene.add(root);
          this.movers.push({ def, root, anchorZ: null, cycle: -1 });
        } catch (e) {
          console.warn('[world] mover', def.asset, e);
        }
      }),
    );
  }

  update(time: number, runnerZ: number): void {
    for (const m of this.movers) {
      const period = Math.max(1, m.def.period);
      const u = time / period + m.def.phase;
      const cycle = Math.floor(u);
      if (cycle !== m.cycle || m.anchorZ === null) {
        m.cycle = cycle;
        m.anchorZ = this.o.chunkStartNear(m.def.chunk, runnerZ);
      }
      if (m.anchorZ === null) {
        m.root.visible = false;
        continue;
      }
      pointOnPath(m.def.path, u - cycle, this.p, this.dir);
      const z = m.anchorZ + this.p.z;
      m.root.position.set(this.p.x, this.p.y, z);
      // The model faces +z: turn it along the path.
      m.root.rotation.y = Math.atan2(this.dir.x, this.dir.z);
      m.root.visible = Math.abs(z - runnerZ) < 260;
    }
  }

  /** Movers visible for the warm-up. */
  showAllForWarmUp(): () => void {
    const prev = this.movers.map((m) => m.root.visible);
    for (const m of this.movers) m.root.visible = true;
    return () => this.movers.forEach((m, i) => (m.root.visible = prev[i]));
  }

  dispose(): void {
    for (const m of this.movers) m.root.removeFromParent();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
  }
}
