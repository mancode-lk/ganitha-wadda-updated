// Stateless GPU particles (DESIGN §15). The CPU only writes spawn records into a ring buffer (one
// InstancedInterleavedBuffer per system, 32 floats per particle, uploaded as dirty ranges); the vertex
// shader (fx/shader.ts) derives position, size, colour and flipbook frame from the age. One draw per
// system: Particles keeps one alpha and one additive system, plus the ambient-life layer (Life.ts).
// Particles spawn at unbent world positions; the curve chunk bends them on the GPU.
//
// LIVE-PARTICLE CAP (§3.6): preset.particleCap (300 / 1,500 (Lite 1,000) / 3,000 / 5,000) times the
// Dynres ladder's particleScale (count only, step 5 halves it). Every spawn checks the budget; bursts
// that do not fit are trimmed, never queued. The life layer reserves its share first.
//
// API:
//   registerFxFamily()                        the factory family (idempotent; extensions/fx.ts calls it)
//   new Particles(scene, { cap, atlas? })     two systems added to `scene`
//   particles.emit(emitterDef, origin, opts)  one burst of a FxEmitterDef at an unbent world origin
//   particles.spawn(record)                   one raw particle (Effects' speed lines, water mist)
//   particles.update(time, anchors)           per rendered frame (visual clock): uniforms and live count
//   particles.stats()                         { live, peak, cap, spawned, dropped }
import * as THREE from 'three';
import { PARTICLE_LAYER, SoftDepth } from './depth';
import { SharedUniforms } from '../gfx/SharedUniforms';
import { getGradeUniforms } from '../gfx/Pipeline';
import { createMaterial, hasMaterialFamily, registerMaterialFamily, type FamilyContext, type MaterialFamilyDef } from '../materials/MaterialFactory';
import { MaterialUniforms, blackTexture } from '../materials/uniforms';
import type { FxAnchor, FxBillboard, FxEmitterDef } from './defs';
import { FX_ANCHOR, FX_FRAGMENT, FX_MODE, FX_OFFSET, FX_STRIDE, FX_VERTEX } from './shader';

export const FX_FAMILY = 'FxParticleMaterial';

// ---------------------------------------------------------------- shared uniforms of every fx material

export interface FxUniformSet {
  [key: string]: THREE.IUniform;
  uAtlas: THREE.IUniform<THREE.Texture>;
  uFxTime: THREE.IUniform<number>;
  uLifeTime: THREE.IUniform<number>;
  uAnchorRunner: THREE.IUniform<THREE.Vector3>;
  uAnchorGateZ: THREE.IUniform<number>;
  uLifeOriginZ: THREE.IUniform<number>;
  /** halfX, zNear (camera side), zFar (gate side), active: the camera-to-gate volume (R4). */
  uGateVol: THREE.IUniform<THREE.Vector4>;
  uGroundY: THREE.IUniform<number>;
  uFxIntensity: THREE.IUniform<number>;
}

/** One set for the session: every fx material references these objects (one write per frame). */
export const FxUniforms: FxUniformSet = {
  uAtlas: { value: blackTexture() },
  uFxTime: { value: 0 },
  uLifeTime: { value: 0 },
  uAnchorRunner: { value: new THREE.Vector3() },
  uAnchorGateZ: { value: 0 },
  uLifeOriginZ: { value: 0 },
  uGateVol: { value: new THREE.Vector4(5.2, 0, 0, 0) },
  uGroundY: { value: 0 },
  uFxIntensity: { value: 1 },
};

export interface FxMaterialParams {
  blending?: 'alpha' | 'add';
  name?: string;
}

