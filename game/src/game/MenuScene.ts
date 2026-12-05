// The live menu stage (DESIGN §16.5, §17.5), one SceneController for every menu:
//   home    a full-bleed diorama of the next level's world: Atmosphere.load for its sky (IBL, fog,
//           LUT, bloom, flares, mist and shafts), the world's own ground and track materials and a
//           few of its species GLBs (public/worlds/<zone>/, through the shared gfx Loaders), the
//           runner standing on the track, framed inside the Home screen's free band (setBand),
//           50 mm-equivalent framing with a ±0.6 m lateral dolly over 12 s (none under Reduce
//           motion) and DOF on High/Ultra. Without a pack the sky still loads; without a sky the
//           night gradient shows (fallback).
//   crew    a dark studio: gradient cyclorama, three-point light, a procedural studio PMREM, a
//           shadow catcher, the runner at full detail (LOD0, Physical materials) on an 85 mm-
//           equivalent turntable.
//   result  the home set framed with the runner in the top half (results sheet below).
// idle is true when nothing but ambient motion is left, so the stage renders at 30 fps (§16.5).
// G3: menus render at min(2, the tier's pixel budget) on Low and Lite, at 2 elsewhere.
// G5: suspend() before a run releases the atmosphere, the diorama and the menu runner and companion
// (their programs and textures); the next setFraming() rebuilds them.
//
//   const menu = new MenuScene();  stage.setController(menu);
//   menu.setWorld('jungle', 'main');  menu.setFraming('home');  await menu.setRunner('navi');
//   menu.setCompanion('mithu');  menu.setPose('cheer');  menu.setBand(rect);  menu.suspend();
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SceneController } from './Stage';
import { fitFov } from './Stage';
import { createRunner, RUNNER_MODELS, type RunnerCharacter, type RunnerId } from './characters';
import { MenuCompanion } from './companions/behaviour';
import type { CompanionId } from './companions/Companion';
import { getRenderHost, type HostChange } from './gfx/RenderHost';
import type { TextureClass } from './gfx/Quality';
import type { SkySlot } from './materials/skyData';
import { settings } from './settings';
import { Atmosphere } from './world/Atmosphere';
import type { ZoneId } from './world/pack/types';

export type MenuPose = 'idle' | 'cheer' | 'tryAgain';
export type MenuFraming = 'home' | 'crew' | 'result';

/** Free vertical band of the screen for the runner, in CSS pixels from the top of the canvas. */
export interface MenuBand {
  top: number;
  bottom: number;
  /** Canvas height, CSS pixels. */
  height: number;
}

/**
 * Camera distance and aim height that put a vertical segment (feet..head on the y axis at the origin)
 * exactly between two NDC heights, for a camera tilted down by `pitch` that looks at the aim point.
 * A point at height y projects to NDC (y - a) cos p / ((D - (y - a) sin p) tan(fov / 2)).
 */
export function fitSegment(feet: number, head: number, ndcBottom: number, ndcTop: number, fovDeg: number, pitch: number): { distance: number; aim: number } {
  const t = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  const k = (n: number): number => n / (c + n * t * s);
  const distance = (head - feet) / (t * (k(ndcTop) - k(ndcBottom)));
  const aim = head - k(ndcTop) * t * distance;
  return { distance, aim };
}

/** G3: the menus' pixel ratio, min(2, the tier's pixel budget) on Low and Lite, 2 elsewhere. */
export function menuPixelRatio(tier: string | null, pixelBudgetMP: number | null, cssPixels: number): number {
  if (!tier || pixelBudgetMP === null || (tier !== 'low' && tier !== 'lite')) return 2;
  const budget = Math.sqrt((pixelBudgetMP * 1e6) / Math.max(1, cssPixels));
  return Math.max(1, Math.min(2, budget));
}

// ---- framing ------------------------------------------------------------------------------------
/** Downward tilt of the home and result cameras (the old island shot's tilt) and of the crew camera. */
const HOME_PITCH = Math.atan2(2.1 - 1.0, 6.6);
const CREW_PITCH = THREE.MathUtils.degToRad(4);
/** Clearance between the runner and the band's edges, CSS pixels. */
const BAND_CLEARANCE = 8;
/** World-space margins round the runner's normalised height (idle sway, hair). */
const FEET_MARGIN = 0.07;
const HEAD_MARGIN = 0.1;
/** A band shorter than this (CSS px) is ignored and the fixed framing is used. */
const MIN_BAND = 110;
/** Vertical FOV: 50 mm-equivalent on the home set, 85 mm-equivalent in the studio (portrait). */
const HOME_FOV = 40;
const CREW_FOV = 24;
const FIXED: Record<MenuFraming, { pos: [number, number, number]; look: [number, number, number] }> = {
  home: { pos: [0, 2.1, 6.6], look: [0, 1.0, 0] },
  crew: { pos: [0, 1.35, 6.4], look: [0, 0.9, 0] },
  // The runner in the top half: aim below the feet so the results sheet covers only the track.
  result: { pos: [0, 1.6, 6.0], look: [0, 0.15, 0] },
};
/** Home dolly: ±0.6 m sideways over 12 s (§16.5). */
const DOLLY = { amplitude: 0.6, period: 12 };

