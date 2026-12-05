// Atmosphere (DESIGN §5.4, §6.3-6.4, §7): everything a world's sky slot sets up for a level.
//   Atmosphere.load(zoneId, 'main' | 'finale', scene, camera?, options?)  -> Promise<Atmosphere>
//   Atmosphere.create(...)  the same, synchronous: objects exist at once, `ready` resolves when every
//                           file is in (the interim World registers it with sceneLoads so Stage
//                           holds the level until then).
// It loads public/worlds/<zone>/sky/<slot>/: sky.json (parsed with the G4 defaults), ibl.hdr ->
// PMREM at preset.iblSize (materials/pmrem.ts: 128 on Low/Lite/Medium, 256 on High/Ultra; the stock
// r187 generator floors it at 256) -> scene.environment + environmentIntensity, fogsky.hdr -> the fog colour, band
// and panorama -> SkyDome (sky.json skip levels, G1); the LUT of sky.json grade.id ->
// host.pipeline.setLut; bloom per world -> host.pipeline.setBloom; exposure.multiplier ->
// renderer.toneMappingExposure (both pipelines; tunnel dip and SharedUniforms.uExposureOffset fold
// into it every update); the sun -> SharedUniforms and host.shadowRig (attach optional); SH9,
// environment intensity, horizon colour, open-sky irradiance and the neutral lightmap ->
// MaterialUniforms; the noise set (cloud shadows, dapple, detail normal) from public/common/noise.
// Plus per world config: mist sheets (§7.2), light shafts and motes (§7.3-7.4), flares (§7.5) and
// god rays (Ultra, Jungle and Tea Hills finales).
// Methods: update(dt, camera, runnerPos), setQuestionActive(on, gateWorldPositions) (R4: hides the
// flare ghosts and clears mist from the camera-to-gate volume), setOccluders(proxies),
// dipExposure(on) (tunnels, §7.6), dispose(). Properties: sh9, sun, fogSky, data.
import * as THREE from 'three';
import { getRenderHost, type HostChange, type RenderHost } from '../gfx/RenderHost';
import { SharedUniforms } from '../gfx/SharedUniforms';
import type { MajorTier } from '../gfx/Quality';
import { getNeutralLut } from '../gfx/Pipeline';
import { createMaterial } from '../materials/MaterialFactory';
import '../materials/families';
import { spriteGeometry, spriteUniformsOf } from '../materials/families/Sprites';
import { effectiveMie, parseSkyJson, skyFolderUrl, WORLD_BLOOM, WORLD_SKIES, WORLD_WIND, type SkyData, type SkySlot } from '../materials/skyData';
import { fetchJson, loadHdr, loadLutStrip, loadNoiseSet, lutUrl, type NoiseSet } from '../materials/textures';
import { MaterialUniforms, setSH9 } from '../materials/uniforms';
import { pmremBytes, pmremFromEquirect } from '../materials/pmrem';
import type { ZoneId } from './pack/types';
import { Flares, type OccluderProxy } from './Flares';
import { SkyDome } from './SkyDome';

export interface MistConfig {
  /** Sheets at full count (the tier's preset.mistSheets caps it). */
  count: number;
  /** Height above the track (m) and |x| range of the sheets. */
  y: number;
  xMin: number;
  xMax: number;
  /** Sheet size (m) and opacity 0.18-0.35. */
  size: [number, number];
  opacity: number;
  color: [number, number, number];
}

export interface ShaftConfig {
  count: number;
  /** Top of the shafts (canopy gaps) and their length and width (m). */
  height: number;
  length: number;
  width: number;
  xMin: number;
  xMax: number;
  intensity: number;
  /** Motes (dust, pollen) floating in the shafts. */
  motes: number;
}

export interface AtmosphereConfig {
  mist: MistConfig | null;
  shafts: ShaftConfig | null;
  /** Cloud-shadow strength 0..1 (Medium and up). */
  clouds: number;
  /** Sun glare and ghosts when the sun is in view. */
  flares: boolean;
  /** God rays on Ultra (Jungle and Tea Hills finales). */
  godRays: boolean;
}

