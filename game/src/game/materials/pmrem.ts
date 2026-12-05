// World IBL at the tier's PMREM size (DESIGN §5.4: 128 on Low, Lite and Medium; 256 on High and
// Ultra; sky.json environment.pmremSize says the same). r187's PMREMGenerator sizes the cube from
// the input (equirect width / 4) and floors it at MIN_SIZE = 256, so a stock call gives 256 on every
// tier (4.2 MB of HalfFloat cube instead of 1.05 MB on the phones that can least afford it). This
// sets the face size through the generator's own _setSize hook; three is pinned at r187 and
// tests/materials/pmrem.test.ts fails if a three upgrade renames the hook. Without the hook the
// stock size is used and a warning is logged once.
//
// The rest of r187 adapts by itself: the PMREM keeps log2(size) - 2 mip levels (roughest face 8 px),
// and every program reads ENVMAP_MAX_LOD / ENVMAP_SIZE from the texture, so a 128 PMREM is sampled
// correctly. Programs depend on the size: a level session uses one size for all of its materials.
import * as THREE from 'three';

interface SizedGenerator {
  _setSize?: (cubeSize: number) => void;
  _cubeSize: number;
}

let warned = false;

/** True while r187's private PMREMGenerator._setSize exists (the hook pmremFromEquirect uses). */
export function pmremSizeHookAvailable(): boolean {
  return typeof (THREE.PMREMGenerator.prototype as unknown as SizedGenerator)._setSize === 'function';
}

/** The cube face size for a requested PMREM size: a power of two, 16 .. 1024. */
export function pmremFaceSize(requested: number): number {
  const n = Number.isFinite(requested) && requested > 0 ? requested : 256;
  return Math.min(1024, Math.max(16, THREE.MathUtils.floorPowerOfTwo(n)));
}

/** Bytes of a PMREM cube (HalfFloat RGBA, 6 faces, the mip chain down to 8 px). */
export function pmremBytes(faceSize: number): number {
  let bytes = 0;
  for (let s = faceSize; s >= 8; s >>= 1) bytes += s * s * 6 * 8;
  return bytes;
}

/**
 * PMREMGenerator.fromEquirectangular at an exact cube face size (preset.iblSize). The returned
 * target belongs to the caller (dispose it with the level).
 */
export function pmremFromEquirect(renderer: THREE.WebGLRenderer, equirect: THREE.Texture, size: number): THREE.WebGLCubeRenderTarget {
  const gen = new THREE.PMREMGenerator(renderer);
  const face = pmremFaceSize(size);
  if (pmremSizeHookAvailable()) {
    (gen as unknown as SizedGenerator)._setSize = function (this: SizedGenerator): void {
      this._cubeSize = face;
    };
  } else if (!warned) {
    warned = true;
    console.warn('[materials] PMREMGenerator._setSize is gone (three upgrade?): the PMREM uses the stock size, not', face);
  }
  try {
    return gen.fromEquirectangular(equirect);
  } finally {
    gen.dispose();
  }
}
