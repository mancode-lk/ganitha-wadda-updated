import { describe, expect, it } from 'vitest';
import { adrenoTier, classifyGpu, maliTier } from '../../src/game/gfx/GpuTable';

describe('GpuTable (DESIGN §4.1)', () => {
  it.each([
    ['Adreno (TM) 506', 'low'],
    ['Adreno (TM) 512', 'low'],
    ['Adreno (TM) 608', 'low'],
    ['Adreno (TM) 610', 'medium'],
    ['Adreno (TM) 618', 'medium'],
    ['Adreno (TM) 619', 'medium'],
    ['Adreno (TM) 642L', 'medium'],
    ['Adreno (TM) 650', 'medium'],
    ['Adreno (TM) 710', 'medium'],
    ['Adreno (TM) 660', 'high'],
    ['Adreno (TM) 730', 'high'],
    ['Adreno (TM) 735', 'high'],
    ['Adreno (TM) 740', 'ultra'],
    ['Adreno (TM) 750', 'ultra'],
    ['Adreno (TM) 830', 'ultra'],
    ['Mali-G52 MC2', 'low'],
    ['Mali-T830', 'low'],
    ['Mali-G57 MC2', 'medium'],
    ['Mali-G68 MC4', 'medium'],
    ['Mali-G76 MP10', 'medium'],
    ['Mali-G78 MP14', 'high'],
    ['Mali-G610 MC6', 'high'],
    ['Mali-G710 MC10', 'high'],
    ['Mali-G715 MC7', 'ultra'],
    ['Immortalis-G720 MC12', 'ultra'],
    ['PowerVR Rogue GE8320', 'low'],
    ['Samsung Xclipse 920', 'high'],
    ['Samsung Xclipse 940', 'ultra'],
    ['Google SwiftShader', 'low'],
  ])('%s -> %s', (renderer, tier) => {
    expect(classifyGpu(renderer).tier).toBe(tier);
  });

  it.each([
    ['Apple GPU', 'apple'],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER (0x000021C4) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'desktop'],
    ['Android Emulator OpenGL ES Translator (NVIDIA GeForce GTX 1660 SUPER)', 'emulator'],
    ['', 'unknown'],
    ['Some Future GPU 9000', 'unknown'],
  ])('benchmark-only GPU %s (%s) has no table tier', (renderer, family) => {
    const c = classifyGpu(renderer);
    expect(c.family).toBe(family);
    expect(c.tier).toBeNull();
  });

  it('keeps the model number and suffix', () => {
    expect(classifyGpu('Adreno (TM) 642L').model).toBe('642L');
    expect(classifyGpu('Mali-G57 MC2').model).toBe('G57');
    expect(adrenoTier(642, '')).toBe('medium');
    expect(maliTier('G999')).toBeNull();
  });
});
