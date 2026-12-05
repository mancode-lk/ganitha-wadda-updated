// Flares (DESIGN §7.5): sun glare and lens-flare ghosts as screen-space sprites. No Lensflare.js
// (its mid-frame framebuffer copy stalls tile-based GPUs, §2.5).
//   Visibility  CPU: at most 8 rays from the camera toward points on the sun disc, tested against
//               coarse proxies (spheres and boxes: canopies, buildings; setOccluders) and the
//               horizon; <= 0.05 ms. The result also fades with the sun's distance from the frame.
//   Sprites     one draw: an HDR glare on the sun plus 5 ghosts on the line sun -> screen centre,
//               all from public/common/noise/flares.png (glare, ring, disc, hexagon), one program
//               (materials Sprites, screen mode). On the Composer the glare feeds the bloom.
//   R4          ghosts are hidden while a question is active and the sun is within 15 deg of a gate.
import * as THREE from 'three';
import { createMaterial } from '../materials/MaterialFactory';
import '../materials/families';
import { spriteGeometry, spriteUniformsOf } from '../materials/families/Sprites';

export type OccluderProxy = THREE.Sphere | THREE.Box3;

const GHOSTS: Array<{ t: number; size: number; rect: number; alpha: number; tint: [number, number, number] }> = [
  { t: 0.38, size: 0.05, rect: 2, alpha: 0.26, tint: [1.0, 0.82, 0.55] },
  { t: 0.7, size: 0.11, rect: 1, alpha: 0.16, tint: [0.7, 0.9, 1.0] },
  { t: 1.08, size: 0.07, rect: 3, alpha: 0.2, tint: [0.95, 0.7, 1.0] },
  { t: 1.42, size: 0.18, rect: 1, alpha: 0.1, tint: [1.0, 0.95, 0.75] },
  { t: 1.8, size: 0.04, rect: 2, alpha: 0.22, tint: [0.75, 1.0, 0.85] },
];

/** Atlas rects of flares.png (4 x 1 cells): 0 glare, 1 ring, 2 soft disc, 3 hexagon. */
function cellRect(i: number): [number, number, number, number] {
  return [i / 4, 0, (i + 1) / 4, 1];
}

export class Flares {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly sunDir = new THREE.Vector3(0, 1, 0);
  private readonly sunColor = new THREE.Color(1, 1, 1);
  private sunIntensity = 1;
  private discRadius = 0.0047;
  private occluders: OccluderProxy[] = [];
  private question = false;
  private gates: THREE.Vector3[] = [];
  private visibility = 0;
  private enabled = true;
  private readonly tmp = new THREE.Vector3();
  private readonly ndc = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly hit = new THREE.Vector3();
  private readonly upV = new THREE.Vector3();
  private readonly basisA = new THREE.Vector3();
  private readonly basisB = new THREE.Vector3();
  private lastTime = -1;

  constructor(map: THREE.Texture | null) {
    this.geometry = spriteGeometry(1 + GHOSTS.length);
    this.material = createMaterial<THREE.ShaderMaterial>('FlareSpriteMaterial', { map, blending: 'additive', name: 'Flares' });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'Flares';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2_000_000;
    this.mesh.onBeforeRender = (_r, _s, camera) => this.layout(camera as THREE.PerspectiveCamera);
    const rect = this.geometry.getAttribute('aRect') as THREE.InstancedBufferAttribute;
    rect.setXYZW(0, ...cellRect(0));
    GHOSTS.forEach((g, i) => rect.setXYZW(i + 1, ...cellRect(g.rect)));
    rect.needsUpdate = true;
  }

  setMap(map: THREE.Texture | null): void {
    const u = spriteUniformsOf(this.material);
    if (u && map) u.uSpriteTex.value = map;
  }

  setSun(dir: THREE.Vector3, color: THREE.Color, intensity: number, discRadiusRad: number, visible: boolean): void {
    this.sunDir.copy(dir).normalize();
    this.sunColor.copy(color);
    this.sunIntensity = intensity;
    this.discRadius = Math.max(1e-4, discRadiusRad);
    this.enabled = visible && intensity > 0.05;
    this.mesh.visible = this.enabled;
  }

