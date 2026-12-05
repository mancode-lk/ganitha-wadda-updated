// Waterfalls (DESIGN §12.2): a curved two-layer sheet with scrolling streaks (surface program), about 30
// mist sprites billowing from the plunge pool and a splash ring with spray.
//
// The pack's waterfall is a flat quad standing in the plane of the lip (WP07 kit), and in the Jungle S1
// chunk the bank slopes in front of it, so the quad alone is hidden by the terrain. The first time a
// waterfall is drawn, WaterfallFx fits a curved sheet to its own chunk's terrain (a 7 x 13 grid of rays
// cast from the open side, time-sliced over a few frames, never a hitch), builds two layers 0.35 m
// apart (the outer one thinner and faster) and swaps the mesh's geometry. The pack owns the
// original quad and receives it back at teardown. Mist and splash come from the run's particles at the
// fitted base of every waterfall drawn in the last half second.
import * as THREE from 'three';
import type { MaterialFamilyDef } from '../../materials/MaterialFactory';
import type { FxEffectDef } from '../../fx/defs';
import type { Particles } from '../../fx/Particles';
import { createSurfaceMaterial, waterTestGeometry, type WaterSurfaceParams } from './surface';

export const WATERFALL_FAMILY = 'WaterfallMaterial';

export const WaterfallFamily: MaterialFamilyDef<WaterSurfaceParams> = {
  tags: ['waterfall'],
  worldSpace: true,
  description: 'Waterfalls: curved two-layer sheet with scrolling streaks, white water at the base (§12.2)',
  create: (p, ctx) => createSurfaceMaterial('waterfall', p ?? {}, ctx),
  precompile: () => [{ params: {}, geometry: () => waterTestGeometry('waterfall') }],
};

/** Mist sprites kept alive per waterfall (§12.2). */
export const WATERFALL_MIST_LIVE = 30;
const COLS = 7;
const ROWS = 13;
const RAYS_PER_FRAME = 14;
const LAYER_GAP = 0.35;

interface FitJob {
  /** World points of the lip plane, row-major (row 0 = bottom). */
  plane: THREE.Vector3[];
  hits: Array<THREE.Vector3 | null>;
  next: number;
  targets: THREE.Object3D[];
}

interface Fall {
  base: THREE.Vector3;
  /** Horizontal direction the water leaves the face (toward the open side, the track). */
  out: THREE.Vector3;
  width: number;
  seen: number;
  mistAcc: number;
  splashAcc: number;
  job: FitJob | null;
  fitted: boolean;
}

/** The chunk root of a pack mesh (userData.ganitha.chunk), or the top-most ancestor below the scene. */
function chunkRoot(o: THREE.Object3D): THREE.Object3D {
  let p: THREE.Object3D = o;
  while (p.parent && !(p.parent as THREE.Scene).isScene) {
    if ((p.userData?.ganitha as { chunk?: string } | undefined)?.chunk) return p;
    p = p.parent;
  }
  return p;
}

/** Builds the two-layer sheet (local space of `object`) from fitted world points. Pure apart from three. */
export function buildWaterfallSheet(points: THREE.Vector3[], out: THREE.Vector3, object: THREE.Object3D, cols = COLS, rows = ROWS): THREE.BufferGeometry {
  const inv = new THREE.Matrix4().copy(object.matrixWorld).invert();
  const outLocal = out.clone().transformDirection(inv);
  const n = cols * rows;
  const pos = new Float32Array(n * 2 * 3);
  const nrm = new Float32Array(n * 2 * 3);
  const water = new Float32Array(n * 2 * 4);
  const flow = new Float32Array(n * 2 * 4);
  const p = new THREE.Vector3();
  for (let layer = 0; layer < 2; layer++) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const k = layer * n + i;
        // the outer layer is a little narrower (pulled toward the middle column)
        const mid = points[r * cols + Math.floor(cols / 2)];
        p.copy(points[i]);
        if (layer === 1) p.lerp(mid, 0.12).addScaledVector(out, LAYER_GAP);
        p.applyMatrix4(inv);
        pos.set([p.x, p.y, p.z], k * 3);
        nrm.set([outLocal.x, outLocal.y, outLocal.z], k * 3);
        const along = r / (rows - 1);
        const across = c / (cols - 1);
        water.set([Math.abs(across * 2 - 1), along, across, layer === 1 ? 2 : 1], k * 4);
        flow.set([0, -1, 1, 1], k * 4);
      }
    }
  }
  const idx: number[] = [];
  for (let layer = 0; layer < 2; layer++) {
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = layer * n + r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aWater', new THREE.BufferAttribute(water, 4));
  g.setAttribute('aWaterFlow', new THREE.BufferAttribute(flow, 4));
  g.setIndex(idx);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.userData.waterfallSheet = true;
  return g;
}