// Studio and runner lighting.
const MENU_FILL = 0.55; // character-only fill from the camera (face reads at about 1.0)
const MENU_RIM = 0.5; // fresnel rim on top of the real rim lights
const STUDIO_ENV_INTENSITY = 0.55;
/** Seconds of full-rate rendering after anything changes (then idle: 30 fps). */
const BUSY_SECONDS = 2.5;

// ---- the diorama recipes ------------------------------------------------------------------------
interface PropSpec {
  /** Under public/worlds/ (zone-relative paths are joined by the recipe). */
  url: string;
  /** Height the model is scaled to (m), before jitter. */
  height: number;
  /** x, z, yaw, scale jitter. */
  at: Array<[number, number, number, number]>;
  cls?: TextureClass;
}
interface Recipe {
  ground: { albedo: string; normal: string; tile: number } | null;
  groundColor: string;
  ballast: { albedo: string; normal: string; tile: number } | null;
  ballastColor: string;
  sleeperColor: string;
  props: PropSpec[];
}

const J = 'jungle/species/';
const RECIPES: Record<ZoneId, Recipe> = {
  jungle: {
    ground: { albedo: 'jungle/materials/leafy_grass/albedo_rough.ktx2', normal: 'jungle/materials/leafy_grass/normal_height.ktx2', tile: 2.2 },
    groundColor: '#3b5a22',
    ballast: { albedo: 'jungle/materials/gravel_stones/albedo_rough.ktx2', normal: 'jungle/materials/gravel_stones/normal_height.ktx2', tile: 1.6 },
    ballastColor: '#6b665c',
    sleeperColor: '#4a3322',
    props: [
      // The portrait home camera sees about ±3 m at 10 m and ±6 m at 30 m: the trees line the track there.
      { url: `${J}island_tree_02/island_tree_02_lod0.glb`, height: 8.5, cls: 'foliage', at: [[-3.9, -11, 0.4, 1], [4.2, -17, 2.1, 1.15], [-4.8, -25, 1.2, 1.2], [5.4, -33, 3.4, 1.05], [-4.6, -44, 0.2, 1.1], [6.5, -52, 1.7, 1.2]] },
      { url: `${J}pachira_aquatica_01/pachira_aquatica_01_lod0.glb`, height: 3.2, cls: 'foliage', at: [[3.3, -6, 0.8, 1], [-3.5, -16, 2.5, 1.1], [3.8, -27, 1.5, 1.2]] },
      { url: `${J}fern_02/fern_02_lod0.glb`, height: 0.9, cls: 'foliage', at: [[-2.4, 1.6, 0.3, 1.2], [2.6, 1.2, 1.9, 1.1], [-3.1, -3, 2.2, 1], [3.3, -7, 0.6, 1.3], [-2.9, -12, 1.4, 1], [3.0, -21, 2.8, 1.2]] },
      { url: `${J}calathea_orbifolia_01/calathea_orbifolia_01_lod0.glb`, height: 0.7, cls: 'foliage', at: [[2.1, 2.6, 0.5, 1], [-3.6, -6, 1.7, 1.1], [3.8, -11, 2.6, 1]] },
      { url: `${J}anthurium_botany_01/anthurium_botany_01_lod0.glb`, height: 0.6, cls: 'foliage', at: [[-2.0, 3.0, 1.1, 1], [4.4, -16, 0.2, 1.1]] },
      { url: `${J}rock_moss_set_01/rock_moss_set_01_lod0.glb`, height: 0.7, cls: 'prop', at: [[-3.8, -1, 0.9, 1], [3.2, -21, 2.0, 1.4]] },
    ],
  },
  beach: {
    ground: { albedo: 'beach/materials/coast_sand_01/albedo_rough.ktx2', normal: 'beach/materials/coast_sand_01/normal_height.ktx2', tile: 3 },
    groundColor: '#c9b48a',
    ballast: null,
    ballastColor: '#8f8574',
    sleeperColor: '#6a4a30',
    props: [
      { url: 'beach/species/namaqualand_boulder_04/namaqualand_boulder_04_lod0.glb', height: 1.6, cls: 'prop', at: [[-5, -8, 0.4, 1], [6.5, -18, 2.0, 1.3]] },
      { url: 'beach/species/namaqualand_boulder_05/namaqualand_boulder_05_lod0.glb', height: 1.0, cls: 'prop', at: [[4, -4, 1.0, 1], [-6.5, -22, 2.5, 1.2]] },
      { url: 'beach/species/grass_bermuda_01/grass_bermuda_01_lod0.glb', height: 0.35, cls: 'foliage', at: [[-2.4, 1.5, 0, 1.4], [2.6, 0.8, 1, 1.2], [-3, -5, 2, 1.3], [3.2, -10, 0.5, 1.4]] },
      { url: 'beach/species/lifebuoy/lifebuoy_lod0.glb', height: 0.7, cls: 'prop', at: [[2.4, 2.4, 0.6, 1]] },
      { url: 'beach/species/lambis_shell/lambis_shell_lod0.glb', height: 0.18, cls: 'prop', at: [[-1.9, 2.8, 0.9, 1.4]] },
    ],
  },
  city: {
    ground: { albedo: 'city/materials/concrete_pavers/albedo_rough.ktx2', normal: 'city/materials/concrete_pavers/normal_height.ktx2', tile: 2.5 },
    groundColor: '#8d8a84',
    ballast: null,
    ballastColor: '#56534f',
    sleeperColor: '#3d3b39',
    props: [
      { url: 'city/species/street_lamp_01/street_lamp_01_lod0.glb', height: 5.5, cls: 'prop', at: [[-4.2, -6, Math.PI / 2, 1], [4.2, -16, -Math.PI / 2, 1], [-4.2, -26, Math.PI / 2, 1], [4.2, -36, -Math.PI / 2, 1]] },
      { url: 'city/species/planter_box_02/planter_box_02_lod0.glb', height: 0.8, cls: 'prop', at: [[2.8, 1.6, 0, 1], [-3.2, -10, 0.4, 1]] },
      { url: 'city/species/flower_gazania/flower_gazania_lod0.glb', height: 0.3, cls: 'foliage', at: [[-2.3, 2.2, 0, 1.5], [2.4, 2.8, 1, 1.4]] },
      { url: 'city/species/painted_wooden_bench/painted_wooden_bench_lod0.glb', height: 0.9, cls: 'prop', at: [[-3.6, -2, Math.PI / 2, 1]] },
      { url: 'city/species/utility_box_01/utility_box_01_lod0.glb', height: 1.3, cls: 'prop', at: [[4.4, -8, -Math.PI / 2, 1]] },
    ],
  },
  'tea-hills': {
    ground: { albedo: 'tea-hills/materials/rocky_trail/albedo_rough.ktx2', normal: 'tea-hills/materials/rocky_trail/normal_height.ktx2', tile: 2.5 },
    groundColor: '#5a6b3a',
    ballast: { albedo: 'jungle/materials/gravel_stones/albedo_rough.ktx2', normal: 'jungle/materials/gravel_stones/normal_height.ktx2', tile: 1.6 },
    ballastColor: '#6b665c',
    sleeperColor: '#4a3322',
    props: [
      { url: `${J}island_tree_02/island_tree_02_lod0.glb`, height: 9, cls: 'foliage', at: [[-7.5, -16, 0.4, 1], [8.5, -30, 2.1, 1.15]] },
      { url: `${J}fern_02/fern_02_lod0.glb`, height: 0.8, cls: 'foliage', at: [[-2.4, 1.6, 0.3, 1.2], [2.6, 1.2, 1.9, 1.1], [-3.1, -4, 2.2, 1], [3.3, -8, 0.6, 1.3]] },
      { url: 'tea-hills/species/wicker_basket_01/wicker_basket_01_lod0.glb', height: 0.5, cls: 'prop', at: [[2.3, 2.6, 0.7, 1]] },
    ],
  },
  space: {
    ground: { albedo: 'space/materials/moon_01/albedo_rough.ktx2', normal: 'space/materials/moon_01/normal_height.ktx2', tile: 4 },
    groundColor: '#5a5560',
    ballast: null,
    ballastColor: '#3c3a44',
    sleeperColor: '#2a2833',
    props: [
      { url: 'space/species/moon_rock_02/moon_rock_02_lod0.glb', height: 1.4, cls: 'prop', at: [[-4.5, -6, 0.4, 1], [6, -20, 1.4, 1.5]] },
      { url: 'space/species/moon_rock_04/moon_rock_04_lod0.glb', height: 0.8, cls: 'prop', at: [[3.4, -3, 1.0, 1], [-6, -16, 2.2, 1.3]] },
      { url: 'space/species/moon_rock_06/moon_rock_06_lod0.glb', height: 0.5, cls: 'prop', at: [[-2.4, 2, 0.5, 1], [2.6, 1.4, 2.5, 1.2]] },
      { url: 'space/species/moon_rock_07/moon_rock_07_lod0.glb', height: 2.4, cls: 'prop', at: [[-9, -30, 0.9, 1.4], [10, -40, 2.9, 1.2]] },
    ],
  },
};

