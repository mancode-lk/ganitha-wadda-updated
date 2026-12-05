// dev/wave2-smoke.html: wave-2 integration smoke (dev only). The WP07 Jungle pack drawn with the
// WP05 material system, with no WP08 runtime: world.json through loadWorldPack, N consecutive
// chunks (LOD0) with materialForTag-style family picks, baked lightmaps (planar / UV2), the sky
// slot through Atmosphere, and the two backdrop cylinders. It checks the WP05 <-> WP07 contracts
// (extras.ganitha tags, lightmap encoding and planar layout, 'nh' normals, backdrop layout).
//   ?sky=main|finale  ?tier=...  ?chunks=4  ?start=0 (loop index)  ?z=0 (camera z offset, m)
//   ?view=gameplay|high  ?curve=1  ?lm=0 (lightmaps off)  ?clean=1
// window.__smoke = { ready, info, programs(), stats() } for the screenshot script.
import * as THREE from 'three';
import { Stage, fitFov, type SceneController } from '../../game/Stage';
import type { RenderHost } from '../../game/gfx/RenderHost';
import { SharedUniforms } from '../../game/gfx/SharedUniforms';
import { CURVE_K } from '../../game/world/Curve';
import { Atmosphere } from '../../game/world/Atmosphere';
import { loadWorldPack, resolvePackPath, type LoadedWorldPack } from '../../game/world/pack/load';
import type { ChunkMaterialExtras } from '../../game/world/pack/types';
import {
  FAMILY,
  backdropCylinderGeometry,
  configureMaterialSession,
  createMaterial,
  factoryInfo,
  factoryStats,
  patchFailures,
  setWorldLightmap,
  type LightmapBinding,
} from '../../game/materials';

const params = new URLSearchParams(location.search);
const sky = params.get('sky') === 'finale' ? 'finale' : 'main';
const nChunks = Math.max(1, Math.min(6, Number(params.get('chunks') ?? 4)));
const start = Math.max(0, Number(params.get('start') ?? 0));
const camZ = Number(params.get('z') ?? 0);
const view = params.get('view') ?? 'gameplay';
const lmOn = params.get('lm') !== '0';
if (params.get('clean') === '1') document.body.classList.add('clean');
const logEl = document.getElementById('log') as HTMLPreElement;
function log(...parts: unknown[]): void {
  const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  console.info('[smoke]', line);
  logEl.textContent = `${line}\n${logEl.textContent ?? ''}`.slice(0, 5000);
}
const frames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    let left = n;
    const step = (): void => (--left <= 0 ? resolve() : void requestAnimationFrame(step));
    requestAnimationFrame(step);
  });

class SmokeScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.25, 2000);
  private atmosphere: Atmosphere | null = null;
  private readonly backdrops: THREE.Mesh[] = [];
  private readonly runnerPos = new THREE.Vector3();
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>();
  info: Record<string, unknown> = {};
  readonly issues: string[] = [];

  constructor(private readonly host: RenderHost) {}

  private tex(url: string, cls: 'terrain' | 'trim' | 'prop' | 'lightmap' | 'backdrop', skip?: number): Promise<THREE.Texture | null> {
    const key = `${url}|${cls}|${skip ?? ''}`;
    let p = this.textures.get(key);
    if (!p) {
      const major = this.host.preset.major;
      const aniso = Math.min(this.host.renderer.capabilities.getMaxAnisotropy(), major === 'low' ? 2 : major === 'medium' ? 4 : 8);
      p = this.host.loaders.loadKTX2(url, cls, skip).then((t: THREE.Texture) => {
        // Pack surfaces tile (UV0 / world XZ); the loader leaves wrap and anisotropy to the owner.
        if (cls === 'terrain') {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = aniso;
          t.needsUpdate = true;
        }
        return t;
      }, (e: unknown) => {
        this.issues.push(`texture ${url}: ${String(e)}`);
        return null;
      });
      this.textures.set(key, p);
    }
    return p;
  }

  async load(): Promise<void> {
    const host = this.host;
    this.atmosphere = Atmosphere.create('jungle', sky, this.scene, this.camera, { attachShadowRig: true });
    SharedUniforms.uCurveK.value = params.get('curve') === '1' ? CURVE_K : 0;
    const loaded: LoadedWorldPack = await loadWorldPack('./worlds/jungle/');
    const { pack, baseUrl } = loaded;
    const R = (p: string): string => resolvePackPath(baseUrl, p);
    this.info.packWarnings = loaded.warnings.length;
    const tags: Record<string, number> = {};
    const chunkInfo: unknown[] = [];

    const surface = async (id: string | undefined) => {
      const m = id ? pack.materials[id] : undefined;
      if (!m) {
        if (id) this.issues.push(`material id ${id} not in world.json`);
        return null;
      }
      const t = m.textures as { albedo?: string; normal?: string; nh?: string; orm?: string };
      return {
        def: m,
        albedo: t.albedo ? await this.tex(R(t.albedo), 'terrain') : null,
        normal: t.nh ? await this.tex(R(t.nh), 'terrain') : t.normal ? await this.tex(R(t.normal), 'terrain') : null,
        normalMode: (t.nh ? 1 : 0) as 0 | 1,
        orm: t.orm ? await this.tex(R(t.orm), 'terrain') : null,
      };
    };

    for (let i = 0; i < nChunks; i++) {
      const id = pack.loop[(start + i) % pack.loop.length];
      const chunk = pack.chunks[id];
      const z0 = -i * pack.chunkLength;
      const [gltf, lmTex] = await Promise.all([
        host.loaders.loadGLTF(R(chunk.glb), 'prop'),
        lmOn && chunk.lightmaps?.[sky] ? this.tex(R(chunk.lightmaps[sky].url), 'lightmap', 0) : Promise.resolve(null),
      ]);
      const root = gltf.scene;
      root.position.z = z0;
      const lmDef = chunk.lightmaps?.[sky];
      const box = new THREE.Box3().setFromObject(root);
      const jobs: Promise<void>[] = [];
      root.traverse((o) => {
        const ud = o.userData?.ganitha as { lod?: number; group?: string } | undefined;
        if (ud && ud.lod === 1 && o.type !== 'Mesh') o.visible = false;
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as THREE.Material;
        const ex = src.userData?.ganitha as ChunkMaterialExtras | undefined;
        if (!ex) {
          this.issues.push(`${id}/${mesh.name}: no extras.ganitha`);
          return;
        }
        tags[ex.tag] = (tags[ex.tag] ?? 0) + 1;
        const lm: LightmapBinding | null =
          lmTex && lmDef && ex.lightmap !== 'none'
            ? { texture: lmTex, mode: ex.lightmap, scale: lmDef.scale, planar: chunk.atlas?.planar, chunkZ: z0, length: chunk.length }
            : null;
        jobs.push(
          (async () => {
            let mat: THREE.Material;
            if (ex.tag === 'terrain') {
              const layers = await Promise.all((ex.layers ?? []).slice(0, 3).map((l) => surface(l)));
              while (layers.length < 3) layers.push(layers[layers.length - 1] ?? null);
              mat = createMaterial(FAMILY.Terrain, {
                layers: layers.map((s) => ({ albedo: s?.albedo, nh: s?.normal, tile: s?.def.tile ?? 2, color: s ? new THREE.Color(...(s.def.color as [number, number, number])) : 0x6a5a45 })),
                procedural: 0,
                lightmap: lm,
                name: `terrain ${id}`,
              });
            } else if (ex.tag === 'track' || ex.tag === 'structure') {
              const s = await surface(ex.material);
              const flat = !s?.albedo;
              // The kit builder bakes box UVs (metres / tile) into UV0 for world-tiled surfaces too
              // (worldlib.box_uv), so packs use uv 'mesh' with tile 1. ?trackuv=box compares.
              const worldTiled = params.get('trackuv') === 'box' && ex.tag === 'track' && !!s?.def.set;
              mat = createMaterial(FAMILY.World, {
                uv: worldTiled ? 'box' : 'mesh',
                flat,
                tile: worldTiled ? (s?.def.tile ?? 1) : 1,
                maps: s ? { albedo: s.albedo, normal: s.normal, normalMode: s.normalMode, orm: s.orm } : undefined,
                color: flat && s ? new THREE.Color(...(s.def.color as [number, number, number])) : 0xffffff,
                roughness: s?.def.roughness ?? 0.8,
                metalness: s?.def.metalness ?? 0,
                emissive: (s?.def as { emissive?: [number, number, number] } | undefined)?.emissive ? new THREE.Color(...(s!.def as { emissive: [number, number, number] }).emissive) : 0x000000,
                emissiveIntensity: (s?.def as { emissiveIntensity?: number } | undefined)?.emissiveIntensity ?? 1,
                name: `${ex.tag} ${ex.material ?? ''}`,
              });
              setWorldLightmap(mat, lm);
            } else {
              // water_* belongs to WP10: a flat dark stand-in so the chunk reads.
              mat = createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(0.05, 0.07, 0.06), roughness: 0.08, name: `stand-in ${ex.tag}` });
            }
            mesh.material = mat;
            mesh.receiveShadow = true;
          })(),
        );
      });
      await Promise.all(jobs);
      this.scene.add(root);
      chunkInfo.push({ id, z0, bbox: { x: [+box.min.x.toFixed(1), +box.max.x.toFixed(1)], z: [+box.min.z.toFixed(1), +box.max.z.toFixed(1)] }, lightmap: !!lmTex });
    }

    // Backdrop cylinders (L4) of the sky slot.
    const bd = pack.backdrop?.[sky];
    if (bd) {
      for (const [k, layer] of bd.layers.entries()) {
        const map = await this.tex(R(layer.url), 'backdrop');
        const m = createMaterial<THREE.ShaderMaterial>(FAMILY.Backdrop, { map, haze: 0 });
        const mesh = new THREE.Mesh(backdropCylinderGeometry(layer), m);
        mesh.renderOrder = 5 - k;
        mesh.frustumCulled = false;
        const cy = layer.cameraY;
        mesh.onBeforeRender = (_r, _s, cam) => mesh.position.set(cam.position.x, cam.position.y - cy, cam.position.z);
        this.scene.add(mesh);
        this.backdrops.push(mesh);
      }
    }
    await this.atmosphere.ready;
    this.info = { ...this.info, sky, chunks: chunkInfo, tags, exposure: host.renderer.toneMappingExposure, grade: this.atmosphere.data?.gradeId, backdropLayers: this.backdrops.length };
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.fov = fitFov(this.camera.aspect, 58, 40);
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    const cam = this.camera;
    if (view === 'high') {
      cam.position.set(9, 14, camZ + 12);
      cam.lookAt(0, 0, camZ - 30);
    } else {
      cam.position.set(0, 4.1, camZ + 6.6);
      cam.lookAt(0, 1.0, camZ - 7);
    }
    this.runnerPos.set(0, 0, camZ);
    this.host.shadowRig.follow(this.runnerPos);
    this.atmosphere?.update(dt, cam, this.runnerPos);
  }

  dispose(): void {
    this.atmosphere?.dispose();
  }
}