/** Fits waterfall sheets and emits mist and splash at the base of every visible waterfall. */
export class WaterfallFx {
  private readonly falls = new Map<THREE.Object3D, Fall>();
  private readonly box = new THREE.Box3();
  private readonly tmp = new THREE.Vector3();
  private readonly origin = { x: 0, y: 0, z: 0 };
  private readonly ray = new THREE.Raycaster();
  private readonly sheets: Array<{ mesh: THREE.Mesh; original: THREE.BufferGeometry; fitted: THREE.BufferGeometry }> = [];
  private now = 0;
  /** Sheets fitted so far (dev page, evidence). */
  fittedCount = 0;

  /** The surface draw hook calls this for every waterfall drawn this frame. */
  seen(object: THREE.Object3D, geometry: THREE.BufferGeometry): void {
    let f = this.falls.get(object);
    if (!f) {
      if (geometry.userData.waterfallSheet) return;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      this.box.copy(geometry.boundingBox!).applyMatrix4(object.matrixWorld);
      const size = this.box.getSize(this.tmp);
      const width = Math.max(size.x, size.z);
      const base = new THREE.Vector3((this.box.min.x + this.box.max.x) / 2, this.box.min.y, (this.box.min.z + this.box.max.z) / 2);
      // the face normal (world, horizontal), turned toward the open side (the track at x = 0)
      const nAttr = geometry.getAttribute('normal');
      const out = nAttr ? new THREE.Vector3(nAttr.getX(0), 0, nAttr.getZ(0)).transformDirection(object.matrixWorld) : new THREE.Vector3(0, 0, 1);
      out.y = 0;
      if (out.lengthSq() < 1e-6) out.set(-Math.sign(base.x) || 1, 0, 0);
      out.normalize();
      if (out.x * -base.x < 0) out.negate();
      f = { base, out, width, seen: this.now, mistAcc: 0, splashAcc: 0, job: this.startFit(object, geometry, out), fitted: false };
      this.falls.set(object, f);
    }
    f.seen = this.now;
  }

