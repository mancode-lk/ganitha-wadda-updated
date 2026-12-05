// Procedural gameplay textures, generated once per session on the CPU (no DOM, no downloads):
//   coinNormalMap()  256^2 tangent-space normal map of the original lotus-star emblem (§13.5):
//                    eight lotus petals, an eight-point star, a domed centre, a beaded ring and a
//                    border line, embossed from a height field (no currency symbol).
//   goldMatcap()     128^2 gold matcap for the Low tier's MeshMatcapMaterial.
import * as THREE from 'three';
import { COIN_RADIUS } from './geometry';

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Emblem height (0..1) at a point on the coin face, metres from the centre. */
export function emblemHeight(x: number, y: number): number {
  const r = Math.hypot(x, y);
  const a = Math.atan2(y, x);
  const edge = 0.0035;
  let h = 0;
  // Domed centre.
  if (r < 0.05) h = Math.max(h, (1 - smooth(0.04, 0.046, r)) * (1 - 0.25 * (r / 0.046) ** 2));
  // Eight-point star around the centre.
  const star = 0.062 + 0.072 * Math.pow(Math.abs(Math.cos(4 * a)), 6);
  h = Math.max(h, 0.78 * (1 - smooth(star - edge, star + edge, r)));
  // Eight lotus petals between the star points, with a vein down the middle.
  for (let k = 0; k < 8; k++) {
    const pa = (k + 0.5) * (Math.PI / 4);
    let d = a - pa;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const t = (r - 0.085) / (0.235 - 0.085);
    if (t <= -0.05 || t >= 1.05) continue;
    const halfW = 0.36 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, t)))), 0.75) * (1 - 0.35 * t);
    const dist = Math.abs(d) * r; // metres across the petal
    const widthM = halfW * r;
    const inside = (1 - smooth(widthM - edge, widthM + edge, dist)) * smooth(-0.02, 0.03, t) * (1 - smooth(0.97, 1.03, t));
    const vein = 1 - 0.35 * (1 - smooth(0.0, 0.004, dist));
    h = Math.max(h, 0.62 * inside * vein);
  }
  // Beaded ring and border line.
  const beads = 36;
  const ba = Math.round((a / (Math.PI * 2)) * beads) * ((Math.PI * 2) / beads);
  const bd = Math.hypot(x - Math.cos(ba) * 0.258, y - Math.sin(ba) * 0.258);
  h = Math.max(h, 0.5 * (1 - smooth(0.0065, 0.0095, bd)));
  h = Math.max(h, 0.42 * (1 - smooth(0.003, 0.006, Math.abs(r - 0.276))));
  return h;
}

let coinNormal: THREE.DataTexture | null = null;

/** The emblem normal map on the coin's face UVs (u, v in 0..1 across 2 x COIN_RADIUS). */
export function coinNormalMap(size = 256): THREE.DataTexture {
  if (coinNormal) return coinNormal;
  const H = new Float32Array(size * size);
  const span = 2 * COIN_RADIUS;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size - 0.5) * span;
      const y = ((j + 0.5) / size - 0.5) * span;
      H[j * size + i] = Math.hypot(x, y) < 0.284 ? emblemHeight(x, y) : 0;
    }
  }
  const depth = 0.0032; // emboss height in metres
  const px = span / size;
  const data = new Uint8Array(size * size * 4);
  const at = (i: number, j: number) => H[Math.min(size - 1, Math.max(0, j)) * size + Math.min(size - 1, Math.max(0, i))];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = ((at(i + 1, j) - at(i - 1, j)) * depth) / (2 * px);
      const dy = ((at(i, j + 1) - at(i, j - 1)) * depth) / (2 * px);
      const nx = -dx;
      const ny = -dy;
      const len = Math.hypot(nx, ny, 1);
      const o = (j * size + i) * 4;
      data[o] = Math.round((nx / len) * 127.5 + 127.5);
      data[o + 1] = Math.round((ny / len) * 127.5 + 127.5);
      data[o + 2] = Math.round((1 / len) * 127.5 + 127.5);
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.name = 'coin emblem normal';
  t.needsUpdate = true;
  coinNormal = t;
  return t;
}

let matcap: THREE.DataTexture | null = null;

/** A warm gold matcap: diffuse falloff, a sky band, a key highlight top-left and a rim kick. */
export function goldMatcap(size = 128): THREE.DataTexture {
  if (matcap) return matcap;
  const data = new Uint8Array(size * size * 4);
  const base = [1.0, 0.72, 0.26];
  const L = new THREE.Vector3(-0.45, 0.6, 0.66).normalize();
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size) * 2 - 1;
      const y = ((j + 0.5) / size) * 2 - 1;
      const rr = x * x + y * y;
      const o = (j * size + i) * 4;
      if (rr > 1) {
        data.set([120, 80, 20, 255], o);
        continue;
      }
      const z = Math.sqrt(1 - rr);
      const ndl = Math.max(0, x * L.x + y * L.y + z * L.z);
      const spec = Math.pow(ndl, 48) * 1.6 + Math.pow(ndl, 8) * 0.25;
      const sky = smooth(0.1, 0.6, y) * 0.35;
      const rim = Math.pow(1 - z, 3) * 0.5;
      const k = 0.22 + 0.6 * ndl + sky;
      for (let c = 0; c < 3; c++) {
        const lin = base[c] * k + spec * (0.85 + 0.15 * base[c]) + rim * base[c];
        const s = lin <= 0.0031308 ? lin * 12.92 : 1.055 * Math.pow(Math.min(lin, 1), 1 / 2.4) - 0.055;
        data[o + c] = Math.round(Math.min(1, s) * 255);
      }
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.name = 'gold matcap';
  t.needsUpdate = true;
  matcap = t;
  return t;
}