function createFxMaterial(p: FxMaterialParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const add = p.blending === 'add';
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const m = new THREE.ShaderMaterial({
    name: p.name ?? `Fx:${add ? 'add' : 'alpha'}`,
    uniforms: {
      ...FxUniforms,
      ...SoftDepth,
      uCurveK: s.uCurveK,
      uCurveOriginZ: s.uCurveOriginZ,
      uFogDensity: s.uFogDensity,
      uFogFalloff: s.uFogFalloff,
      uFogBaseY: s.uFogBaseY,
      uFogStart: s.uFogStart,
      uFogScale: s.uFogScale,
      uFogClamp: s.uFogClamp,
      uFogSky: s.uFogSky as THREE.IUniform,
      uFogExposure: s.uFogExposure,
      uMieStrength: s.uMieStrength,
      uMiePow: s.uMiePow,
      uSunDir: s.uSunDir,
      uSunColor: s.uSunColor,
      uTime: s.uTime,
      // FOG_NOISE (Ultra) fog reads the shared noise in the vertex stage
      uNoiseTex: MaterialUniforms.uNoiseTex,
      uResolution: s.uResolution,
      uSatPulse: s.uSatPulse,
      uLut: g.uLut,
      uLutSize: g.uLutSize,
      uVignette: g.uVignette,
      uVignetteOffset: g.uVignetteOffset,
      uDither: g.uDither,
    },
    vertexShader: FX_VERTEX,
    fragmentShader: FX_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: true,
  });
  // One program for both blend modes, every system and the life layer.
  return ctx.finish(m, 'fx', {}, 'Fx');
}

export const FxParticleFamily: MaterialFamilyDef<FxMaterialParams> = {
  worldSpace: true,
  description: 'Stateless GPU particles and shader-animated ambient life (WP10, §15)',
  create: (p, ctx) => createFxMaterial(p ?? {}, ctx),
  precompile: () => [{ params: { blending: 'alpha' }, geometry: () => particleGeometry(1).geometry }],
};

/** Registers the fx family with the factory (idempotent). */
export function registerFxFamily(): void {
  if (!hasMaterialFamily(FX_FAMILY)) registerMaterialFamily(FX_FAMILY, FxParticleFamily);
}

// ---------------------------------------------------------------- geometry and ring buffer

/** A unit quad instanced `capacity` times over one interleaved buffer of FX_STRIDE floats. */
export function particleGeometry(capacity: number): { geometry: THREE.InstancedBufferGeometry; buffer: THREE.InstancedInterleavedBuffer } {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const data = new Float32Array(Math.max(1, capacity) * FX_STRIDE);
  // Every slot starts dead: spawned long ago with a zero life.
  for (let i = 0; i < Math.max(1, capacity); i++) data[i * FX_STRIDE + FX_OFFSET.aP + 3] = -1e6;
  const buffer = new THREE.InstancedInterleavedBuffer(data, FX_STRIDE, 1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  for (const [name, off] of Object.entries(FX_OFFSET)) g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, off));
  g.instanceCount = 1;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
  return { geometry: g, buffer };
}

/**
 * Ring-buffer slot ranges for writing `count` records at `head` in a buffer of `capacity` slots:
 * one range, or two when the write wraps. Pure (tests).
 */
export function ringRanges(head: number, count: number, capacity: number): Array<[number, number]> {
  const n = Math.min(count, capacity);
  if (n <= 0) return [];
  const first = Math.min(n, capacity - head);
  const out: Array<[number, number]> = [[head, first]];
  if (n > first) out.push([0, n - first]);
  return out;
}

/** Number of particles alive at `now` (death time > now). Pure (tests). */
export function countLive(deaths: Float32Array, now: number, upTo = deaths.length, from = 0): number {
  let n = 0;
  for (let i = from; i < upTo; i++) if (deaths[i] > now) n++;
  return n;
}

/** The live-particle cap of a tier preset under a ladder scale (§3.6, §4.4 step 5). */
export function particleCapFor(presetCap: number, particleScale: number): number {
  return Math.max(0, Math.floor(presetCap * Math.max(0, Math.min(1, particleScale))));
}

/** A raw particle (world units; colours linear; `t0` defaults to now). */
export interface ParticleRecord {
  x: number;
  y: number;
  z: number;
  t0?: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size: number;
  sizeEnd: number;
  rot: number;
  spin: number;
  gravity: number;
  drag: number;
  sway: number;
  flutterHz: number;
  r0: number;
  g0: number;
  b0: number;
  a0: number;
  r1: number;
  g1: number;
  b1: number;
  a1: number;
  cell: number;
  frames: number;
  seed: number;
  mode: number;
  fadeIn: number;
  fadeOut: number;
  stretch: number;
  anchor: number;
  soft: boolean;
}

