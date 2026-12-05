// Glow sprites (DESIGN §15, §2.2): the Direct-tier stand-in for bloom. Additive camera-facing soft discs
// on WP05's GlowSprite family (the shared Sprite program, so no new program), drawn from the VFX atlas'
// glow cell. Their strength follows the world bloom strength (gfx GradeUniforms.uGlowStrength, §10).
// On Composer tiers the real bloom does this, so GlowSprites stays empty there unless `force` is set.
//
// API (for WP08 lamps and emissives, WP09 gate strips, and Effects' flashes):
//   const glow = activeGlowSprites();            // the run's instance, or null (Composer, no run)
//   const id = glow?.add({ x, y, z }, '#FFC94A', 0.8, 1);   // static glow: position, colour, size (m), intensity
//   glow?.set(id, { x, y, z }, intensity);  glow?.remove(id);
//   glow?.flash({ x, y, z }, '#3EE6A0', 2.2, 0.35); // transient (Effects), 3 Hz rule applied by the caller
import * as THREE from 'three';
import { getGradeUniforms } from '../gfx/Pipeline';
import { createMaterial } from '../materials/MaterialFactory';
import { spriteGeometry, spriteUniformsOf } from '../materials/families/Sprites';
import { CELL, cellRect } from './atlas';
import { linearColor } from './Particles';

const GLOW_FAMILY = 'GlowSpriteMaterial';

interface Slot {
  used: boolean;
  /** Transient: start time and duration; static: duration < 0. */
  t0: number;
  dur: number;
  x: number;
  y: number;
  z: number;
  size: number;
  intensity: number;
  color: THREE.Color;
}

let active: GlowSprites | null = null;

/** The current run's glow sprites (Direct tiers), or null. */
export function activeGlowSprites(): GlowSprites | null {
  return active;
}

export class GlowSprites {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly slots: Slot[] = [];
  private now = 0;
  private dirty = true;

  constructor(
    scene: THREE.Object3D,
    readonly capacity = 48,
    atlas: THREE.Texture | null = null,
  ) {
    this.geometry = spriteGeometry(capacity);
    this.material = createMaterial<THREE.ShaderMaterial>(GLOW_FAMILY, { blending: 'additive', map: atlas, nearFade: [0.6, 2.5], name: 'Fx glow sprites' });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'fx glow sprites';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 22;
    const rect = cellRect(CELL.glow);
    const aRect = this.geometry.getAttribute('aRect') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < capacity; i++) {
      aRect.setXYZW(i, rect[0], rect[1], rect[2], rect[3]);
      this.slots.push({ used: false, t0: 0, dur: 0, x: 0, y: 0, z: 0, size: 0, intensity: 0, color: new THREE.Color() });
    }
    aRect.needsUpdate = true;
    this.geometry.instanceCount = 1;
    scene.add(this.mesh);
    active = this;
  }

  setAtlas(t: THREE.Texture): void {
    const u = spriteUniformsOf(this.material);
    if (u) u.uSpriteTex.value = t;
  }

  private alloc(): number {
    for (let i = 0; i < this.slots.length; i++) if (!this.slots[i].used) return i;
    // full: reuse the oldest transient
    let best = -1;
    let bestT = Infinity;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.dur >= 0 && s.t0 < bestT) {
        bestT = s.t0;
        best = i;
      }
    }
    return best;
  }

  /** A static glow. Returns its id (-1 when full). */
  add(p: { x: number; y: number; z: number }, color: string, size: number, intensity = 1): number {
    const i = this.alloc();
    if (i < 0) return -1;
    const s = this.slots[i];
    Object.assign(s, { used: true, t0: this.now, dur: -1, x: p.x, y: p.y, z: p.z, size, intensity });
    s.color.copy(linearColor(color));
    this.dirty = true;
    return i;
  }

  set(id: number, p: { x: number; y: number; z: number }, intensity?: number): void {
    const s = this.slots[id];
    if (!s?.used) return;
    s.x = p.x;
    s.y = p.y;
    s.z = p.z;
    if (intensity !== undefined) s.intensity = intensity;
    this.dirty = true;
  }

  remove(id: number): void {
    const s = this.slots[id];
    if (s) s.used = false;
    this.dirty = true;
  }

  /** A transient glow that swells and fades over `duration` s. */
  flash(p: { x: number; y: number; z: number }, color: string, size: number, duration: number, intensity = 1.2): void {
    const i = this.alloc();
    if (i < 0) return;
    const s = this.slots[i];
    Object.assign(s, { used: true, t0: this.now, dur: duration, x: p.x, y: p.y, z: p.z, size, intensity });
    s.color.copy(linearColor(color));
    this.dirty = true;
  }

  get liveCount(): number {
    return this.slots.reduce((n, s) => n + (s.used ? 1 : 0), 0);
  }

  update(time: number): void {
    this.now = time;
    const strength = getGradeUniforms().uGlowStrength.value;
    const g = this.geometry;
    const aCenter = g.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
    const aSize = g.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    const aColor = g.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    let n = 0;
    let transient = false;
    for (const s of this.slots) {
      if (!s.used) continue;
      let k = 1;
      if (s.dur >= 0) {
        transient = true;
        const t = (time - s.t0) / Math.max(s.dur, 1e-3);
        if (t >= 1) {
          s.used = false;
          continue;
        }
        k = Math.sin(Math.PI * Math.min(1, t * 1.6)) * (1 - t);
      }
      const size = s.size * (s.dur >= 0 ? 0.6 + 0.6 * k : 1);
      aCenter.setXYZ(n, s.x, s.y, s.z);
      aSize.setXY(n, size, size);
      const a = Math.max(0, k * s.intensity * strength);
      aColor.setXYZW(n, s.color.r, s.color.g, s.color.b, a);
      n++;
    }
    if (n > 0 && (transient || this.dirty)) {
      aCenter.needsUpdate = true;
      aSize.needsUpdate = true;
      aColor.needsUpdate = true;
    }
    this.dirty = false;
    g.instanceCount = Math.max(1, n);
    this.mesh.visible = n > 0;
  }

  dispose(): void {
    if (active === this) active = null;
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