  setOccluders(proxies: OccluderProxy[]): void {
    this.occluders = proxies;
  }

  setQuestionActive(on: boolean, gates: THREE.Vector3[] = []): void {
    this.question = on;
    this.gates = gates;
  }

  /** Fraction of 8 rays toward the sun disc that reach the sky (CPU, <= 8 proxy tests each). */
  sunVisibility(origin: THREE.Vector3): number {
    if (this.sunDir.y < -0.02) return 0;
    if (!this.occluders.length) return 1;
    const up = Math.abs(this.sunDir.y) > 0.95 ? this.upV.set(1, 0, 0) : this.upV.set(0, 1, 0);
    this.basisA.crossVectors(this.sunDir, up).normalize();
    this.basisB.crossVectors(this.sunDir, this.basisA).normalize();
    let open = 0;
    const n = 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = i === 0 ? 0 : this.discRadius * 0.7;
      this.ray.direction.copy(this.sunDir).addScaledVector(this.basisA, Math.cos(a) * r).addScaledVector(this.basisB, Math.sin(a) * r).normalize();
      this.ray.origin.copy(origin);
      let blocked = false;
      for (const p of this.occluders) {
        const hit = (p as THREE.Sphere).isSphere ? this.ray.intersectSphere(p as THREE.Sphere, this.hit) : this.ray.intersectBox(p as THREE.Box3, this.hit);
        if (hit) {
          blocked = true;
          break;
        }
      }
      if (!blocked) open++;
    }
    return open / n;
  }

  private layout(camera: THREE.PerspectiveCamera): void {
    if (!this.enabled) return;
    const now = performance.now() / 1000;
    const dt = this.lastTime < 0 ? 0 : Math.min(0.1, now - this.lastTime);
    this.lastTime = now;
    // Sun in NDC (a far point along the sun direction from the camera).
    const camPos = this.tmp.setFromMatrixPosition(camera.matrixWorld);
    this.ndc.copy(camPos).addScaledVector(this.sunDir, 1000).project(camera);
    const inFront = this.ndc.z < 1;
    // Fade as the sun leaves the frame (0 beyond 15 % outside it), and with occlusion.
    const out = Math.max(Math.abs(this.ndc.x), Math.abs(this.ndc.y));
    const frame = inFront ? 1 - THREE.MathUtils.smoothstep(out, 1.0, 1.3) : 0;
    const target = frame > 0 ? frame * this.sunVisibility(camPos) : 0;
    this.visibility += (target - this.visibility) * Math.min(1, dt * 8);
    const v = this.visibility;
    let ghostGate = 1;
    if (this.question && this.gates.length) {
      for (const g of this.gates) {
        const to = this.hit.copy(g).sub(camPos).normalize();
        if (to.angleTo(this.sunDir) < (15 * Math.PI) / 180) ghostGate = 0;
      }
    }
    const c = this.geometry.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
    const s = this.geometry.getAttribute('aSize') as THREE.InstancedBufferAttribute;
    const col = this.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const k = this.sunIntensity;
    const sx = this.ndc.x;
    const sy = this.ndc.y;
    // Glare: HDR, wide, on the sun.
    c.setXYZ(0, sx, sy, 0);
    s.setXY(0, 0.55, 0.55);
    col.setXYZW(0, this.sunColor.r * k * 1.6, this.sunColor.g * k * 1.6, this.sunColor.b * k * 1.6, v);
    GHOSTS.forEach((g, i) => {
      const x = sx + (0 - sx) * g.t * 1.0;
      const y = sy + (0 - sy) * g.t * 1.0;
      c.setXYZ(i + 1, x, y, 0);
      s.setXY(i + 1, g.size, g.size);
      col.setXYZW(i + 1, g.tint[0] * this.sunColor.r * k * 0.5, g.tint[1] * this.sunColor.g * k * 0.5, g.tint[2] * this.sunColor.b * k * 0.5, g.alpha * v * ghostGate);
    });
    c.needsUpdate = true;
    s.needsUpdate = true;
    col.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