export interface AtmosphereOptions {
  /** Base URL of public/ ('./' in the app). */
  base?: string;
  /** Attach host.shadowRig to the scene and drive its sun (the interim World and lookdev do). */
  attachShadowRig?: boolean;
  /** Per-world extras; defaults from WORLD_ATMOSPHERE. */
  config?: Partial<AtmosphereConfig>;
  /** Add the SkyDome to the scene (default true). */
  sky?: boolean;
}

/** Per-world atmosphere extras (§7.2-7.5, §10 "Light"). */
export const WORLD_ATMOSPHERE: Record<ZoneId, Record<SkySlot, AtmosphereConfig>> = {
  jungle: {
    main: {
      mist: { count: 2, y: 0.9, xMin: 16, xMax: 46, size: [40, 12], opacity: 0.2, color: [1, 1, 1] },
      shafts: { count: 6, height: 15, length: 18, width: 3.4, xMin: 9, xMax: 24, intensity: 0.07, motes: 200 },
      clouds: 0.35,
      flares: true,
      godRays: false,
    },
    finale: {
      mist: { count: 2, y: 0.9, xMin: 16, xMax: 46, size: [40, 12], opacity: 0.24, color: [1, 0.92, 0.8] },
      shafts: { count: 6, height: 14, length: 20, width: 3.8, xMin: 8, xMax: 22, intensity: 0.12, motes: 200 },
      clouds: 0.2,
      flares: true,
      godRays: true,
    },
  },
  beach: {
    main: { mist: null, shafts: null, clouds: 0.25, flares: true, godRays: false },
    finale: { mist: null, shafts: null, clouds: 0.1, flares: true, godRays: false },
  },
  city: {
    main: { mist: null, shafts: null, clouds: 0.2, flares: true, godRays: false },
    finale: { mist: { count: 2, y: 1.2, xMin: 18, xMax: 50, size: [40, 12], opacity: 0.14, color: [0.8, 0.82, 1] }, shafts: null, clouds: 0, flares: false, godRays: false },
  },
  'tea-hills': {
    main: {
      mist: { count: 6, y: 0.7, xMin: 14, xMax: 60, size: [40, 12], opacity: 0.32, color: [1, 1, 1] },
      shafts: null,
      clouds: 0.3,
      flares: false,
      godRays: false,
    },
    finale: {
      mist: { count: 6, y: 0.7, xMin: 14, xMax: 60, size: [40, 12], opacity: 0.3, color: [1, 0.9, 0.85] },
      shafts: { count: 6, height: 16, length: 22, width: 4.2, xMin: 10, xMax: 26, intensity: 0.1, motes: 120 },
      clouds: 0.15,
      flares: true,
      godRays: true,
    },
  },
  space: {
    main: { mist: null, shafts: null, clouds: 0, flares: true, godRays: false },
    finale: { mist: null, shafts: null, clouds: 0, flares: true, godRays: false },
  },
};

interface SpriteSet {
  mesh: THREE.Mesh;
  geometry: THREE.InstancedBufferGeometry;
  material: THREE.ShaderMaterial;
  /** Per instance: z offset from the runner (recycled) and x. */
  slots: Array<{ x: number; z: number; seed: number }>;
  span: number;
}

