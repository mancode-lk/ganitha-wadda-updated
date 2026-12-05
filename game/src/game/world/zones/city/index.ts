// City zone module (WP12; DESIGN §10.3 "Colombo-inspired seaside city", §8.2 EmissiveWindow, §20).
//
// Everything placeable is pack data (public/worlds/city/world.json): the shophouses, lamps, neon signs, the
// viaduct and its train, the side-road traffic (movers), the sea (the 'ocean' block, WP10) and the lamp and neon
// positions for the dusk streaks ('lamps', WP10 LampStreaks). This module adds the two things the generic data
// cannot express:
//   1. Dusk: MaterialUniforms.uDusk = 1 on the finale sky (levels 28-30), 0 otherwise, so EmissiveWindow facades
//      light their random windows (the shared uniform is restored to 0 on dispose).
//   2. The L3 tower band (DESIGN §10.3 L3): modern towers 40-100 m to the left, behind the shophouse rows, drawn
//      with the EmissiveWindow family and the window atlas the pack ships (world.json towers.atlas: a 4 x 4 grid
//      of window cells, one cell = 3 x 3.6 m of facade). Two strips of 256 m leapfrog ahead of the runner (two
//      draws, one program). Geometry is built here in world space (x, y, z) and bent on the GPU by the family's
//      curve chunk (never on the CPU). The sea is on the right, so the band is on the left only.
import * as THREE from 'three';
import { createMaterial } from '../../../materials/MaterialFactory';
import { FAMILY } from '../../../materials/families';
import { MaterialUniforms } from '../../../materials/uniforms';
import { resolvePackPath } from '../../pack/load';
import type { ZoneContext, ZoneFrame, ZoneModule, ZoneModuleFactory } from '../../pack/zone';

/** Id of the City pack folder (public/worlds/city/). */
export const CITY_ZONE_ID = 'city';

/** world.json 'towers' block written by scripts/world/finish_pack_beach_city.mjs. */
export interface CityTowersDef {
  atlas: string;
  /** Window cells per atlas (columns, rows). */
  atlasCells: [number, number];
  /** Facade metres per window cell (across, up). */
  cellMetres: [number, number];
  litFraction: number;
  /** |x| range of the band (left side). */
  x: [number, number];
  height: [number, number];
  seed: number;
}

const STRIP = 256;

/** Small deterministic PRNG (mulberry32), so every level shows the same skyline. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One 256 m strip of towers in strip-local coordinates (z from 0 down to -256): boxes with four facades and a flat
 * roof. Facade UVs are in window cells (u = metres across / cell width, v = metres up / cell height), so the
 * EmissiveWindow grid (1 x 1 per UV unit) lands one window per cell; roofs sample a frame texel (never lit).
 * Pure (tests).
 */
