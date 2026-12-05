// Space zone module (WP13; DESIGN Ã‚Â§10.5 "Moonbase expressway", Ã‚Â§20). Only what world.json cannot express:
//   - material swaps on the streamed chunks: 'lane_strip' -> LaneStripMaterial (violet, scrolling toward the
//     camera; never cyan, R3) and 'holo' -> the SpaceFx hologram shader (the arch ribbons every 48 m);
//   - floating moon rocks turning slowly beside the deck (one instanced draw, recycled ahead of the runner);
//   - the asteroid belt: 200 small rocks in one draw, a sky band that follows the camera;
//   - the ringed gas giant (band and storm shader, rim scattering), its rings and the twin moons around the camera;
//   - the station ring landmark (world.json landmarks 'station') turning about its hub;
//   - the S3 rocket (world.json mover 'space_rocket'): it lifts off as the runner approaches the pad, with a
//     flame, a smoke cloud on the pad and a contrail. A friendly, slow launch; nothing enters the camera-to-gate
//     volume (|x| <= 5.2 m, below 5.5 m): rocks stay at |x| >= 12 m, the pad and its smoke at x >= 16 m.
// Every material is created in init() (before the level warm-up) and every mesh is in the scene by then, so the
// warm-up compiles them: the zone adds two programs (SpaceFx, LaneStrip); the rocks reuse the pool's
// instanced WorldMaterial program and the smoke the shared Sprite program.
import * as THREE from 'three';
import { getRenderHost } from '../../../gfx/RenderHost';
import { createMaterial } from '../../../materials/MaterialFactory';
import { FAMILY } from '../../../materials/families';
import { spriteGeometry } from '../../../materials/families/Sprites';
import type { LaneStripParams } from '../../../materials/families/Surface';
import type { WorldParams } from '../../../materials/families/World';
import { loadNoiseSet } from '../../../materials/textures';
import { drop } from '../../Curve';
import { resolvePackPath } from '../../pack/load';
import type { ZoneContext, ZoneFrame, ZoneModule, ZoneModuleFactory } from '../../pack/zone';
import { SPACE_FX_FAMILY, registerSpaceFx, spaceFxUniformsOf, type SpaceFxParams, type SpaceFxUniforms } from './fx';
import { LANE_STRIP_COLOR } from './palette';
import { StaticMeshBatch } from '../../StaticMeshBatch';

export { LANE_STRIP_COLOR, SPACE_ZONE_EMISSIVES } from './palette';

const ROCKET = { name: 'mover:space_rocket', trigger: [40, 150] as const, ignition: 1.6, accel: 7.5, gone: 16 };
const STATION = { name: 'landmark:station', pivot: new THREE.Vector3(0, 260, 0), axis: new THREE.Vector3(0, Math.cos(0.436), Math.sin(0.436)), rate: 0.035 };

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A small jagged rock (icosahedron, displaced), with box UVs; ~80 tris at detail 1. */
export function rockGeometry(seed: number, detail = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const r = rng(seed);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const key = new Map<string, number>();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let f = key.get(k);
    if (f === undefined) {
      f = 0.72 + r() * 0.5;
      key.set(k, f);
    }
    v.multiplyScalar(f);
    v.y *= 0.72;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) * 0.5 + pos.getZ(i) * 0.25, pos.getY(i) * 0.5);
  return g;
}

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  grow: number;
}

class PuffSet {
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.InstancedBufferGeometry;
  private readonly puffs: Puff[] = [];
  private next = 0;

