// dev/lookdev.html: look development of the WP05 material system (DESIGN §21 P1 lookdev). Dev only.
//   ?world=jungle|beach|city|tea-hills|space  &sky=main|finale  &tier=low|lite|medium|high|ultra
//   ?view=wide|gameplay|sun|greycard          wide: the family row, runner and sky (default)
//   ?set=world|all                            the families a world uses (default) or every family
//   ?clean=1 (no panel, log or HUD: screenshots)  ?curve=1 (curve on)  ?dusk=1 (City windows lit)
// The scene: the world's sky slot through world/Atmosphere (sky dome, PMREM, fog, LUT, exposure,
// bloom, sun + shadow rig, mist, shafts, motes, flares), a TerrainMaterial ground with the world's
// layers, test rocks and spheres in every family, the runner with CharacterPatch, the PerfHud.
// window.__lookdev = { ready, info, programs(), ladderWalk(), stats() } for scripts/lookdev-shots.mjs.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Stage, fitFov, type SceneController } from '../../game/Stage';
import type { RenderHost } from '../../game/gfx/RenderHost';
import { SharedUniforms } from '../../game/gfx/SharedUniforms';
import { ladderStages } from '../../game/gfx/Dynres';
import { createRunner, type RunnerCharacter } from '../../game/characters';
import { CURVE_K } from '../../game/world/Curve';
import { Atmosphere, WORLD_ATMOSPHERE } from '../../game/world/Atmosphere';
import { PALETTES } from './palette';
import { ZONE_IDS, type ZoneId } from '../../game/world/pack/types';
import {
  FAMILY,
  applyCharacterPatch,
  backdropCylinderGeometry,
  configureMaterialSession,
  createMaterial,
  factoryInfo,
  factoryStats,
  findMaterial,
  foliageInstanceAttribute,
  grassPatchGeometry,
  impostorQuadGeometry,
  loadMaterialSet,
  materialCatalog,
  MaterialUniforms,
  patchFailures,
  pickMaterial,
  setImpostorRows,
  setTerrainLayer,
  setWorldMaps,
  spriteGeometry,
  WORLD_SKIES,
  type CatalogEntry,
  type MaterialSet,
  type SkySlot,
} from '../../game/materials';

const params = new URLSearchParams(location.search);
const world: ZoneId = (ZONE_IDS as readonly string[]).includes(params.get('world') ?? '') ? (params.get('world') as ZoneId) : 'jungle';
const skyParam = params.get('sky') === 'finale' ? 'finale' : 'main';
const sky: SkySlot = WORLD_SKIES[world].includes(skyParam) ? skyParam : 'main';
const view = params.get('view') ?? 'wide';
const set = params.get('set') === 'all' ? 'all' : 'world';
const clean = params.get('clean') === '1';
if (clean) document.body.classList.add('clean');

const logEl = document.getElementById('log') as HTMLPreElement;
const panel = document.getElementById('panel') as HTMLDivElement;
function log(...parts: unknown[]): void {
  const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  console.info('[lookdev]', line);
  logEl.textContent = `${line}\n${logEl.textContent ?? ''}`.slice(0, 5000);
}

function frames(n: number): Promise<void> {
  return new Promise((resolve) => {
    let left = n;
    const step = (): void => (--left <= 0 ? resolve() : void requestAnimationFrame(step));
    requestAnimationFrame(step);
  });
}

const themeOf = (id: ZoneId) => PALETTES[id];

/** Families each world actually uses at once (the per-world program budget). */
function worldFamilies(id: ZoneId): Set<string> {
  const base = [FAMILY.Sky, FAMILY.World, FAMILY.Terrain, FAMILY.Decal, FAMILY.Backdrop, FAMILY.Mist];
  const veg = [FAMILY.Foliage, FAMILY.Impostor, FAMILY.Grass, FAMILY.Depth];
  if (id === 'city') return new Set([...base, ...veg, FAMILY.EmissiveWindow, FAMILY.Glass]);
  if (id === 'space') return new Set([...base, FAMILY.LaneStrip, FAMILY.Glass]);
  return new Set([...base, ...veg]);
}