  private startFit(object: THREE.Object3D, geometry: THREE.BufferGeometry, out: THREE.Vector3): FitJob | null {
    const bb = geometry.boundingBox!;
    const size = bb.getSize(new THREE.Vector3());
    const wideX = size.x >= size.z;
    const plane: THREE.Vector3[] = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const a = c / (COLS - 1);
        const h = r / (ROWS - 1);
        const local = new THREE.Vector3(
          wideX ? bb.min.x + a * size.x : (bb.min.x + bb.max.x) / 2,
          bb.min.y + h * size.y,
          wideX ? (bb.min.z + bb.max.z) / 2 : bb.min.z + a * size.z,
        );
        plane.push(local.applyMatrix4(object.matrixWorld));
      }
    }
    // the terrain and structures of the waterfall's own chunk (never the whole scene)
    const targets: THREE.Object3D[] = [];
    chunkRoot(object).traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m === object) return;
      const mat = m.material as THREE.Material;
      if (mat && !Array.isArray(mat) && (mat.userData?.waterKind || (mat as THREE.ShaderMaterial).transparent)) return;
      targets.push(m);
    });
    if (!targets.length) return null;
    void out;
    return { plane, hits: new Array(plane.length).fill(null), next: 0, targets };
  }

  /** Visible waterfalls (dev page, tests). */
  get count(): number {
    let n = 0;
    for (const f of this.falls.values()) if (this.now - f.seen < 0.5) n++;
    return n;
  }

  private stepFit(object: THREE.Object3D, f: Fall): void {
    const job = f.job!;
    const end = Math.min(job.plane.length, job.next + RAYS_PER_FRAME);
    const origin = new THREE.Vector3();
    const dir = f.out.clone().negate();
    for (let i = job.next; i < end; i++) {
      origin.copy(job.plane[i]).addScaledVector(f.out, 14);
      this.ray.set(origin, dir);
      this.ray.far = 16;
      const hit = this.ray.intersectObjects(job.targets, false)[0];
      job.hits[i] = hit ? hit.point.clone().addScaledVector(f.out, 0.22) : null;
    }
    job.next = end;
    if (job.next < job.plane.length) return;
    // fill misses from the lip plane, keep the sheet from folding back behind the lip
    const pts = job.plane.map((p, i) => {
      const h = job.hits[i];
      if (!h) return p.clone();
      const ahead = h.clone().sub(p).dot(f.out);
      return ahead > 0 ? h : p.clone();
    });
    const mesh = object as THREE.Mesh;
    const g = buildWaterfallSheet(pts, f.out, object);
    this.sheets.push({ mesh, original: mesh.geometry, fitted: g });
    mesh.geometry = g;
    f.job = null;
    f.fitted = true;
    this.fittedCount++;
    // mist and splash at the fitted foot of the fall
    let foot = pts[Math.floor(COLS / 2)];
    for (let c = 0; c < COLS; c++) if (pts[c].y < foot.y) foot = pts[c];
    f.base.copy(pts[Math.floor(COLS / 2)]).addScaledVector(f.out, 0.8);
    f.base.y = foot.y;
  }

  update(time: number, dt: number, particles: Particles | null, effects: Record<string, FxEffectDef>, cameraPos: THREE.Vector3): void {
    this.now = time;
    for (const [obj, f] of this.falls) {
      if (f.job) {
        try {
          this.stepFit(obj, f);
        } catch (e) {
          console.warn('[water] waterfall fit failed; keeping the pack quad', e);
          f.job = null;
        }
      }
    }
    if (!particles) return;
    const mist = effects.waterfallMist?.emitters[0];
    const splash = effects.waterfallSplash;
    for (const [obj, f] of this.falls) {
      if (time - f.seen > 0.5) {
        if (time - f.seen > 30) this.falls.delete(obj);
        continue;
      }
      if (f.base.distanceTo(cameraPos) > 160) continue;
      // keep ~30 alive: rate = live / mean life
      if (mist) {
        const meanLife = (mist.lifeS[0] + mist.lifeS[1]) / 2;
        f.mistAcc += dt * (WATERFALL_MIST_LIVE / meanLife);
        this.origin.x = f.base.x;
        this.origin.y = f.base.y;
        this.origin.z = f.base.z;
        while (f.mistAcc >= 1) {
          f.mistAcc -= 1;
          particles.emit(mist, this.origin);
        }
      }
      if (splash) {
        f.splashAcc += dt;
        if (f.splashAcc >= 0.3) {
          f.splashAcc = 0;
          this.origin.x = f.base.x;
          this.origin.y = f.base.y;
          this.origin.z = f.base.z;
          for (const e of splash.emitters) particles.emit(e, this.origin);
        }
      }
    }
  }

  clear(): void {
    this.falls.clear();
    for (const { mesh, original, fitted } of this.sheets) {
      if (mesh.geometry === fitted) mesh.geometry = original;
      fitted.dispose();
    }
    this.sheets.length = 0;
  }
}