  constructor(readonly n: number, material: THREE.Material, private readonly color: [number, number, number], private readonly opacity: number) {
    this.geometry = spriteGeometry(n);
    const rect = this.geometry.getAttribute('aRect') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < n; i++) rect.setXYZW(i, 0.5, 0, 0.75, 1); // noise flares.png cell 2: soft disc
    rect.needsUpdate = true;
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    for (let i = 0; i < n; i++) this.puffs.push({ x: 0, y: -1e4, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 0, size: 1, grow: 0 });
    this.write();
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, grow: number): void {
    const p = this.puffs[this.next];
    this.next = (this.next + 1) % this.n;
    Object.assign(p, { x, y, z, vx, vy, vz, age: 0, life, size, grow });
  }

  clear(): void {
    for (const p of this.puffs) p.life = 0;
    this.write();
  }

  update(dt: number): void {
    for (const p of this.puffs) {
      if (p.life <= 0) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.life = 0;
        continue;
      }
      const drag = Math.exp(-dt * 0.6);
      p.vx *= drag;
      p.vz *= drag;
      p.vy = p.vy * drag + 0.25 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.size += p.grow * dt;
    }
    this.write();
  }

  private write(): void {
    const c = this.geometry.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
    const s = this.geometry.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    const col = this.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    let visible = false;
    for (let i = 0; i < this.n; i++) {
      const p = this.puffs[i];
      if (p.life <= 0) {
        c.setXYZ(i, 0, -1e4, 0);
        col.setXYZW(i, 0, 0, 0, 0);
        continue;
      }
      const t = p.age / p.life;
      visible = true;
      const a = this.opacity * Math.min(1, t * 6) * (1 - t) * (1 - t);
      c.setXYZ(i, p.x, p.y, p.z);
      s.setXY(i, p.size, p.size);
      col.setXYZW(i, this.color[0], this.color[1], this.color[2], a);
    }
    c.needsUpdate = s.needsUpdate = col.needsUpdate = true;
    this.mesh.visible = visible;
  }
}

class SpaceZone implements ZoneModule {
  private ctx: ZoneContext | null = null;
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly objects: THREE.Object3D[] = [];
  private laneStrip: THREE.Material | null = null;
  private holo: THREE.Material | null = null;
  private laneBatch: StaticMeshBatch | null = null;
  private holoBatch: StaticMeshBatch | null = null;
  private curtains: SpaceFxUniforms | null = null;
  private readonly swapped = new WeakSet<THREE.Object3D>();
  private streamerGroup: THREE.Object3D | null = null;
  private precompile: THREE.Group | null = null;
  // floating rocks
  private floating: THREE.InstancedMesh | null = null;
  private readonly floatSlots: Array<{ x: number; y: number; z: number; dz: number; s: number; axis: THREE.Vector3; spin: number; phase: number }> = [];
  private readonly floatSpan = 300;
  // asteroid belt
  private belt: THREE.InstancedMesh | null = null;
  private readonly beltSlots: Array<{ az: number; el: number; dist: number; s: number; axis: THREE.Vector3; spin: number }> = [];
  // sky objects
  private sky: THREE.Group | null = null;
  // rocket
  private rocket: THREE.Object3D | null = null;
  private flame: THREE.Mesh | null = null;
  private smoke: PuffSet | null = null;
  private trail: PuffSet | null = null;
  private launch = { anchorZ: NaN, t: -1, emitT: 0, done: false };
  private station: THREE.Object3D | null = null;
  private stationAngle = 0;
  private frames = 0;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();

