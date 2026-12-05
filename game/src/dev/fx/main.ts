// dev/fx.html: the WP10 test bay (dev only, not in the build). It runs the real run extensions (fx/Effects
// and world/water WaterRun) on a stand-in RunContext, so what shows here is what the game runs.
//   ?scene=fx      a lane strip with the run's effects; window.__fx.trigger(name) fires bus events:
//                  correct, wrong, bump, crate, coin, jump, land, question, step; ?speed=16 shows speed lines
//   ?scene=beach   the legacy Beach shore with the ocean (same placement as the game): views gameplay | sea | shore
//   ?scene=jungle  WP07 Jungle chunks R3 (river), S1 (bridge, river, waterfall) and R4 (puddle) with the water
//                  families resolving the pack tags: views gameplay | bridge | river | puddle
//   ?tier= ?view= ?clean=1 ?t=<s> (freeze the clock) ?run=0 (runner stands still)
// window.__fx = { ready, info, trigger(name), stats(), programs(), overdraw() }.
import * as THREE from 'three';
import type { Level } from '../../data/levels';
import { Stage, fitFov, type SceneController } from '../../game/Stage';
import { LANE_X } from '../../game/config';
import { createRunBus, type RunEventMap } from '../../game/events';
import type { RenderHost } from '../../game/gfx/RenderHost';
import { SharedUniforms } from '../../game/gfx/SharedUniforms';
import { Effects } from '../../game/fx/Effects';
import { registerFxFamily } from '../../game/fx/Particles';
import type { RunContext, RunFrame, RunPhase } from '../../game/run/types';
import { settings } from '../../game/settings';
import { Atmosphere } from '../../game/world/Atmosphere';
import { loadWorldPack, resolvePackPath } from '../../game/world/pack/load';
import type { ChunkMaterialExtras, ZoneId } from '../../game/world/pack/types';
import { WaterRun, registerWaterFamilies } from '../../game/world/water';
import { whenSceneLoaded } from '../../game/materials/sceneLoads';
import { FAMILY, configureMaterialSession, createMaterial, factoryInfo, factoryStats, materialForTag, patchFailures, setWorldLightmap, type LightmapBinding } from '../../game/materials';

const params = new URLSearchParams(location.search);
const sceneName = (params.get('scene') ?? 'fx') as 'fx' | 'beach' | 'jungle';
const view = params.get('view') ?? 'gameplay';
const freezeT = params.get('t') !== null ? Number(params.get('t')) : null;
const runSpeed = params.get('run') === '0' ? 0 : Number(params.get('speed') ?? 12);
if (params.get('clean') === '1') document.body.classList.add('clean');
const logEl = document.getElementById('log') as HTMLPreElement;
function log(...parts: unknown[]): void {
  const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  console.info('[fx-bay]', line);
  logEl.textContent = `${line}\n${logEl.textContent ?? ''}`.slice(0, 5000);
}

registerFxFamily();
registerWaterFamilies();

interface MutableFrame {
  dt: number;
  time: number;
  runnerPos: THREE.Vector3;
  speed: number;
  lane: number;
  phase: RunPhase;
  gateRowZ: number | null;
  questionActive: boolean;
  questionElapsed: number;
  questionDuration: number;
  gateApproach: 'current';
  intro: boolean;
  cinematic: null;
  reduceMotion: boolean;
  paused: boolean;
}

class BayScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.25, 2500);
  readonly bus = createRunBus();
  readonly frame: MutableFrame = {
    dt: 0, time: 0, runnerPos: new THREE.Vector3(0, 0, 0), speed: runSpeed, lane: 1, phase: 'running', gateRowZ: null, questionActive: false,
    questionElapsed: 0, questionDuration: 8, gateApproach: 'current', intro: false, cinematic: null, reduceMotion: false, paused: false,
  };
  atmosphere: Atmosphere | null = null;
  effects: Effects | null = null;
  water: WaterRun | null = null;
  ctx!: RunContext;
  info: Record<string, unknown> = {};
  private runnerMarker: THREE.Mesh | null = null;
  private t = 0;
  private holdUntil = -1;

  constructor(private readonly host: RenderHost) {}

  zone(): ZoneId {
    return sceneName === 'beach' ? 'beach' : 'jungle';
  }

  async load(): Promise<void> {
    const host = this.host;
    const zone = this.zone();
    this.atmosphere = Atmosphere.create(zone, 'main', this.scene, this.camera, { attachShadowRig: true });
    SharedUniforms.uCurveK.value = params.get('curve') === '1' ? 0.00035 : 0;
    const level = { id: 1, number: 1, zone: zone === 'beach' ? 'Beach' : 'Jungle', topic: 'bay', questionCount: 10, timeLimit: 0, speed: 12, questions: [] } as unknown as Level;
    this.ctx = {
      scene: this.scene,
      overlay: new THREE.Scene(),
      camera: this.camera,
      level,
      zoneId: zone,
      quality: host.preset,
      host,
      bus: this.bus,
      settings,
      runner: null,
      frame: this.frame as unknown as RunFrame,
      world: null,
      entities: null,
      shadows: host.quality.shadows,
    };
    if (sceneName === 'fx') this.buildLaneBay();
    else if (sceneName === 'beach') this.buildBeach();
    else await this.buildJungle();
    this.effects = new Effects(this.ctx);
    this.water = new WaterRun(this.ctx);
    await this.atmosphere.ready;
    await whenSceneLoaded(this.scene);
  }

  private flat(color: THREE.ColorRepresentation, roughness = 0.9): THREE.Material {
    return createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(color), roughness, name: 'bay flat' });
  }

  private buildLaneBay(): void {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 1600, 2, 40).rotateX(-Math.PI / 2).translate(0, 0, -700), this.flat('#6f6a4c'));
    ground.receiveShadow = true;
    const track = new THREE.Mesh(new THREE.PlaneGeometry(8.9, 1600).rotateX(-Math.PI / 2).translate(0, 0.01, -700), this.flat('#6a5644'));
    this.scene.add(ground, track);
    for (const x of LANE_X) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 1600).translate(x, 0.06, -700), this.flat('#9aa0a6', 0.3));
      this.scene.add(rail);
    }
    this.runnerMarker = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.0, 4, 8).translate(0, 0.8, 0), this.flat('#e8c070', 0.6));
    this.runnerMarker.castShadow = true;
    this.scene.add(this.runnerMarker);
  }

  private buildBeach(): void {
    // the legacy Beach ground: flat sand at y = 0 out to x = 110 (World.ts), the ocean from x = 34
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(220, 1800, 4, 60).rotateX(-Math.PI / 2).translate(0, 0, -800), this.flat('#d8bf8c'));
    sand.receiveShadow = true;
    const deck = new THREE.Mesh(new THREE.PlaneGeometry(8.9, 1800).rotateX(-Math.PI / 2).translate(0, 0.02, -800), this.flat('#8a6a4a'));
    this.scene.add(sand, deck);
    // a few rocks and palms near the shore for the probe and the composition
    const rock = this.flat('#7d756a', 0.8);
    const trunk = this.flat('#8a6a48', 0.9);
    const leaf = this.flat('#3d7a3a', 0.8);
    for (let i = 0; i < 14; i++) {
      const z = -i * 22 - 8;
      const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1.2 + (i % 3) * 0.6, 0), rock);
      r.position.set(36 + (i % 4) * 3, 0.3, z - 6);
      r.castShadow = true;
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 7, 6).translate(0, 3.5, 0), trunk);
      t.position.set(14 + (i % 3) * 5, 0, z);
      t.rotation.z = -0.18;
      const c = new THREE.Mesh(new THREE.ConeGeometry(2.4, 1.6, 7).translate(0, 7.4, 0), leaf);
      t.add(c);
      t.castShadow = true;
      this.scene.add(r, t);
    }
  }

  private async buildJungle(): Promise<void> {
    const host = this.host;
    const { pack, baseUrl } = await loadWorldPack('./worlds/jungle/');
    const R = (p: string): string => resolvePackPath(baseUrl, p);
    const tex = (url: string, cls: 'terrain' | 'lightmap', skip?: number) =>
      host.loaders.loadKTX2(url, cls, skip).then((t) => {
        if (cls === 'terrain') {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = 4;
          t.needsUpdate = true;
        }
        return t as THREE.Texture;
      });
    const surface = async (id: string | undefined) => {
      const m = id ? pack.materials[id] : undefined;
      if (!m) return null;
      const t = m.textures as { albedo?: string; normal?: string; nh?: string; orm?: string };
      return {
        def: m,
        albedo: t.albedo ? await tex(R(t.albedo), 'terrain') : null,
        normal: t.nh ? await tex(R(t.nh), 'terrain') : t.normal ? await tex(R(t.normal), 'terrain') : null,
        normalMode: (t.nh ? 1 : 0) as 0 | 1,
        orm: t.orm ? await tex(R(t.orm), 'terrain') : null,
      };
    };
    const ids = ['j_r3_riverbank', 'j_s1_bridge', 'j_r4_bamboo'];
    const tags: Record<string, number> = {};
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const chunk = pack.chunks[id];
      const z0 = -i * pack.chunkLength;
      const gltf = await host.loaders.loadGLTF(R(chunk.glb), 'prop');
      const lmDef = chunk.lightmaps?.main;
      const lmTex = lmDef ? await tex(R(lmDef.url), 'lightmap', 0) : null;
      const root = gltf.scene;
      root.position.z = z0;
      const jobs: Promise<void>[] = [];
      root.traverse((o) => {
        const ud = o.userData?.ganitha as { lod?: number } | undefined;
        if (ud && ud.lod === 1 && o.type !== 'Mesh') o.visible = false;
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const ex = (mesh.material as THREE.Material).userData?.ganitha as ChunkMaterialExtras | undefined;
        if (!ex) return;
        tags[ex.tag] = (tags[ex.tag] ?? 0) + 1;
        const lm: LightmapBinding | null = lmTex && lmDef && ex.lightmap !== 'none' ? { texture: lmTex, mode: ex.lightmap, scale: lmDef.scale, planar: chunk.atlas?.planar, chunkZ: z0, length: chunk.length } : null;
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
              });
            } else if (ex.tag === 'track' || ex.tag === 'structure') {
              const s = await surface(ex.material);
              const flat = !s?.albedo;
              mat = createMaterial(FAMILY.World, {
                uv: 'mesh',
                flat,
                tile: 1,
                maps: s ? { albedo: s.albedo, normal: s.normal, normalMode: s.normalMode, orm: s.orm } : undefined,
                color: flat && s ? new THREE.Color(...(s.def.color as [number, number, number])) : 0xffffff,
                roughness: s?.def.roughness ?? 0.8,
                metalness: s?.def.metalness ?? 0,
              });
              setWorldLightmap(mat, lm);
            } else if (ex.tag === 'water_river' || ex.tag === 'waterfall' || ex.tag === 'puddle') {
              // WP10: the pack water tags resolve to the water families (what WP08 must do too)
              mat = materialForTag(ex.tag, { water: ex.water !== undefined ? pack.water[ex.water] : null });
            } else {
              mat = createMaterial(FAMILY.World, { flat: true, color: new THREE.Color(0.3, 0.3, 0.3) });
            }
            mesh.material = mat;
            mesh.receiveShadow = true;
          })(),
        );
      });
      await Promise.all(jobs);
      this.scene.add(root);
    }
    this.info.tags = tags;
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.fov = fitFov(this.camera.aspect, 58, 40);
    this.camera.updateProjectionMatrix();
  }

  private placeCamera(): void {
    const cam = this.camera;
    const p = this.frame.runnerPos;
    if (sceneName === 'beach' && view === 'sea') {
      cam.position.set(18, 5, p.z + 4);
      cam.lookAt(80, 0, p.z - 70);
    } else if (sceneName === 'beach' && view === 'shore') {
      cam.position.set(26, 3.2, p.z + 2);
      cam.lookAt(38, 0, p.z - 14);
    } else if (sceneName === 'jungle' && view === 'bridge') {
      cam.position.set(6, 6.5, -48 - 16);
      cam.lookAt(44, 0, -48 - 33);
    } else if (sceneName === 'jungle' && view === 'fall') {
      cam.position.set(24, 1.5, -48 - 26);
      cam.lookAt(44.6, 2.5, -48 - 33);
    } else if (sceneName === 'jungle' && view === 'river') {
      cam.position.set(8, 5, -14);
      cam.lookAt(24, -1, -30);
    } else if (sceneName === 'jungle' && view === 'puddle') {
      cam.position.set(-2, 3.2, -96 - 22);
      cam.lookAt(-6.5, -0.1, -96 - 31);
    } else {
      cam.position.set(p.x * 0.55, p.y + 4.1, p.z + 6.6);
      cam.lookAt(p.x * 0.55, p.y + 1.0, p.z - 7);
    }
  }

  update(dt: number): void {
    const f = this.frame;
    this.t = freezeT ?? this.t + dt;
    f.dt = freezeT !== null ? 0 : dt;
    f.time = this.t;
    if (sceneName !== 'jungle' || view === 'gameplay') f.runnerPos.z = -runSpeed * (freezeT ?? this.t) + (sceneName === 'jungle' ? -6 : 0);
    if (f.gateRowZ !== null && f.questionActive) {
      f.questionElapsed += f.dt;
      f.gateRowZ = f.runnerPos.z - Math.max(2.4, 30 - (28 * f.questionElapsed) / f.questionDuration);
    } else if (!f.questionActive) {
      // like run/sim: the answered row rides 2.4 m ahead for GATE.holdSeconds, then goes
      f.gateRowZ = this.t < this.holdUntil ? f.runnerPos.z - 2.4 : null;
    }
    this.runnerMarker?.position.copy(f.runnerPos);
    this.placeCamera();
    this.host.shadowRig.follow(f.runnerPos);
    SharedUniforms.uCurveOriginZ.value = f.runnerPos.z;
    this.atmosphere?.update(dt, this.camera, f.runnerPos);
    this.effects?.update(f as unknown as RunFrame);
    this.water?.update(f as unknown as RunFrame);
  }

  trigger(name: string): void {
    const p = this.frame.runnerPos;
    const bus = this.bus;
    const rowZ = p.z - 2.4;
    const emit = <K extends keyof RunEventMap>(k: K, e: RunEventMap[K]) => bus.emit(k, e);
    switch (name) {
      case 'question':
        this.frame.questionActive = true;
        this.frame.questionElapsed = 0;
        this.frame.gateRowZ = p.z - 30;
        emit('questionStart', { index: 0, total: 10, duration: 8, rowZ: p.z - 30, options: ['1', '2', '3', '4'] });
        break;
      case 'correct':
        // the answered row rides 2.4 m ahead while it shows its state
        this.frame.questionActive = false;
        this.frame.gateRowZ = rowZ;
        this.holdUntil = this.t + 0.65;
        emit('gateAnswered', { correct: true, lane: 1, correctLane: 1, rowZ });
        break;
      case 'wrong':
        this.frame.questionActive = false;
        this.frame.gateRowZ = rowZ;
        this.holdUntil = this.t + 0.65;
        emit('gateAnswered', { correct: false, lane: 1, correctLane: 2, rowZ });
        break;
      case 'bump':
      case 'crate':
        emit('obstacleHit', { kind: name === 'crate' ? 'crate' : 'barrier', x: p.x, z: p.z - 0.4 });
        break;
      case 'coin':
        emit('coin', { x: p.x, y: 0.75, z: p.z, count: 1 });
        break;
      case 'jump':
        emit('jump', { x: p.x, z: p.z });
        break;
      case 'land':
        emit('land', { x: p.x, z: p.z });
        break;
      case 'step':
        emit('footstep', { side: Math.random() < 0.5 ? -1 : 1, x: p.x, z: p.z });
        break;
      default:
        log('unknown trigger', name);
    }
  }

  dispose(): void {
    this.effects?.dispose();
    this.water?.dispose();
    this.atmosphere?.dispose();
  }
}

