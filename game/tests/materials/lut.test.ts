// LUT strip loader (DESIGN §8.1 grade, public/common/luts/README.md): the 1024 x 32 strip becomes the
// 32^3 Data3DTexture LUTImageLoader (flip false) would make; the neutral LUT is the identity.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { lutStripToData3D, lutUrl } from '../../src/game/materials/textures';
import { decodePNG } from '../../src/game/world/pack/png';

const LUTS = path.resolve(__dirname, '../../public/common/luts');

function identityStrip(size = 32): Uint8Array {
  const w = size * size;
  const d = new Uint8Array(w * size * 4);
  for (let g = 0; g < size; g++) {
    for (let x = 0; x < w; x++) {
      const i = (g * w + x) * 4;
      d[i] = Math.round(((x % size) / (size - 1)) * 255);
      d[i + 1] = Math.round((g / (size - 1)) * 255);
      d[i + 2] = Math.round((Math.floor(x / size) / (size - 1)) * 255);
      d[i + 3] = 255;
    }
  }
  return d;
}

function expectIdentity(tex: THREE.Data3DTexture, tolerance: number): void {
  const size = tex.image.width;
  const data = tex.image.data as Uint8Array;
  let worst = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const i = ((b * size + g) * size + r) * 4;
        const want = [r, g, b].map((v) => (v / (size - 1)) * 255);
        for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(data[i + c] - want[c]));
      }
    }
  }
  expect(worst).toBeLessThanOrEqual(tolerance);
}

describe('LUT strip loader', () => {
  it('maps a synthetic identity strip to the identity 3D LUT (r fastest, then g, then b)', () => {
    const tex = lutStripToData3D(identityStrip(), 1024, 32);
    expect(tex.image.width).toBe(32);
    expect(tex.image.depth).toBe(32);
    expect(tex.colorSpace).toBe(THREE.NoColorSpace);
    expect(tex.minFilter).toBe(THREE.LinearFilter);
    expectIdentity(tex, 0.5);
  });

  it('rejects strips of the wrong shape', () => {
    expect(() => lutStripToData3D(new Uint8Array(16 * 4 * 4), 16, 4)).not.toThrow();
    expect(() => lutStripToData3D(new Uint8Array(100 * 32 * 4), 100, 32)).toThrow();
  });

  it('public/common/luts/neutral.png maps every input within 1/255', () => {
    const img = decodePNG(fs.readFileSync(path.join(LUTS, 'neutral.png')));
    expectIdentity(lutStripToData3D(img.data, img.width, img.height), 1);
  });

  it('every mood strip decodes to a 32^3 LUT with a monotonic grey axis', () => {
    const moods = fs.readdirSync(LUTS).filter((f) => f.endsWith('.png'));
    expect(moods.length).toBeGreaterThanOrEqual(10);
    for (const f of moods) {
      const img = decodePNG(fs.readFileSync(path.join(LUTS, f)));
      const tex = lutStripToData3D(img.data, img.width, img.height);
      const data = tex.image.data as Uint8Array;
      let prev = -1;
      for (let k = 0; k < 32; k++) {
        const i = ((k * 32 + k) * 32 + k) * 4;
        const lum = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
        expect(lum, `${f} grey ${k}`).toBeGreaterThanOrEqual(prev - 1);
        prev = lum;
      }
    }
  });

  it('lutUrl points at public/common/luts', () => {
    expect(lutUrl('lush-morning')).toBe('./common/luts/lush-morning.png');
    expect(lutUrl('')).toBe('./common/luts/neutral.png');
  });
});
