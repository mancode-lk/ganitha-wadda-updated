// GPU memory ledger (DESIGN §8.6): adds up texture bytes (KTX2 header x format bpp, or the
// transcoded mip sizes), render targets and geometry, so perf() and the PerfHud can report an
// estimate against the tier budget (§3.6), and a pack whose manifest estimate exceeds the budget is
// refused (the loader then falls back to one more skip level).
import * as THREE from 'three';
import type { QualityPreset, TextureClass } from './Quality';

export interface LedgerEstimate {
  textureBytes: number;
  renderTargetBytes: number;
  geometryBytes: number;
  totalBytes: number;
  textureMB: number;
  renderTargetMB: number;
  geometryMB: number;
  totalMB: number;
  trackedTextures: number;
  scannedTextures: number;
  /** Bytes per texture class for tracked textures. */
  byClass: Partial<Record<TextureClass | 'untracked', number>>;
}

const MB = 1024 * 1024;

/** Bytes per texel for compressed formats (block bytes / block texels). */
function compressedBytesPerTexel(format: number): number {
  switch (format) {
    case THREE.RGB_ETC1_Format:
    case THREE.RGB_ETC2_Format:
    case THREE.RGB_S3TC_DXT1_Format:
    case THREE.RGBA_S3TC_DXT1_Format:
    case THREE.RGB_PVRTC_4BPPV1_Format:
    case THREE.RGBA_PVRTC_4BPPV1_Format:
    case THREE.RED_RGTC1_Format:
    case THREE.SIGNED_RED_RGTC1_Format:
    case THREE.R11_EAC_Format:
    case THREE.SIGNED_R11_EAC_Format:
      return 0.5;
    case THREE.RGB_PVRTC_2BPPV1_Format:
    case THREE.RGBA_PVRTC_2BPPV1_Format:
      return 0.25;
    case THREE.RGBA_ASTC_6x6_Format:
      return 16 / 36;
    default:
      return 1; // ASTC 4x4, BC7, BC3/DXT5, ETC2 EAC, BC5, RG11 EAC
  }
}

function typeBytes(type: THREE.TextureDataType): number {
  switch (type) {
    case THREE.FloatType:
    case THREE.UnsignedIntType:
    case THREE.IntType:
      return 4;
    case THREE.HalfFloatType:
    case THREE.UnsignedShortType:
    case THREE.ShortType:
      return 2;
    default:
      return 1;
  }
}

function channels(format: THREE.AnyPixelFormat): number {
  switch (format) {
    case THREE.RedFormat:
    case THREE.RedIntegerFormat:
    case THREE.AlphaFormat:
    case THREE.DepthFormat:
      return 1;
    case THREE.RGFormat:
    case THREE.RGIntegerFormat:
    case THREE.DepthStencilFormat:
      return 2;
    case THREE.RGBFormat:
      return 3;
    default:
      return 4;
  }
}

function imageSize(image: unknown): { w: number; h: number; d: number } {
  const im = image as { width?: number; height?: number; depth?: number; videoWidth?: number; videoHeight?: number } | null;
  if (!im) return { w: 0, h: 0, d: 1 };
  return { w: im.width ?? im.videoWidth ?? 0, h: im.height ?? im.videoHeight ?? 0, d: im.depth ?? 1 };
}

export class MemoryLedger {
  private readonly textures = new Map<number, { bytes: number; cls: TextureClass; name: string }>();
  private readonly geometries = new Map<number, number>();
  private readonly targets = new Map<string, number>();