export function blankRecord(): ParticleRecord {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 0.2, sizeEnd: 1, rot: 0, spin: 0, gravity: 0, drag: 0, sway: 0, flutterHz: 0,
    r0: 1, g0: 1, b0: 1, a0: 1, r1: 1, g1: 1, b1: 1, a1: 0, cell: 10, frames: 1, seed: 0, mode: 0, fadeIn: 0, fadeOut: 0.7, stretch: 1, anchor: 0, soft: false,
  };
}

/** One draw: a ring buffer of particles with one material (blend mode). */
export class ParticleSystem {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly data: Float32Array;
  /** Death time per slot (CPU mirror for the live count). */
  readonly deaths: Float32Array;
  private head = 0;
  private used = 0;
  private dirtyFrom = -1;
  private dirtyTo = -1;
  private wrapped = false;
  /** Persistent ambient-life instances precede the event ring in this same draw. */
  private prefix = 0;
  private prefixLive = 0;
  private prefixAlpha = new Float32Array(0);

  constructor(material: THREE.Material, capacity: number, name: string) {
    this.capacity = Math.max(1, capacity);
    const { geometry, buffer } = particleGeometry(this.capacity);
    this.buffer = buffer;
    this.data = buffer.array as Float32Array;
    this.deaths = new Float32Array(this.capacity).fill(-1e9);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.layers.set(PARTICLE_LAYER);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  /** Replace the persistent prefix without losing live event records or allocating another mesh. */
  setPersistent(records: readonly ParticleRecord[]): void {
    const oldPrefix = this.prefix, oldHead = this.head;
    const eventCount = this.used - oldPrefix;
    const events = this.data.slice(oldPrefix * FX_STRIDE, this.used * FX_STRIDE);
    const deaths = this.deaths.slice(oldPrefix, this.used);
    const n = Math.min(records.length, this.capacity - 1);
    this.prefix = this.prefixLive = 0;
    this.head = this.used = 0;
    this.data.fill(0); this.deaths.fill(-1e9);
    this.prefixAlpha = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      this.write(records[i], 0);
      this.prefixAlpha[i * 2] = records[i].a0;
      this.prefixAlpha[i * 2 + 1] = records[i].a1;
    }
    this.prefix = this.prefixLive = n;
    const retained = Math.min(eventCount, this.capacity - n);
    this.data.set(events.subarray(0, retained * FX_STRIDE), n * FX_STRIDE);
    this.deaths.set(deaths.subarray(0, retained), n);
    this.used = n + retained;
    this.head = retained < this.capacity - n ? this.used : n + Math.max(0, oldHead - oldPrefix) % (this.capacity - n);
    this.dirtyFrom = 0; this.dirtyTo = Math.max(0, this.used - 1); this.wrapped = true;
  }

  /** Ladder thinning changes only life alpha; the event ring and its draw range stay intact. */
  setPersistentCount(count: number): void {
    this.prefixLive = Math.max(0, Math.min(this.prefix, count));
    for (let i = 0; i < this.prefix; i++) {
      this.data[i * FX_STRIDE + 19] = i < this.prefixLive ? this.prefixAlpha[i * 2] : 0;
      this.data[i * FX_STRIDE + 23] = i < this.prefixLive ? this.prefixAlpha[i * 2 + 1] : 0;
    }
    if (this.prefix) { this.dirtyFrom = 0; this.dirtyTo = Math.max(this.dirtyTo, this.prefix - 1); this.wrapped = true; }
  }

