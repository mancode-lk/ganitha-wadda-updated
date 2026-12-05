import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { KTX2LoaderTiered, placeholderDroppedTextures, type KTX2Texture } from '../../src/game/gfx/KTX2LoaderTiered';
import { fullMipCount, LEVEL_COLORS, makeKtx2Fixture } from '../../src/game/gfx/Ktx2Fixture';
import { MemoryLedger } from '../../src/game/gfx/MemoryLedger';

function loader(): KTX2LoaderTiered {
  const l = new KTX2LoaderTiered();
  // detectSupport needs a renderer; uncompressed KTX2 never reaches the transcoder anyway.
  l.workerConfig = {
    astcSupported: false,
    astcHDRSupported: false,
    etc1Supported: false,
    etc2Supported: false,
    dxtSupported: false,
    bptcSupported: false,
    pvrtcSupported: false,
  };
  return l;
}

function parse(l: KTX2LoaderTiered, buffer: ArrayBuffer, skip: number): Promise<KTX2Texture> {
  return new Promise((resolve, reject) => l.parse(buffer, resolve, reject, skip));
}

describe('KTX2LoaderTiered (DESIGN §8.6)', () => {
  it('restores a dropped texture in place without relying on a revoked GLB blob URL', async () => {
    const l = loader();
    const texture = await parse(l, makeKtx2Fixture({ width: 32, height: 16 }), 1);
    texture.wrapS = THREE.RepeatWrapping;
    const id = texture.uuid;
    texture.onUpdate?.(texture);
    placeholderDroppedTextures();
    expect(texture.userData.placeholder).toBe(true);
    await l.restoreTextures();
    expect(texture.uuid).toBe(id);
    expect(texture.image.width).toBe(16);
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    expect(texture.userData.placeholder).toBeUndefined();
    expect((texture.mipmaps![0] as {data: Uint8Array}).data.byteLength).toBeGreaterThan(0);
    texture.dispose();
    l.dispose();
  });
  it('does not recreate workers after disposal while the transcoder is loading', async () => {
    const releases: Array<(value: string | ArrayBuffer) => void> = [];
    const fetch = vi.spyOn(THREE.FileLoader.prototype, 'loadAsync')
      .mockImplementation(() => new Promise((resolve) => { releases.push(resolve); }));
    const l = loader();
    const pending = l.init();
    l.dispose();
    releases[0]('');
    releases[1](new ArrayBuffer(0));
    fetch.mockRestore();
    await expect(pending).rejects.toThrow('disposed during initialization');
    await expect(l.init()).rejects.toThrow('disposed');
    expect(l.workerSourceURL).toBe('');
  });

  it('rejects loads and parses after disposal, including repeated disposal', async () => {
    const l = loader();
    l.dispose().dispose();
    await expect(l.loadWithSkip('never-requested.ktx2', 0)).rejects.toThrow('disposed');
    await expect(parse(l, makeKtx2Fixture({ width: 8, height: 8 }), 0)).rejects.toThrow('disposed');
  });

  it('keeps every level without a skip', async () => {
    const tex = await parse(loader(), makeKtx2Fixture({ width: 256, height: 128 }), 0);
    expect(fullMipCount(256, 128)).toBe(9);
    expect(tex.mipmaps?.length).toBe(9);
    expect(tex.image.width).toBe(256);
    expect(tex.colorSpace).toBe(THREE.SRGBColorSpace);
  });

  it('skips top levels at load time: level `skip` becomes level 0', async () => {
    const tex = await parse(loader(), makeKtx2Fixture({ width: 256, height: 128 }), 2);
    const mips = tex.mipmaps as Array<{ data: Uint8Array; width: number; height: number }>;
    expect(mips.length).toBe(7);
    expect(tex.image.width).toBe(64);
    expect(tex.image.height).toBe(32);
    expect([mips[0].width, mips[0].height]).toEqual([64, 32]);
    expect(Array.from(mips[0].data.slice(0, 3))).toEqual([...LEVEL_COLORS[2]]);
    expect(tex.userData.ktx2).toMatchObject({ skipped: 2, levels: 9, width: 64, height: 32 });
  });

  it('clamps the skip to the last level and reads linear files as linear', async () => {
    const tex = await parse(loader(), makeKtx2Fixture({ width: 8, height: 8, srgb: false }), 10);
    expect(tex.image.width).toBe(1);
    expect(tex.mipmaps?.length).toBe(1);
    expect(tex.colorSpace).toBe(THREE.LinearSRGBColorSpace);
  });

  it('withSkip() views share the loader and carry their skip', () => {
    const l = loader();
    const view = l.withSkip(1);
    expect(view.isKTX2Loader).toBe(true);
    expect(view.skipLevels).toBe(1);
  });
});

describe('MemoryLedger (§8.6)', () => {
  it('counts compressed mip bytes, render targets and geometry', () => {
    const tex = new THREE.CompressedTexture(
      [
        { data: new Uint8Array(1024), width: 32, height: 32 },
        { data: new Uint8Array(256), width: 16, height: 16 },
      ] as never,
      32,
      32,
      THREE.RGBA_ASTC_4x4_Format,
    );
    expect(MemoryLedger.textureBytes(tex)).toBe(1280);
    const rt = new THREE.WebGLRenderTarget(100, 100, { type: THREE.HalfFloatType });
    expect(MemoryLedger.renderTargetBytes(rt)).toBe(100 * 100 * 8 + 100 * 100 * 4);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(30), 3));
    geo.setIndex([0, 1, 2]);
    expect(MemoryLedger.geometryBytes(geo)).toBe(120 + 6);
  });

  it('tracks until dispose and refuses packs over the tier budget with one more skip level', async () => {
    const ledger = new MemoryLedger();
    const tex = await parse(loader(), makeKtx2Fixture({ width: 64, height: 64 }), 0);
    ledger.trackTexture(tex, 'trim');
    const before = ledger.estimate().textureBytes;
    expect(before).toBeGreaterThan(64 * 64 * 4);
    tex.dispose();
    expect(ledger.estimate().textureBytes).toBe(0);
    const preset = { budgets: { textureMB: 95 } } as never;
    expect(ledger.checkPack({ textureBytes: 50 * 1048576 }, preset)).toEqual({ ok: true, extraSkip: 0 });
    expect(ledger.checkPack({ textureBytes: 200 * 1048576 }, preset)).toEqual({ ok: false, extraSkip: 1 });
  });
});
