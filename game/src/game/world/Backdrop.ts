// L4 backdrop (DESIGN §9.4; WP08): the pack's two horizon strips on camera-centred cylinders, plus the
// world's landmark models, both never bent.
//   - Strips: BackdropMaterial (haze baked), drawn far layer first (renderOrder), following the camera
//     with +-0.5 % lateral parallax. The pack's radii are 700 and 900 m, beyond the run camera's far
//     plane (260 m): a camera-centred cylinder looks the same at any radius (the projection is linear in
//     tan(elevation) and the strip is not fogged), so the cylinders are drawn at the largest radius
//     the far plane allows, keeping their order (layer 1 behind layer 0).
//   - Landmarks: placed by azimuth and distance from the camera and moving closer through the level
//     (distance x (1 - approach x progress)). Beyond the far plane they are drawn scaled about the
//     camera (same angular size), and their curve drop is cancelled on the CPU (L4 is not bent while
//     the factory materials bend every world-space vertex).
import * as THREE from 'three';
import type { RenderHost } from '../gfx/RenderHost';
import { createMaterial } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import { backdropCylinderGeometry } from '../materials/families/Backdrop';
import type { WorldParams } from '../materials/families/World';
import { whiteTexture } from '../materials/uniforms';
import { drop } from './Curve';
import { resolvePackPath } from './pack/load';
import type { PackBackdrop, PackLandmark, WorldPack } from './pack/types';

const PARALLAX = 0.005;

/** Radii for the strips inside the far plane, nearest first. */
export function backdropRadii(far: number, layers: number): number[] {
  const out: number[] = [];
  const max = far * 0.96;
  for (let i = 0; i < layers; i++) out.push(max - (layers - 1 - i) * 4);
  return out;
}

/**
 * The horizon skirt: a camera-centred band from 0.5 deg above to 14 deg below the horizon in the fog
 * colour (BackdropMaterial with the haze fully on, uv.y = 1 everywhere), drawn before the strips and
 * after all opaque geometry. With the curve on, the ground drops away beyond the crest (~108 m) and
 * the middle band beyond the chunk window would show the sky panorama's own ground (the HDRI's
 * grass or sand) as a hard-edged patch; the skirt fills it with the same haze the fogged ground fades
 * into. Used by packed and procedural worlds.
 */
export class HorizonSkirt {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.Material;

  constructor(scene: THREE.Scene, far: number) {
    this.geometry = backdropCylinderGeometry({ radius: far * 0.9, elMin: -14, elMax: 0.5, segments: 48 });
    const uv = this.geometry.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1);
    this.material = createMaterial(FAMILY.Backdrop, { map: whiteTexture(), haze: 1 });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'horizonSkirt';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -20;
    scene.add(this.mesh);
  }

  update(camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Landmark distance through the level (progress 0..1). */
export function landmarkDistance(l: Pick<PackLandmark, 'distance' | 'approach'>, progress: number): number {
  return l.distance * (1 - Math.max(0, Math.min(1, l.approach)) * Math.max(0, Math.min(1, progress)));
}

interface Landmark {
  def: PackLandmark;
  root: THREE.Group;
}

export class Backdrop {
  private readonly strips: THREE.Mesh[] = [];
  private readonly landmarks: Landmark[] = [];
  private readonly owned: Array<{ dispose(): void }> = [];
  /** 0..1 through the level (WorldRuntime estimates it from the distance run). */
  progress = 0;

  constructor(
    private readonly o: {
      host: RenderHost;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      pack: WorldPack;
      baseUrl: string;
      sky: 'main' | 'finale';
      texture(url: string, cls: 'backdrop' | 'prop'): Promise<THREE.Texture | null>;
    },
  ) {}

  async load(): Promise<void> {
    const { pack } = this.o;
    const R = (p: string): string => resolvePackPath(this.o.baseUrl, p);
    const bd: PackBackdrop | undefined = pack.backdrop?.[this.o.sky];
    if (bd?.layers.length) {
      const radii = backdropRadii(this.o.camera.far, bd.layers.length);
      const maps = await Promise.all(bd.layers.map((l) => this.o.texture(R(l.url), 'backdrop')));
      bd.layers.forEach((layer, k) => {
        const map = maps[k];
        if (!map) return;
        map.wrapS = THREE.RepeatWrapping;
        map.wrapT = THREE.ClampToEdgeWrapping;
        const geo = backdropCylinderGeometry({ ...layer, radius: radii[k] });
        // Haze is baked into the strips (the horizon skirt below covers the gap beyond the crest).
        const m = createMaterial<THREE.ShaderMaterial>(FAMILY.Backdrop, { map, haze: 0 });
        const mesh = new THREE.Mesh(geo, m);
        mesh.renderOrder = -10 - k;
        mesh.frustumCulled = false;
        mesh.name = `backdrop#${k}`;
        mesh.userData.cameraY = layer.cameraY;
        this.o.scene.add(mesh);
        this.strips.push(mesh);
        this.owned.push(geo, m);
      });
    }
    await Promise.all((pack.landmarks ?? []).filter((l) => l.url).map((l) => this.loadLandmark(l, R)));
  }

  private async loadLandmark(def: PackLandmark, R: (p: string) => string): Promise<void> {
    try {
      const gltf = await this.o.host.loaders.loadGLTF(R(def.url!), 'prop');
      const root = new THREE.Group();
      root.name = `landmark:${def.id}`;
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
            const [albedo, normal] = await Promise.all([
              t.albedo ? this.o.texture(R(t.albedo), 'prop') : Promise.resolve(null),
              t.nh ? this.o.texture(R(t.nh), 'prop') : t.normal ? this.o.texture(R(t.normal), 'prop') : Promise.resolve(null),
            ]);
            const m = createMaterial(FAMILY.World, {
              uv: 'mesh',
              flat: !albedo,
              tile: 1,
              maps: albedo ? { albedo, normal, normalMode: t.nh ? 1 : 0 } : undefined,
              color: albedo ? 0xffffff : src.color,
              roughness: pm?.roughness ?? 0.9,
              name: `landmark ${def.id}`,
            } satisfies WorldParams);
            src.dispose();
            mesh.material = m;
            this.owned.push(m);
          })(),
        );
        this.owned.push(mesh.geometry);
      });
      await Promise.all(jobs);
      root.add(gltf.scene);
      this.o.scene.add(root);
      this.landmarks.push({ def, root });
    } catch (e) {
      console.warn('[world] landmark', def.id, e);
    }
  }

  update(camera: THREE.Camera, runnerZ: number): void {
    const cam = camera.position;
    for (const s of this.strips) s.position.set(cam.x * (1 - PARALLAX), cam.y - (s.userData.cameraY as number), cam.z);
    const maxD = (this.o.camera.far || 260) * 0.9;
    for (const l of this.landmarks) {
      const d = landmarkDistance(l.def, this.progress);
      const az = (l.def.azimuth * Math.PI) / 180;
      const scale = d > maxD ? maxD / d : 1;
      const dd = d * scale;
      // Scaled about the camera: the base (y = 0 at the true distance) keeps its angular position.
      const x = cam.x + Math.sin(az) * dd;
      const z = cam.z - Math.cos(az) * dd;
      const y = cam.y + (0 - cam.y) * scale;
      // Cancel the GPU curve drop at the landmark's distance ahead of the runner.
      l.root.position.set(x, y + drop(runnerZ - z), z);
      l.root.scale.setScalar(scale);
    }
  }

  dispose(): void {
    for (const s of this.strips) s.removeFromParent();
    for (const l of this.landmarks) l.root.removeFromParent();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
  }
}