  async init(ctx: ZoneContext): Promise<void> {
    this.ctx = ctx;
    registerSpaceFx();
    const fx = (p: SpaceFxParams): THREE.ShaderMaterial => {
      const m = createMaterial<THREE.ShaderMaterial>(SPACE_FX_FAMILY, p);
      this.owned.push(m);
      return m;
    };
    this.holo = fx({ mode: 'holo', intensity: 1.6, name: 'space holo' });
    this.laneStrip = createMaterial(FAMILY.LaneStrip, { color: LANE_STRIP_COLOR, intensity: 3.0, speed: 7, spacing: 4, chevrons: 0 } satisfies LaneStripParams);
    this.owned.push(this.laneStrip);

    // Precompile meshes for the swapped-in materials (the warm-up compiles visible scene objects).
    this.precompile = new THREE.Group();
    this.precompile.position.set(0, -10000, 0);
    const pg = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    pg.setAttribute('uv1', pg.getAttribute('uv').clone());
    this.owned.push(pg);
    this.precompile.add(new THREE.Mesh(pg, this.holo), new THREE.Mesh(pg, this.laneStrip));
    ctx.scene.add(this.precompile);

    const [noise, rockTex] = await Promise.all([
      loadNoiseSet('./').catch(() => null),
      this.rockTexture(ctx).catch(() => null),
    ]);
    if (this.ctx !== ctx) return;
    const rockMat = createMaterial(FAMILY.World, {
      uv: 'mesh',
      flat: !rockTex,
      tile: 1,
      maps: rockTex ? { albedo: rockTex } : undefined,
      color: rockTex ? 0xffffff : new THREE.Color(0.2, 0.19, 0.18),
      roughness: 0.92,
      name: 'space rocks (zone)',
    } satisfies WorldParams);
    this.owned.push(rockMat);
    const major = getRenderHost()?.preset.major ?? 'medium';
    this.buildFloating(ctx, rockMat, major === 'low' ? 10 : major === 'medium' ? 18 : 26);
    this.buildBelt(ctx, rockMat, major === 'low' ? 80 : 200);
    this.buildSky(ctx, fx);
    if (major !== 'low') {
      const geometry = new THREE.PlaneGeometry(2, 2);
      const material = fx({ mode: 'skyCurtains', name: 'space aurora and meteors' });
      const sheet = new THREE.Mesh(geometry, material);
      sheet.name = 'space:aurora';
      sheet.frustumCulled = false;
      sheet.renderOrder = 1;
      this.curtains = spaceFxUniformsOf(material);
      this.owned.push(geometry);
      this.add(sheet);
    }
    this.buildRocketFx(ctx, fx, noise?.flares ?? null);
  }

  private async rockTexture(ctx: ZoneContext): Promise<THREE.Texture | null> {
    const t = ctx.pack.materials.rocks?.textures?.albedo;
    if (!t) return null;
    const tex = await ctx.loaders.loadKTX2(resolvePackPath(ctx.packUrl, t), 'prop');
    if (this.ctx !== ctx) {
      tex.dispose();
      return null;
    }
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    this.owned.push(tex);
    return tex;
  }

  private add(o: THREE.Object3D): void {
    this.ctx!.scene.add(o);
    this.objects.push(o);
  }