function ridgeStrip(): THREE.DataTexture {
  // A procedural L4 test strip (WP07 renders the real ones): a hazy ridge line with alpha.
  const w = 512;
  const h = 64;
  const d = new Uint8Array(w * h * 4);
  for (let x = 0; x < w; x++) {
    const a = (x / w) * Math.PI * 2;
    const ridge = 0.45 + 0.18 * Math.sin(a * 3) + 0.08 * Math.sin(a * 11 + 1) + 0.04 * Math.sin(a * 29 + 2);
    for (let y = 0; y < h; y++) {
      const v = y / (h - 1); // 0 top
      const inside = v > 1 - ridge ? 1 : 0;
      const i = (y * w + x) * 4;
      d[i] = 70;
      d[i + 1] = 86;
      d[i + 2] = 92;
      d[i + 3] = inside * 255;
    }
  }
  const t = new THREE.DataTexture(d, w, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

function radialTexture(inner: number, alphaMax: number): THREE.DataTexture {
  const s = 64;
  const d = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const r = Math.hypot(x / (s - 1) - 0.5, y / (s - 1) - 0.5) * 2;
      const a = Math.max(0, Math.min(1, (1 - r) / (1 - inner))) * alphaMax;
      const i = (y * s + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = 24;
      d[i + 3] = Math.round(a * 255);
    }
  }
  const t = new THREE.DataTexture(d, s, s);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

class LookdevScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.25, 1200);
  private atmosphere: Atmosphere | null = null;
  private runner: RunnerCharacter | null = null;
  private readonly runnerPos = new THREE.Vector3();
  private readonly families: Set<string>;
  private readonly sets: MaterialSet[] = [];
  private time = 0;
  info: Record<string, unknown> = {};
  readonly runnerMaterialNames = new Set<string>();

  constructor(private readonly host: RenderHost) {
    this.families = set === 'all' ? new Set(Object.values(FAMILY)) : worldFamilies(world);
  }

  private use(f: string): boolean {
    return this.families.has(f);
  }

  async load(): Promise<void> {
    const host = this.host;
    const preset = host.preset;
    const extras = WORLD_ATMOSPHERE[world][sky];
    // Lookdev shows every atmosphere extra a world can have (mist, shafts), at the tier's counts.
    const config = {
      mist: extras.mist ?? { count: 2, y: 0.8, xMin: 10, xMax: 30, size: [30, 10] as [number, number], opacity: 0.2, color: [1, 1, 1] as [number, number, number] },
      shafts: extras.shafts ?? { count: 4, height: 12, length: 14, width: 3, xMin: 6, xMax: 16, intensity: 0.07, motes: 120 },
    };
    this.atmosphere = Atmosphere.create(world, sky, this.scene, this.camera, { attachShadowRig: true, config });
    if (params.get('curve') === '1') SharedUniforms.uCurveK.value = CURVE_K;
    else SharedUniforms.uCurveK.value = 0;
    if (params.get('dusk') === '1' || (world === 'city' && sky === 'finale')) MaterialUniforms.uDusk.value = 1;

    const theme = themeOf(world);
    const catalog = await materialCatalog(world);
    const aniso = Math.min(host.renderer.capabilities.getMaxAnisotropy(), preset.major === 'low' ? 2 : preset.major === 'medium' ? 4 : 8);
    const loadSet = async (e: CatalogEntry | null): Promise<MaterialSet | null> => {
      if (!e) return null;
      const s = await loadMaterialSet(e.url, e.json, { loaders: host.loaders, major: preset.major, anisotropy: aniso });
      this.sets.push(s);
      return s;
    };

    // Every texture set and the runner load in parallel.
    const look = theme.look.materials;
    const pLayers = Promise.all(look.ground.slice(0, 3).map((p) => loadSet(pickMaterial(catalog, p, true))));
    const pBed = loadSet(pickMaterial(catalog, look.trackBed));
    const pRock = loadSet(findMaterial(catalog, 'rock_wall_10') ?? findMaterial(catalog, 'rock_boulder_dry') ?? pickMaterial(catalog, /rock|stone|masonry/i));
    const pLeaf = this.use(FAMILY.Foliage)
      ? loadSet(findMaterial(catalog, 'LeafSet029') ?? findMaterial(catalog, 'LeafSet024') ?? findMaterial(catalog, 'LeafSet022') ?? pickMaterial(catalog, /cards/i))
      : Promise.resolve(null);
    const pFacade = this.use(FAMILY.EmissiveWindow) ? loadSet(findMaterial(catalog, 'concrete_tile_facade')) : Promise.resolve(null);
    const pRunner = createRunner('navi').catch((e) => {
      this.info.runner = `not loaded: ${String(e)}`;
      return null;
    });
    // Ground: TerrainMaterial with the world's layers.
    const groundGeo = new THREE.PlaneGeometry(160, 160, 32, 32).rotateX(-Math.PI / 2);
    groundGeo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(groundGeo.getAttribute('position').count * 3), 3));
    const ground = createMaterial<THREE.MeshStandardMaterial>(FAMILY.Terrain, {
      layers: [{ color: theme.ground }, { color: theme.groundAlt }, { color: theme.groundAlt }],
      procedural: 1,
      proceduralScale: theme.look.groundWeights.scale,
      proceduralBias: theme.look.groundWeights.bias,
      teaRows: theme.look.teaRows ?? 0,
    });
    const groundMesh = new THREE.Mesh(groundGeo, ground);
    groundMesh.receiveShadow = true;
    this.scene.add(groundMesh);
    const layerSets = await pLayers;
    layerSets.forEach((s, i) => s && setTerrainLayer(ground, i as 0 | 1 | 2, { albedo: s.albedo, nh: s.normal, tile: s.tileMetres[0], heightRange: s.heightRange }));

    // A strip of track bed in world-space box projection (the interim kit's program).
    const bedSet = await pBed;
    const bed = createMaterial<THREE.MeshStandardMaterial>(FAMILY.World, { uv: 'box', tile: 2 });
    if (bedSet) setWorldMaps(bed, { albedo: bedSet.albedo, normal: bedSet.normal, normalMode: bedSet.normalMode, orm: bedSet.orm });
    const bedMesh = new THREE.Mesh(new THREE.BoxGeometry(8.9, 0.3, 40).translate(0, -0.12, -14), bed);
    bedMesh.receiveShadow = true;
    this.scene.add(bedMesh);

    // Spheres: chrome, rough grey, 18 % grey (flat World, one program); a textured rock (mesh UV).
    const row = -6;
    const spheres: Array<[number, number, number, number]> = [
      [-3.3, 1, 0.05, 0.9],
      [-1.1, 0, 0.55, 0.6],
      [1.1, 0, 1.0, 0.18],
    ];
    for (const [x, metal, rough, grey] of spheres) {
      const m = createMaterial<THREE.MeshStandardMaterial>(FAMILY.World, { flat: true, metalness: metal, roughness: rough, color: new THREE.Color(grey, grey, grey) });
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.8, 48, 24), m);
      s.position.set(x, 0.8, row);
      s.castShadow = true;
      s.layers.enable(1);
      this.scene.add(s);
    }
    const rockSet = await pRock;
    const rockGeo = new THREE.IcosahedronGeometry(0.9, 5);
    {
      const p = rockGeo.getAttribute('position') as THREE.BufferAttribute;
      const v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const n = 1 + 0.12 * Math.sin(v.x * 5.1) * Math.sin(v.y * 4.3 + 1) * Math.sin(v.z * 3.7 + 2) + 0.05 * Math.sin(v.x * 13 + v.z * 11);
        v.multiplyScalar(n);
        p.setXYZ(i, v.x, v.y * 0.75, v.z);
      }
      rockGeo.computeVertexNormals();
    }
    const rock = createMaterial<THREE.MeshStandardMaterial>(FAMILY.World, { uv: 'mesh', tile: [2, 1] });
    if (rockSet) setWorldMaps(rock, { albedo: rockSet.albedo, normal: rockSet.normal, normalMode: rockSet.normalMode, orm: rockSet.orm });
    const rockMesh = new THREE.Mesh(rockGeo, rock);
    rockMesh.position.set(3.4, 0.55, row);
    rockMesh.castShadow = true;
    rockMesh.layers.enable(1);
    this.scene.add(rockMesh);

    if (this.use(FAMILY.Foliage)) {
      const leaf = await pLeaf;
      const foliage = createMaterial<THREE.MeshStandardMaterial>(FAMILY.Foliage, { albedo: leaf?.albedo, normal: leaf?.normal, wind: 'shrub', roughness: leaf?.roughness ?? 0.5 });
      // A shrub of crossed cards: COLOR_0 = wind data (flex grows with height).
      const cards: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 6; i++) {
        const g = new THREE.PlaneGeometry(1.6, 1.6).translate(0, 0.8, 0).rotateY((i / 6) * Math.PI).rotateZ((Math.random() - 0.5) * 0.3);
        cards.push(g);
      }
      const geo = mergeGeometries(cards, false)!;
      const pos = geo.getAttribute('position');
      const wind = new Float32Array(pos.count * 4);
      for (let i = 0; i < pos.count; i++) {
        const h = pos.getY(i) / 1.6;
        wind.set([h * h, (i % 7) / 7, Math.min(1, h * 1.5), 0.6 + 0.4 * h], i * 4);
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(wind, 4));
      geo.setAttribute('instanceParams', foliageInstanceAttribute(5));
      const shrubs = new THREE.InstancedMesh(geo, foliage, 5);
      const dummy = new THREE.Object3D();
      const positions: Array<[number, number]> = [
        [-5.6, -4.2],
        [-6.4, -7.5],
        [5.8, -3.6],
        [6.6, -8.2],
        [-4.8, -10.5],
      ];
      positions.forEach(([x, z], i) => {
        dummy.position.set(x, 0, z);
        dummy.rotation.set(0, i * 1.3, 0);
        dummy.scale.setScalar(0.9 + (i % 3) * 0.25);
        dummy.updateMatrix();
        shrubs.setMatrixAt(i, dummy.matrix);
      });
      shrubs.castShadow = true;
      shrubs.layers.enable(1);
      shrubs.customDepthMaterial = this.use(FAMILY.Depth) ? createMaterial(FAMILY.Depth, { wind: 'shrub', alphaMap: leaf?.albedo ?? null }) : undefined;
      this.scene.add(shrubs);
    }

    if (this.use(FAMILY.Impostor)) {
      try {
        const dir = './worlds/jungle/species/impostors/';
        const meta = (await (await fetch(`${dir}impostors.json`)).json()) as { rowsLayout: Array<{ quad: { width: number; height: number; bottom: number } }> };
        const [albedo, nd] = await Promise.all([
          host.loaders.loadKTX2(`${dir}jungle_impostor_albedo.ktx2`, 'impostor'),
          host.loaders.loadKTX2(`${dir}jungle_impostor_normal_depth.ktx2`, 'impostor', Math.max(0, host.loaders.skipFor('impostor') - 1)),
        ]);
        const imp = createMaterial<THREE.ShaderMaterial>(FAMILY.Impostor, { albedo, normalDepth: nd });
        setImpostorRows(imp, meta.rowsLayout.map((r) => r.quad));
        const n = 14;
        const geo = impostorQuadGeometry();
        const attr = foliageInstanceAttribute(n);
        for (let i = 0; i < n; i++) attr.setW(i, i % 3);
        geo.setAttribute('instanceParams', attr);
        const mesh = new THREE.InstancedMesh(geo, imp, n);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < n; i++) {
          const side = i % 2 ? 1 : -1;
          dummy.position.set(side * (14 + (i * 7) % 20), 0, -24 - i * 6);
          dummy.rotation.set(0, i * 0.9, 0);
          dummy.scale.setScalar(2.2 + (i % 4) * 0.3);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.frustumCulled = false;
        this.scene.add(mesh);
      } catch (e) {
        this.info.impostor = `not loaded: ${String(e)}`;
      }
    }

    if (this.use(FAMILY.Grass) && preset.grass) {
      const grass = createMaterial<THREE.ShaderMaterial>(FAMILY.Grass, { reach: preset.grass.reach });
      const n = 24;
      const mesh = new THREE.InstancedMesh(grassPatchGeometry(64), grass, n);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1;
        dummy.position.set(side * (6 + (i % 4) * 1.9), 0, -2 - Math.floor(i / 4) * 1.9);
        dummy.rotation.set(0, i * 2.1, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }

    if (this.use(FAMILY.Decal)) {
      const blob = createMaterial<THREE.MeshStandardMaterial>(FAMILY.Decal, { albedo: radialTexture(0.2, 0.55), color: 0x202020 });
      const d = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2), blob);
      d.position.set(-2.2, 0.035, -1.2);
      this.scene.add(d);
    }

    if (this.use(FAMILY.Backdrop)) {
      const bd = createMaterial<THREE.ShaderMaterial>(FAMILY.Backdrop, { map: ridgeStrip(), haze: 0.6 });
      const mesh = new THREE.Mesh(backdropCylinderGeometry({ radius: 600, elMin: -6, elMax: 4 }), bd);
      mesh.renderOrder = 5;
      mesh.frustumCulled = false;
      mesh.onBeforeRender = (_r, _s, cam) => mesh.position.set(cam.position.x, cam.position.y, cam.position.z);
      this.scene.add(mesh);
    }

    if (this.use(FAMILY.EmissiveWindow)) {
      const facade = await pFacade;
      const win = createMaterial<THREE.MeshStandardMaterial>(FAMILY.EmissiveWindow, { albedo: facade?.albedo, normal: facade?.normal, normalMode: facade?.normalMode, grid: [6, 18], tile: [2, 6] });
      const tower = new THREE.Mesh(new THREE.BoxGeometry(8, 30, 8).translate(13, 15, -34), win);
      tower.castShadow = true;
      tower.layers.enable(2);
      this.scene.add(tower);
    }
    if (this.use(FAMILY.Glass)) {
      const glass = createMaterial(FAMILY.Glass, {});
      const g = new THREE.Mesh(new THREE.BoxGeometry(5, 9, 5).translate(-12, 4.5, -22), glass);
      this.scene.add(g);
    }
    if (this.use(FAMILY.LaneStrip)) {
      const strip = createMaterial(FAMILY.LaneStrip, { color: '#8a5cff', intensity: 3.2 });
      for (const x of [-4, -2, 0, 2, 4]) {
        const s = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 40).translate(x, 0.04, -14), strip);
        this.scene.add(s);
      }
    }
    // Glow sprites (Direct bloom stand-in) on a few lamp heads.
    {
      const glow = createMaterial<THREE.ShaderMaterial>(FAMILY.GlowSprite, { blending: 'additive' });
      const g = spriteGeometry(4);
      const c = g.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
      const sz = g.getAttribute('aSize') as THREE.InstancedBufferAttribute;
      const col = g.getAttribute('aColor') as THREE.InstancedBufferAttribute;
      for (let i = 0; i < 4; i++) {
        c.setXYZ(i, i % 2 ? 6.5 : -6.5, 3.4, -10 - i * 6);
        sz.setXY(i, 0.9, 0.9);
        col.setXYZW(i, 3, 2.2, 1.2, 0.8);
      }
      const mesh = new THREE.Mesh(g, glow);
      mesh.frustumCulled = false;
      mesh.renderOrder = 20;
      this.scene.add(mesh);
      void this.atmosphere.ready.then(async () => {
        const { loadNoiseSet } = await import('../../game/materials');
        const n = await loadNoiseSet();
        (glow.uniforms.uSpriteTex as THREE.IUniform).value = n.flares;
        const rect = g.getAttribute('aRect') as THREE.InstancedBufferAttribute;
        for (let i = 0; i < 4; i++) rect.setXYZW(i, 0.5, 0, 0.75, 1);
        rect.needsUpdate = true;
      });
    }

    // Grey card (?view=greycard): 18 % albedo, facing the sun, the camera behind it on the sun side.
    if (view === 'greycard') {
      const card = createMaterial<THREE.MeshStandardMaterial>(FAMILY.World, { flat: true, roughness: 1, metalness: 0, color: new THREE.Color(0.18, 0.18, 0.18) });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), card);
      mesh.name = 'grey card';
      mesh.position.set(0, 1.8, -3);
      this.scene.add(mesh);
      this.info.greycard = true;
    }

    // The runner, patched for the realistic world.
    const runner = await pRunner;
    if (runner) {
      runner.setLoop('idle', 0);
      runner.root.position.set(0, 0, -1.5);
      runner.root.rotation.y = view === 'gameplay' ? Math.PI : 0.5;
      const handle = applyCharacterPatch(runner.root, { preset });
      handle.setProbe(1, 1, 0, [0.04, 0.035, 0.03]);
      handle.setCinematicFill(view === 'gameplay' ? 0 : 0.8);
      runner.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (m.castShadow) m.layers.enable(1);
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
          // Names only label programs for the report (not part of any program key).
          if (!mat.name) mat.name = `runner ${mat.type}`;
          this.runnerMaterialNames.add(mat.name);
        }
      });
      this.scene.add(runner.root);
      this.runner = runner;
      this.info.characterPatch = handle.materials.length;
    }
    await this.atmosphere.ready;
    this.info.sky = { world, sky, exposure: host.renderer.toneMappingExposure, grade: this.atmosphere.data?.gradeId };
  }

  resize(width: number, height: number): void {
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.fov = view === 'gameplay' ? fitFov(aspect, 58, 40) : fitFov(aspect, 55, 50);
    this.camera.updateProjectionMatrix();
  }

  private placeCamera(): void {
    const sunDir = this.atmosphere?.sun.dir ?? new THREE.Vector3(0, 1, 0);
    const cam = this.camera;
    if (view === 'gameplay') {
      cam.position.set(-0.55, 4.1, -1.5 + 6.6);
      cam.lookAt(-0.55, 1.0, -1.5 - 7);
    } else if (view === 'sun') {
      const flat = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
      cam.position.set(0, 1.7, 3);
      cam.lookAt(cam.position.clone().addScaledVector(flat, 10).add(new THREE.Vector3(0, 10 * Math.tan(Math.min(Math.asin(sunDir.y), 0.5)) * 0.8, 0)));
    } else if (view === 'greycard') {
      const card = new THREE.Vector3(0, 1.8, -3);
      const n = sunDir.clone();
      if (n.y > 0.8) n.set(0.3, 0.8, 0.5).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      const mesh = this.scene.getObjectByName('grey card');
      mesh?.quaternion.copy(quat);
      cam.position.copy(card).addScaledVector(n, 3.2);
      cam.lookAt(card);
    } else {
      const a = Math.sin(this.time * 0.08) * 0.08;
      cam.position.set(7.2 * Math.cos(a) - 1, 3.2, 8.5);
      cam.lookAt(0, 1.2, -6);
    }
  }

  update(dt: number): void {
    this.time += dt;
    this.placeCamera();
    this.runner?.update(dt);
    this.runnerPos.set(0, 0, -1.5);
    this.host.shadowRig.follow(this.runnerPos);
    this.atmosphere?.update(dt, this.camera, this.runnerPos);
  }

  dispose(): void {
    this.atmosphere?.dispose();
    this.runner?.dispose();
    for (const s of this.sets) {
      s.albedo?.dispose();
      s.normal?.dispose();
      s.orm?.dispose();
    }
  }
}