  /** Writes one record into the next slot (overwrites the oldest when full). Returns the slot. */
  write(r: ParticleRecord, now: number): number {
    const i = this.head;
    const o = i * FX_STRIDE;
    const d = this.data;
    const t0 = r.t0 ?? now;
    d[o] = r.x; d[o + 1] = r.y; d[o + 2] = r.z; d[o + 3] = t0;
    d[o + 4] = r.vx; d[o + 5] = r.vy; d[o + 6] = r.vz; d[o + 7] = r.life;
    d[o + 8] = r.size; d[o + 9] = r.sizeEnd; d[o + 10] = r.rot; d[o + 11] = r.spin;
    d[o + 12] = r.gravity; d[o + 13] = r.drag; d[o + 14] = r.sway; d[o + 15] = r.flutterHz;
    d[o + 16] = r.r0; d[o + 17] = r.g0; d[o + 18] = r.b0; d[o + 19] = r.a0;
    d[o + 20] = r.r1; d[o + 21] = r.g1; d[o + 22] = r.b1; d[o + 23] = r.a1;
    d[o + 24] = r.cell; d[o + 25] = r.frames; d[o + 26] = r.seed; d[o + 27] = r.mode;
    d[o + 28] = r.fadeIn; d[o + 29] = r.fadeOut; d[o + 30] = r.stretch; d[o + 31] = r.anchor + (r.soft ? 10 : 0);
    this.deaths[i] = t0 + r.life;
    // dirty range (slots); a wrap makes the whole used range dirty for this frame
    if (this.dirtyFrom < 0) {
      this.dirtyFrom = i;
      this.dirtyTo = i;
    } else if (i === this.dirtyTo + 1) {
      this.dirtyTo = i;
    } else {
      this.wrapped = true;
    }
    this.head = i + 1 >= this.capacity ? this.prefix : i + 1;
    this.used = Math.max(this.used, i + 1);
    return i;
  }

  /** Uploads what changed this frame and returns the live count at `now`. */
  flush(now: number): number {
    if (this.dirtyFrom >= 0) {
      this.buffer.clearUpdateRanges();
      if (this.wrapped) this.buffer.addUpdateRange(0, this.used * FX_STRIDE);
      else this.buffer.addUpdateRange(this.dirtyFrom * FX_STRIDE, (this.dirtyTo - this.dirtyFrom + 1) * FX_STRIDE);
      this.buffer.needsUpdate = true;
      this.dirtyFrom = this.dirtyTo = -1;
      this.wrapped = false;
    }
    const live = countLive(this.deaths, now, this.used, this.prefix);
    const g = this.mesh.geometry as THREE.InstancedBufferGeometry;
    g.instanceCount = Math.max(1, this.used);
    this.mesh.visible = live > 0 || this.prefixLive > 0;
    return live;
  }

