// dev/entities.html (WP09, dev only): the gameplay entities on the real RenderHost pipelines.
//   ?view=rows        gate rows at 64, 40, 25, 15 and 2.4 m ahead of a runner at z = 0 (game camera)
//   ?view=obstacles   every obstacle class in every lane, coin trails and the finish arch
//   ?view=close       one row at 6 m with obstacles in front, from a low camera
//   ?zone=jungle|beach|city|tea-hills|space   (gate and obstacle skins)
//   ?state=idle|correct|wrong   ?assist=1 (colour assist)   ?tier=...   ?clean=1   ?curve=1
// window.__entities = { ready, info, caps } where caps are the on-screen cap heights (CSS px) of the
// digits per row distance, projected with the game camera (DESIGN §13.3 table).
import * as THREE from 'three';
import { Stage, fitFov, type SceneController } from '../../game/Stage';
import type { RenderHost } from '../../game/gfx/RenderHost';
import { SharedUniforms } from '../../game/gfx/SharedUniforms';
import { CURVE_K } from '../../game/world/Curve';
import { Atmosphere } from '../../game/world/Atmosphere';
import { configureMaterialSession, createMaterial, FAMILY, factoryStats, patchFailures } from '../../game/materials';
import { LANE_X } from '../../game/config';
import { createRunBus } from '../../game/events';
import { settings } from '../../game/settings';
import type { RunFrame } from '../../game/run/types';
import type { ZoneId } from '../../game/world/pack/types';
import { createEntities, GateRow, type GameplayEntities } from '../../game/entities';
import { EntityEnv, type EntityContext } from '../../game/entities/env';
import { GATE_DIM } from '../../game/entities/geometry';
import { capHeightFor } from '../../game/entities/sdf';

const params = new URLSearchParams(location.search);
const view = params.get('view') ?? 'rows';
const zone = (params.get('zone') ?? 'jungle') as ZoneId;
const state = params.get('state') ?? 'idle';
if (params.get('assist') === '1') settings.set({ colorAssist: true });
if (params.get('clean') === '1') document.body.classList.add('clean');
const logEl = document.getElementById('log') as HTMLPreElement;
function log(...parts: unknown[]): void {
  const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  console.info('[entities]', line);
  logEl.textContent = `${line}\n${logEl.textContent ?? ''}`.slice(0, 5000);
}
const frames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    let left = n;
    const step = (): void => (--left <= 0 ? resolve() : void requestAnimationFrame(step));
    requestAnimationFrame(step);
  });

export const ROW_DISTANCES = [64, 40, 25, 15, 2.4] as const;
const OPTIONS = [
  ['7', '12', '9', '4'],
  ['15', '8', '21', '6'],
  ['3', '18', '11', '24'],
  ['16', '5', '13', '2'],
  ['9', '14', '6', '10'],
];

class EntitiesScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly overlay = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.25, 1200);
  private atmosphere: Atmosphere | null = null;
  private readonly runnerPos = new THREE.Vector3();
  private entities: GameplayEntities | null = null;
  private readonly rows: GateRow[] = [];
  private env: EntityEnv | null = null;
  info: Record<string, unknown> = {};

  constructor(private readonly host: RenderHost) {}

  async load(): Promise<void> {
    const host = this.host;
    this.atmosphere = Atmosphere.create(zone, 'main', this.scene, this.camera, { attachShadowRig: true });
    SharedUniforms.uCurveK.value = params.get('curve') === '1' ? CURVE_K : 0;
    // A plain track bed so the gates have something to stand on.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 400).rotateX(-Math.PI / 2).translate(0, 0, -150), createMaterial(FAMILY.World, { flat: true, color: '#59524a', roughness: 0.95 }));
    ground.receiveShadow = true;
    this.scene.add(ground);
    for (const x of [-4.45, 4.45]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 400).translate(x, 0.06, -150), createMaterial(FAMILY.World, { flat: true, color: '#8d8f94', roughness: 0.4, metalness: 1 }));
      this.scene.add(rail);
    }
    const frame = {
      dt: 0,
      time: 0,
      runnerPos: this.runnerPos,
      speed: 12,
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
    } as unknown as RunFrame;
    const ctx: EntityContext = {
      scene: this.scene,
      overlay: this.overlay,
      shadows: host.quality.shadows,
      camera: this.camera,
      quality: host.preset,
      host,
      zoneId: zone,
      bus: createRunBus(),
      settings,
      frame,
    };
    if (view === 'rows') {
      this.env = new EntityEnv(ctx);
      ROW_DISTANCES.forEach((d, k) => {
        const row = new GateRow(this.env!);
        this.scene.add(row.group);
        row.show(-d, OPTIONS[k]);
        row.update(1, 0); // fully powered up
        if (state === 'correct') row.markAnswer(1, 1);
        else if (state === 'wrong') row.markAnswer(1, 2);
        this.rows.push(row);
      });
      await Promise.all(this.rows.map((r) => r.ready));
    } else {
      const e = createEntities(ctx);
      this.entities = e;
      this.env = e.env;
      const kinds = ['barrier', 'cone', 'crate'] as const;
      const near = view === 'close' ? 3 : 8;
      for (let lane = 0; lane < 4; lane++) {
        const kind = kinds[lane % 3];
        e.obstacles.add(kind, lane, -near - lane * 0.01);
        e.obstacles.add(kinds[(lane + 1) % 3], lane, -near - 7);
      }
      for (let i = 0; i < 9; i++) e.coins.add(LANE_X[1] + (view === 'close' ? 1 : 0), -4 - i * 1.6);
      for (let i = 0; i < 5; i++) e.coins.add(LANE_X[3], -12 - i * 1.1, 0.75 + Math.sin((i / 4) * Math.PI) * 1.2);
      if (view === 'close') {
        e.gates.show(-14, ['12', '7', '9', '4']);
        e.gates.update(1, 0);
        if (state === 'correct') e.gates.markAnswer(1, 1);
        else if (state === 'wrong') e.gates.markAnswer(1, 2);
      } else {
        e.finishArch.spawnAt(-30);
      }
      await e.gates.ready;
    }
    await this.atmosphere.ready;
    this.info = { zone, view, state, tier: host.tier, pipeline: host.preset.pipeline, look: this.env?.look };
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.fov = fitFov(this.camera.aspect, 58, 40);
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, time: number): void {
    const cam = this.camera;
    if (view === 'close') {
      cam.position.set(0.6, 1.9, 5.5);
      cam.lookAt(0, 1.3, -10);
    } else if (view === 'obstacles') {
      cam.position.set(0, 3.2, 6.6);
      cam.lookAt(0, 1.0, -12);
    } else {
      cam.position.set(0, 4.1, 6.6);
      cam.lookAt(0, 1.0, -7);
    }
    cam.updateMatrixWorld();
    this.host.shadowRig.follow(this.runnerPos);
    this.atmosphere?.update(dt, cam, this.runnerPos);
    if (this.entities) {
      // Coins.update drives every entity's visual frame (entities/index.ts).
      this.entities.coins.update(dt, time, 0);
    } else if (this.env) {
      this.env.tick(dt, time, 0);
      for (const r of this.rows) r.render(dt, time);
    }
  }

  /** On-screen cap height (CSS px) of the digits of each row, lane 1, projected with this camera. */
  caps(): Array<{ distance: number; capPx: number; capM: number }> {
    const h = window.innerHeight;
    return ROW_DISTANCES.map((d, k) => {
      const capM = capHeightFor(OPTIONS[k][1].length);
      const x = LANE_X[1];
      const z = -d + GATE_DIM.plateZ;
      const a = new THREE.Vector3(x, GATE_DIM.plateCentreY + capM / 2, z).project(this.camera);
      const b = new THREE.Vector3(x, GATE_DIM.plateCentreY - capM / 2, z).project(this.camera);
      return { distance: d, capPx: +(((a.y - b.y) / 2) * h).toFixed(1), capM };
    });
  }
}

async function main(): Promise<void> {
  const stage = new Stage(document.getElementById('stage') as HTMLDivElement);
  const host = stage.gfx;
  host.prepareLevel();
  configureMaterialSession(host.preset);
  const scene = new EntitiesScene(host);
  await scene.load();
  scene.resize(window.innerWidth, window.innerHeight);
  scene.update(0, 0);
  await host.warmUp(scene.scene, scene.camera, scene.overlay);
  stage.setController(scene);
  stage.start();
  await frames(40);
  const api = {
    ready: true,
    info: scene.info,
    caps: scene.caps(),
    stats: () => ({ factory: factoryStats(), patchFailures: [...patchFailures], perf: host.perf(), programs: (host.renderer.info.programs ?? []).length }),
  };
  (window as unknown as Record<string, unknown>).__entities = api;
  log('ready', api.info, { caps: api.caps, patchFailures: [...patchFailures] });
}

void main().catch((e) => {
  log('failed', String(e));
  console.error(e);
  (window as unknown as Record<string, unknown>).__entities = { ready: false, error: String(e) };
});