const DEG = Math.PI / 180;
const DEFAULT_BLOOM = 0.6;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class Atmosphere {
  readonly zone: ZoneId;
  readonly slot: SkySlot;
  readonly ready: Promise<void>;
  readonly group = new THREE.Group();
  readonly sky: SkyDome | null;
  /** sky.json (null until loaded). */
  data: SkyData | null = null;
  /** The fog colour texture (fogsky.hdr). */
  fogSky: THREE.DataTexture | null = null;
  /** 27 floats, three.js SphericalHarmonics3 order (radiance coefficients). */
  readonly sh9 = new Float32Array(27);
  readonly sun = { dir: new THREE.Vector3(0, 1, 0), color: new THREE.Color(1, 1, 1), intensity: 0 };

  private readonly scene: THREE.Scene;
  private readonly host: RenderHost | null;
  private readonly opts: AtmosphereOptions;
  private readonly config: AtmosphereConfig;
  private ibl: THREE.DataTexture | null = null;
  private pmrem: THREE.WebGLCubeRenderTarget | null = null;
  private lut: THREE.Data3DTexture | null = null;
  private noise: NoiseSet | null = null;
  private flares: Flares | null = null;
  private mist: SpriteSet | null = null;
  private shafts: SpriteSet | null = null;
  private motes: SpriteSet | null = null;
  private exposureBase = 1;
  private dip = 0;
  private dipTarget = 0;
  private disposed = false;
  private readonly offChange: (() => void) | null;
  private readonly runner = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly ndc = new THREE.Vector3();
  private readonly ndc2 = new THREE.Vector2();
  private time = 0;
  private priorEnvironment: THREE.Texture | null;
  private priorEnvironmentIntensity: number;

  private constructor(zone: ZoneId, slot: SkySlot, scene: THREE.Scene, opts: AtmosphereOptions) {
    this.zone = zone;
    this.slot = WORLD_SKIES[zone].includes(slot) ? slot : 'main';
    this.scene = scene;
    this.opts = opts;
    this.host = getRenderHost();
    this.config = { ...WORLD_ATMOSPHERE[zone][this.slot], ...(opts.config ?? {}) };
    this.priorEnvironment = scene.environment;
    this.priorEnvironmentIntensity = scene.environmentIntensity;
    this.group.name = `Atmosphere:${zone}/${this.slot}`;
    this.sky = opts.sky === false ? null : new SkyDome();
    if (this.sky) this.group.add(this.sky.mesh);
    scene.add(this.group);
    // A solid background is a clear colour (no full-screen background draw; prepareScene only fills null).
    if (scene.background === null || (scene.background as THREE.Texture).isTexture) scene.background = new THREE.Color(0.45, 0.55, 0.65);
    SharedUniforms.uWindStrength.value = WORLD_WIND[zone];
    // The sun exists from the start (same light set for every program, even if sky.json fails).
    if (this.host && opts.attachShadowRig) this.host.shadowRig.attach(scene);
    this.offChange = this.host ? this.host.onChange((c) => this.onHostChange(c)) : null;
    this.ready = this.load().catch((e) => {
      console.warn('[atmosphere] load failed', zone, this.slot, e);
    });
  }

  /** Builds the atmosphere at once; `ready` resolves when every file is in. */
  static create(zone: ZoneId, slot: SkySlot, scene: THREE.Scene, _camera?: THREE.Camera | null, opts: AtmosphereOptions = {}): Atmosphere {
    return new Atmosphere(zone, slot, scene, opts);
  }

  /** DESIGN API: resolves once the sky, IBL, fog, LUT and noise are in. */
  static async load(zone: ZoneId, slot: SkySlot, scene: THREE.Scene, camera?: THREE.Camera | null, opts: AtmosphereOptions = {}): Promise<Atmosphere> {
    const a = new Atmosphere(zone, slot, scene, opts);
    void camera;
    await a.ready;
    return a;
  }

  private get base(): string {
    return this.opts.base ?? './';
  }

  private get major(): MajorTier {
    return this.host?.preset.major ?? 'medium';
  }

  private async load(): Promise<void> {
    const folder = skyFolderUrl(this.zone, this.slot, this.base);
    const sky = parseSkyJson(await fetchJson(`${folder}sky.json`), `${folder}sky.json`);
    if (this.disposed) return;
    this.data = sky;
    this.applySkyData(sky);
    const host = this.host;
    const tasks: Array<Promise<unknown>> = [];
    tasks.push(
      loadHdr(`${folder}${sky.environment.file}`).then((t) => {
        if (this.disposed) return t.dispose();
        this.ibl = t;
        host?.ledger.trackTexture(t, 'skypano');
        this.sky?.setIbl(t);
        this.buildPmrem();
      }),
    );
    tasks.push(
      loadHdr(`${folder}${sky.fog.file}`).then((t) => {
        if (this.disposed) return t.dispose();
        this.fogSky = t;
        SharedUniforms.uFogSky.value = t;
      }),
    );
    tasks.push(
      loadLutStrip(lutUrl(sky.gradeId, this.base))
        .catch(() => loadLutStrip(lutUrl('neutral', this.base)))
        .then((lut) => {
          if (this.disposed) return lut.dispose();
          this.lut = lut;
          host?.pipeline.setLut(lut);
        }),
    );
    if (this.sky && host) tasks.push(this.sky.loadTextures(folder, sky, host.loaders, this.major));
    tasks.push(
      loadNoiseSet(this.base)
        .then((n) => {
          if (this.disposed) return;
          this.noise = n;
          MaterialUniforms.uNoiseTex.value = n.tile;
          MaterialUniforms.uDetailNormal.value = n.detailNormal;
          MaterialUniforms.uDappleTex.value = n.dapple;
          this.flares?.setMap(n.flares);
          if (this.shafts) spriteUniformsOf(this.shafts.material)!.uSpriteTex.value = n.shaft;
          // Motes use the soft-disc cell of the flare atlas.
          if (this.motes) spriteUniformsOf(this.motes.material)!.uSpriteTex.value = n.flares;
        })
        .catch((e) => console.warn('[atmosphere] noise set missing', e)),
    );
    await Promise.all(tasks);
  }

  /** Everything sky.json drives that needs no texture. */
  private applySkyData(sky: SkyData): void {
    const s = SharedUniforms;
    const m = MaterialUniforms;
    this.sky?.configure(sky);
    // Sun.
    this.sun.dir.set(...sky.sun.dir).normalize();
    this.sun.color.setRGB(...sky.sun.color);
    this.sun.intensity = sky.sun.intensity;
    s.uSunDir.value.copy(this.sun.dir);
    s.uSunColor.value.copy(this.sun.color);
    m.uSunIrradiance.value.copy(this.sun.color).multiplyScalar(sky.sun.intensity);
    if (this.host) {
      const rig = this.host.shadowRig;
      if (this.opts.attachShadowRig) rig.attach(this.scene);
      rig.setSun(this.sun.dir, this.sun.color, this.sun.intensity);
    }
    // SH9, environment, open sky, neutral lightmap.
    for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) this.sh9[i * 3 + c] = sky.sh9[i][c];
    setSH9(sky.sh9);
    m.uEnvIntensity.value = sky.environment.intensity;
    const up = sky.irradianceUp;
    const e = sky.environment.intensity;
    m.uLmOpenSky.value = Math.max(1e-3, e * (0.2126 * up[0] + 0.7152 * up[1] + 0.0722 * up[2]));
    const lm = m.uNeutralLightmap.value as THREE.DataTexture;
    const data = lm.image.data as Uint8Array;
    for (let c = 0; c < 3; c++) data[c] = Math.round(Math.min(1, Math.sqrt((e * up[c]) / 2)) * 255);
    data[3] = 255;
    lm.needsUpdate = true;
    const h = sky.fog.horizonColor;
    m.uHorizonColor.value.setRGB(h[0], h[1], h[2]);
    // Fog (§7.1).
    s.uFogDensity.value = sky.fog.density;
    s.uFogFalloff.value = sky.fog.falloff;
    s.uFogBaseY.value = sky.fog.baseY;
    s.uFogStart.value = sky.fog.start;
    s.uFogScale.value = sky.fog.world.scale;
    s.uFogClamp.value = sky.fog.world.clamp;
    s.uFogExposure.value = sky.fog.skyExposure;
    s.uMieStrength.value = effectiveMie(sky);
    s.uMiePow.value = sky.fog.miePower;
    // Clouds (Medium and up, skies with a sun).
    m.uCloudStrength.value = this.host?.preset.cloudShadows && sky.sun.intensity > 0.3 ? this.config.clouds : 0;
    // Exposure, bloom.
    this.exposureBase = sky.exposure.multiplier;
    this.applyExposure();
    this.host?.pipeline.setBloom(WORLD_BLOOM[this.zone][this.slot]);
    // Extras.
    this.buildExtras(sky);
  }

  private buildPmrem(): void {
    const host = this.host;
    if (!host || !this.ibl || this.disposed) return;
    this.pmrem?.dispose();
    // preset.iblSize: 128 on Low, Lite and Medium, 256 on High and Ultra (sky.json pmremSize agrees).
    this.pmrem = pmremFromEquirect(host.renderer, this.ibl, host.preset.iblSize);
    this.pmrem.texture.name = `PMREM ${this.zone}/${this.slot}`;
    host.ledger.setRenderTarget(`ibl:${this.zone}`, pmremBytes(this.pmrem.width));
    this.scene.environment = this.pmrem.texture;
    this.scene.environmentIntensity = this.data?.environment.intensity ?? 1;
  }

  private buildExtras(sky: SkyData): void {
    const preset = this.host?.preset;
    const cfg = this.config;
    const seed = this.zone.length * 131 + (this.slot === 'finale' ? 7 : 1);
    if (cfg.flares && sky.sun.disc.visible && sky.sun.intensity > 0.3) {
      this.flares = new Flares(this.noise?.flares ?? null);
      this.flares.setSun(this.sun.dir, this.sun.color, Math.min(4, sky.sun.intensity), sky.sun.disc.radiusDeg * DEG, true);
      this.group.add(this.flares.mesh);
    }
    if (cfg.mist) {
      const n = Math.min(cfg.mist.count, preset?.mistSheets ?? cfg.mist.count);
      if (n > 0) this.mist = this.makeMist(cfg.mist, n, seed);
    }
    if (cfg.shafts && sky.sun.intensity > 0.3) {
      const n = Math.min(cfg.shafts.count, preset?.lightShafts ?? cfg.shafts.count);
      if (n > 0) this.shafts = this.makeShafts(cfg.shafts, n, seed + 3);
      const motes = Math.round(cfg.shafts.motes * (preset ? Math.min(1, preset.particleCap / 1500) : 1));
      if (motes > 0) this.motes = this.makeMotes(cfg.shafts, motes, seed + 5);
    }
  }

  private makeSet(material: THREE.ShaderMaterial, n: number, span: number): SpriteSet {
    const geometry = spriteGeometry(n);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    this.group.add(mesh);
    return { mesh, geometry, material, slots: [], span };
  }

  private makeMist(c: MistConfig, n: number, seed: number): SpriteSet {
    const r = rng(seed);
    const mat = createMaterial<THREE.ShaderMaterial>('MistMaterial', { blending: 'alpha', nearFade: [3, 8] });
    const set = this.makeSet(mat, n, 160);
    const g = set.geometry;
    const size = g.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    const color = g.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const params = g.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      set.slots.push({ x: side * (c.xMin + r() * (c.xMax - c.xMin)), z: -20 - (i / n) * set.span, seed: r() });
      size.setXY(i, c.size[1] * (0.8 + r() * 0.4), c.size[0] * (0.8 + r() * 0.4));
      color.setXYZW(i, c.color[0], c.color[1], c.color[2], c.opacity);
      params.setXYZW(i, (r() - 0.5) * 0.4, r(), 0, 0);
    }
    const fogColor = this.data?.fog.horizonColor ?? [0.6, 0.65, 0.7];
    // Mist takes the horizon haze colour (so it reads as fog, not as white paint).
    for (let i = 0; i < n; i++) color.setXYZ(i, fogColor[0] * c.color[0] * 2.2, fogColor[1] * c.color[1] * 2.2, fogColor[2] * c.color[2] * 2.2);
    size.needsUpdate = color.needsUpdate = params.needsUpdate = true;
    return set;
  }

  private makeShafts(c: ShaftConfig, n: number, seed: number): SpriteSet {
    const r = rng(seed);
    const mat = createMaterial<THREE.ShaderMaterial>('ShaftMaterial', { blending: 'additive', map: this.noise?.shaft ?? null, nearFade: [4, 14] });
    const set = this.makeSet(mat, n, 120);
    const g = set.geometry;
    const size = g.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    const color = g.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    // Shafts fall from the side the sun is on.
    const sunSide = Math.sign(this.sun.dir.x) || 1;
    for (let i = 0; i < n; i++) {
      const side = i % 3 === 2 ? -sunSide : sunSide;
      set.slots.push({ x: side * (c.xMin + r() * (c.xMax - c.xMin)), z: -12 - (i / n) * set.span, seed: r() });
      size.setXY(i, c.width * (0.7 + r() * 0.6), c.length * (0.8 + r() * 0.4));
      const k = c.intensity * this.sun.intensity * (0.6 + r() * 0.5);
      color.setXYZW(i, this.sun.color.r * k, this.sun.color.g * k, this.sun.color.b * k, 1);
    }
    size.needsUpdate = color.needsUpdate = true;
    return set;
  }

  private makeMotes(c: ShaftConfig, n: number, seed: number): SpriteSet {
    const r = rng(seed);
    const mat = createMaterial<THREE.ShaderMaterial>('GlowSpriteMaterial', { blending: 'additive', map: this.noise?.flares ?? null, nearFade: [0.8, 3] });
    const set = this.makeSet(mat, n, 60);
    const g = set.geometry;
    const size = g.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    const color = g.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const rect = g.getAttribute('aRect') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < n; i++) {
      const side = r() < 0.5 ? -1 : 1;
      set.slots.push({ x: side * (5.5 + r() * (c.xMax - 4)), z: -4 - r() * set.span, seed: r() });
      const s = 0.035 + r() * 0.05;
      size.setXY(i, s, s);
      const k = 0.9 * this.sun.intensity;
      color.setXYZW(i, this.sun.color.r * k, this.sun.color.g * k * 0.95, this.sun.color.b * k * 0.8, 0.55);
      rect.setXYZW(i, 0.5, 0, 0.75, 1); // flares.png cell 2: soft disc
    }
    size.needsUpdate = color.needsUpdate = rect.needsUpdate = true;
    return set;
  }

  /** Recycles a sprite set around the runner (z ahead is negative). */
  private placeSet(set: SpriteSet, y: (slot: { x: number; z: number; seed: number }, i: number) => number): void {
    const c = set.geometry.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
    const rz = this.runner.z;
    for (let i = 0; i < set.slots.length; i++) {
      const s = set.slots[i];
      let z = rz + s.z;
      // Recycle: keep every slot within [runner - span, runner + 12].
      while (z > rz + 12) {
        s.z -= set.span;
        z -= set.span;
      }
      while (z < rz - set.span) {
        s.z += set.span;
        z += set.span;
      }
      c.setXYZ(i, s.x, y(s, i), z);
    }
    c.needsUpdate = true;
  }

  /** Per frame: exposure, recycled sprites, god rays. `camera` may be null (the interim World). */
  update(dt: number, camera: THREE.Camera | null, runnerPos: THREE.Vector3): void {
    if (this.disposed) return;
    this.time += dt;
    this.runner.copy(runnerPos);
    // Tunnel dip (§7.6): -0.7 EV over 0.3 s in, back over 0.6 s.
    if (this.dip !== this.dipTarget) {
      const d = this.data?.exposure;
      const rate = this.dipTarget < this.dip ? Math.abs(d?.tunnelDeltaEV ?? 0.7) / (d?.tunnelEnter ?? 0.3) : Math.abs(d?.tunnelDeltaEV ?? 0.7) / (d?.tunnelExit ?? 0.6);
      this.dip = this.dipTarget < this.dip ? Math.max(this.dipTarget, this.dip - rate * dt) : Math.min(this.dipTarget, this.dip + rate * dt);
    }
    this.applyExposure();
    if (this.mist) {
      const y = this.config.mist?.y ?? 1;
      this.placeSet(this.mist, () => y);
    }
    if (this.shafts) {
      const h = this.config.shafts?.height ?? 15;
      this.placeSet(this.shafts, (s) => h + s.seed * 3);
    }
    if (this.motes) {
      const t = this.time;
      this.placeSet(this.motes, (s, i) => 0.6 + ((s.seed * 7 + t * 0.05 * (0.5 + s.seed)) % 1) * 5 + Math.sin(t * 0.7 + i) * 0.15);
    }
    if (camera && this.config.godRays && this.host?.composer && this.host.preset.cinematic.godRays) {
      const cam = camera as THREE.PerspectiveCamera;
      this.ndc.setFromMatrixPosition(cam.matrixWorld).addScaledVector(this.sun.dir, 1000).project(cam);
      const camFwd = this.tmp.set(0, 0, -1).applyQuaternion(cam.quaternion);
      const angle = camFwd.angleTo(this.sun.dir) / DEG;
      const halfFov = (cam.fov ?? 60) / 2;
      const on = this.ndc.z < 1 && angle < halfFov + 25;
      this.host.composer.setGodRays(on, this.ndc2.set(this.ndc.x, this.ndc.y));
    }
  }

  /** R4: while a question is active, no flare ghosts near the gates and no mist in the camera-to-gate volume. */
  setQuestionActive(on: boolean, gateWorldPositions: THREE.Vector3[] = []): void {
    this.flares?.setQuestionActive(on, gateWorldPositions);
    if (this.mist) {
      const u = spriteUniformsOf(this.mist.material)!;
      if (on && gateWorldPositions.length) {
        let zMin = this.runner.z + 8;
        let zMax = this.runner.z + 8;
        for (const g of gateWorldPositions) {
          zMin = Math.min(zMin, g.z);
          zMax = Math.max(zMax, g.z);
        }
        u.uGateFade.value.set(5.2 + 2, zMin - 2, zMax + 8, 1);
      } else {
        u.uGateFade.value.w = 0;
      }
    }
  }

  setOccluders(proxies: OccluderProxy[]): void {
    this.flares?.setOccluders(proxies);
  }

  /** Tunnels (§7.6): exposure drops 0.7 EV over 0.3 s on entry and recovers over 0.6 s after. */
  dipExposure(on: boolean): void {
    this.dipTarget = on ? (this.data?.exposure.tunnelDeltaEV ?? -0.7) : 0;
  }

  /** Base exposure x 2^(tunnel dip + SharedUniforms.uExposureOffset): every tone-mapped program, both pipelines. */
  private applyExposure(): void {
    const host = this.host;
    if (!host) return;
    const ev = this.dip + SharedUniforms.uExposureOffset.value;
    const exposure = this.exposureBase * Math.pow(2, ev);
    SharedUniforms.uExposure.value = exposure;
    host.renderer.toneMappingExposure = exposure;
  }

  private onHostChange(c: HostChange): void {
    if (this.disposed || c.kind !== 'recreate') return;
    // New context: the PMREM target is gone and the tiered KTX2 loader dropped the band's mips.
    this.buildPmrem();
    const sky = this.data;
    const host = this.host;
    if (sky && this.sky && host) void this.sky.loadTextures(skyFolderUrl(this.zone, this.slot, this.base), sky, host.loaders, this.major);
    host?.pipeline.setBloom(WORLD_BLOOM[this.zone][this.slot]);
    if (this.lut) host?.pipeline.setLut(this.lut);
    this.applyExposure();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.offChange?.();
    this.group.removeFromParent();
    this.sky?.dispose();
    this.flares?.dispose();
    for (const set of [this.mist, this.shafts, this.motes]) {
      if (!set) continue;
      set.geometry.dispose();
      set.material.dispose();
    }
    const host = this.host;
    if (this.scene.environment === this.pmrem?.texture) {
      this.scene.environment = this.priorEnvironment;
      this.scene.environmentIntensity = this.priorEnvironmentIntensity;
    }
    this.pmrem?.dispose();
    this.pmrem = null;
    host?.ledger.setRenderTarget(`ibl:${this.zone}`, 0);
    this.ibl?.dispose();
    if (SharedUniforms.uFogSky.value === this.fogSky) SharedUniforms.uFogSky.value = null;
    this.fogSky?.dispose();
    SharedUniforms.uFogDensity.value = 0;
    SharedUniforms.uMieStrength.value = 0;
    SharedUniforms.uExposure.value = 1;
    MaterialUniforms.uCloudStrength.value = 0;
    if (host) {
      host.pipeline.setLut(getNeutralLut());
      host.pipeline.setBloom(DEFAULT_BLOOM);
      host.renderer.toneMappingExposure = 1;
      host.composer?.setGodRays(false);
      if (this.opts.attachShadowRig && host.shadowRig.attachedParent === this.scene) host.shadowRig.detach();
    }
    this.lut?.dispose();
    this.lut = null;
  }
}
