// The real-time sun shadow per tier (DESIGN §5.3):
//   Low:        a DirectionalLight without shadow (blob and contact decals do the grounding).
//   Medium:     DirectionalLight, 1024^2, PCFShadowMap radius 2.5, bias -0.0005, normalBias 0.02, an
//               ortho frustum 14 x 26 m from 4 m behind to 22 m ahead of the runner, texel-snapped.
//   High/Ultra: r187 SunLight (examples/jsm/lights/SunLight.js), 2 cascades of 1024^2 / 2048^2,
//               shadow.camera.far 35 / 60 m; the cascades are fitted to the view frustum and snapped
//               to their texel grid by SunLightShadow itself.
// Casters are chosen by shadow.camera.layers: layer 1 (+ layer 2 on High/Ultra). The main camera
// renders layer 0 only, so shadow proxies live on layer 1 and visible meshes keep castShadow false.
// castShadow and renderer.shadowMap.enabled are never toggled after creation (both recompile every
// material); the ladder only changes the map size (step 4) and the update rate (CPU-bound Medium).
import * as THREE from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import type { QualityPreset, ShadowConfig } from './Quality';
import { SharedUniforms } from './SharedUniforms';

export type SunLightObject = THREE.DirectionalLight | SunLight;

const DISTANCE = 60; // light distance from its target (m) for the DirectionalLight

export class ShadowRig {
  readonly kind: ShadowConfig['kind'];
  readonly config: ShadowConfig;
  /** The sun light; add it with attach(scene) (it brings its target along on Medium/Low). */
  readonly sunLight: SunLightObject;
  /** DirectionalLight target (null for SunLight, whose direction is its position). */
  readonly target: THREE.Object3D | null;
  /** Unit vector from the scene towards the sun. */
  readonly sunDir = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly followPos = new THREE.Vector3();
  private readonly lightSpace = new THREE.Matrix4();
  private readonly lightSpaceInv = new THREE.Matrix4();
  private readonly tmp = new THREE.Vector3();
  private halfW = 7;
  private halfH = 13;
  private depthRange = 60;
  private mapScale = 1;
  private updateDivisor = 1;
  private frame = 0;
  private attachedTo: THREE.Object3D | null = null;

  constructor(preset: QualityPreset) {
    this.config = preset.shadow;
    this.kind = preset.shadow.kind;
    const cfg = this.config;
    if (cfg.kind === 'csm') {
      const sun = new SunLight(0xffffff, 3);
      sun.name = 'Sun (CSM)';
      sun.castShadow = true;
      sun.shadow.mapSize.set(cfg.mapSize, cfg.mapSize);
      sun.shadow.camera.far = cfg.far;
      sun.shadow.bias = cfg.bias;
      sun.shadow.normalBias = cfg.normalBias;
      sun.shadow.radius = cfg.radius;
      this.setCasterLayers(sun.shadow.camera, cfg.layers);
      this.sunLight = sun;
      this.target = null;
    } else {
      const light = new THREE.DirectionalLight(0xffffff, 3);
      light.name = cfg.kind === 'directional' ? 'Sun (shadow)' : 'Sun';
      light.castShadow = cfg.kind === 'directional';
      if (cfg.kind === 'directional') {
        light.shadow.mapSize.set(cfg.mapSize, cfg.mapSize);
        light.shadow.bias = cfg.bias;
        light.shadow.normalBias = cfg.normalBias;
        light.shadow.radius = cfg.radius;
        this.setCasterLayers(light.shadow.camera, cfg.layers);
      }
      this.sunLight = light;
      this.target = light.target;
      this.target.name = 'Sun target';
    }
    this.setSun(SharedUniforms.uSunDir.value, SharedUniforms.uSunColor.value, 3);
  }

  /** The object the light is attached to (null when detached). */
  get attachedParent(): THREE.Object3D | null {
    return this.attachedTo;
  }

  /** The last position given to follow() (the runner). */
  get followTarget(): THREE.Vector3 {
    return this.followPos;
  }

  /** Same light kind and map size: a rig can be kept across a tier change. */
  sameConfig(cfg: ShadowConfig): boolean {
    const a = this.config;
    return a.kind === cfg.kind && a.mapSize === cfg.mapSize && a.far === cfg.far && a.layers.join(',') === cfg.layers.join(',');
  }

  /** Adds the light (and its target) to a scene. */
  attach(scene: THREE.Object3D): void {
    if (this.attachedTo === scene) return;
    this.detach();
    scene.add(this.sunLight);
    if (this.target) scene.add(this.target);
    this.attachedTo = scene;
  }

  detach(): void {
    this.sunLight.removeFromParent();
    this.target?.removeFromParent();
    this.attachedTo = null;
  }