interface ProgramReport {
  total: number;
  scene: number;
  factory: number;
  runner: number;
  depth: number;
  pipeline: number;
  other: number;
  names: string[];
}

function programReport(host: RenderHost, scene: THREE.Scene, runnerNames: Set<string>): ProgramReport {
  const factoryNames = new Set<string>();
  const sceneNames = new Set<string>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.material) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      if (!mat.name) continue;
      sceneNames.add(mat.name);
      if (factoryInfo(mat)) factoryNames.add(mat.name);
    }
  });
  const r: ProgramReport = { total: 0, scene: 0, factory: 0, runner: 0, depth: 0, pipeline: 0, other: 0, names: [] };
  for (const p of host.renderer.info.programs ?? []) {
    const prog = p as unknown as { name: string; cacheKey: string };
    r.total++;
    const key = prog.cacheKey ?? '';
    let kind: string;
    if (/^(depth|distance)/.test(key)) kind = 'depth';
    else if (factoryNames.has(prog.name)) kind = 'factory';
    else if (runnerNames.has(prog.name)) kind = 'runner';
    else if (sceneNames.has(prog.name)) kind = 'other';
    else kind = 'pipeline';
    (r as unknown as Record<string, number>)[kind]++;
    r.names.push(`${kind}:${prog.name || key.slice(0, 24)}`);
  }
  r.scene = r.total - r.pipeline;
  return r;
}