async function main(): Promise<void> {
  const stage = new Stage(document.getElementById('stage') as HTMLDivElement);
  const host = stage.gfx;
  host.prepareLevel();
  configureMaterialSession(host.preset);
  const bay = new BayScene(host);
  const t0 = performance.now();
  await bay.load();
  bay.resize(window.innerWidth, window.innerHeight);
  bay.update(0);
  const w0 = performance.now();
  await host.warmUp(bay.scene, bay.camera, null);
  const warmMs = performance.now() - w0;
  stage.setController(bay);
  stage.start();
  const programs = (): { total: number; fx: number; water: number; names: string[] } => {
    const list = (host.renderer.info.programs ?? []) as unknown as Array<{ name: string; cacheKey: string }>;
    const keys = list.map((p) => p.cacheKey ?? '');
    return {
      total: list.length,
      fx: keys.filter((k) => k.includes('ganitha|Fx|')).length,
      water: keys.filter((k) => k.includes('ganitha|WaterSurface|') || k.includes('ganitha|Ocean|')).length,
      names: list.map((p) => p.name),
    };
  };
  const api = {
    ready: true,
    loadMs: Math.round(performance.now() - t0),
    warmMs: Math.round(warmMs),
    info: () => ({
      scene: sceneName,
      view,
      tier: host.tier,
      pipeline: host.preset.pipeline,
      ...bay.info,
      ocean: bay.water?.ocean ? { tris: bay.water.ocean.tris, draws: bay.water.ocean.draws, probeMs: +bay.water.ocean.captureMs.toFixed(1) } : null,
      waterfalls: bay.water?.waterfalls.count ?? 0,
      puddles: bay.water?.puddles.count ?? 0,
    }),
    trigger: (name: string) => bay.trigger(name),
    scene: bay.scene,
    camera: bay.camera,
    bay,
    stats: () => ({ fx: bay.effects?.debug(), factory: factoryStats(), patchFailures: [...patchFailures], perf: host.perf(), render: { calls: host.renderer.info.render.calls, triangles: host.renderer.info.render.triangles } }),
    programs,
    materials: () => {
      const out: Record<string, number> = {};
      bay.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        const i = m && !Array.isArray(m) ? factoryInfo(m) : null;
        if (i) out[i.family] = (out[i.family] ?? 0) + 1;
      });
      return out;
    },
  };
  (window as unknown as Record<string, unknown>).__fx = api;
  log('ready', api.info(), { loadMs: api.loadMs, warmMs: api.warmMs, programs: programs().total });
}

void main().catch((e) => {
  log('failed', String(e));
  console.error(e);
  (window as unknown as Record<string, unknown>).__fx = { ready: false, error: String(e) };
});
