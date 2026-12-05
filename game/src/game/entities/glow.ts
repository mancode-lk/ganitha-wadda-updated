// A batch of glow quads in world space (GameplayGlowMaterial), rewritten on the CPU every frame:
// one draw for all of a system's beacons, ground glows, halos, rings or sparkles. Positions are
// already bent (world/Curve.ts bendY), so the shader does no curve.
import * as THREE from 'three';
import { createMaterial } from '../materials/MaterialFactory';
import { GAMEPLAY_FAMILY, glowGeometry, type GlowParams, type GlowShape } from './materials';

export class GlowBatch {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly pos: Float32Array;
  private readonly uv: Float32Array;
  private readonly col: Float32Array;
  private readonly shape: Float32Array;
  private n = 0;

  constructor(
    readonly capacity: number,
    params: GlowParams = {},
    renderOrder = 10,
  ) {
    const g = glowGeometry(capacity);
    this.material = createMaterial<THREE.ShaderMaterial>(GAMEPLAY_FAMILY.Glow, params);
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.matrixAutoUpdate = false;
    this.pos = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    this.uv = (g.getAttribute('aUv') as THREE.BufferAttribute).array as Float32Array;
    this.col = (g.getAttribute('aColor') as THREE.BufferAttribute).array as Float32Array;
    this.shape = (g.getAttribute('aShape') as THREE.BufferAttribute).array as Float32Array;
  }

  begin(): void {
    this.n = 0;
  }

  get count(): number {
    return this.n;
  }

  /** A quad from its centre and two half-axis vectors (a = "right", b = "up" in quad UV). */
  quad(cx: number, cy: number, cz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, color: THREE.Color, alpha: number, shape: GlowShape, intensity = 1): void {
    if (this.n >= this.capacity || alpha <= 0.001 || intensity <= 0) return;
    const i = this.n++;
    const p = this.pos;
    const o = i * 12;
    p[o] = cx - ax - bx;
    p[o + 1] = cy - ay - by;
    p[o + 2] = cz - az - bz;
    p[o + 3] = cx + ax - bx;
    p[o + 4] = cy + ay - by;
    p[o + 5] = cz + az - bz;
    p[o + 6] = cx + ax + bx;
    p[o + 7] = cy + ay + by;
    p[o + 8] = cz + az + bz;
    p[o + 9] = cx - ax + bx;
    p[o + 10] = cy - ay + by;
    p[o + 11] = cz - az + bz;
    const u = this.uv;
    const q = i * 8;
    u[q] = -1;
    u[q + 1] = -1;
    u[q + 2] = 1;
    u[q + 3] = -1;
    u[q + 4] = 1;
    u[q + 5] = 1;
    u[q + 6] = -1;
    u[q + 7] = 1;
    const c = this.col;
    const k = i * 16;
    for (let v = 0; v < 4; v++) {
      c[k + v * 4] = color.r * intensity;
      c[k + v * 4 + 1] = color.g * intensity;
      c[k + v * 4 + 2] = color.b * intensity;
      c[k + v * 4 + 3] = alpha;
    }
    const s = this.shape;
    s[i * 4] = s[i * 4 + 1] = s[i * 4 + 2] = s[i * 4 + 3] = shape;
  }

  /** A horizontal quad on the ground (half sizes along x and z). */
  ground(cx: number, cy: number, cz: number, hx: number, hz: number, color: THREE.Color, alpha: number, shape: GlowShape, intensity = 1): void {
    this.quad(cx, cy, cz, hx, 0, 0, 0, 0, -hz, color, alpha, shape, intensity);
  }

  /** A camera-facing quad (right and up from the camera's matrixWorld). */
  billboard(cx: number, cy: number, cz: number, hw: number, hh: number, right: THREE.Vector3, up: THREE.Vector3, color: THREE.Color, alpha: number, shape: GlowShape, intensity = 1): void {
    this.quad(cx, cy, cz, right.x * hw, right.y * hw, right.z * hw, up.x * hh, up.y * hh, up.z * hh, color, alpha, shape, intensity);
  }

  /** A vertical quad that turns about the y axis to face the camera (beams). */
  pillar(cx: number, cy: number, cz: number, hw: number, hh: number, camera: THREE.Vector3, color: THREE.Color, alpha: number, shape: GlowShape, intensity = 1): void {
    let dx = camera.x - cx;
    let dz = camera.z - cz;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    this.quad(cx, cy, cz, -dz * hw, 0, dx * hw, 0, hh, 0, color, alpha, shape, intensity);
  }

  end(): void {
    const g = this.mesh.geometry;
    g.setDrawRange(0, this.n * 6);
    if (this.n > 0) {
      for (const name of ['position', 'aUv', 'aColor', 'aShape']) {
        const a = g.getAttribute(name) as THREE.BufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.n * 4 * a.itemSize);
        a.needsUpdate = true;
      }
    }
    this.mesh.visible = this.n > 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