  /**
   * Screen coverage of the live particles (sum of their projected quad areas over the screen area),
   * the dev overdraw estimate of §3.6 (0.15 / 0.3 / 0.4 / 0.5 screens). CPU mirror of the shader's
   * motion: position from age, drag and gravity; anchors from FxUniforms.
   */
  coverage(now: number, camera: THREE.PerspectiveCamera): number {
    const d = this.data;
    const e = camera.matrixWorldInverse.elements;
    const p = camera.projectionMatrix.elements;
    const p00 = p[0];
    const p11 = p[5];
    const runner = FxUniforms.uAnchorRunner.value;
    const gateZ = FxUniforms.uAnchorGateZ.value;
    let sum = 0;
    for (let i = this.prefix; i < this.used; i++) {
      if (this.deaths[i] <= now) continue;
      const o = i * FX_STRIDE;
      const age = now - d[o + 3];
      const life = d[o + 7];
      if (age < 0 || life <= 0) continue;
      const u = age / life;
      const size = d[o + 8] * (1 + (d[o + 9] - 1) * u);
      const mode = d[o + 27];
      if (mode > 2.5 && mode < 3.5) {
        sum += (size * size * Math.max(1, d[o + 30])) / Math.max(0.2, camera.aspect) / 4;
        continue;
      }
      const drag = d[o + 13];
      const k = drag > 1e-4 ? (1 - Math.exp(-drag * age)) / drag : age;
      let x = d[o] + d[o + 4] * k;
      let y = d[o + 1] + d[o + 5] * k + 0.5 * d[o + 12] * age * age;
      let z = d[o + 2] + d[o + 6] * k;
      const anchor = d[o + 31] % 10;
      if (anchor > 1.5) z += gateZ;
      else if (anchor > 0.5) {
        x += runner.x;
        y += runner.y;
        z += runner.z;
      }
      // view space; the shader drops particles within 0.9 m of the camera
      const vx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const vy = e[1] * x + e[5] * y + e[9] * z + e[13];
      const vz = e[2] * x + e[6] * y + e[10] * z + e[14];
      const dist = -vz;
      if (dist < 0.9) continue;
      const stretch = mode > 0.5 && mode !== 5 ? Math.max(1, d[o + 30]) : 1;
      // the quad's NDC box (stretched quads counted as a square of the same area), clipped to the screen
      const cx = (p00 * vx) / dist;
      const cy = (p11 * vy) / dist;
      const s = Math.sqrt(stretch);
      const hx = (0.5 * size * s * p00) / dist;
      // ground-flat quads are foreshortened by the view's pitch onto the ground
      const flat = mode > 0.5 && mode < 1.5 ? Math.min(1, Math.max(0.1, Math.abs(camera.position.y - y) / dist)) : 1;
      const hy = (0.5 * size * s * p11 * flat) / dist;
      const w = Math.max(0, Math.min(1, cx + hx) - Math.max(-1, cx - hx));
      const h = Math.max(0, Math.min(1, cy + hy) - Math.max(-1, cy - hy));
      sum += (w * h) / 4;
    }
    return sum;
  }

  /** Kills event particles; ambient-life prefix survives until Life.dispose(). */
  clear(): void {
    this.deaths.fill(-1e9, this.prefix);
    for (let i = this.prefix; i < this.capacity; i++) this.data[i * FX_STRIDE + 3] = -1e6;
    this.buffer.clearUpdateRanges();
    this.buffer.needsUpdate = true;
    this.head = this.used = this.prefix;
    this.mesh.visible = this.prefixLive > 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }
}

// ---------------------------------------------------------------- emitter maths

/** Small deterministic RNG (mulberry32). */
export function makeRng(seed = 1): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MODE_OF: Record<FxBillboard, number> = {
  camera: FX_MODE.camera,
  ground: FX_MODE.ground,
  stretched: FX_MODE.stretched,
  screen: FX_MODE.screen,
  y_axis: FX_MODE.y_axis,
  orbit: FX_MODE.orbit,
};
const ANCHOR_OF: Record<FxAnchor, number> = { world: FX_ANCHOR.world, runner: FX_ANCHOR.runner, gate: FX_ANCHOR.gate };
const DEG = Math.PI / 180;

const colorCache = new Map<string, THREE.Color>();
/** sRGB hex -> linear colour (cached). */
export function linearColor(hex: string): THREE.Color {
  let c = colorCache.get(hex);
  if (!c) {
    c = new THREE.Color(hex); // THREE.Color parses sRGB hex into linear working space
    colorCache.set(hex, c);
  }
  return c;
}

export interface EmitOptions {
  /** Burst count multiplier (footsteps under budget, reduce motion). */
  countScale?: number;
  /** Replaces the emitter's colours (dust per world). */
  tint?: string;
  /** Runner forward velocity (m/s along -z) for `inherit`. */
  runnerSpeed?: number;
  /** Mirror the emitter's z direction (effects that face the camera). */
  mirrorZ?: boolean;
}

/** Live counts and caps for the debug overlay, the play-test and the tests. */
export interface ParticleStats {
  live: number;
  peak: number;
  cap: number;
  lifeReserved: number;
  spawned: number;
  dropped: number;
}

export interface ParticlesOptions {
  /** The tier preset's particleCap. */
  cap: number;
  /** Buffer capacity per system (default: cap). */
  capacity?: number;
  /** Burst count multiplier for the tier (Low: 0.5, for its 0.15-screen overdraw budget). */
  countScale?: number;
}