export function towerStripGeometry(def: CityTowersDef, seed: number): THREE.BufferGeometry {
  const r = rng(seed);
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const [cw, chh] = def.cellMetres;
  const quad = (p: number[][], n: number[], uvs: number[][]): void => {
    const base = pos.length / 3;
    for (let i = 0; i < 4; i++) {
      pos.push(p[i][0], p[i][1], p[i][2]);
      nrm.push(n[0], n[1], n[2]);
      uv.push(uvs[i][0], uvs[i][1]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  let z = -4;
  while (z > -STRIP + 12) {
    const w = 14 + r() * 14; // along z
    const d = 14 + r() * 12; // along x
    const h = def.height[0] + Math.pow(r(), 1.6) * (def.height[1] - def.height[0]);
    const xNear = -(def.x[0] + r() * 18);
    const x0 = Math.max(-def.x[1], xNear - d);
    const x1 = xNear;
    const z0 = z;
    const z1 = z - w;
    // snap the height to whole floors so the top row of windows is complete
    const hh = Math.max(chh * 4, Math.round(h / chh) * chh);
    const ou = r() * 4; // atlas column offset per tower
    // +x face (toward the road), -x face, +z face, -z face
    quad([[x1, 0, z0], [x1, 0, z1], [x1, hh, z1], [x1, hh, z0]], [1, 0, 0], [[ou, 0], [ou + w / cw, 0], [ou + w / cw, hh / chh], [ou, hh / chh]]);
    quad([[x0, 0, z1], [x0, 0, z0], [x0, hh, z0], [x0, hh, z1]], [-1, 0, 0], [[ou, 0], [ou + w / cw, 0], [ou + w / cw, hh / chh], [ou, hh / chh]]);
    quad([[x0, 0, z0], [x1, 0, z0], [x1, hh, z0], [x0, hh, z0]], [0, 0, 1], [[ou, 0], [ou + d / cw, 0], [ou + d / cw, hh / chh], [ou, hh / chh]]);
    quad([[x1, 0, z1], [x0, 0, z1], [x0, hh, z1], [x1, hh, z1]], [0, 0, -1], [[ou, 0], [ou + d / cw, 0], [ou + d / cw, hh / chh], [ou, hh / chh]]);
    quad([[x0, hh, z0], [x1, hh, z0], [x1, hh, z1], [x0, hh, z1]], [0, 1, 0], [[0.05, 0.05], [0.05, 0.05], [0.05, 0.05], [0.05, 0.05]]);
    z = z1 - (4 + r() * 10);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

class CityZone implements ZoneModule {
  private readonly meshes: THREE.Mesh[] = [];
  private material: THREE.Material | null = null;
  private texture: THREE.Texture | null = null;
  private geometries: THREE.BufferGeometry[] = [];
  private priorDusk = 0;
  private stripIndex: number[] = [];
  private disposed = false;

  async init(ctx: ZoneContext): Promise<void> {
    this.priorDusk = MaterialUniforms.uDusk.value;
    MaterialUniforms.uDusk.value = ctx.sky === 'finale' ? 1 : 0;
    const def = (ctx.pack as unknown as { towers?: CityTowersDef }).towers;
    if (!def) return;
    try {
      const tex = await ctx.loaders.loadKTX2(resolvePackPath(ctx.packUrl, def.atlas), 'prop');
      if (this.disposed) {
        tex.dispose();
        return;
      }
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.needsUpdate = true;
      this.texture = tex;
    } catch (e) {
      if (this.disposed) return;
      console.warn('[city] window atlas', e);
    }
    this.material = createMaterial(FAMILY.EmissiveWindow, {
      albedo: this.texture,
      grid: [1, 1],
      tile: [1 / def.atlasCells[0], 1 / def.atlasCells[1]],
      litFraction: def.litFraction,
      windowColor: 0xffc27a,
      intensity: 2.6,
    });
    for (let i = 0; i < 2; i++) {
      const g = towerStripGeometry(def, def.seed + i * 101);
      this.geometries.push(g);
      const m = new THREE.Mesh(g, this.material);
      m.name = `city towers ${i}`;
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = false;
      m.matrixAutoUpdate = false;
      this.meshes.push(m);
      this.stripIndex.push(Number.NaN);
      ctx.scene.add(m);
    }
    this.place(0);
  }

  /** Strip s covers world z = 60 - s * STRIP .. 60 - (s + 1) * STRIP. The runner's strip and the next are drawn;
   *  mesh (s mod 2) serves strip s, so the two meshes leapfrog. */
  private place(runnerZ: number): void {
    const k = Math.floor((60 - runnerZ) / STRIP);
    for (const s of [k, k + 1]) {
      const i = ((s % 2) + 2) % 2;
      const m = this.meshes[i];
      if (!m || this.stripIndex[i] === s) continue;
      this.stripIndex[i] = s;
      m.position.set(0, 0, 60 - s * STRIP);
      m.updateMatrix();
    }
  }

  update(_dt: number, frame: ZoneFrame): void {
    if (this.meshes.length) this.place(frame.runnerPos.z);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const m of this.meshes) m.removeFromParent();
    this.meshes.length = 0;
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
    this.material?.dispose();
    this.material = null;
    this.texture?.dispose();
    this.texture = null;
    MaterialUniforms.uDusk.value = this.priorDusk;
  }
}

const createCityZone: ZoneModuleFactory = () => new CityZone();

export default createCityZone;
