// dev/world.html (WP08, dev only): the world runtime without gameplay.
//   ?zone=jungle|beach|city|tea-hills|space  ?level=N (seed, sky slot)  ?sky=main|finale  ?tier=...
//   ?speed=14 (m/s, 0 = still)  ?z=0 (start z)  ?view=gameplay|high|side|back  ?curve=1
//   ?clean=1 (no log / HUD)
// window.__world = { ready, info(), perf(), overdraw(), setZ(z), setView(v), stepFrames(n) } for
// scripts (screenshots, the overdraw measure along the loop, the pop-in sheet).
import * as THREE from 'three';
import { Stage, fitFov, type SceneController } from '../../game/Stage';
import { CAMERA } from '../../game/config';
import { createRunBus } from '../../game/events';
import { settings } from '../../game/settings';
import type { RunContext, RunFrame } from '../../game/run/types';
import { factoryStats, patchFailures } from '../../game/materials';
import { WorldRuntime } from '../../game/world/WorldRuntime';
import { ZONE_IDS, type ZoneId } from '../../game/world/pack/types';
import type { Level, Zone } from '../../data/levels';
import { TIERS } from '../../game/gfx/Quality';
import { CURVE_GLSL, CURVE_K, drop } from '../../game/world/Curve';

const params = new URLSearchParams(location.search);
const zoneParam = params.get('zone') ?? 'jungle';
const zone: ZoneId = (ZONE_IDS as readonly string[]).includes(zoneParam) ? (zoneParam as ZoneId) : 'jungle';
const ZONE_NAME: Record<ZoneId, Zone> = { jungle: 'Jungle', beach: 'Beach', city: 'City', 'tea-hills': 'Tea Hills', space: 'Space' };
const levelNo = Math.max(1, Number(params.get('level') ?? 1));
let speed = Number(params.get('speed') ?? 14);
let view = params.get('view') ?? 'gameplay';
if (params.get('clean') === '1') document.body.classList.add('clean');
const logEl = document.getElementById('log') as HTMLPreElement;
function log(...parts: unknown[]): void {
  const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  console.info('[world]', line);
  logEl.textContent = `${line}\n${logEl.textContent ?? ''}`.slice(0, 6000);
}
const tiersEl = document.getElementById('tiers')!;
for (const t of TIERS) {
  const a = document.createElement('a');
  const p = new URLSearchParams(location.search);
  p.set('tier', t);
  a.href = `?${p}`;
  a.textContent = t;
  tiersEl.appendChild(a);
}

const frame = {
  dt: 0,
  time: 0,
  runnerPos: new THREE.Vector3(0, 0, Number(params.get('z') ?? 0)),
  speed,
  lane: 1,
  phase: 'running',
  gateRowZ: null,
  questionActive: false,
  questionElapsed: 0,
  questionDuration: 8,
  gateApproach: 'current',
  intro: false,
  cinematic: null,
  reduceMotion: false,
  paused: false,
} as unknown as RunFrame & { dt: number; time: number; speed: number };

class WorldScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly overlay = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 260);
  world: WorldRuntime | null = null;

  constructor(private readonly stage: Stage) {}

  async load(levelNumber = levelNo): Promise<void> {
    const host = this.stage.gfx;
    const level = { id: levelNumber, number: levelNumber, zone: ZONE_NAME[zone], topic: 'dev', questionCount: 1, timeLimit: 0, speed: 14, questions: [] } as Level;
    const ctx = {
      scene: this.scene,
      overlay: this.overlay,
      camera: this.camera,
      level,
      zoneId: zone,
      quality: host.preset,
      host,
      bus: createRunBus(),
      settings,
      runner: null,
      frame,
      world: null,
      entities: null,
      shadows: host.quality.shadows,
    } as RunContext;
    this.placeCamera();
    this.world = new WorldRuntime(ctx);
    await this.world.load();
  }

  placeCamera(): void {
    const z = frame.runnerPos.z;
    const cam = this.camera;
    if (view === 'high') {
      cam.position.set(10, 22, z + 14);
      cam.lookAt(0, 0, z - 40);
    } else if (view === 'side') {
      cam.position.set(16, 6, z - 10);
      cam.lookAt(0, 2, z - 26);
    } else if (view === 'back') {
      cam.position.set(0, 3.2, z - 9);
      cam.lookAt(0, 1.4, z + 6);
    } else {
      cam.position.set(0, CAMERA.offset.y, z + CAMERA.offset.z);
      cam.lookAt(0, CAMERA.lookHeight, z - CAMERA.lookAhead);
    }
    cam.updateMatrixWorld();
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.fov = fitFov(this.camera.aspect, CAMERA.fov, CAMERA.minHorizontalFov);
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    frame.dt = dt;
    frame.time += dt;
    frame.speed = speed;
    frame.runnerPos.z -= speed * dt;
    this.placeCamera();
    this.world?.update(frame);
  }
}