// ---- procedural textures ----------------------------------------------------------------------------
function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  paint(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The studio cyclorama and the no-sky fallback: deep night with a teal glow behind the subject. */
function studioBackground(): THREE.Texture | null {
  return canvasTexture(8, 256, (g) => {
    const v = g.createLinearGradient(0, 0, 0, 256);
    v.addColorStop(0, '#060d18');
    v.addColorStop(0.45, '#12304a');
    v.addColorStop(0.62, '#1a4560');
    v.addColorStop(0.75, '#0f2438');
    v.addColorStop(1, '#070f1c');
    g.fillStyle = v;
    g.fillRect(0, 0, 8, 256);
  });
}

/** Soft pool of light on the studio floor. */
function floorGlow(): THREE.Texture | null {
  return canvasTexture(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(120,200,230,0.55)');
    r.addColorStop(0.5, 'rgba(60,130,170,0.22)');
    r.addColorStop(1, 'rgba(10,22,38,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
  });
}

/** A procedural studio environment: a dark room with a warm key softbox, a cool rim strip and a top panel. */
function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const room = new THREE.Scene();
  const walls = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 20), new THREE.MeshBasicMaterial({ color: '#0b1522', side: THREE.BackSide }));
  room.add(walls);
  const panel = (w: number, h: number, color: string, intensity: number, pos: [number, number, number]): void => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 1, 0);
    room.add(m);
  };
  panel(5, 4, '#fff1d6', 6, [-6, 4, 6]); // key
  panel(1.5, 8, '#cfe6ff', 5, [-5, 3, -7]); // rim strip
  panel(1.5, 6, '#ffd9b0', 3, [6, 2.5, -6]); // kicker
  panel(8, 8, '#9ec8e8', 1.2, [0, 5.9, 0]); // top
  panel(12, 3, '#1d4a66', 1.0, [0, 1, 9.8]); // front bounce
  const gen = new THREE.PMREMGenerator(renderer);
  const rt = gen.fromScene(room, 0.03);
  gen.dispose();
  room.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  rt.texture.name = 'Menu studio PMREM';
  return rt;
}

