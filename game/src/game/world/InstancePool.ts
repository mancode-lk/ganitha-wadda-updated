// Instanced vegetation and props (DESIGN §9.5, §11.2-11.3, §11.6; WP08).
//
// One InstancedMesh per (species, LOD, primitive) and ONE impostor InstancedMesh per world, all with
// frustumCulled = false: the pool culls instead.
//   - Culling runs every 4th frame per species, staggered (species i is culled on frames where
//     frame % 4 == i % 4): bounding sphere (curve drop applied to its centre) against the camera
//     frustum enlarged by 10 %, then a distance bucket: mesh LOD 0, 1, ... or the impostor, with a
//     dithered crossfade band (each instance switches at its own offset inside a 4 m band, so a row
//     of trees never pops at one distance), then compaction into the bucket's instance buffers with
//     addUpdateRange (only the used range is uploaded).
//   - Every mesh LOD of a species shares one instanceMatrix and one instanceParams attribute across
//     its primitives (bark + leaves draw from the same instances).
//   - Density (preset.vegetationDensity x Dynres ladder vegetationScale) thins the 'thin' species by a
//     stable per-instance hash; LOD radii follow the tier (treeLod0Radius / 40) x ladder lodRadiusScale.
//     Counts and uniforms only: never a recompile.
//   - Foliage draws after the opaque world (renderOrder 10 + LOD: front-to-back buckets), impostors last.
//
// Instances come in groups keyed by an integer (a chunk, a far-strip slot or a procedural block) so a
// streamer adds and removes whole chunks: addGroup(key, species, records) / removeGroup(key).
// Record layout (world frame, unbent): REC below, 12 floats per instance.
import * as THREE from 'three';
import { SharedUniforms } from '../gfx/SharedUniforms';

export const REC = { X: 0, Y: 1, Z: 2, YAW: 3, SX: 4, SY: 5, SZ: 6, SUN: 7, SKY: 8, TINT: 9, PHASE: 10, HASH: 11, STRIDE: 12 } as const;

/** Width of the dithered LOD crossfade band (m), DESIGN §9.5 "3-5 m". */
export const CROSSFADE_BAND = 4;

export interface PoolPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Shadow-caster depth material (wind + curve); only used when castShadow is true. */
  depthMaterial?: THREE.Material | null;
  castShadow?: boolean;
}

export interface PoolSpeciesDef {
  key: string;
  /** Mesh LODs, nearest first; each is the list of primitives drawn for an instance. */
  lods: PoolPart[][];
  /** End distance (m) of each mesh LOD at scale 1 of the radii (tier and ladder scale it). */
  lodEnds: number[];
  /** Row in the world impostor atlas, or null: beyond the last LOD the instance is culled. */
  impostorRow: number | null;
  /** Impostors (or, without one, the last mesh LOD) are drawn out to this distance. */
  maxDistance: number;
  /** Bounding radius and height at scale 1 (metres). */
  radius: number;
  height: number;
  /** Undergrowth that the vegetation density thins (ferns, weeds, moss, litter). */
  thin: boolean;
  /** LOD ends grow with the instance scale (species.json distances are for scale 1). */
  scaleEnds?: boolean;
  /** Most instances that can be live at once (sizes the buffers). */
  capacity: number;
}

/** What one cull pass produced (dev page, tests). */
export interface PoolStats {
  live: number;
  drawn: number[];
  impostors: number;
  culled: number;
  draws: number;
}

interface LodBucket {
  meshes: THREE.InstancedMesh[];
  matrix: THREE.InstancedBufferAttribute;
  params: THREE.InstancedBufferAttribute;
  count: number;
  /** Signature of the instance list last uploaded (static instances: same list = same data). */
  sig: number;
  uploadedCount: number;
  /** Signature being accumulated by the current cull. */
  acc: number;
}

interface SpeciesState {
  def: PoolSpeciesDef;
  index: number;
  buckets: LodBucket[];
  groups: Map<number, Float32Array>;
  live: number;
  /** This species' impostor instances of the last cull: 16 matrix + 4 params floats each. */
  imp: Float32Array;
  impCount: number;
}