/**
 * Overdraw (§11.6): every fragment adds 1/64 into a half-float target; returns the mean layer count.
 * 'shaded' (default): depth test on, three's front-to-back opaque order: the fragments that pass the
 * depth test, i.e. what is shaded with early-Z (cut-out cards count as full quads: conservative).
 * 'raster': depth test off: every rasterised layer.
 */
function measureOverdraw(stage: Stage, s: WorldScene, mode: 'shaded' | 'raster' = 'shaded'): number {
  const r = stage.gfx.renderer;
  const w = 195;
  const h = 422;
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true });
  const depth = mode === 'shaded';
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(1 / 64, 0, 0), blending: THREE.AdditiveBlending, depthWrite: depth, depthTest: depth, transparent: !depth, side: THREE.DoubleSide });
  const prevOverride = s.scene.overrideMaterial;
  const prevBg = s.scene.background;
  const prevTarget = r.getRenderTarget();
  const prevAuto = r.autoClear;
  s.scene.overrideMaterial = m;
  s.scene.background = new THREE.Color(0, 0, 0);
  const sky = s.scene.getObjectByName(`Atmosphere:${zone}/main`) ?? s.scene.getObjectByName(`Atmosphere:${zone}/finale`);
  const skyVis = sky?.visible ?? false;
  if (sky) sky.visible = false;
  r.setRenderTarget(rt);
  r.autoClear = true;
  r.setClearColor(0x000000, 0);
  r.clear();
  r.render(s.scene, s.camera);
  const buf = new Uint16Array(w * h * 4);
  r.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  r.setRenderTarget(prevTarget);
  r.autoClear = prevAuto;
  s.scene.overrideMaterial = prevOverride;
  s.scene.background = prevBg;
  if (sky) sky.visible = skyVis;
  let sum = 0;
  for (let i = 0; i < w * h; i++) sum += THREE.DataUtils.fromHalfFloat(buf[i * 4]) * 64;
  rt.dispose();
  m.dispose();
  return sum / (w * h);
}

/**
 * CPU drop() against the GPU: the curve chunk's ganithaCurveDrop evaluated in a fragment shader
 * (one pixel of a float target per test distance) and read back.
 */