/** Burst count multiplier per major tier (§3.6: Low has a 0.15-screen overdraw budget). */
export function tierCountScale(major: string): number {
  return major === 'low' ? 0.5 : 1;
}

/** The run's particle systems (one per blend mode) and their shared budget. */
export class Particles {
  readonly alpha: ParticleSystem;
  readonly add: ParticleSystem;
  readonly materials: THREE.ShaderMaterial[];
  private presetCap: number;
  private readonly tierScale: number;
  private scale = 1;
  private lifeReserved = 0;
  private live = 0;
  private peak = 0;
  private spawned = 0;
  private dropped = 0;
  private now = 0;
  private readonly rng = makeRng(0x9e3779b9);
  private readonly rec = blankRecord();

  constructor(
    private readonly scene: THREE.Object3D,
    opts: ParticlesOptions,
  ) {
    registerFxFamily();
    this.presetCap = opts.cap;
    this.tierScale = opts.countScale ?? 1;
    const capacity = Math.max(64, opts.capacity ?? opts.cap);
    const ma = createMaterial<THREE.ShaderMaterial>(FX_FAMILY, { blending: 'alpha', name: 'Fx:alpha' });
    const mb = createMaterial<THREE.ShaderMaterial>(FX_FAMILY, { blending: 'add', name: 'Fx:add' });
    this.materials = [ma, mb];
    this.alpha = new ParticleSystem(ma, capacity, 'fx alpha');
    this.add = new ParticleSystem(mb, capacity, 'fx add');
    this.add.mesh.renderOrder = 21;
    scene.add(this.alpha.mesh, this.add.mesh);
  }

  /** The clock spawns use (visual seconds). */
  get time(): number {
    return this.now;
  }

  /** Effective cap for event particles: tier cap x ladder scale, minus what life reserved. */
  get cap(): number {
    return Math.max(0, particleCapFor(this.presetCap, this.scale) - this.lifeReserved);
  }

  setLadderScale(particleScale: number): void {
    this.scale = particleScale;
  }

  setPresetCap(cap: number): void {
    this.presetCap = cap;
  }

  /** Life.ts reserves its instances out of the same cap. */
  reserveLife(n: number): void {
    this.lifeReserved = Math.max(0, n);
  }

  /** How many more particles fit right now. */
  get room(): number {
    return Math.max(0, this.cap - this.live);
  }

  /** Writes one raw record if the budget allows. Returns false when dropped. */
  spawn(r: ParticleRecord, blend: 'alpha' | 'add' = 'alpha'): boolean {
    if (this.live >= this.cap) {
      this.dropped++;
      return false;
    }
    (blend === 'add' ? this.add : this.alpha).write(r, this.now);
    this.live++;
    this.spawned++;
    if (this.live > this.peak) this.peak = this.live;
    return true;
  }