  /** Estimated GPU bytes of a texture as uploaded. */
  static textureBytes(tex: THREE.Texture): number {
    if ((tex as THREE.CompressedTexture).isCompressedTexture) {
      const mips = (tex as THREE.CompressedTexture).mipmaps as Array<{ data?: ArrayBufferView; width: number; height: number }> | undefined;
      const recorded = (tex.userData as { gpuBytes?: number }).gpuBytes;
      if (typeof recorded === 'number') return recorded;
      let sum = 0;
      if (mips?.length) {
        const bpp = compressedBytesPerTexel(tex.format);
        for (const m of mips) sum += m.data && m.data.byteLength > 0 ? m.data.byteLength : Math.max(4, m.width) * Math.max(4, m.height) * bpp;
      }
      return sum;
    }
    if ((tex as THREE.DepthTexture).isDepthTexture) {
      const { w, h } = imageSize(tex.image);
      return w * h * 4;
    }
    const { w, h, d } = imageSize(tex.image);
    if (!w || !h) return 0;
    const isData = (tex as THREE.DataTexture).isDataTexture || (tex as THREE.Data3DTexture).isData3DTexture || (tex as THREE.DataArrayTexture).isDataArrayTexture;
    // Data textures with an explicit mip chain (uncompressed KTX2): the chain as stored.
    const explicit = isData ? (tex.mipmaps as Array<{ data?: ArrayBufferView }> | undefined) : undefined;
    if (explicit?.length && explicit.every((m) => m && m.data)) {
      let sum = 0;
      for (const m of explicit) sum += m.data!.byteLength;
      if (sum > 0) return sum;
    }
    const texel = isData ? channels(tex.format) * typeBytes(tex.type) : 4;
    const mipFactor = tex.generateMipmaps && tex.minFilter !== THREE.LinearFilter && tex.minFilter !== THREE.NearestFilter ? 4 / 3 : 1;
    return Math.round(w * h * d * texel * mipFactor);
  }