  /**
   * Sun from sky.json (§6.2): dirToSun points from the scene towards the sun. Also updates
   * SharedUniforms.uSunDir / uSunColor so every patched material agrees.
   */
  setSun(dirToSun: THREE.Vector3, color: THREE.ColorRepresentation, intensity: number): void {
    this.sunDir.copy(dirToSun).normalize();
    if (this.sunDir.lengthSq() < 0.5) this.sunDir.set(0, 1, 0);
    this.sunLight.color.set(color);
    this.sunLight.intensity = intensity;
    if (SharedUniforms.uSunDir.value !== dirToSun) SharedUniforms.uSunDir.value.copy(this.sunDir);
    if (typeof color !== 'object' || SharedUniforms.uSunColor.value !== color) SharedUniforms.uSunColor.value.set(color);
    if (this.kind === 'csm') {
      // SunLight shines from its position towards the origin.
      this.sunLight.position.copy(this.sunDir);
      this.sunLight.updateMatrixWorld();
      return;
    }
    // Light space for texel snapping: looking from the sun towards the scene.
    // Same basis as the shadow camera's lookAt: z towards the sun, x = up x z, y = z x x.
    const up = Math.abs(this.sunDir.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    this.sunLight.shadow.camera.up.copy(up);
    const towardsScene = new THREE.Vector3().copy(this.sunDir).negate();
    this.lightSpace.lookAt(new THREE.Vector3(0, 0, 0), towardsScene, up);
    this.lightSpaceInv.copy(this.lightSpace).invert();
    this.fitFrustum();
    this.follow(this.followPos);
  }

  /** Keeps the shadow frustum on the runner (call every frame with the runner's position). */
  follow(pos: THREE.Vector3): void {
    if (pos !== this.followPos) this.followPos.copy(pos);
    if (this.kind !== 'directional') {
      if (this.kind === 'none' && this.target) {
        this.target.position.copy(pos);
        this.sunLight.position.copy(pos).addScaledVector(this.sunDir, DISTANCE);
      }
      return;
    }
    const f = this.config.frustum!;
    // Frustum centre: halfway between 4 m behind (+z) and 22 m ahead (-z) of the runner.
    this.center.set(pos.x, 0, pos.z + (f.behind - f.ahead) / 2);
    // Snap the centre to the shadow-map texel grid in light space (no shimmering while moving).
    const size = this.config.mapSize * this.mapScale;
    const texelX = (2 * this.halfW) / size;
    const texelY = (2 * this.halfH) / size;
    const ls = this.tmp.copy(this.center).applyMatrix4(this.lightSpaceInv);
    ls.x = Math.round(ls.x / texelX) * texelX;
    ls.y = Math.round(ls.y / texelY) * texelY;
    const snapped = ls.applyMatrix4(this.lightSpace);
    this.target!.position.copy(snapped);
    this.sunLight.position.copy(snapped).addScaledVector(this.sunDir, DISTANCE);
    this.target!.updateMatrixWorld();
    this.sunLight.updateMatrixWorld();
  }

  /** Ladder step 4: shadow map 1024 -> 512 (2048 -> 1024 on Ultra). A resize, never a recompile. */
  setMapScale(scale: number): void {
    if (this.kind === 'none' || scale === this.mapScale) return;
    this.mapScale = scale;
    const s = Math.max(256, Math.round(this.config.mapSize * scale));
    this.sunLight.shadow.mapSize.set(s, s);
    if (this.kind === 'directional') this.fitFrustum();
  }

  /** CPU-bound on Medium: render the shadow map every n-th frame. */
  setUpdateDivisor(n: number): void {
    this.updateDivisor = Math.max(1, Math.round(n));
    if (this.kind === 'none') return;
    this.sunLight.shadow.autoUpdate = this.updateDivisor === 1;
    this.sunLight.shadow.needsUpdate = true;
  }

  /** Call once per rendered frame before rendering. */
  beforeRender(): void {
    this.frame++;
    if (this.updateDivisor > 1 && this.kind !== 'none' && this.frame % this.updateDivisor === 0) {
      this.sunLight.shadow.needsUpdate = true;
    }
  }

  /** Shadow map bytes for the ledger (32-bit depth); 0 until the renderer has allocated the map. */
  get mapBytes(): number {
    if (this.kind === 'none' || !this.sunLight.shadow?.map) return 0;
    const s = this.sunLight.shadow.mapSize;
    return s.x * s.y * 4 * (this.kind === 'csm' ? 2 : 1);
  }

  dispose(): void {
    this.detach();
    this.sunLight.shadow?.map?.dispose();
    this.sunLight.dispose();
  }

  private setCasterLayers(camera: THREE.Camera, layers: readonly number[]): void {
    camera.layers.disableAll();
    for (const l of layers) camera.layers.enable(l);
    if (!layers.length) camera.layers.enable(1);
  }

  /** Light-space extents of the 14 x 26 m box (with the runner's jump height) around the centre. */
  private fitFrustum(): void {
    const f = this.config.frustum;
    if (!f) return;
    const hw = f.width / 2;
    const hl = (f.behind + f.ahead) / 2;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const x of [-hw, hw]) {
      for (const y of [0, f.height]) {
        for (const z of [-hl, hl]) {
          // Corners relative to the centre, rotated into light space (rotation only).
          const p = this.tmp.set(x, y, z).applyMatrix4(this.lightSpaceInv);
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
          minZ = Math.min(minZ, p.z);
          maxZ = Math.max(maxZ, p.z);
        }
      }
    }
    // Symmetric extents keep the snapped centre in the middle of the map.
    this.halfW = Math.max(Math.abs(minX), Math.abs(maxX));
    this.halfH = Math.max(Math.abs(minY), Math.abs(maxY));
    this.depthRange = maxZ - minZ;
    const cam = this.sunLight.shadow.camera as THREE.OrthographicCamera;
    cam.left = -this.halfW;
    cam.right = this.halfW;
    cam.top = this.halfH;
    cam.bottom = -this.halfH;
    cam.near = Math.max(0.5, DISTANCE - this.depthRange / 2 - 30); // casters up to 30 m towards the sun
    cam.far = DISTANCE + this.depthRange / 2 + 2;
    cam.updateProjectionMatrix();
  }
}