async function ladderWalk(host: RenderHost, read: () => number): Promise<{ before: number; steps: number[]; after: number; identical: boolean }> {
  const before = read();
  const steps: number[] = [];
  const order = ladderStages(host.composer !== null);
  for (let k = 1; k <= order.length; k++) {
    host.dynres.setLadderLevel(k);
    await frames(20);
    steps.push(read());
  }
  for (let k = order.length - 1; k >= 0; k--) {
    host.dynres.setLadderLevel(k);
    await frames(10);
    steps.push(read());
  }
  const after = read();
  return { before, steps, after, identical: after === before && steps.every((s) => s === before) };
}

async function main(): Promise<void> {
  const stage = new Stage(document.getElementById('stage') as HTMLDivElement);
  const host = stage.gfx;
  if (!clean) host.showHud();
  host.prepareLevel(); // a "level": pixel budget, DRS, ladder; may switch the pipeline
  configureMaterialSession(host.preset);
  const scene = new LookdevScene(host);
  const t0 = performance.now();
  await scene.load();
  scene.resize(window.innerWidth, window.innerHeight);
  await host.warmUp(scene.scene, scene.camera, null);
  stage.setController(scene);
  stage.start();
  await frames(30);
  const read = (): number => host.renderer.info.programs?.length ?? 0;
  const api = {
    ready: true,
    loadMs: Math.round(performance.now() - t0),
    info: { tier: host.tier, pipeline: host.preset.pipeline, world, sky, view, set, ...scene.info },
    programs: () => programReport(host, scene.scene, scene.runnerMaterialNames),
    stats: () => ({ factory: factoryStats(), patchFailures: [...patchFailures], perf: host.perf() }),
    ladderWalk: () => ladderWalk(host, read),
  };
  (window as unknown as Record<string, unknown>).__lookdev = api;
  log('ready', api.info, { programs: read(), loadMs: api.loadMs, patchFailures: [...patchFailures] });

  const reloadWith = (key: string, value: string): void => {
    const q = new URLSearchParams(location.search);
    q.set(key, value);
    location.search = q.toString();
  };
  const button = (label: string, fn: () => void, on = false): void => {
    const b = document.createElement('button');
    b.textContent = label;
    if (on) b.className = 'on';
    b.onclick = fn;
    panel.appendChild(b);
  };
  for (const w of ZONE_IDS) button(w, () => reloadWith('world', w), w === world);
  button('main', () => reloadWith('sky', 'main'), sky === 'main');
  button('finale', () => reloadWith('sky', 'finale'), sky === 'finale');
  for (const t of ['low', 'lite', 'medium', 'high', 'ultra']) button(t, () => reloadWith('tier', t), host.tier === t);
  for (const v of ['wide', 'gameplay', 'sun', 'greycard']) button(v, () => reloadWith('view', v), view === v);
  button('programs', () => log('programs', api.programs()));
  button('walk', () => void ladderWalk(host, read).then((r) => log('walk', r)));
}

void main().catch((e) => {
  log('failed', String(e));
  console.error(e);
});