  private buildFloating(ctx: ZoneContext, mat: THREE.Material, n: number): void {
    const geo = rockGeometry(11, 2);
    this.owned.push(geo);
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.frustumCulled = false;
    im.name = 'space:floatingRocks';
    const r = rng(4242);
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const size = 1.6 + r() * 6.5;
      // Vertex radii reach 1.22 units before scaling. Allow for every rotation.
      const nearEdge = Math.max(12, 5.3 + 1.22 * size);
      this.floatSlots.push({
        x: side * (nearEdge + r() * 50),
        y: 7 + r() * 34,
        z: NaN,
        dz: -(i / n) * this.floatSpan + 20,
        s: size,
        axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: (0.05 + r() * 0.15) * (r() < 0.5 ? -1 : 1),
        phase: r() * 6.28,
      });
    }
    this.floating = im;
    this.add(im);
    this.placeFloating(0, 0);
    void ctx;
  }

  private buildBelt(ctx: ZoneContext, mat: THREE.Material, n: number): void {
    const geo = rockGeometry(29, 0);
    this.owned.push(geo);
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.frustumCulled = false;
    im.name = 'space:asteroidBelt';
    const r = rng(777);
    for (let i = 0; i < n; i++) {
      const az = -1.5 + (i / n) * 3.0 + (r() - 0.5) * 0.05;
      this.beltSlots.push({
        az,
        el: 0.2 + 0.16 * Math.sin(az * 0.9 + 0.6) + (r() - 0.5) * 0.06,
        dist: 205 + r() * 40,
        s: 0.6 + r() * r() * 3.2,
        axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        spin: 0.1 + r() * 0.4,
      });
    }
    this.belt = im;
    this.add(im);
    void ctx;
  }

  private buildSky(ctx: ZoneContext, fx: (p: SpaceFxParams) => THREE.ShaderMaterial): void {
    const g = new THREE.Group();
    g.name = 'space:sky';
    const planetGeo = new THREE.SphereGeometry(1, 48, 32);
    const ringGeo = new THREE.RingGeometry(1.35, 2.35, 96, 1);
    // RingGeometry UVs are planar: replace u with the radial coordinate (0 inner .. 1 outer)
    const rp = ringGeo.getAttribute('position') as THREE.BufferAttribute;
    const ru = ringGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < rp.count; i++) ru.setXY(i, (Math.hypot(rp.getX(i), rp.getY(i)) - 1.35) / 1.0, 0.5);
    const moonGeo = new THREE.SphereGeometry(1, 24, 16);
    this.owned.push(planetGeo, ringGeo, moonGeo);
    const planet = new THREE.Mesh(planetGeo, fx({ mode: 'planet', colorA: new THREE.Color(0.86, 0.74, 0.56), colorB: new THREE.Color(0.42, 0.3, 0.26), intensity: 1.1, name: 'gas giant' }));
    const rings = new THREE.Mesh(ringGeo, fx({ mode: 'ring', colorA: new THREE.Color(0.8, 0.72, 0.6), colorB: new THREE.Color(0.45, 0.4, 0.42), intensity: 0.9, name: 'gas giant rings' }));
    rings.rotation.set(-Math.PI / 2 + 0.38, 0.0, 0.32);
    rings.renderOrder = 2;
    const giant = new THREE.Group();
    giant.add(planet, rings);
    giant.userData.dir = new THREE.Vector3(-0.55, 0.42, -0.72).normalize();
    giant.userData.dist = 150;
    giant.userData.size = 22;
    const moonMat = fx({ mode: 'moon', colorA: new THREE.Color(0.55, 0.53, 0.52), intensity: 1.0, name: 'moons' });
    const moonA = new THREE.Mesh(moonGeo, moonMat);
    moonA.userData = { dir: new THREE.Vector3(0.42, 0.5, -0.76).normalize(), dist: 175, size: 5.5 };
    const moonB = new THREE.Mesh(moonGeo, moonMat);
    moonB.userData = { dir: new THREE.Vector3(0.6, 0.36, -0.71).normalize(), dist: 180, size: 3.2 };
    for (const o of [giant, moonA, moonB]) {
      // These unbent sky meshes have ordinary sphere/ring bounds. In portrait
      // views several are entirely outside the camera; do not draw them anyway.
      o.traverse((c) => (c.frustumCulled = true));
      g.add(o);
    }
    this.sky = g;
    this.add(g);
    this.placeSky();
    void ctx;
  }

  private buildRocketFx(ctx: ZoneContext, fx: (p: SpaceFxParams) => THREE.ShaderMaterial, flares: THREE.Texture | null): void {
    const flameGeo = new THREE.ConeGeometry(1.1, 9, 16, 4, true);
    flameGeo.rotateX(Math.PI); // tip down
    flameGeo.translate(0, -1.4 - 4.5, 0);
    // uv.y: 0 at the nozzle (top of the inverted cone) .. 1 at the tip
    const fp = flameGeo.getAttribute('position') as THREE.BufferAttribute;
    const fu = flameGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < fp.count; i++) fu.setY(i, Math.min(1, Math.max(0, (-1.4 - fp.getY(i)) / 9)));
    this.owned.push(flameGeo);
    this.flame = new THREE.Mesh(flameGeo, fx({ mode: 'flame', intensity: 3.0, name: 'rocket flame' }));
    this.flame.frustumCulled = false;
    this.flame.visible = true; // visible for the warm-up; hidden after the first update
    this.flame.position.set(0, -10000, 0);
    this.add(this.flame);
    const smokeMat = createMaterial<THREE.ShaderMaterial>(FAMILY.ParticleBase, { blending: 'alpha', map: flares, nearFade: [1.5, 6], name: 'rocket smoke' });
    this.owned.push(smokeMat);
    this.smoke = new PuffSet(56, smokeMat, [0.78, 0.76, 0.8], 0.75);
    this.trail = new PuffSet(80, smokeMat, [0.85, 0.83, 0.9], 0.55);
    this.owned.push(this.smoke.geometry, this.trail.geometry);
    this.add(this.smoke.mesh);
    this.add(this.trail.mesh);
    void ctx;
  }

  // ------------------------------------------------------------------ per frame

  update(dt: number, frame: ZoneFrame): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.frames++;
    if (this.precompile && this.frames > 1) {
      this.precompile.removeFromParent();
      this.precompile = null;
    }
    const rz = frame.runnerPos.z;
    if (this.curtains) {
      if (!frame.reduceMotion) this.curtains.uSkyTime.value += dt;
      this.curtains.uWarp.value = frame.reduceMotion || frame.questionActive ? 0 : THREE.MathUtils.clamp((frame.speed - 16) / 5, 0, 1);
    }
    this.swapChunkMaterials(ctx);
    this.laneBatch?.sync();
    this.holoBatch?.sync();
    this.placeFloating(frame.time, rz);
    if (this.frames % 2 === 0) this.placeBelt(frame.time, rz);
    this.placeSky();
    this.turnStation(dt, ctx);
    this.updateRocket(dt, rz, ctx);
  }

  /** LaneStrip and hologram materials onto newly placed chunks (chunk meshes are named by the streamer). */
  private swapChunkMaterials(ctx: ZoneContext): void {
    this.streamerGroup ??= ctx.scene.getObjectByName('ChunkStreamer') ?? null;
    const g = this.streamerGroup;
    if (!g) return;
    for (const root of g.children) {
      if (this.swapped.has(root)) continue;
      this.swapped.add(root);
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const name = (mesh.material as THREE.Material | undefined)?.name ?? '';
        if (name === 'track lane_strip' && this.laneStrip) {
          mesh.material = this.laneStrip;
          this.laneBatch ??= new StaticMeshBatch(ctx.scene,this.laneStrip,'space lane batch');
          this.laneBatch.add(mesh);
        }
        else if (name === 'structure holo' && this.holo) {
          mesh.material = this.holo;
          mesh.renderOrder = 5;
          this.holoBatch ??= new StaticMeshBatch(ctx.scene,this.holo,'space hologram batch',5);
          this.holoBatch.add(mesh);
        }
      });
    }
  }

  private placeFloating(time: number, rz: number): void {
    const im = this.floating;
    if (!im) return;
    for (let i = 0; i < this.floatSlots.length; i++) {
      const s = this.floatSlots[i];
      // world-fixed z (dz is the offset from the runner at the first placement), recycled ahead
      if (Number.isNaN(s.z)) s.z = rz + s.dz;
      while (s.z > rz + 40) s.z -= this.floatSpan;
      while (s.z < rz + 40 - this.floatSpan) s.z += this.floatSpan;
      const z = s.z;
      this.q.setFromAxisAngle(s.axis, s.phase + time * s.spin);
      this.v.set(s.x, s.y + Math.sin(time * 0.3 + s.phase) * 0.6, z);
      this.sc.setScalar(s.s);
      im.setMatrixAt(i, this.m4.compose(this.v, this.q, this.sc));
    }
    im.instanceMatrix.needsUpdate = true;
  }

  private placeBelt(time: number, rz: number): void {
    const im = this.belt;
    const cam = this.ctx?.camera;
    if (!im || !cam) return;
    const c = cam.position;
    for (let i = 0; i < this.beltSlots.length; i++) {
      const s = this.beltSlots[i];
      const az = s.az + time * 0.004;
      const ce = Math.cos(s.el);
      const x = c.x + Math.sin(az) * ce * s.dist;
      const z = c.z - Math.cos(az) * ce * s.dist;
      // L4-like: cancel the GPU curve drop at the instance's distance ahead of the runner
      const y = c.y + Math.sin(s.el) * s.dist + drop(rz - z);
      this.q.setFromAxisAngle(s.axis, time * s.spin);
      this.v.set(x, y, z);
      this.sc.setScalar(s.s);
      im.setMatrixAt(i, this.m4.compose(this.v, this.q, this.sc));
    }
    im.instanceMatrix.needsUpdate = true;
  }

  private placeSky(): void {
    const g = this.sky;
    const cam = this.ctx?.camera;
    if (!g || !cam) return;
    for (const o of g.children) {
      const d = o.userData as { dir: THREE.Vector3; dist: number; size: number };
      o.position.copy(cam.position).addScaledVector(d.dir, d.dist);
      o.scale.setScalar(d.size);
    }
  }

  private turnStation(dt: number, ctx: ZoneContext): void {
    if (!this.station) {
      const root = ctx.scene.getObjectByName(STATION.name);
      this.station = root?.children[0] ?? null;
      if (!this.station) return;
    }
    this.stationAngle += dt * STATION.rate;
    this.q.setFromAxisAngle(STATION.axis, this.stationAngle);
    this.station.quaternion.copy(this.q);
    this.station.position.copy(STATION.pivot).sub(this.v.copy(STATION.pivot).applyQuaternion(this.q));
  }

  private updateRocket(dt: number, rz: number, ctx: ZoneContext): void {
    this.rocket ??= ctx.scene.getObjectByName(ROCKET.name) ?? null;
    const rocket = this.rocket;
    const flame = this.flame;
    this.smoke?.update(dt);
    this.trail?.update(dt);
    if (!rocket || !flame) {
      if (flame) flame.visible = false;
      return;
    }
    // Movers placed the rocket on the pad of the nearest S3 occurrence this frame.
    const pad = rocket.position;
    const L = this.launch;
    if (Math.abs(pad.z - L.anchorZ) > 1) {
      L.anchorZ = pad.z;
      L.t = -1;
      L.done = false;
      this.smoke?.clear();
    }
    const ahead = rz - pad.z;
    if (L.t < 0 && !L.done && ahead > ROCKET.trigger[0] && ahead < ROCKET.trigger[1]) L.t = 0;
    let lift = 0;
    let firing = false;
    if (L.t >= 0) {
      L.t += dt;
      const tr = Math.max(0, L.t - ROCKET.ignition);
      lift = 0.5 * ROCKET.accel * tr * tr;
      firing = L.t < ROCKET.gone;
      if (!firing) {
        L.t = -1;
        L.done = true;
      }
      // smoke on the pad during ignition and the first seconds, then the contrail behind the rocket
      L.emitT -= dt;
      if (L.emitT <= 0) {
        L.emitT = 0.07;
        if (L.t < ROCKET.ignition + 3) {
          for (let k = 0; k < 2; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 2.5 + Math.random() * 4;
            this.smoke?.emit(pad.x + Math.cos(a) * 1.5, pad.y + 0.8, pad.z + Math.sin(a) * 1.5, Math.cos(a) * sp, 0.4 + Math.random() * 0.8, Math.sin(a) * sp, 5 + Math.random() * 3, 2.5, 2.2);
          }
        }
        if (lift > 2 && firing) this.trail?.emit(pad.x + (Math.random() - 0.5) * 0.6, pad.y + lift - 6.5, pad.z + (Math.random() - 0.5) * 0.6, 0, -1.5, 0, 9 + Math.random() * 3, 2.2, 1.4);
      }
    }
    if (L.done) {
      rocket.visible = false;
    } else {
      rocket.position.y += lift;
    }
    flame.visible = firing && rocket.visible;
    if (flame.visible) {
      flame.position.copy(rocket.position);
      const s = Math.min(1, (L.t ?? 0) / ROCKET.ignition);
      flame.scale.set(0.6 + 0.4 * s, 0.4 + 0.6 * s, 0.6 + 0.4 * s);
    }
  }

  dispose(): void {
    this.laneBatch?.dispose();this.holoBatch?.dispose();
    this.precompile?.removeFromParent();
    for (const o of this.objects) o.removeFromParent();
    this.objects.length = 0;
    if (this.rocket) this.rocket.visible = false;
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.ctx = null;
  }
}

/** The Space zone: hologram arches, violet lane strips, turning rocks, belt, gas giant, station ring, rocket. */
const createSpaceZone: ZoneModuleFactory = () => new SpaceZone();

export default createSpaceZone;
