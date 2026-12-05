// Tea Hills zone module (WP13; DESIGN Â§10.4 "Misty estate", Â§7.2, Â§20). Everything else is pack data
// (public/worlds/tea-hills/world.json): the terraced tea slopes (terrain profile + the tea_rows layer), the 3D
// hedge rows, the viaduct and the blue train (mover 'tea_train'), the factory, the waterfall water tags, the life
// block for WP10. This module adds what world.json cannot express:
//   - VALLEY MIST below the road: horizontal mist sheets (the shared Sprite program, mist mode) over the valley on
//     the right (x 30-70 m) at about 6 m BELOW the track, drifting slowly. Being below y = -3 m and beyond
//     |x| = 24 m, a sheet can never enter the camera-to-gate volume (|x| <= 5.2 m, 0-5.5 m high, R4), so the
//     line of sight from the camera (4.1 m up) to the gates (2.3 m up) never crosses it. The Atmosphere's own
//     tea mist (beside the track, faded from the gate volume) stays as it is.
// The sheets are world-fixed and recycled ahead of the runner; no material is created after init().
import * as THREE from 'three';
import { getRenderHost } from '../../../gfx/RenderHost';
import { createMaterial } from '../../../materials/MaterialFactory';
import { FAMILY } from '../../../materials/families';
import { spriteGeometry, spriteUniformsOf } from '../../../materials/families/Sprites';
import type { ZoneContext, ZoneFrame, ZoneModule, ZoneModuleFactory } from '../../pack/zone';
import { VALLEY_MIST } from './mist';

export { VALLEY_MIST, mistClearOfGates } from './mist';

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

class TeaHillsZone implements ZoneModule {
  private mesh: THREE.Mesh | null = null;
  private geometry: THREE.InstancedBufferGeometry | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private readonly slots: Array<{ x: number; y: number; z: number; dz: number; drift: number }> = [];

  init(ctx: ZoneContext): void {
    const major = getRenderHost()?.preset.major ?? 'medium';
    const n = major === 'low' ? 3 : major === 'medium' ? 6 : 9;
    const r = rng(3131);
    const m = createMaterial<THREE.ShaderMaterial>(FAMILY.Mist, { blending: 'alpha', nearFade: [10, 24], name: 'tea valley mist' });
    const u = spriteUniformsOf(m);
    if (u) u.uIntensity.value = 1.0;
    const g = spriteGeometry(n);
    const size = g.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    const color = g.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const params = g.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    // soft blue-white valley fog (linear), a touch warmer on the sunrise finale
    const warm = ctx.sky === 'finale';
    for (let i = 0; i < n; i++) {
      const x = VALLEY_MIST.side * (VALLEY_MIST.x[0] + r() * (VALLEY_MIST.x[1] - VALLEY_MIST.x[0]));
      const y = VALLEY_MIST.y[0] + r() * (VALLEY_MIST.y[1] - VALLEY_MIST.y[0]);
      this.slots.push({ x, y, z: NaN, dz: -10 - (i / n) * VALLEY_MIST.span, drift: (r() - 0.5) * 0.4 });
      size.setXY(i, VALLEY_MIST.size[0] * (0.8 + r() * 0.4), VALLEY_MIST.size[1] * (0.8 + r() * 0.4));
      color.setXYZW(i, warm ? 1.0 : 0.86, warm ? 0.9 : 0.9, warm ? 0.82 : 0.96, VALLEY_MIST.opacity * (0.75 + r() * 0.35));
      params.setXYZW(i, (r() - 0.5) * 0.3, r(), 0, 0);
    }
    size.needsUpdate = color.needsUpdate = params.needsUpdate = true;
    const mesh = new THREE.Mesh(g, m);
    mesh.name = 'tea:valleyMist';
    mesh.frustumCulled = false;
    mesh.renderOrder = 9;
    ctx.scene.add(mesh);
    this.mesh = mesh;
    this.geometry = g;
    this.material = m;
    this.place(0, 0);
  }

  private place(z0: number, time: number): void {
    const g = this.geometry;
    if (!g) return;
    const c = g.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
    const span = VALLEY_MIST.span;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (Number.isNaN(s.z)) s.z = z0 + s.dz;
      while (s.z > z0 + 30) s.z -= span;
      while (s.z < z0 + 30 - span) s.z += span;
      c.setXYZ(i, s.x + Math.sin(time * 0.05 + i) * 2.0, s.y + Math.sin(time * 0.11 + i * 1.7) * 0.25, s.z + time * s.drift);
    }
    c.needsUpdate = true;
  }

  update(_dt: number, frame: ZoneFrame): void {
    this.place(frame.runnerPos.z, frame.time);
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.geometry?.dispose();
    this.material?.dispose();
    this.mesh = null;
    this.geometry = null;
    this.material = null;
  }
}

/** Tea Hills: the valley mist below the road; the rest is pack data. */
const createTeaHillsZone: ZoneModuleFactory = () => new TeaHillsZone();

export default createTeaHillsZone;