  static geometryBytes(geo: THREE.BufferGeometry): number {
    let sum = geo.index ? geo.index.array.byteLength : 0;
    for (const name of Object.keys(geo.attributes)) {
      const a = geo.attributes[name] as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
      sum += (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
        ? (a as THREE.InterleavedBufferAttribute).data.array.byteLength
        : (a as THREE.BufferAttribute).array.byteLength;
    }
    for (const list of Object.values(geo.morphAttributes)) {
      for (const a of list) sum += (a as THREE.BufferAttribute).array?.byteLength ?? 0;
    }
    return sum;
  }

  /** Bytes of a render target: colour attachments x samples, plus depth. */
  static renderTargetBytes(rt: THREE.WebGLRenderTarget | null | undefined): number {
    if (!rt) return 0;
    const samples = Math.max(1, rt.samples || 0);
    let sum = 0;
    for (const t of rt.textures) sum += rt.width * rt.height * channels(t.format) * typeBytes(t.type);
    if (samples > 1) sum += sum * samples; // multisampled renderbuffers + resolve textures
    if (rt.depthBuffer || rt.depthTexture) sum += rt.width * rt.height * 4 * samples;
    return sum;
  }

  /** Track a texture (e.g. from the loaders); it leaves the ledger when disposed. */
  trackTexture(tex: THREE.Texture, cls: TextureClass, bytes = MemoryLedger.textureBytes(tex)): void {
    if (this.textures.has(tex.id)) return;
    this.textures.set(tex.id, { bytes, cls, name: tex.name });
    const onDispose = (): void => {
      this.textures.delete(tex.id);
      tex.removeEventListener('dispose', onDispose);
    };
    tex.addEventListener('dispose', onDispose);
  }

  trackGeometry(geo: THREE.BufferGeometry): void {
    if (this.geometries.has(geo.id)) return;
    this.geometries.set(geo.id, MemoryLedger.geometryBytes(geo));
    const onDispose = (): void => {
      this.geometries.delete(geo.id);
      geo.removeEventListener('dispose', onDispose);
    };
    geo.addEventListener('dispose', onDispose);
  }

  /** Render targets owned by the pipeline, shadow maps and the canvas backbuffer, by name. */
  setRenderTarget(name: string, bytes: number): void {
    if (bytes > 0) this.targets.set(name, bytes);
    else this.targets.delete(name);
  }

  /** Render-target entries by name (bytes). */
  renderTargets(): Record<string, number> {
    return Object.fromEntries(this.targets);
  }

  clearRenderTargets(prefix = ''): void {
    for (const k of [...this.targets.keys()]) if (k.startsWith(prefix)) this.targets.delete(k);
  }

  /**
   * Current estimate: tracked items plus anything reachable from the given roots that was not
   * tracked (scanned on demand; never call this per frame).
   */
  estimate(roots: ReadonlyArray<THREE.Object3D | null | undefined> = []): LedgerEstimate {
    let textureBytes = 0;
    const byClass: LedgerEstimate['byClass'] = {};
    for (const t of this.textures.values()) {
      textureBytes += t.bytes;
      byClass[t.cls] = (byClass[t.cls] ?? 0) + t.bytes;
    }
    let geometryBytes = 0;
    for (const b of this.geometries.values()) geometryBytes += b;
    const seenTex = new Set<number>(this.textures.keys());
    const seenGeo = new Set<number>(this.geometries.keys());
    let scanned = 0;
    const addTex = (t: unknown): void => {
      const tex = t as THREE.Texture;
      if (!tex || !tex.isTexture || seenTex.has(tex.id) || (tex as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) return;
      seenTex.add(tex.id);
      const b = MemoryLedger.textureBytes(tex);
      textureBytes += b;
      byClass.untracked = (byClass.untracked ?? 0) + b;
      scanned++;
    };
    for (const root of roots) {
      if (!root) continue;
      const scene = root as THREE.Scene;
      if (scene.isScene) {
        addTex(scene.background);
        addTex(scene.environment);
      }
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !seenGeo.has(mesh.geometry.id)) {
          seenGeo.add(mesh.geometry.id);
          geometryBytes += MemoryLedger.geometryBytes(mesh.geometry);
        }
        const inst = obj as THREE.InstancedMesh;
        if (inst.isInstancedMesh) geometryBytes += inst.instanceMatrix.array.byteLength + (inst.instanceColor?.array.byteLength ?? 0);
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const m of mats) {
          for (const v of Object.values(m as unknown as Record<string, unknown>)) addTex(v);
          const uniforms = (m as THREE.ShaderMaterial).uniforms;
          if (uniforms) for (const u of Object.values(uniforms)) addTex(u?.value);
        }
      });
    }
    let renderTargetBytes = 0;
    for (const b of this.targets.values()) renderTargetBytes += b;
    const totalBytes = textureBytes + renderTargetBytes + geometryBytes;
    const mb = (b: number): number => Math.round((b / MB) * 10) / 10;
    return {
      textureBytes,
      renderTargetBytes,
      geometryBytes,
      totalBytes,
      textureMB: mb(textureBytes),
      renderTargetMB: mb(renderTargetBytes),
      geometryMB: mb(geometryBytes),
      totalMB: mb(totalBytes),
      trackedTextures: this.textures.size,
      scannedTextures: scanned,
      byClass,
    };
  }

  /**
   * Pack admission (§8.6): a pack whose manifest texture estimate (at the tier's skip levels) would
   * push the ledger over the tier's texture budget is refused; each extra skip level divides the
   * texture bytes by about 4. Returns how many extra skip levels make it fit (0 = fits as is).
   */
  checkPack(estimate: { textureBytes: number; geometryBytes?: number }, preset: QualityPreset, currentTextureBytes = 0): { ok: boolean; extraSkip: number } {
    const budget = preset.budgets.textureMB * MB;
    let bytes = estimate.textureBytes;
    for (let extra = 0; extra <= 2; extra++) {
      if (currentTextureBytes + bytes <= budget) return { ok: extra === 0, extraSkip: extra };
      bytes /= 4;
    }
    return { ok: false, extraSkip: 2 };
  }

  dispose(): void {
    this.textures.clear();
    this.geometries.clear();
    this.targets.clear();
  }
}