function disposeObject(root: THREE.Object3D): void {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!seen.has(mesh.geometry)) {
      seen.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      for (const v of Object.values(m as unknown as Record<string, unknown>)) {
        const t = v as THREE.Texture;
        if (t && t.isTexture && !seen.has(t)) {
          seen.add(t);
          t.dispose();
        }
      }
      m.dispose();
    }
  });
}

// ---- the scene ------------------------------------------------------------------------------------------
export class MenuScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(HOME_FOV, 1, 0.1, 600);
  /** Before the sky's IBL is in: the shared fallback environment, kept low (studio lights carry the runner). */
  readonly environmentIntensity = 0.2;

  private runner: RunnerCharacter | null = null;
  private runnerId: RunnerId | null = null;
  private loading: Promise<void> | null = null;
  private companionId: CompanionId | null = null;
  private framing: MenuFraming = 'home';
  private pose: MenuPose = 'idle';
  private bands: Partial<Record<MenuFraming, MenuBand>> = {};
  private aspect = 1;
  private time = 0;
  private turn = 0;
  private busyUntil = BUSY_SECONDS;
  private suspended = false;
  private disposed = false;

  private zone: ZoneId = 'jungle';
  private slot: SkySlot = 'main';
  private atmosphere: Atmosphere | null = null;
  private atmosphereKey = '';
  private dioramaKey = '';
  private dioramaToken = 0;
  private readonly diorama = new THREE.Group();
  private readonly studio = new THREE.Group();
  /** The runner's stand (the companion's perch goes on it). */
  private readonly stand = new THREE.Group();
  private readonly companion: MenuCompanion;
  private readonly camPos = new THREE.Vector3(...FIXED.home.pos);
  private readonly camLook = new THREE.Vector3(...FIXED.home.look);
  private readonly target = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly runnerPos = new THREE.Vector3();
  private readonly hemi = new THREE.HemisphereLight('#dbe8ff', '#3a3226', 0.35);
  private readonly key = new THREE.DirectionalLight('#fff1d6', 2.2);
  private readonly rim = new THREE.DirectionalLight('#d6ebff', 2.2);
  private readonly kicker = new THREE.DirectionalLight('#ffd9b0', 1.5);
  private studioEnv: THREE.WebGLRenderTarget | null = null;
  private readonly studioBg: THREE.Texture | null;
  private readonly studioDisposables: Array<{ dispose(): void }> = [];
  private readonly offHost: (() => void) | null;
  private dofOn = false;

  constructor() {
    this.scene.name = 'MenuScene';
    this.companion = new MenuCompanion(this.scene, this.stand, MENU_FILL, MENU_RIM);
    this.studioBg = studioBackground();
    this.scene.background = this.studioBg;

    // Lights: the key casts the runner's (and companion's) shadow onto the track or the catcher.
    this.key.position.set(-3.5, 5, 6);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    Object.assign(this.key.shadow.camera, { left: -2.2, right: 2.2, top: 2.8, bottom: -1.2, near: 0.5, far: 30 });
    this.key.shadow.camera.updateProjectionMatrix();
    this.key.shadow.bias = -0.0008;
    this.key.shadow.normalBias = 0.02;
    this.rim.position.set(-3, 4, -5);
    this.kicker.position.set(3.5, 2.5, -4.5);
    this.scene.add(this.hemi, this.key, this.key.target, this.rim, this.kicker, this.stand, this.diorama, this.studio);

    // Studio set: a shadow catcher and a soft floor glow (the cyclorama is the background gradient).
    const catcherGeo = new THREE.CircleGeometry(7, 48).rotateX(-Math.PI / 2);
    const catcherMat = new THREE.ShadowMaterial({ opacity: 0.45, color: '#02060c' });
    const catcher = new THREE.Mesh(catcherGeo, catcherMat);
    catcher.receiveShadow = true;
    catcher.position.y = 0.001;
    const glowTex = floorGlow();
    const glowMat = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, toneMapped: false });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2), glowMat);
    glow.renderOrder = -1;
    this.studio.add(glow, catcher);
    this.studioDisposables.push(catcherGeo, catcherMat, glow.geometry, glowMat);
    if (glowTex) this.studioDisposables.push(glowTex);
    if (this.studioBg) this.studioDisposables.push(this.studioBg);

    const host = getRenderHost();
    this.offHost = host ? host.onChange((c) => this.onHostChange(c)) : null;
  }

  // ---- SceneController ---------------------------------------------------------------------------
  /** G3: fixed menu pixel ratio (no DRS): 2, or the tier's pixel budget on Low and Lite. */
  get preferredQuality(): { pixelRatio: number; shadows: boolean } {
    const host = getRenderHost();
    const css = typeof window !== 'undefined' ? window.innerWidth * window.innerHeight : 390 * 844;
    return { pixelRatio: menuPixelRatio(host?.tier ?? null, host?.preset.pixelBudgetMP ?? null, css), shadows: true };
  }

  /** Nothing but ambient motion (idle loop, dolly, turntable): the stage renders at 30 fps. */
  get idle(): boolean {
    return this.time > this.busyUntil && !this.loading;
  }

  private busy(seconds = BUSY_SECONDS): void {
    this.busyUntil = Math.max(this.busyUntil, this.time + seconds);
  }

  // ---- public API (ShowcaseScene's, plus setWorld and suspend) ---------------------------------------
  /** Show a runner; loads its model the first time. */
  setRunner(id: RunnerId): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (id === this.runnerId && (this.loading || this.runner)) return this.loading ?? Promise.resolve();
    this.runnerId = id;
    this.busy();
    if (this.suspended) return Promise.resolve();
    const loading = createRunner(id).then((runner) => {
      if (this.runnerId !== id || this.suspended || this.disposed) {
        runner.dispose();
        return;
      }
      this.runner?.dispose();
      this.runner = runner;
      runner.root.rotation.y = 0.35;
      runner.fist = 0;
      runner.contactShadow.ground = null;
      runner.shading.setFill(MENU_FILL);
      runner.shading.setRim(MENU_RIM);
      runner.root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && obj !== runner.contactShadow.mesh) {
          mesh.receiveShadow = true;
          mesh.castShadow = true;
        }
      });
      this.scene.add(runner.root);
      this.applyPose();
      this.turn = 0;
      this.busy();
    });
    this.loading = loading;
    void loading.finally(() => {
      if (this.loading === loading) this.loading = null;
    });
    return loading;
  }

  /** Show the chosen companion beside the runner (loads its model the first time), or none. */
  setCompanion(id: CompanionId | null): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.companionId = id;
    this.busy();
    if (this.suspended) return Promise.resolve();
    return this.companion.set(id);
  }

  /** The companion says hello (Celebrate), e.g. when it is chosen on the crew screen. */
  greetCompanion(): void {
    this.busy(3);
    this.companion.greet();
  }

  setPose(pose: MenuPose): void {
    this.pose = pose;
    this.busy();
    this.applyPose();
  }

  /** Which set and camera: home diorama, crew studio, or the result framing. Resumes after suspend(). */
  setFraming(framing: MenuFraming): void {
    this.framing = framing;
    this.busy();
    if (this.suspended) this.resume();
    // Paint the new screen before environment generation or shader work starts. The second frame
    // also lets StrictMode clean up a speculative mount before it starts any network requests.
    requestAnimationFrame(() => requestAnimationFrame(() => this.applyMode()));
  }

  /** The world the home diorama shows (the next level's zone and its sky slot). */
  setWorld(zone: ZoneId, slot: SkySlot = 'main'): void {
    if (zone === this.zone && slot === this.slot) return;
    this.zone = zone;
    this.slot = slot;
    this.busy();
    if (!this.suspended) requestAnimationFrame(() => requestAnimationFrame(() => this.applyMode()));
  }

  /**
   * The free vertical band for the runner (CSS px from the top of the canvas) on the home screen
   * (from the bottom of the world chips to the top of the Play button) or the crew screen (between
   * the title and the cards), or null. The camera fits the runner's head-to-feet height inside it
   * with BAND_CLEARANCE px to spare, so no text or button covers the hero at any phone size.
   */
  setBand(band: MenuBand | null, framing: MenuFraming = 'home'): void {
    const ok = band && band.height > 0 && band.bottom - band.top >= MIN_BAND;
    if (ok) this.bands[framing] = { ...band };
    else delete this.bands[framing];
    this.busy(1);
  }

  /** For the automated home-screen check: the runner's projected head top, face and feet (CSS px). */
  debugFraming(width: number, height: number): { headTop: number; face: number; feet: number; band: MenuBand | null; zone: ZoneId; framing: MenuFraming; idle: boolean } | null {
    const runner = this.runner;
    if (!runner || height <= 0 || width <= 0) return null;
    const h = RUNNER_MODELS[this.runnerId ?? 'navi'].height * runner.root.scale.y;
    const p = runner.root.position;
    const px = (y: number): number => ((1 - new THREE.Vector3(p.x, y, p.z).project(this.camera).y) / 2) * height;
    return { headTop: px(p.y + h), face: px(p.y + 0.79 * h), feet: px(p.y), band: this.bands[this.framing] ?? null, zone: this.zone, framing: this.framing, idle: this.idle };
  }

  /**
   * Before a run (G5): releases the atmosphere (restoring the neutral LUT, bloom and exposure before
   * the level's own loads), the diorama, and the menu runner and companion, so none of their programs
   * or textures stay alive next to the level's. The next setFraming() rebuilds everything.
   */
  suspend(): void {
    if (this.suspended) return;
    this.suspended = true;
    this.setDof(false);
    this.disposeAtmosphere();
    this.clearDiorama();
    this.runner?.dispose();
    this.runner = null;
    this.loading = null;
    this.companion.dispose();
    for (const d of this.studioDisposables) if ((d as THREE.Material).isMaterial) d.dispose();
    this.studioEnv?.dispose();
    this.studioEnv = null;
  }

  private resume(): void {
    this.suspended = false;
    const runner = this.runnerId;
    this.runnerId = null;
    if (runner) void this.setRunner(runner).catch(() => undefined);
    void this.companion.set(this.companionId);
  }

  // ---- sets ------------------------------------------------------------------------------------------
  private applyPose(): void {
    if (!this.runner) return;
    if (this.pose === 'idle') {
      this.runner.setLoop('idle', 0.3);
      this.runner.play('idle', 0.3);
      this.runner.smile = 0.85;
    } else {
      this.runner.play(this.pose === 'cheer' ? 'cheer' : 'tryAgain', 0.25);
      this.runner.smile = this.pose === 'cheer' ? 1 : 0.6;
    }
  }

  private applyMode(): void {
    if (this.suspended || this.disposed) return;
    const studio = this.framing === 'crew';
    this.studio.visible = studio;
    this.diorama.visible = !studio;
    if (studio) {
      this.disposeAtmosphere();
      this.scene.fog = null;
      this.scene.background = this.studioBg;
      this.scene.environment = this.ensureStudioEnv();
      this.scene.environmentIntensity = STUDIO_ENV_INTENSITY;
      this.hemi.intensity = 0.25;
      this.key.position.set(-3.5, 5, 6);
      this.key.intensity = 2.4;
      this.rim.intensity = 2.4;
      this.kicker.intensity = 1.6;
      const host = getRenderHost();
      if (host) host.renderer.toneMappingExposure = 1;
    } else {
      this.ensureAtmosphere();
      this.ensureDiorama();
      this.rim.intensity = 0.9;
      this.kicker.intensity = 0.4;
    }
  }

  private ensureStudioEnv(): THREE.Texture | null {
    if (this.studioEnv) return this.studioEnv.texture;
    const host = getRenderHost();
    if (!host || host.isContextLost) return null;
    try {
      this.studioEnv = studioEnvironment(host.renderer);
    } catch (e) {
      console.warn('[menu] studio environment failed', e);
      return null;
    }
    return this.studioEnv.texture;
  }

  private ensureAtmosphere(): void {
    const key = `${this.zone}/${this.slot}`;
    if (this.atmosphere && this.atmosphereKey === key) return;
    this.disposeAtmosphere();
    const host = getRenderHost();
    if (!host) {
      this.scene.background = this.studioBg;
      return;
    }
    // A null background lets the Atmosphere set its clear colour; its sky dome draws over it.
    this.scene.background = null;
    this.scene.environment = host.environment;
    this.scene.environmentIntensity = this.environmentIntensity;
    const atm = Atmosphere.create(this.zone, this.slot, this.scene, this.camera, {});
    this.atmosphere = atm;
    this.atmosphereKey = key;
    void atm.ready.then(() => {
      if (this.atmosphere !== atm) return;
      this.busy();
      if (!atm.data) {
        // No sky for this world: the night gradient (fallback).
        this.scene.background = this.studioBg;
        return;
      }
      // The runner's key light follows the sky's sun (a little lower, so the face reads), and the
      // standard-material props get the sky's horizon haze.
      const d = atm.sun.dir;
      this.key.position.set(d.x * 8 || -3.5, Math.max(2.5, d.y * 8), Math.abs(d.z * 8) + 3);
      this.key.color.copy(atm.sun.color).lerp(new THREE.Color('#fff1d6'), 0.5);
      this.key.intensity = THREE.MathUtils.clamp(atm.sun.intensity * 0.8, 1.2, 3.2);
      const h = atm.data.fog.horizonColor;
      const haze = new THREE.Color().setRGB(h[0], h[1], h[2]);
      this.hemi.color.copy(haze);
      this.hemi.groundColor.set('#4a5a2a');
      this.hemi.intensity = 0.75;
      this.scene.fog = new THREE.Fog(haze, 30, 230);
    });
  }

  private disposeAtmosphere(): void {
    if (!this.atmosphere) return;
    this.atmosphere.dispose();
    this.atmosphere = null;
    this.atmosphereKey = '';
    this.scene.fog = null;
  }

  private clearDiorama(): void {
    this.dioramaToken++;
    this.dioramaKey = '';
    for (const child of [...this.diorama.children]) {
      child.removeFromParent();
      disposeObject(child);
    }
  }

  /** Ground, track and the world's species (async; the sky shows at once). */
  private ensureDiorama(): void {
    if (this.disposed) return;
    if (this.dioramaKey === this.zone) return;
    this.clearDiorama();
    this.dioramaKey = this.zone;
    const token = this.dioramaToken;
    const recipe = RECIPES[this.zone];
    const host = getRenderHost();
    const base = './worlds/';
    const anisotropy = host ? Math.min(8, host.renderer.capabilities.getMaxAnisotropy()) : 1;

    const tiled = async (m: THREE.MeshStandardMaterial, spec: { albedo: string; normal: string; tile: number } | null, repeat: THREE.Vector2): Promise<void> => {
      if (!spec || !host) return;
      const [albedo, normal] = await Promise.all([
        host.loaders.loadKTX2(base + spec.albedo, 'terrain').catch(() => null),
        host.loaders.loadKTX2(base + spec.normal, 'terrain').catch(() => null),
      ]);
      if (token !== this.dioramaToken) {
        albedo?.dispose();
        normal?.dispose();
        return;
      }
      for (const t of [albedo, normal]) {
        if (!t) continue;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.copy(repeat);
        t.anisotropy = anisotropy;
        t.needsUpdate = true;
      }
      if (albedo) {
        m.map = albedo;
        // Scanned ground albedos are dark (~0.15); lift them so the diorama reads sunny, not dusky.
        m.color.setRGB(1.5, 1.5, 1.4);
      }
      if (normal) m.normalMap = normal;
      m.needsUpdate = true;
      this.busy(1);
    };

    // Ground: 240 m square, the runner at the centre-front.
    const groundMat = new THREE.MeshStandardMaterial({ color: recipe.groundColor, roughness: 0.95 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240).rotateX(-Math.PI / 2), groundMat);
    ground.position.set(0, -0.02, -90);
    ground.receiveShadow = true;
    void tiled(groundMat, recipe.ground, new THREE.Vector2(240 / (recipe.ground?.tile ?? 2), 240 / (recipe.ground?.tile ?? 2)));
    // Track: a ballast bed, sleepers every 0.6 m (one instanced draw) and two rails, into the distance.
    const length = 120;
    const ballastMat = new THREE.MeshStandardMaterial({ color: recipe.ballastColor, roughness: 0.9 });
    const ballastGeo = new THREE.BoxGeometry(2.6, 0.12, length);
    const ballast = new THREE.Mesh(ballastGeo, ballastMat);
    ballast.position.set(0, -0.04, 8 - length / 2);
    ballast.receiveShadow = true;
    void tiled(ballastMat, recipe.ballast, new THREE.Vector2(2.6 / (recipe.ballast?.tile ?? 1.6), length / (recipe.ballast?.tile ?? 1.6)));
    const sleeperMat = new THREE.MeshStandardMaterial({ color: recipe.sleeperColor, roughness: 0.85 });
    const count = Math.floor(length / 0.6);
    const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(1.9, 0.1, 0.24), sleeperMat, count);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < count; i++) sleepers.setMatrixAt(i, m4.makeTranslation(0, 0.05, 8 - i * 0.6));
    sleepers.receiveShadow = true;
    const railMat = new THREE.MeshStandardMaterial({ color: '#b9bec7', metalness: 0.9, roughness: 0.32 });
    const railGeo = new THREE.BoxGeometry(0.07, 0.09, length);
    const rails = [-0.72, 0.72].map((x) => {
      const r = new THREE.Mesh(railGeo, railMat);
      r.position.set(x, 0.145, 8 - length / 2);
      r.receiveShadow = true;
      return r;
    });
    const track = new THREE.Group();
    track.name = 'Menu track';
    track.add(ground, ballast, sleepers, ...rails);
    this.diorama.add(track);

    // Species: each GLB once, cloned per spot (shared geometry and materials); Low and Lite keep half.
    if (!host) return;
    const low = host.tier === 'low' || host.tier === 'lite';
    void (async () => { for (const spec of recipe.props) {
      await new Promise<void>((resolve) => setTimeout(resolve, 32));
      if (token !== this.dioramaToken || this.disposed) return;
      const spots = low ? spec.at.filter((_, i) => i % 2 === 0) : spec.at;
      if (!spots.length) continue;
      await host.loaders
        .loadGLTF(base + (spec.height > 1.5 ? spec.url.replace('_lod0.glb', '_lod1.glb') : spec.url), spec.cls ?? 'prop')
        .then((gltf: GLTF) => {
          if (token !== this.dioramaToken) {
            disposeObject(gltf.scene);
            return;
          }
          const src = gltf.scene;
          src.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(src);
          const h = Math.max(0.01, box.max.y - box.min.y);
          const holder = new THREE.Group();
          holder.name = `Menu props ${spec.url}`;
          src.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const m of mats as THREE.MeshStandardMaterial[]) {
              if (m.alphaTest > 0) m.alphaToCoverage = true; // MSAA tiers: soft, stable leaf edges
              if (m.map) m.map.anisotropy = anisotropy;
            }
          });
          spots.forEach(([x, z, yaw, jitter], i) => {
            const inst = i === 0 ? src : src.clone(true);
            const s = (spec.height * jitter) / h;
            inst.scale.setScalar(s);
            inst.position.set(x, -box.min.y * s - 0.02, z);
            inst.rotation.y = yaw;
            holder.add(inst);
          });
          this.diorama.add(holder);
          this.busy(1);
        })
        .catch((e) => console.warn('[menu] prop failed', spec.url, e));
    } })();
  }

  private setDof(on: boolean, focus = 6): void {
    const host = getRenderHost();
    if (!host) return;
    if (!on && !this.dofOn) return;
    this.dofOn = on;
    // f/5.6: the world stays readable behind the runner (a soft fall-off, not a green smear).
    host.pipeline.setDof(on, focus, on ? 5.6 : undefined);
  }

  private onHostChange(c: HostChange): void {
    if (c.kind !== 'recreate' || this.disposed) return;
    // A new context: the studio PMREM target is gone.
    this.studioEnv?.dispose();
    this.studioEnv = null;
    if (this.framing === 'crew' && !this.suspended) this.scene.environment = this.ensureStudioEnv();
  }

  // ---- framing ---------------------------------------------------------------------------------------
  /** Camera position and aim that fit the runner in the screen band (null without a usable band). */
  private bandFit(shift: number, pitch: number): { pos: THREE.Vector3; look: THREE.Vector3; distance: number } | null {
    const b = this.bands[this.framing];
    if (!b) return null;
    const ndc = (px: number): number => 1 - (2 * px) / b.height;
    const height = RUNNER_MODELS[this.runnerId ?? 'navi'].height;
    const { distance, aim } = fitSegment(-FEET_MARGIN, height + HEAD_MARGIN, ndc(b.bottom - BAND_CLEARANCE), ndc(b.top + BAND_CLEARANCE), this.camera.fov, pitch);
    if (!(distance > 1) || !Number.isFinite(aim)) return null;
    return {
      pos: new THREE.Vector3(shift, aim + distance * Math.sin(pitch), distance * Math.cos(pitch)),
      look: new THREE.Vector3(shift, aim, 0),
      distance,
    };
  }

  resize(width: number, height: number): void {
    this.aspect = width / height;
    this.camera.aspect = this.aspect;
    this.updateFov();
    this.busy(1);
  }

  private updateFov(): void {
    const crew = this.framing === 'crew';
    const fov = crew ? fitFov(this.aspect, CREW_FOV, 14, 36) : fitFov(this.aspect, HOME_FOV, 22, 56);
    if (Math.abs(this.camera.fov - fov) > 1e-3) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  update(dt: number, time: number): void {
    this.time += dt;
    if (this.suspended) return;
    this.updateFov();
    const f = FIXED[this.framing];
    const crew = this.framing === 'crew';
    const reduce = settings.get().reduceMotion;
    const back = this.aspect > 1 ? 1.15 : 1;
    const shift = this.companion.frameShift;
    const fit = this.framing !== 'result' ? this.bandFit(shift, crew ? CREW_PITCH : HOME_PITCH) : null;
    if (fit) {
      this.target.copy(fit.pos);
      this.look.copy(fit.look);
    } else {
      this.target.set(f.pos[0] + shift, f.pos[1], f.pos[2] * back);
      this.look.set(f.look[0] + shift, f.look[1], f.look[2]);
    }
    // Home: a slow lateral dolly (±0.6 m over 12 s); the aim moves a third as much (parallax).
    if (!crew && !reduce) {
      const d = DOLLY.amplitude * Math.sin((time * 2 * Math.PI) / DOLLY.period);
      this.target.x += d;
      this.look.x += d * 0.33;
    }
    const a = 1 - Math.exp(-5 * dt);
    this.camPos.lerp(this.target, a);
    this.camLook.lerp(this.look, a);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    const host = getRenderHost();
    const dof = !!host?.preset.cinematic.dof && !reduce;
    this.setDof(dof, this.camPos.distanceTo(this.runnerPos.set(0, 0.9, 0)));

    if (this.runner) {
      this.turn = Math.min(1, this.turn + dt * 2);
      this.runner.root.position.y = 0;
      this.runner.root.scale.setScalar(0.85 + 0.15 * (1 - Math.pow(1 - this.turn, 3)));
      // Crew: a gentle turntable (±0.6 rad over 9 s) so the outfit reads from both sides.
      const yaw = crew && !reduce ? 0.35 + 0.6 * Math.sin((time * 2 * Math.PI) / 9) : 0.35;
      this.runner.root.rotation.y = yaw;
      this.runner.update(dt);
    }
    this.companion.update(dt, 0);
    if (this.atmosphere && !crew) this.atmosphere.update(dt, this.camera, this.runnerPos.set(0, 0, 0));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.setDof(false);
    this.offHost?.();
    this.disposeAtmosphere();
    this.clearDiorama();
    this.runner?.dispose();
    this.runner = null;
    this.companion.dispose();
    this.studioEnv?.dispose();
    this.studioEnv = null;
    for (const d of this.studioDisposables) d.dispose();
  }
}