  /**
   * One burst of an emitter at `origin` (unbent world position; for anchor 'runner' an offset from the
   * runner, for 'gate' x/y absolute and z relative to the gate row). Returns how many were spawned.
   */
  emit(e: FxEmitterDef, origin: { x: number; y: number; z: number }, opts: EmitOptions = {}): number {
    const rnd = this.rng;
    const range = (a: [number, number]): number => a[0] + (a[1] - a[0]) * rnd();
    // tier scale keeps single-particle emitters (rings, pulses) at one
    const want = range(e.count) * (opts.countScale ?? 1);
    let n = e.count[1] <= 1 ? Math.round(want) : Math.max(want > 0 ? 1 : 0, Math.round(want * this.tierScale));
    n = Math.min(n, this.room);
    if (n <= 0) {
      if (e.count[1] > 0 && want > 0) this.dropped += Math.round(want);
      return 0;
    }
    const r = this.rec;
    const off = e.offset ?? [0, 0, 0];
    const dir = e.dir ?? [0, 1, 0];
    const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const mz = opts.mirrorZ ? -1 : 1;
    const dx = dir[0] / dl;
    const dy = dir[1] / dl;
    const dz = (dir[2] / dl) * mz;
    const colors = opts.tint ? [opts.tint] : e.colors;
    const endColor = e.colorEnd ? linearColor(e.colorEnd) : null;
    const intensity = e.blend === 'add' ? (e.intensity ?? 1) : 1;
    const alpha = e.alpha ?? [1, 0];
    const fade = e.fade ?? [0, 0.7];
    const inherit = (e.inherit ?? 0) * (opts.runnerSpeed ?? 0);
    const sh = e.shape;
    const cells = e.cells[1] - e.cells[0] + 1;
    for (let i = 0; i < n; i++) {
      // position in the shape
      let px = 0;
      let py = 0;
      let pz = 0;
      let ox = 0;
      let oy = 0;
      let oz = 0;
      switch (sh.type) {
        case 'sphere':
        case 'hemisphere': {
          const u = rnd() * 2 - 1;
          const th = rnd() * Math.PI * 2;
          const rr = (sh.radius ?? 0.5) * Math.cbrt(rnd());
          const s = Math.sqrt(1 - u * u);
          ox = s * Math.cos(th);
          oy = sh.type === 'hemisphere' ? Math.abs(u) : u;
          oz = s * Math.sin(th);
          px = ox * rr;
          py = oy * rr;
          pz = oz * rr;
          break;
        }
        case 'disc':
        case 'ring': {
          const th = rnd() * Math.PI * 2;
          const rr = (sh.radius ?? 0.5) * (sh.type === 'ring' ? 1 : Math.sqrt(rnd()));
          ox = Math.cos(th);
          oz = Math.sin(th);
          px = ox * rr;
          pz = oz * rr;
          break;
        }
        case 'box': {
          const s = sh.size ?? [0.5, 0.5, 0.5];
          px = (rnd() * 2 - 1) * s[0];
          py = (rnd() * 2 - 1) * s[1];
          pz = (rnd() * 2 - 1) * s[2];
          break;
        }
        default:
          break;
      }
      // velocity: along dir, spread by the shape's outward direction (spheres, rings) or a cone
      const sp = range(e.speedMps);
      let vx = dx;
      let vy = dy;
      let vz = dz;
      if (sh.type === 'cone') {
        const a = (sh.angleDeg ?? 20) * DEG * Math.sqrt(rnd());
        const th = rnd() * Math.PI * 2;
        // perpendicular basis around dir
        const ux = Math.abs(dy) < 0.9 ? 0 : 1;
        const uy = Math.abs(dy) < 0.9 ? 1 : 0;
        let bx = uy * dz - 0 * dy;
        let by = 0 * dx - ux * dz;
        let bz = ux * dy - uy * dx;
        const bl = Math.hypot(bx, by, bz) || 1;
        bx /= bl;
        by /= bl;
        bz /= bl;
        const cx = dy * bz - dz * by;
        const cy = dz * bx - dx * bz;
        const cz = dx * by - dy * bx;
        const s = Math.sin(a);
        const c = Math.cos(a);
        vx = dx * c + (bx * Math.cos(th) + cx * Math.sin(th)) * s;
        vy = dy * c + (by * Math.cos(th) + cy * Math.sin(th)) * s;
        vz = dz * c + (bz * Math.cos(th) + cz * Math.sin(th)) * s;
      } else if (sh.type !== 'point' && sh.type !== 'box') {
        vx = dx * 0.6 + ox * 0.8;
        vy = dy * 0.6 + oy * 0.8;
        vz = dz * 0.6 + oz * 0.8;
        const l = Math.hypot(vx, vy, vz) || 1;
        vx /= l;
        vy /= l;
        vz /= l;
      } else if (sh.type === 'box') {
        // a little spread so boxes do not move as a slab
        vx = dx + (rnd() - 0.5) * 0.6;
        vy = dy + (rnd() - 0.5) * 0.3;
        vz = dz + (rnd() - 0.5) * 0.6;
        const l = Math.hypot(vx, vy, vz) || 1;
        vx /= l;
        vy /= l;
        vz /= l;
      }
      const c0 = linearColor(colors[Math.floor(rnd() * colors.length) % colors.length]);
      const c1 = endColor ?? c0;
      r.x = origin.x + off[0] + px;
      r.y = origin.y + off[1] + py;
      r.z = origin.z + off[2] * mz + pz;
      r.t0 = e.delayS ? this.now + (e.delayS[0] + (e.delayS[1] - e.delayS[0]) * (n > 1 ? i / (n - 1) : 0)) : undefined;
      r.vx = vx * sp;
      r.vy = vy * sp;
      r.vz = vz * sp - inherit;
      r.life = range(e.lifeS);
      r.size = range(e.sizeM);
      r.sizeEnd = e.sizeEnd ?? 1;
      r.rot = e.rotationDeg ? range(e.rotationDeg) * DEG : 0;
      r.spin = e.spinDps ? range(e.spinDps) * DEG : 0;
      r.gravity = e.gravity ?? 0;
      r.drag = e.drag ?? 0;
      if (e.billboard === 'orbit') {
        r.sway = (e.orbit ?? [0.4, 1])[0];
        r.flutterHz = (e.orbit ?? [0.4, 1])[1];
      } else {
        r.sway = e.sway ?? 0;
        r.flutterHz = e.flutterHz ?? 0;
      }
      r.r0 = c0.r * intensity;
      r.g0 = c0.g * intensity;
      r.b0 = c0.b * intensity;
      r.a0 = alpha[0];
      r.r1 = c1.r * intensity;
      r.g1 = c1.g * intensity;
      r.b1 = c1.b * intensity;
      r.a1 = alpha[1];
      if (e.frameMode === 'over_life') {
        r.cell = e.cells[0];
        r.frames = cells;
      } else {
        r.cell = e.frameMode === 'random' ? e.cells[0] + Math.floor(rnd() * cells) : e.cells[0];
        r.frames = 1;
      }
      // orbit stars are spread evenly around the circle
      r.seed = e.billboard === 'orbit' ? i / n : rnd();
      r.mode = MODE_OF[e.billboard];
      r.fadeIn = fade[0];
      r.fadeOut = fade[1];
      r.stretch = e.stretch ?? 1;
      r.anchor = ANCHOR_OF[e.anchor ?? 'world'];
      r.soft = !!e.soft;
      this.spawn(r, e.blend);
    }
    return n;
  }

