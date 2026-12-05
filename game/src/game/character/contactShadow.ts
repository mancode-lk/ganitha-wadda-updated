// A soft round shadow under a runner's feet. It grounds the character on every device, also on
// phones that run without shadow maps, and stays on the ground (smaller, fainter) during jumps.
import * as THREE from 'three';
import { RUN } from '../config';

const HEIGHT = 0.11; // just above the sleeper tops on the track and on the menu island
const WIDTH = 1.0;
const DEPTH = 0.75;
const COLOR = '#1f150c'; // near-black warm brown
const OPACITY = 0.6; // without shadow maps
const OPACITY_WITH_SHADOWS = 0.45; // where a real shadow map already darkens the ground
const FADE_HEIGHT = RUN.jumpHeight; // metres of jump at which the blob is faintest

let texture: THREE.CanvasTexture | null = null;
let geometry: THREE.PlaneGeometry | null = null;

function blobTexture(): THREE.CanvasTexture {
  if (texture) return texture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  texture = new THREE.CanvasTexture(canvas);
  return texture;
}

function blobGeometry(): THREE.PlaneGeometry {
  geometry ??= new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  return geometry;
}

export class ContactShadow {
  readonly mesh: THREE.Mesh;
  /**
   * Height of the ground in the runner's parent space, so the blob stays down while the runner
   * jumps; null keeps it at the runner's feet (for a runner standing on something that moves).
   */
  ground: number | null = 0;
  private readonly material: THREE.MeshBasicMaterial;
  private shadowMaps = false;

  constructor() {
    this.material = new THREE.MeshBasicMaterial({
      map: blobTexture(),
      color: COLOR,
      transparent: true,
      depthWrite: false,
      opacity: OPACITY,
    });
    this.mesh = new THREE.Mesh(blobGeometry(), this.material);
    this.mesh.name = 'Contact shadow';
    this.mesh.renderOrder = 1;
    this.mesh.position.y = HEIGHT;
    this.mesh.scale.set(WIDTH, 1, DEPTH);
    this.mesh.onBeforeRender = (renderer) => {
      this.shadowMaps = renderer.shadowMap.enabled;
    };
  }

  /** Call once per frame with the runner's root group (the blob's parent). */
  update(root: THREE.Object3D): void {
    const lift = this.ground === null ? 0 : Math.max(0, root.position.y - this.ground);
    const k = Math.min(1, lift / FADE_HEIGHT);
    const scale = 1 - 0.3 * k;
    this.mesh.position.y = (HEIGHT - lift) / (root.scale.y || 1);
    this.mesh.scale.set(WIDTH * scale, 1, DEPTH * scale);
    this.material.opacity = (this.shadowMaps ? OPACITY_WITH_SHADOWS : OPACITY) * (1 - 0.6 * k);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.material.dispose();
  }
}