function curveCheck(stage: Stage): Array<{ d: number; gpu: number; cpu: number }> {
  const r = stage.gfx.renderer;
  const ds = [0, 10, 25, 40, 64, 108, 200];
  const rt = new THREE.WebGLRenderTarget(ds.length, 1, { type: THREE.FloatType });
  const k = { value: CURVE_K };
  const origin = { value: -137.5 };
  const m = new THREE.ShaderMaterial({
    uniforms: { uCurveK: k, uCurveOriginZ: origin, uD: { value: ds } },
    vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: `${CURVE_GLSL.header}\nuniform float uD[ ${ds.length} ];\nvoid main() {\n\tint i = int( gl_FragCoord.x );\n\tfloat d = 0.0;\n\tfor ( int j = 0; j < ${ds.length}; j++ ) if ( j == i ) d = uD[ j ];\n\tgl_FragColor = vec4( ganithaCurveDrop( uCurveOriginZ - d ), d, 0.0, 1.0 );\n}`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
  const sc = new THREE.Scene();
  sc.add(quad);
  const cam = new THREE.OrthographicCamera();
  const prev = r.getRenderTarget();
  r.setRenderTarget(rt);
  r.render(sc, cam);
  const buf = new Float32Array(ds.length * 4);
  r.readRenderTargetPixels(rt, 0, 0, ds.length, 1, buf);
  r.setRenderTarget(prev);
  rt.dispose();
  m.dispose();
  quad.geometry.dispose();
  return ds.map((d, i) => ({ d, gpu: buf[i * 4], cpu: drop(d, CURVE_K) }));
}

async function main(): Promise<void> {
  const stage = new Stage(document.getElementById('stage') as HTMLDivElement);
  const host = stage.gfx;
  host.prepareLevel();
  const s = new WorldScene(stage);
  const t0 = performance.now();
  s.resize(window.innerWidth, window.innerHeight);
  await s.load();
  const loadMs = Math.round(performance.now() - t0);
  s.update(0);
  await host.warmUp(s.scene, s.camera, s.overlay);
  stage.setController(s);
  stage.start();
  const api = {
    ready: true,
    loadMs,
    /** Debug handles (dev page only). */
    scene: s.scene,
    host,
    info: () => ({ tier: host.tier, pipeline: host.preset.pipeline, zone, level: levelNo, ...(s.world?.info() ?? {}) }),
    perf: () => host.perf(),
    stats: () => ({ factory: factoryStats(), patchFailures: [...patchFailures], programs: (host.renderer.info.programs ?? []).length, memory: { ...host.renderer.info.memory }, render: { ...host.renderer.info.render } }),
    overdraw: (mode?: 'shaded' | 'raster') => measureOverdraw(stage, s, mode),
    curveCheck: () => curveCheck(stage),
    /**
     * Memory check: disposes the world, then loads and disposes levels 2..n, then reloads level 1.
     * Returns renderer.info.memory with the world loaded (first and last) and without a world.
     */
    cycle: async (n = 10) => {
      const r = host.renderer;
      const mem = () => {
        const e = host.ledger.estimate();
        return { geometries: r.info.memory.geometries, textures: r.info.memory.textures, ledgerTexMB: Math.round(e.textureBytes / 1e4) / 100, ledgerGeoMB: Math.round(e.geometryBytes / 1e4) / 100 };
      };
      const frames = (k: number) => new Promise<void>((res) => { let left = k; const step = () => (--left <= 0 ? res() : requestAnimationFrame(step)); requestAnimationFrame(step); });
      frame.runnerPos.z = 0;
      await frames(10);
      const loaded1 = mem();
      s.world?.dispose();
      s.world = null;
      await frames(5);
      const empty0 = mem();
      const times: number[] = [];
      for (let lv = 2; lv <= n; lv++) {
        const t0 = performance.now();
        frame.runnerPos.z = 0;
        await s.load(lv);
        times.push(Math.round(performance.now() - t0));
        await frames(20);
        (s.world as WorldRuntime | null)?.dispose();
        s.world = null;
        await frames(5);
      }
      const emptyN = mem();
      frame.runnerPos.z = 0;
      await s.load(1);
      await frames(10);
      const loadedN = mem();
      return { loaded1, loadedN, empty0, emptyN, loadMs: times };
    },
    /** Visible meshes by part of the world (frustum culling of three not applied). */
    meshesByPart: () => {
      const out: Record<string, number> = {};
      const visit = (o: THREE.Object3D, part: string): void => {
        if (!o.visible) return;
        const n = o.name || '';
        const p = n.startsWith('chunk:') ? 'chunks' : n.startsWith('farStrip') ? 'farStrips' : n === 'InstancePool' ? 'pool' : n.startsWith('landmark:') ? 'landmarks' : n.startsWith('mover:') ? 'movers' : n.startsWith('backdrop') ? 'backdrop' : n.startsWith('Atmosphere') ? 'atmosphere' : n.startsWith('grass') ? 'grass' : part;
        const m = o as THREE.Mesh;
        if (m.isMesh && !(m as THREE.InstancedMesh & { count: number }).isInstancedMesh) out[p] = (out[p] ?? 0) + 1;
        else if (m.isMesh && (m as THREE.InstancedMesh).count > 0) out[p] = (out[p] ?? 0) + 1;
        for (const c of o.children) visit(c, p);
      };
      visit(s.scene, 'other');
      return out;
    },
    setZ: (z: number) => {
      frame.runnerPos.z = z;
      s.update(0);
    },
    setSpeed: (v: number) => (speed = v),
    setView: (v: string) => {
      view = v;
      s.placeCamera();
    },
  };
  (window as unknown as Record<string, unknown>).__world = api;
  log('ready', api.info(), { loadMs, programs: (host.renderer.info.programs ?? []).length, patchFailures: [...patchFailures] });
  setInterval(() => log('info', s.world?.info() ?? {}, (host.perf() as unknown as { render?: unknown }).render ?? ''), 4000);
}

void main().catch((e) => {
  log('failed', String(e));
  console.error(e);
  (window as unknown as Record<string, unknown>).__world = { ready: false, error: String(e) };
});