/**
 * Pure LOD choice (tests): mesh LOD index, -1 = impostor, -2 = culled. Mesh LOD i is drawn while the
 * dithered distance is below ends[i] x scale; beyond the last end an instance is an impostor (when the
 * species has one) out to maxDistance, else it is culled. The dither moves each instance's switch
 * distance by (hash - 0.5) x band.
 */
export function lodBucketFor(distance: number, hash: number, ends: readonly number[], scale: number, hasImpostor: boolean, maxDistance: number, band = CROSSFADE_BAND): number {
  const d = distance + (hash - 0.5) * band;
  for (let i = 0; i < ends.length; i++) if (d < ends[i] * scale) return i;
  return hasImpostor && d < maxDistance ? -1 : -2;
}

/** A stable 0..1 hash of a world position (thinning and the crossfade dither). */
export function positionHash(x: number, z: number, salt = 0): number {
  let h = Math.imul(Math.floor(x * 8.3) ^ 0x27d4eb2d, 0x165667b1) ^ Math.imul(Math.floor(z * 7.7) + salt * 977, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** Column-major instance matrix: translation, yaw about +y, (non-uniform) scale. */
export function writeInstanceMatrix(out: Float32Array, o: number, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  out[o] = c * sx;
  out[o + 1] = 0;
  out[o + 2] = -s * sx;
  out[o + 3] = 0;
  out[o + 4] = 0;
  out[o + 5] = sy;
  out[o + 6] = 0;
  out[o + 7] = 0;
  out[o + 8] = s * sz;
  out[o + 9] = 0;
  out[o + 10] = c * sz;
  out[o + 11] = 0;
  out[o + 12] = x;
  out[o + 13] = y;
  out[o + 14] = z;
  out[o + 15] = 1;
}

export interface InstancePoolOptions {
  scene: THREE.Object3D;
  /** The world impostor material (ImpostorMaterial) and its quad geometry, or null. */
  impostor?: { material: THREE.Material; geometry: THREE.BufferGeometry; capacity: number } | null;
  shadows: boolean;
}

export class InstancePool {
  readonly group = new THREE.Group();
  private readonly species: SpeciesState[] = [];
  private readonly byKey = new Map<string, SpeciesState>();
  private impostorMesh: THREE.InstancedMesh | null = null;
  private impostorParams: THREE.InstancedBufferAttribute | null = null;
  private impostorCapacity = 0;
  private frame = 0;
  private readonly frustum = new THREE.Frustum();
  private readonly projView = new THREE.Matrix4();
  private readonly camPos = new THREE.Vector3();
  /** Density (thin species) and radius scales; WorldRuntime writes them from the tier and the ladder. */
  density = 1;
  radiusScale = 1;
  /** Curve origin (runner z) and strength used for the sphere drop; default: the shared uniforms. */
  curveOriginZ: number | null = null;
  readonly stats: PoolStats = { live: 0, drawn: [0, 0, 0], impostors: 0, culled: 0, draws: 0 };
  private dirtyAll = true;

  constructor(private readonly opts: InstancePoolOptions) {
    this.group.name = 'InstancePool';
    // Every pooled mesh has an identity transform: keep the subtree out of the per-frame
    // updateMatrixWorld walk (the scene graph cost is per object, visible or not).
    this.group.matrixAutoUpdate = false;
    this.group.matrixWorldAutoUpdate = false;
    opts.scene.add(this.group);
    const imp = opts.impostor;
    if (imp && imp.capacity > 0) {
      const geo = imp.geometry;
      this.impostorParams = new THREE.InstancedBufferAttribute(new Float32Array(imp.capacity * 4), 4);
      this.impostorParams.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('instanceParams', this.impostorParams);
      const mesh = new THREE.InstancedMesh(geo, imp.material, imp.capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.renderOrder = 30;
      mesh.name = 'impostors';
      mesh.matrixAutoUpdate = false;
      this.impostorMesh = mesh;
      this.impostorCapacity = imp.capacity;
      this.group.add(mesh);
    }
  }

  /** Registers a species; its meshes are created now (before the warm-up). */
  addSpecies(def: PoolSpeciesDef): void {
    if (this.byKey.has(def.key)) return;
    const cap = Math.max(1, def.capacity);
    const buckets: LodBucket[] = def.lods.map((parts, lod) => {
      const matrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
      matrix.setUsage(THREE.DynamicDrawUsage);
      const params = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
      params.setUsage(THREE.DynamicDrawUsage);
      const meshes = parts.map((p, pi) => {
        p.geometry.setAttribute('instanceParams', params);
        const mesh = new THREE.InstancedMesh(p.geometry, p.material, cap);
        mesh.instanceMatrix = matrix;
        mesh.frustumCulled = false;
        mesh.count = 0;
        mesh.name = `${def.key}#lod${lod}.${pi}`;
        mesh.renderOrder = 10 + lod;
        mesh.matrixAutoUpdate = false;
        mesh.receiveShadow = this.opts.shadows;
        if (p.castShadow && this.opts.shadows && lod === 0) {
          mesh.castShadow = true;
          mesh.layers.enable(2);
          if (p.depthMaterial) mesh.customDepthMaterial = p.depthMaterial;
        }
        this.group.add(mesh);
        mesh.updateMatrixWorld(true);
        return mesh;
      });
      return { meshes, matrix, params, count: 0, sig: -1, uploadedCount: -1, acc: 0 };
    });
    const s: SpeciesState = {
      def,
      index: this.species.length,
      buckets,
      groups: new Map(),
      live: 0,
      imp: new Float32Array(def.impostorRow !== null ? cap * 20 : 0),
      impCount: 0,
    };
    this.species.push(s);
    this.byKey.set(def.key, s);
  }

  hasSpecies(key: string): boolean {
    return this.byKey.has(key);
  }

  /** Adds a group of instances of one species (records: REC layout, world frame, unbent). */
  addGroup(key: number, speciesKey: string, records: Float32Array): void {
    const s = this.byKey.get(speciesKey);
    if (!s || records.length === 0) return;
    const prev = s.groups.get(key);
    if (prev) {
      // Two calls for the same species and group: concatenate.
      const merged = new Float32Array(prev.length + records.length);
      merged.set(prev);
      merged.set(records, prev.length);
      s.groups.set(key, merged);
    } else {
      s.groups.set(key, records);
    }
    // Picked up by the species' next staggered cull (<= 3 frames): groups enter far ahead.
    s.live += records.length / REC.STRIDE;
  }

  /** Removes every instance of a group (all species). */
  removeGroup(key: number): void {
    for (const s of this.species) {
      const r = s.groups.get(key);
      if (!r) continue;
      s.live -= r.length / REC.STRIDE;
      s.groups.delete(key);
    }
  }

  /** Live (resident) instances of a species, or of every species. */
  liveCount(speciesKey?: string): number {
    if (speciesKey) return this.byKey.get(speciesKey)?.live ?? 0;
    let n = 0;
    for (const s of this.species) n += s.live;
    return n;
  }

  /** Every live record of the pool (occluder proxies, tests). */
  forEachInstance(fn: (def: PoolSpeciesDef, rec: Float32Array, o: number) => void): void {
    for (const s of this.species) for (const r of s.groups.values()) for (let o = 0; o < r.length; o += REC.STRIDE) fn(s.def, r, o);
  }

  /** Every 4th frame per species (staggered); `force` culls every species now (load, warm-up). */
  update(camera: THREE.Camera, force = false): void {
    this.frame++;
    camera.updateMatrixWorld();
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    this.camPos.setFromMatrixPosition(camera.matrixWorld);
    const all = force || this.dirtyAll;
    this.dirtyAll = false;
    let impostorsChanged = false;
    for (const s of this.species) {
      if (!all && (this.frame & 3) !== (s.index & 3)) continue;
      this.cullSpecies(s);
      if (s.def.impostorRow !== null) impostorsChanged = true;
    }
    if (impostorsChanged) this.rebuildImpostors();
    this.collectStats();
  }

  private cullSpecies(s: SpeciesState): void {
    const def = s.def;
    const cam = this.camPos;
    const planes = this.frustum.planes;
    const k = SharedUniforms.uCurveK.value;
    const originZ = this.curveOriginZ ?? SharedUniforms.uCurveOriginZ.value;
    const scale = this.radiusScale;
    const density = this.density;
    const hasImp = def.impostorRow !== null && this.impostorMesh !== null;
    const ends = def.lodEnds;
    const maxD = def.maxDistance * Math.max(0.6, Math.min(1.2, scale));
    for (const b of s.buckets) {
      b.count = 0;
      b.acc = 0;
    }
    s.impCount = 0;
    const cap = s.buckets[0]?.matrix.count ?? 0;
    for (const r of s.groups.values()) {
      for (let o = 0; o < r.length; o += REC.STRIDE) {
        const hash = r[o + REC.HASH];
        if (def.thin && hash >= density) continue;
        const x = r[o + REC.X];
        const z = r[o + REC.Z];
        const sMax = Math.max(r[o + REC.SX], r[o + REC.SY], r[o + REC.SZ]);
        const ahead = originZ - z;
        const drop = ahead > 0 ? k * ahead * ahead : 0;
        const cy = r[o + REC.Y] + def.height * 0.5 * r[o + REC.SY] - drop;
        const radius = def.radius * sMax;
        const dx = x - cam.x;
        const dy = cy - cam.y;
        const dz = z - cam.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        // Frustum enlarged by 10 %.
        const slack = radius + 0.1 * dist;
        let inside = true;
        for (let p = 0; p < 6; p++) {
          const pl = planes[p];
          if (pl.normal.x * x + pl.normal.y * cy + pl.normal.z * z + pl.constant < -slack) {
            inside = false;
            break;
          }
        }
        if (!inside) continue;
        // A second hash for the dither, decorrelated from the thinning one.
        const lod = lodBucketFor(Math.max(0, dist - radius * 0.5), (hash * 7.137) % 1, ends, def.scaleEnds ? scale * Math.max(1, sMax) : scale, hasImp, maxD);
        if (lod >= 0) {
          const b = s.buckets[lod];
          if (b.count >= cap) continue;
          writeInstanceMatrix(b.matrix.array as Float32Array, b.count * 16, x, r[o + REC.Y], z, r[o + REC.YAW], r[o + REC.SX], r[o + REC.SY], r[o + REC.SZ]);
          const pa = b.params.array as Float32Array;
          const po = b.count * 4;
          pa[po] = r[o + REC.SUN];
          pa[po + 1] = r[o + REC.SKY];
          pa[po + 2] = r[o + REC.TINT];
          pa[po + 3] = r[o + REC.PHASE];
          b.count++;
          // Order-dependent signature of the list (instances are static: same list, same data).
          b.acc = (b.acc * 31 + Math.floor(hash * 1e6) + Math.floor(z * 16)) % 1e9;
        } else if (lod === -1) {
          if (s.impCount >= cap) continue;
          const io = s.impCount * 20;
          writeInstanceMatrix(s.imp, io, x, r[o + REC.Y], z, r[o + REC.YAW], r[o + REC.SX], r[o + REC.SX], r[o + REC.SX]);
          s.imp[io + 16] = r[o + REC.SUN];
          s.imp[io + 17] = r[o + REC.SKY];
          s.imp[io + 18] = r[o + REC.TINT];
          s.imp[io + 19] = def.impostorRow ?? 0;
          s.impCount++;
        }
      }
    }
    for (const b of s.buckets) {
      for (const m of b.meshes) {
        m.count = b.count;
        m.visible = b.count > 0;
      }
      // Upload only when the visible list changed (most culls keep it: the camera moves slowly
      // relative to the LOD bands), so static vegetation costs no bufferSubData per frame.
      if (b.count > 0 && (b.count !== b.uploadedCount || b.acc !== b.sig)) {
        b.matrix.clearUpdateRanges();
        b.matrix.addUpdateRange(0, b.count * 16);
        b.matrix.needsUpdate = true;
        b.params.clearUpdateRanges();
        b.params.addUpdateRange(0, b.count * 4);
        b.params.needsUpdate = true;
        b.uploadedCount = b.count;
        b.sig = b.acc;
        this.uploads++;
      }
    }
  }

  /** Instance buffer uploads so far (dev stats). */
  uploads = 0;
  private impSig = -1;

  private rebuildImpostors(): void {
    const mesh = this.impostorMesh;
    const params = this.impostorParams;
    if (!mesh || !params) return;
    const ma = mesh.instanceMatrix.array as Float32Array;
    const pa = params.array as Float32Array;
    let n = 0;
    let sig = 0;
    for (const s of this.species) {
      for (let i = 0; i < s.impCount && n < this.impostorCapacity; i++, n++) {
        const io = i * 20;
        ma.set(s.imp.subarray(io, io + 16), n * 16);
        pa[n * 4] = s.imp[io + 16];
        pa[n * 4 + 1] = s.imp[io + 17];
        pa[n * 4 + 2] = s.imp[io + 18];
        pa[n * 4 + 3] = s.imp[io + 19];
        sig = (sig * 31 + Math.floor(s.imp[io + 14] * 16) + Math.floor(s.imp[io + 12] * 16) + s.index) % 1e9;
      }
    }
    mesh.count = n;
    mesh.visible = n > 0;
    if (n > 0 && sig + n * 7 !== this.impSig) {
      this.impSig = sig + n * 7;
      this.uploads++;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, n * 16);
      mesh.instanceMatrix.needsUpdate = true;
      params.clearUpdateRanges();
      params.addUpdateRange(0, n * 4);
      params.needsUpdate = true;
    }
  }

  private collectStats(): void {
    const st = this.stats;
    st.live = 0;
    st.drawn = [0, 0, 0];
    st.draws = 0;
    for (const s of this.species) {
      st.live += s.live;
      s.buckets.forEach((b, i) => {
        st.drawn[Math.min(2, i)] += b.count;
        if (b.count > 0) st.draws += b.meshes.length;
      });
    }
    st.impostors = this.impostorMesh?.count ?? 0;
    if (st.impostors > 0) st.draws++;
    st.culled = st.live - st.drawn.reduce((a, b) => a + b, 0) - st.impostors;
  }

  /** Makes every mesh visible with one instance at the origin far below (warm-up compiles them all). */
  showAllForWarmUp(): () => void {
    const touched: Array<[THREE.InstancedMesh, number, boolean]> = [];
    const prep = (m: THREE.InstancedMesh): void => {
      touched.push([m, m.count, m.visible]);
      if (m.count === 0) {
        const a = m.instanceMatrix.array as Float32Array;
        writeInstanceMatrix(a, 0, 0, -5000, 0, 0, 0.001, 0.001, 0.001);
        m.instanceMatrix.needsUpdate = true;
        m.count = 1;
      }
      m.visible = true;
    };
    for (const s of this.species) for (const b of s.buckets) for (const m of b.meshes) prep(m);
    if (this.impostorMesh) prep(this.impostorMesh);
    return () => {
      for (const [m, count, visible] of touched) {
        m.count = count;
        m.visible = visible && count > 0;
      }
      // The dummy instance overwrote slot 0 of empty buckets: force fresh uploads.
      for (const s of this.species) for (const b of s.buckets) b.uploadedCount = -1;
      this.impSig = -1;
      this.dirtyAll = true;
    };
  }

  dispose(): void {
    this.group.removeFromParent();
    const geos = new Set<THREE.BufferGeometry>();
    for (const s of this.species) {
      for (const b of s.buckets) {
        for (const m of b.meshes) {
          geos.add(m.geometry);
          m.dispose();
        }
      }
    }
    if (this.impostorMesh) {
      geos.add(this.impostorMesh.geometry);
      this.impostorMesh.dispose();
    }
    for (const g of geos) g.dispose();
    this.species.length = 0;
    this.byKey.clear();
  }
}
