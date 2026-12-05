// The world IBL size per tier (DESIGN §5.4): the r187 hook materials/pmrem.ts relies on, the face
// size rule and the ledger bytes.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { QUALITY_PRESETS } from '../../src/game/gfx/Quality';
import { pmremBytes, pmremFaceSize, pmremSizeHookAvailable } from '../../src/game/materials/pmrem';

describe('PMREM size', () => {
  it('r187 PMREMGenerator still has the _setSize hook (else every tier falls back to 256)', () => {
    expect(pmremSizeHookAvailable()).toBe(true);
    // The hook is what fromEquirectangular sizes the cube with: overriding it must take effect.
    const gen = Object.create(THREE.PMREMGenerator.prototype) as { _setSize(n: number): void; _cubeSize: number };
    gen._setSize(512 / 4);
    expect(gen._cubeSize).toBe(256); // stock: floored at MIN_SIZE
  });

  it('tiers ask for 128 (Low, Lite, Medium) or 256 (High, Ultra)', () => {
    expect(pmremFaceSize(QUALITY_PRESETS.low.iblSize)).toBe(128);
    expect(pmremFaceSize(QUALITY_PRESETS.lite.iblSize)).toBe(128);
    expect(pmremFaceSize(QUALITY_PRESETS.medium.iblSize)).toBe(128);
    expect(pmremFaceSize(QUALITY_PRESETS.high.iblSize)).toBe(256);
    expect(pmremFaceSize(QUALITY_PRESETS.ultra.iblSize)).toBe(256);
    expect(pmremFaceSize(200)).toBe(128);
    expect(pmremFaceSize(Number.NaN)).toBe(256);
  });

  it('ledger bytes: HalfFloat RGBA cube with mips down to 8 px', () => {
    expect(pmremBytes(128)).toBe((128 * 128 + 64 * 64 + 32 * 32 + 16 * 16 + 8 * 8) * 6 * 8);
    expect(pmremBytes(256) / pmremBytes(128)).toBeGreaterThan(3.9);
  });
});