  /** Per rendered frame: clocks, anchors, uploads, live count. */
  update(time: number, runner: { x: number; y: number; z: number }, gateZ: number | null): void {
    this.now = time;
    const u = FxUniforms;
    u.uFxTime.value = time;
    u.uAnchorRunner.value.set(runner.x, runner.y, runner.z);
    // With no row on screen (dismissed after its hold), gate effects keep riding where the answered
    // row rode: GATE.endDistance (2.4 m) ahead of the runner, so the hint sparkles stay in view.
    u.uAnchorGateZ.value = gateZ ?? runner.z - 2.4;
    this.live = this.alpha.flush(time) + this.add.flush(time);
  }

  /** The gate row's z now (for spawning gate-anchored effects as offsets). */
  get gateZ(): number {
    return FxUniforms.uAnchorGateZ.value;
  }

  stats(): ParticleStats {
    return { live: this.live + this.lifeReserved, peak: this.peak + this.lifeReserved, cap: particleCapFor(this.presetCap, this.scale), lifeReserved: this.lifeReserved, spawned: this.spawned, dropped: this.dropped };
  }

  /** Screen coverage of every live event particle (both systems), §3.6 overdraw budget. */
  coverage(camera: THREE.PerspectiveCamera): number {
    return this.alpha.coverage(this.now, camera) + this.add.coverage(this.now, camera);
  }

  /** Live event particles only (no life), at the last update. */
  get liveEvents(): number {
    return this.live;
  }

  clear(): void {
    this.alpha.clear();
    this.add.clear();
    this.live = 0;
  }

  dispose(): void {
    this.alpha.dispose();
    this.add.dispose();
    for (const m of this.materials) m.dispose();
    void this.scene;
  }
}
