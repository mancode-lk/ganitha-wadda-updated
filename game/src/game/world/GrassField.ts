// GPU grass (DESIGN §11.5; WP08 owns the blade geometry, WP05's GrassMaterial the shader).
// Two InstancedMeshes (the two nearest chunks, so <= 2 draws), each a grid of 64-blade patches laid
// out in the chunk frame beside the corridor (patch centres from |x| = 5.6 m outward, so no root is
// inside |x| <= 4.6 m; the shader also rejects them). The vertex shader reads the chunk mask (R grass
// density) and the planar lightmap at the blade root, applies wind, pushes blades away within 1.2 m
// of the runner and thins them with distance (reach per tier). Columns per side follow the tier's
// blade count (Medium 8k: 1 column, High 20k: 3, Ultra 36k: 6); the Dynres ladder's grassScale
// trims the outer columns first (instance count only). Off where preset.grass is null (Low, Lite).
import * as THREE from 'three';
import { createMaterial } from '../materials/MaterialFactory';
import { FAMILY } from '../materials/families';
import { grassPatchGeometry, grassUniformsOf } from '../materials/families/Grass';
import { MaterialUniforms } from '../materials/uniforms';
import type { LightmapBinding } from '../materials/families/World';
import type { GrassPalette } from './pack/types';

export const GRASS_PATCH = { blades: 64, size: 2, firstCentre: 5.6 } as const;

export interface GrassSlotSource {
  mask: THREE.Texture;
  /** Mask rectangle in the chunk frame: x range and length (rows start at the chunk start). */
  maskX: [number, number];
  length: number;
  lightmap: LightmapBinding | null;
}

/** Patch columns per side for a tier's blade budget over two chunks of `length` m. */
export function grassColumns(blades: number, length = 48): number {
  const rows = Math.round(length / GRASS_PATCH.size);
  const perColumnPair = 2 * rows * GRASS_PATCH.blades; // both sides
  return Math.max(1, Math.min(8, Math.round(blades / (2 * perColumnPair))));
}

export class GrassField {
  readonly meshes: THREE.InstancedMesh[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly geometry: THREE.BufferGeometry;
  private readonly total: number;
  private readonly slotZ: Array<number | null> = [null, null];
  readonly columns: number;

  constructor(
    scene: THREE.Object3D,
    o: { blades: number; reach: number; palette?: GrassPalette | null; length?: number; seed?: number },
  ) {
    const length = o.length ?? 48;
    this.columns = grassColumns(o.blades, length);
    const rows = Math.round(length / GRASS_PATCH.size);
    this.geometry = grassPatchGeometry(GRASS_PATCH.blades, GRASS_PATCH.size, o.seed ?? 7);
    this.total = 2 * this.columns * rows;
    let s = (o.seed ?? 7) * 2654435761;
    const rnd = (): number => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    for (let slot = 0; slot < 2; slot++) {
      const mat = createMaterial<THREE.ShaderMaterial>(FAMILY.Grass, { reach: o.reach, palette: o.palette ?? undefined });
      const mesh = new THREE.InstancedMesh(this.geometry, mat, this.total);
      mesh.frustumCulled = false;
      mesh.name = `grass#${slot}`;
      mesh.renderOrder = 9;
      let i = 0;
      // Inner columns first: a lower count drops the outer columns.
      for (let c = 0; c < this.columns; c++) {
        for (const side of [-1, 1]) {
          for (let r = 0; r < rows; r++) {
            pos.set(side * (GRASS_PATCH.firstCentre + c * GRASS_PATCH.size + (rnd() - 0.5) * 0.4), 0, -(r + 0.5) * GRASS_PATCH.size + (rnd() - 0.5) * 0.4);
            q.setFromAxisAngle(up, rnd() * Math.PI * 2);
            m4.compose(pos, q, one);
            mesh.setMatrixAt(i++, m4);
          }
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = false;
      scene.add(mesh);
      this.meshes.push(mesh);
      this.materials.push(mat);
    }
  }

  /** Binds slot 0 or 1 to a chunk starting at world z0 (or hides it). Uniform writes only. */
  setSlot(slot: number, z0: number | null, src: GrassSlotSource | null): void {
    const mesh = this.meshes[slot];
    const u = grassUniformsOf(this.materials[slot]);
    if (!mesh || !u) return;
    if (z0 === null || !src) {
      mesh.visible = false;
      this.slotZ[slot] = null;
      return;
    }
    this.slotZ[slot] = z0;
    mesh.position.set(0, 0, z0);
    mesh.updateMatrixWorld(true);
    u.uMask.value = src.mask;
    (u.uMaskRect.value as THREE.Vector4).set(src.maskX[0], z0, src.maskX[1], z0 - src.length);
    const lm = src.lightmap;
    if (lm && lm.mode === 'planar') {
      u.uLightmap.value = lm.texture;
      u.uLmMode.value = 1;
      u.uLmScale.value = lm.scale ?? 1;
      const p = lm.planar ?? { xMin: -14, xMax: 14, u0: 0, u1: 0.625 };
      (u.uLmPlanar.value as THREE.Vector4).set(p.xMin, p.xMax, p.u0, p.u1);
      (u.uLmChunk.value as THREE.Vector2).set(z0, lm.length ?? src.length);
    } else {
      u.uLightmap.value = MaterialUniforms.uNeutralLightmap.value;
      u.uLmMode.value = 0;
    }
    mesh.visible = true;
  }

  slotStart(slot: number): number | null {
    return this.slotZ[slot] ?? null;
  }

  update(runner: THREE.Vector3, grassScale: number): void {
    const n = Math.max(0, Math.min(this.total, Math.round(this.total * grassScale)));
    for (let i = 0; i < this.meshes.length; i++) {
      const u = grassUniformsOf(this.materials[i]);
      (u?.uRunner.value as THREE.Vector3 | undefined)?.copy(runner);
      this.meshes[i].count = n;
      this.meshes[i].visible = n > 0 && this.slotZ[i] !== null;
    }
  }

  dispose(): void {
    for (const m of this.meshes) m.removeFromParent();
    for (const m of this.materials) m.dispose();
    this.geometry.dispose();
  }
}