async function main(): Promise<void> {
  const stage = new Stage(document.getElementById('stage') as HTMLDivElement);
  const host = stage.gfx;
  host.prepareLevel();
  configureMaterialSession(host.preset);
  const scene = new SmokeScene(host);
  const t0 = performance.now();
  await scene.load();
  scene.resize(window.innerWidth, window.innerHeight);
  scene.update(0);
  await host.warmUp(scene.scene, scene.camera, null);
  stage.setController(scene);
  stage.start();
  await frames(45);
  const programs = (): { total: number; factory: number; names: string[] } => {
    const names = new Set<string>();
    scene.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && !Array.isArray(m) && factoryInfo(m)) names.add(m.name);
    });
    const list = (host.renderer.info.programs ?? []) as unknown as Array<{ name: string; cacheKey: string }>;
    return { total: list.length, factory: list.filter((p) => (p.cacheKey ?? '').includes('ganitha|')).length, names: list.map((p) => p.name || p.cacheKey.slice(0, 24)) };
  };
  const api = {
    ready: true,
    loadMs: Math.round(performance.now() - t0),
    info: { tier: host.tier, pipeline: host.preset.pipeline, view, ...scene.info },
    issues: scene.issues,
    programs,
    stats: () => ({ factory: factoryStats(), patchFailures: [...patchFailures], perf: host.perf() }),
  };
  (window as unknown as Record<string, unknown>).__smoke = api;
  log('ready', api.info, { issues: scene.issues.length, programs: programs().total, loadMs: api.loadMs, patchFailures: [...patchFailures] });
}

void main().catch((e) => {
  log('failed', String(e));
  console.error(e);
  (window as unknown as Record<string, unknown>).__smoke = { ready: false, error: String(e) };
});
