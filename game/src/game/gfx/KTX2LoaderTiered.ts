// KTX2LoaderTiered: a fork of three r187 examples/jsm/loaders/KTX2Loader.js (pinned: three@0.187.0).
// Changes against r187 (DESIGN §8.6):
//   1. Each request carries skipLevels (per texture class and tier, Quality.mipSkipFor). The worker's
//      transcode loop starts at that level, so skipped levels are never transcoded or uploaded.
//      The stock loader transcodes every level.
//   2. withSkip(n) returns a lightweight view (isKTX2Loader, load, parse) sharing the same workers,
//      so each GLTFLoader can be bound to one texture class.
//   3. After upload (texture.onUpdate) the transcoded mip arrays are dropped to free WebView memory
//      (context loss reloads the pack, so the data is not needed again); the uploaded byte count is
//      kept in texture.userData.gpuBytes for the MemoryLedger.
//   4. The worker is a source string rather than Function#toString (safe under any minifier).
// Keep in sync with r187 when three is upgraded; postprocessing pins three < 0.188 anyway.
import {
  CompressedArrayTexture,
  CompressedCubeTexture,
  CompressedTexture,
  Data3DTexture,
  DataTexture,
  FileLoader,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Loader,
  NearestFilter,
  NearestMipmapNearestFilter,
  NoColorSpace,
  R11_EAC_Format,
  RED_GREEN_RGTC2_Format,
  RED_RGTC1_Format,
  RG11_EAC_Format,
  RGBAFormat,
  RGBA_ASTC_4x4_Format,
  RGBA_ASTC_6x6_Format,
  RGBA_BPTC_Format,
  RGBA_ETC2_EAC_Format,
  RGBA_PVRTC_2BPPV1_Format,
  RGBA_PVRTC_4BPPV1_Format,
  RGBA_S3TC_DXT1_Format,
  RGBA_S3TC_DXT5_Format,
  RGBFormat,
  RGB_BPTC_UNSIGNED_Format,
  RGB_ETC1_Format,
  RGB_ETC2_Format,
  RGB_PVRTC_4BPPV1_Format,
  RGB_S3TC_DXT1_Format,
  RGFormat,
  RedFormat,
  SIGNED_RED_GREEN_RGTC2_Format,
  SIGNED_RED_RGTC1_Format,
  SIGNED_R11_EAC_Format,
  SIGNED_RG11_EAC_Format,
  SRGBColorSpace,
  UnsignedByteType,
  UnsignedInt101111Type,
  UnsignedInt5999Type,
  UnsignedShortType,
  type LoadingManager,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { WorkerPool } from 'three/examples/jsm/utils/WorkerPool.js';
import { DisplayP3ColorSpace, LinearDisplayP3ColorSpace } from 'three/examples/jsm/math/ColorSpaces.js';
import { ZSTDDecoder } from 'three/examples/jsm/libs/zstddec.module.js';
import {
  read,
  KHR_DF_FLAG_ALPHA_PREMULTIPLIED,
  KHR_DF_PRIMARIES_BT709,
  KHR_DF_PRIMARIES_DISPLAYP3,
  KHR_DF_PRIMARIES_UNSPECIFIED,
  KHR_DF_TRANSFER_SRGB,
  KHR_SUPERCOMPRESSION_NONE,
  KHR_SUPERCOMPRESSION_ZSTD,
  VK_FORMAT_ASTC_4x4_SFLOAT_BLOCK_EXT,
  VK_FORMAT_ASTC_6x6_SFLOAT_BLOCK_EXT,
  VK_FORMAT_ASTC_4x4_SRGB_BLOCK,
  VK_FORMAT_ASTC_4x4_UNORM_BLOCK,
  VK_FORMAT_ASTC_6x6_SRGB_BLOCK,
  VK_FORMAT_ASTC_6x6_UNORM_BLOCK,
  VK_FORMAT_BC1_RGBA_SRGB_BLOCK,
  VK_FORMAT_BC1_RGBA_UNORM_BLOCK,
  VK_FORMAT_BC1_RGB_SRGB_BLOCK,
  VK_FORMAT_BC1_RGB_UNORM_BLOCK,
  VK_FORMAT_BC3_SRGB_BLOCK,
  VK_FORMAT_BC3_UNORM_BLOCK,
  VK_FORMAT_BC4_SNORM_BLOCK,
  VK_FORMAT_BC4_UNORM_BLOCK,
  VK_FORMAT_BC5_SNORM_BLOCK,
  VK_FORMAT_BC5_UNORM_BLOCK,
  VK_FORMAT_BC7_SRGB_BLOCK,
  VK_FORMAT_BC7_UNORM_BLOCK,
  VK_FORMAT_ETC2_R8G8B8_SRGB_BLOCK,
  VK_FORMAT_ETC2_R8G8B8A8_SRGB_BLOCK,
  VK_FORMAT_EAC_R11_UNORM_BLOCK,
  VK_FORMAT_EAC_R11_SNORM_BLOCK,
  VK_FORMAT_EAC_R11G11_UNORM_BLOCK,
  VK_FORMAT_EAC_R11G11_SNORM_BLOCK,
  VK_FORMAT_PVRTC1_4BPP_SRGB_BLOCK_IMG,
  VK_FORMAT_PVRTC1_4BPP_UNORM_BLOCK_IMG,
  VK_FORMAT_PVRTC1_2BPP_SRGB_BLOCK_IMG,
  VK_FORMAT_PVRTC1_2BPP_UNORM_BLOCK_IMG,
  VK_FORMAT_R16G16B16A16_SFLOAT,
  VK_FORMAT_R16G16B16A16_UNORM,
  VK_FORMAT_R16G16_SFLOAT,
  VK_FORMAT_R16_SFLOAT,
  VK_FORMAT_R32G32B32A32_SFLOAT,
  VK_FORMAT_R32G32_SFLOAT,
  VK_FORMAT_R32_SFLOAT,
  VK_FORMAT_R8G8B8A8_SRGB,
  VK_FORMAT_R8G8B8A8_UNORM,
  VK_FORMAT_R8G8_SRGB,
  VK_FORMAT_R8G8_UNORM,
  VK_FORMAT_R8_SRGB,
  VK_FORMAT_R8_UNORM,
  VK_FORMAT_E5B9G9R9_UFLOAT_PACK32,
  VK_FORMAT_B10G11R11_UFLOAT_PACK32,
  VK_FORMAT_UNDEFINED,
  type KTX2Container,
} from 'three/examples/jsm/libs/ktx-parse.module.js';

export interface KTX2WorkerConfig {
  astcSupported: boolean;
  astcHDRSupported: boolean;
  etc1Supported: boolean;
  etc2Supported: boolean;
  dxtSupported: boolean;
  bptcSupported: boolean;
  pvrtcSupported: boolean;
}

export type KTX2Texture = CompressedTexture | CompressedArrayTexture | CompressedCubeTexture | DataTexture | Data3DTexture;

/** What GLTFLoader needs from a KTX2 loader (isKTX2Loader + load + parse). */
export interface KTX2SkipView {
  readonly isKTX2Loader: true;
  readonly skipLevels: number;
  load(url: string, onLoad: (t: KTX2Texture) => void, onProgress?: (e: ProgressEvent) => void, onError?: (e: unknown) => void): void;
  parse(buffer: ArrayBuffer, onLoad?: (t: KTX2Texture) => void, onError?: (e: unknown) => void): void;
  loadAsync(url: string): Promise<KTX2Texture>;
}

const BasisFormat = { ETC1S: 0, UASTC: 1, UASTC_HDR: 2 };
const TranscoderFormat = {
  ETC1: 0,
  ETC2: 1,
  BC1: 2,
  BC3: 3,
  BC4: 4,
  BC5: 5,
  BC7_M6_OPAQUE_ONLY: 6,
  BC7_M5: 7,
  PVRTC1_4_RGB: 8,
  PVRTC1_4_RGBA: 9,
  ASTC_4x4: 10,
  ATC_RGB: 11,
  ATC_RGBA_INTERPOLATED_ALPHA: 12,
  RGBA32: 13,
  RGB565: 14,
  BGR565: 15,
  RGBA4444: 16,
  BC6H: 22,
  RGB_HALF: 24,
  RGBA_HALF: 25,
};
const EngineFormat = {
  RGBAFormat,
  RGBA_ASTC_4x4_Format,
  RGB_BPTC_UNSIGNED_Format,
  RGBA_BPTC_Format,
  RGBA_ETC2_EAC_Format,
  RGBA_PVRTC_4BPPV1_Format,
  RGBA_S3TC_DXT5_Format,
  RGB_ETC1_Format,
  RGB_ETC2_Format,
  RGB_PVRTC_4BPPV1_Format,
  RGBA_S3TC_DXT1_Format,
};
const EngineType = { UnsignedByteType, HalfFloatType, FloatType };

// The r187 BasisWorker body, with the transcode loop starting at taskConfig.skipLevels.
const WORKER_SOURCE = `
let config;
let transcoderPending;
let BasisModule;
const EngineFormat = _EngineFormat;
const EngineType = _EngineType;
const TranscoderFormat = _TranscoderFormat;
const BasisFormat = _BasisFormat;

self.addEventListener('message', function (e) {
  const message = e.data;
  switch (message.type) {
    case 'init':
      config = message.config;
      init(message.transcoderBinary);
      break;
    case 'transcode':
      transcoderPending.then(() => {
        try {
          const skipLevels = (message.taskConfig && message.taskConfig.skipLevels) | 0;
          const r = transcode(message.buffer, skipLevels);
          self.postMessage({ type: 'transcode', id: message.id, data: { faces: r.faces, width: r.width, height: r.height, hasAlpha: r.hasAlpha, format: r.format, type: r.type, dfdFlags: r.dfdFlags, skipped: r.skipped, levels: r.levels } }, r.buffers);
        } catch (error) {
          console.error(error);
          self.postMessage({ type: 'error', id: message.id, error: error.message });
        }
      });
      break;
  }
});

function init(wasmBinary) {
  transcoderPending = new Promise((resolve) => {
    BasisModule = { wasmBinary, onRuntimeInitialized: resolve };
    BASIS(BasisModule);
  }).then(() => {
    BasisModule.initializeBasis();
    if (BasisModule.KTX2File === undefined) {
      console.warn('KTX2LoaderTiered: Please update Basis Universal transcoder.');
    }
  });
}

function transcode(buffer, skipLevels) {
  const ktx2File = new BasisModule.KTX2File(new Uint8Array(buffer));
  function cleanup() {
    ktx2File.close();
    ktx2File.delete();
  }
  if (!ktx2File.isValid()) {
    cleanup();
    throw new Error('KTX2LoaderTiered: Invalid or unsupported .ktx2 file');
  }
  let basisFormat;
  if (ktx2File.isUASTC()) basisFormat = BasisFormat.UASTC;
  else if (ktx2File.isETC1S()) basisFormat = BasisFormat.ETC1S;
  else if (ktx2File.isHDR()) basisFormat = BasisFormat.UASTC_HDR;
  else throw new Error('KTX2LoaderTiered: Unknown Basis encoding');

  const width = ktx2File.getWidth();
  const height = ktx2File.getHeight();
  const layerCount = ktx2File.getLayers() || 1;
  const levelCount = ktx2File.getLevels();
  const faceCount = ktx2File.getFaces();
  const hasAlpha = ktx2File.getHasAlpha();
  const dfdFlags = ktx2File.getDFDFlags();
  const tf = getTranscoderFormat(basisFormat, width, height, hasAlpha);
  if (!width || !height || !levelCount) {
    cleanup();
    throw new Error('KTX2LoaderTiered: Invalid texture');
  }
  if (!ktx2File.startTranscoding()) {
    cleanup();
    throw new Error('KTX2LoaderTiered: .startTranscoding failed');
  }
  const skip = Math.max(0, Math.min(skipLevels, levelCount - 1));
  const faces = [];
  const buffers = [];
  let outWidth = width;
  let outHeight = height;
  for (let face = 0; face < faceCount; face++) {
    const mipmaps = [];
    for (let mip = skip; mip < levelCount; mip++) {
      const layerMips = [];
      let mipWidth, mipHeight;
      for (let layer = 0; layer < layerCount; layer++) {
        const levelInfo = ktx2File.getImageLevelInfo(mip, layer, face);
        if (face === 0 && mip === skip && layer === 0 && (levelInfo.origWidth % 4 !== 0 || levelInfo.origHeight % 4 !== 0)) {
          console.warn('KTX2LoaderTiered: ETC1S and UASTC textures should use multiple-of-four dimensions.');
        }
        if (levelCount > 1) {
          mipWidth = levelInfo.origWidth;
          mipHeight = levelInfo.origHeight;
        } else {
          mipWidth = levelInfo.width;
          mipHeight = levelInfo.height;
        }
        let dst = new Uint8Array(ktx2File.getImageTranscodedSizeInBytes(mip, layer, 0, tf.transcoderFormat));
        const status = ktx2File.transcodeImage(dst, mip, layer, face, tf.transcoderFormat, 0, -1, -1);
        if (tf.engineType === EngineType.HalfFloatType) {
          dst = new Uint16Array(dst.buffer, dst.byteOffset, dst.byteLength / Uint16Array.BYTES_PER_ELEMENT);
        }
        if (!status) {
          cleanup();
          throw new Error('KTX2LoaderTiered: .transcodeImage failed.');
        }
        layerMips.push(dst);
      }
      const mipData = concat(layerMips);
      if (mip === skip) {
        outWidth = mipWidth;
        outHeight = mipHeight;
      }
      mipmaps.push({ data: mipData, width: mipWidth, height: mipHeight });
      buffers.push(mipData.buffer);
    }
    faces.push({ mipmaps, width: outWidth, height: outHeight, format: tf.engineFormat, type: tf.engineType });
  }
  cleanup();
  return { faces, buffers, width: outWidth, height: outHeight, hasAlpha, dfdFlags, format: tf.engineFormat, type: tf.engineType, skipped: skip, levels: levelCount };
}

const FORMAT_OPTIONS = [
  { if: 'astcSupported', basisFormat: [BasisFormat.UASTC], transcoderFormat: [TranscoderFormat.ASTC_4x4, TranscoderFormat.ASTC_4x4], engineFormat: [EngineFormat.RGBA_ASTC_4x4_Format, EngineFormat.RGBA_ASTC_4x4_Format], engineType: [EngineType.UnsignedByteType], priorityETC1S: Infinity, priorityUASTC: 1, needsPowerOfTwo: false },
  { if: 'bptcSupported', basisFormat: [BasisFormat.ETC1S, BasisFormat.UASTC], transcoderFormat: [TranscoderFormat.BC7_M5, TranscoderFormat.BC7_M5], engineFormat: [EngineFormat.RGBA_BPTC_Format, EngineFormat.RGBA_BPTC_Format], engineType: [EngineType.UnsignedByteType], priorityETC1S: 3, priorityUASTC: 2, needsPowerOfTwo: false },
  { if: 'dxtSupported', basisFormat: [BasisFormat.ETC1S, BasisFormat.UASTC], transcoderFormat: [TranscoderFormat.BC1, TranscoderFormat.BC3], engineFormat: [EngineFormat.RGBA_S3TC_DXT1_Format, EngineFormat.RGBA_S3TC_DXT5_Format], engineType: [EngineType.UnsignedByteType], priorityETC1S: 4, priorityUASTC: 5, needsPowerOfTwo: false },
  { if: 'etc2Supported', basisFormat: [BasisFormat.ETC1S, BasisFormat.UASTC], transcoderFormat: [TranscoderFormat.ETC1, TranscoderFormat.ETC2], engineFormat: [EngineFormat.RGB_ETC2_Format, EngineFormat.RGBA_ETC2_EAC_Format], engineType: [EngineType.UnsignedByteType], priorityETC1S: 1, priorityUASTC: 3, needsPowerOfTwo: false },
  { if: 'etc1Supported', basisFormat: [BasisFormat.ETC1S, BasisFormat.UASTC], transcoderFormat: [TranscoderFormat.ETC1], engineFormat: [EngineFormat.RGB_ETC1_Format], engineType: [EngineType.UnsignedByteType], priorityETC1S: 2, priorityUASTC: 4, needsPowerOfTwo: false },
  { if: 'pvrtcSupported', basisFormat: [BasisFormat.ETC1S, BasisFormat.UASTC], transcoderFormat: [TranscoderFormat.PVRTC1_4_RGB, TranscoderFormat.PVRTC1_4_RGBA], engineFormat: [EngineFormat.RGB_PVRTC_4BPPV1_Format, EngineFormat.RGBA_PVRTC_4BPPV1_Format], engineType: [EngineType.UnsignedByteType], priorityETC1S: 5, priorityUASTC: 6, needsPowerOfTwo: true },
  { if: 'bptcSupported', basisFormat: [BasisFormat.UASTC_HDR], transcoderFormat: [TranscoderFormat.BC6H], engineFormat: [EngineFormat.RGB_BPTC_UNSIGNED_Format], engineType: [EngineType.HalfFloatType], priorityHDR: 1, needsPowerOfTwo: false },
  { basisFormat: [BasisFormat.ETC1S, BasisFormat.UASTC], transcoderFormat: [TranscoderFormat.RGBA32, TranscoderFormat.RGBA32], engineFormat: [EngineFormat.RGBAFormat, EngineFormat.RGBAFormat], engineType: [EngineType.UnsignedByteType, EngineType.UnsignedByteType], priorityETC1S: 100, priorityUASTC: 100, needsPowerOfTwo: false },
  { basisFormat: [BasisFormat.UASTC_HDR], transcoderFormat: [TranscoderFormat.RGBA_HALF], engineFormat: [EngineFormat.RGBAFormat], engineType: [EngineType.HalfFloatType], priorityHDR: 100, needsPowerOfTwo: false },
];

const OPTIONS = {
  [BasisFormat.ETC1S]: FORMAT_OPTIONS.filter((opt) => opt.basisFormat.includes(BasisFormat.ETC1S)).sort((a, b) => a.priorityETC1S - b.priorityETC1S),
  [BasisFormat.UASTC]: FORMAT_OPTIONS.filter((opt) => opt.basisFormat.includes(BasisFormat.UASTC)).sort((a, b) => a.priorityUASTC - b.priorityUASTC),
  [BasisFormat.UASTC_HDR]: FORMAT_OPTIONS.filter((opt) => opt.basisFormat.includes(BasisFormat.UASTC_HDR)).sort((a, b) => a.priorityHDR - b.priorityHDR),
};

function getTranscoderFormat(basisFormat, width, height, hasAlpha) {
  const options = OPTIONS[basisFormat];
  for (let i = 0; i < options.length; i++) {
    const opt = options[i];
    if (opt.if && !config[opt.if]) continue;
    if (!opt.basisFormat.includes(basisFormat)) continue;
    if (hasAlpha && opt.transcoderFormat.length < 2) continue;
    if (opt.needsPowerOfTwo && !(isPowerOfTwo(width) && isPowerOfTwo(height))) continue;
    const transcoderFormat = opt.transcoderFormat[hasAlpha ? 1 : 0];
    const engineFormat = opt.engineFormat[hasAlpha ? 1 : 0];
    const engineType = opt.engineType[0];
    return { transcoderFormat, engineFormat, engineType };
  }
  throw new Error('KTX2LoaderTiered: Failed to identify transcoding target.');
}

function isPowerOfTwo(value) {
  if (value <= 2) return true;
  return (value & (value - 1)) === 0 && value !== 0;
}

function concat(arrays) {
  if (arrays.length === 1) return arrays[0];
  let totalByteLength = 0;
  for (let i = 0; i < arrays.length; i++) totalByteLength += arrays[i].byteLength;
  const result = new Uint8Array(totalByteLength);
  let byteOffset = 0;
  for (let i = 0; i < arrays.length; i++) {
    result.set(arrays[i], byteOffset);
    byteOffset += arrays[i].byteLength;
  }
  return result;
}
`;

interface TranscodeMessage {
  type: 'transcode' | 'error';
  error?: string;
  data: {
    faces: Array<{ mipmaps: Array<{ data: Uint8Array | Uint16Array; width: number; height: number }>; width: number; height: number; format: number; type: number }>;
    width: number;
    height: number;
    hasAlpha: boolean;
    format: number;
    type: number;
    dfdFlags: number;
    skipped: number;
    levels: number;
  };
}

const taskCache = new WeakMap<ArrayBuffer, { promise: Promise<KTX2Texture> }>();
let activeLoaders = 0;
let zstdPromise: Promise<ZSTDDecoder> | null = null;

/** Textures whose mip data was dropped (weakly held), for placeholderDroppedTextures(). */
const dropped = new Set<WeakRef<Texture>>();

/** Drops the CPU-side mip data once three has uploaded it, keeping the byte count. */
function dropMipsAfterUpload(texture: Texture): void {
  const t = texture as CompressedTexture;
  const mips = t.mipmaps as Array<{ data: ArrayBufferView; width: number; height: number }> | undefined;
  if (!mips?.length) return;
  let bytes = 0;
  for (const m of mips) bytes += m.data?.byteLength ?? 0;
  (texture.userData as { gpuBytes?: number; mipsDropped?: boolean }).gpuBytes = bytes;
  (texture.userData as { mipsDropped?: boolean }).mipsDropped = true;
  for (const m of mips) m.data = new Uint8Array(0);
  texture.onUpdate = null;
  if (typeof WeakRef !== 'undefined') dropped.add(new WeakRef(texture));
}

/** Bytes and block size of the smallest valid image of a compressed format. */
function placeholderBlock(format: number): { size: number; bytes: number } {
  switch (format) {
    case RGB_ETC1_Format:
    case RGB_ETC2_Format:
    case RGB_S3TC_DXT1_Format:
    case RGBA_S3TC_DXT1_Format:
    case R11_EAC_Format:
    case SIGNED_R11_EAC_Format:
    case RED_RGTC1_Format:
    case SIGNED_RED_RGTC1_Format:
      return { size: 4, bytes: 8 };
    case RGB_PVRTC_4BPPV1_Format:
    case RGBA_PVRTC_4BPPV1_Format:
      return { size: 8, bytes: 32 }; // PVRTC needs at least 8x8
    case RGBA_PVRTC_2BPPV1_Format:
      return { size: 16, bytes: 64 };
    case RGBA_ASTC_6x6_Format:
      return { size: 6, bytes: 16 };
    default:
      return { size: 4, bytes: 16 }; // ASTC 4x4, BC7, BC3, ETC2 EAC, RG11, BC5
  }
}

/**
 * After a context recreation (RenderHost.recreate): every live texture whose mip data was dropped gets
 * a tiny valid image of its own format, so the new context never uploads empty arrays (WebGL errors)
 * and samples a flat colour until the owner reloads the file (the 'recreate' contract of §4.4).
 * Returns how many textures were replaced.
 */
export function placeholderDroppedTextures(): number {
  let n = 0;
  for (const ref of [...dropped]) {
    dropped.delete(ref);
    const tex = ref.deref() as (Texture & { mipmaps?: unknown[]; image: unknown }) | undefined;
    if (!tex) continue;
    if ((tex as CompressedTexture).isCompressedTexture) {
      const { size, bytes } = placeholderBlock(tex.format as number);
      const layers = (tex as CompressedArrayTexture).isCompressedArrayTexture ? Math.max(1, (tex.image as { depth?: number }).depth ?? 1) : 1;
      tex.mipmaps = [{ data: new Uint8Array(bytes * layers), width: size, height: size }];
      tex.image = layers > 1 ? { width: size, height: size, depth: layers } : { width: size, height: size };
    } else {
      const packed = tex.type === UnsignedInt5999Type || tex.type === UnsignedInt101111Type;
      const ctor = tex.type === FloatType || packed ? (packed ? Uint32Array : Float32Array) : tex.type === HalfFloatType || tex.type === UnsignedShortType ? Uint16Array : Uint8Array;
      const channels = packed ? 1 : tex.format === RedFormat ? 1 : tex.format === RGFormat ? 2 : tex.format === RGBFormat ? 3 : 4;
      const data = new ctor(channels);
      tex.mipmaps = [];
      tex.image = { data, width: 1, height: 1, depth: 1 };
    }
    tex.minFilter = LinearFilter;
    tex.generateMipmaps = false;
    (tex.userData as { gpuBytes?: number; placeholder?: boolean }).gpuBytes = 16;
    (tex.userData as { placeholder?: boolean }).placeholder = true;
    tex.needsUpdate = true;
    n++;
  }
  return n;
}

export class KTX2LoaderTiered extends Loader<KTX2Texture> {
  readonly isKTX2Loader = true;
  transcoderPath = '';
  transcoderBinary: ArrayBuffer | null = null;
  transcoderPending: Promise<void> | null = null;
  readonly workerPool = new WorkerPool();
  workerSourceURL = '';
  workerConfig: KTX2WorkerConfig | null = null;
  /** Skip used by load()/parse() calls that do not pass one. */
  defaultSkip = 0;
  /** Drop transcoded mip arrays after upload (§8.6). */
  dropMips = true;
  private disposed = false;
  private counted = false;
  // Keep compressed source bytes, not the much larger transcoded mip arrays. Embedded GLB blob
  // URLs are revoked after loading, so the source is also the only reliable context-loss recovery.
  private readonly restoreSources = new Map<KTX2Texture, { buffer: ArrayBuffer; skip: number }>();

  constructor(manager?: LoadingManager) {
    super(manager);
  }

  setTranscoderPath(path: string): this {
    this.transcoderPath = path;
    return this;
  }

  setWorkerLimit(limit: number): this {
    this.workerPool.setWorkerLimit(limit);
    return this;
  }

  detectSupport(renderer: WebGLRenderer): this {
    const has = (name: string): boolean => renderer.extensions.has(name);
    const astc = has('WEBGL_compressed_texture_astc');
    let astcHDR = false;
    if (astc) {
      try {
        astcHDR = (renderer.extensions.get('WEBGL_compressed_texture_astc') as { getSupportedProfiles(): string[] }).getSupportedProfiles().includes('hdr');
      } catch {
        astcHDR = false;
      }
    }
    this.workerConfig = {
      astcSupported: astc,
      astcHDRSupported: astcHDR,
      etc1Supported: has('WEBGL_compressed_texture_etc1'),
      etc2Supported: has('WEBGL_compressed_texture_etc'),
      dxtSupported: has('WEBGL_compressed_texture_s3tc'),
      bptcSupported: has('EXT_texture_compression_bptc'),
      pvrtcSupported: has('WEBGL_compressed_texture_pvrtc') || has('WEBKIT_WEBGL_compressed_texture_pvrtc'),
    };
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const cfg = this.workerConfig;
    if (nav && nav.platform.indexOf('Linux') >= 0 && nav.userAgent.indexOf('Android') < 0 && cfg.astcSupported && cfg.etc2Supported && cfg.bptcSupported && cfg.dxtSupported) {
      // Mesa exposes emulated ETC/ASTC on Linux desktops (r187 behaviour).
      cfg.astcSupported = false;
      cfg.etc1Supported = false;
      cfg.etc2Supported = false;
    }
    return this;
  }

  init(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('KTX2LoaderTiered: loader disposed.'));
    if (!this.transcoderPending) {
      const jsLoader = new FileLoader(this.manager);
      jsLoader.setPath(this.transcoderPath);
      jsLoader.setWithCredentials(this.withCredentials);
      const binaryLoader = new FileLoader(this.manager);
      binaryLoader.setPath(this.transcoderPath);
      binaryLoader.setResponseType('arraybuffer');
      binaryLoader.setWithCredentials(this.withCredentials);
      const jsContent = jsLoader.loadAsync('basis_transcoder.js') as Promise<string>;
      const binaryContent = binaryLoader.loadAsync('basis_transcoder.wasm') as Promise<ArrayBuffer>;
      this.transcoderPending = Promise.all([jsContent, binaryContent]).then(([js, binary]) => {
        if (this.disposed) throw new Error('KTX2LoaderTiered: loader disposed during initialization.');
        const body = [
          '/* constants */',
          'let _EngineFormat = ' + JSON.stringify(EngineFormat),
          'let _EngineType = ' + JSON.stringify(EngineType),
          'let _TranscoderFormat = ' + JSON.stringify(TranscoderFormat),
          'let _BasisFormat = ' + JSON.stringify(BasisFormat),
          '/* basis_transcoder.js */',
          js,
          '/* worker */',
          WORKER_SOURCE,
        ].join('\n');
        this.workerSourceURL = URL.createObjectURL(new Blob([body]));
        this.transcoderBinary = binary;
        this.workerPool.setWorkerCreator(() => {
          const worker = new Worker(this.workerSourceURL);
          const transcoderBinary = this.transcoderBinary!.slice(0);
          worker.postMessage({ type: 'init', config: this.workerConfig, transcoderBinary }, [transcoderBinary]);
          return worker;
        });
      });
      if (activeLoaders > 0) console.warn('KTX2LoaderTiered: multiple active loaders allocate more workers.');
      activeLoaders++;
      this.counted = true;
    }
    return this.transcoderPending;
  }

  load(
    url: string,
    onLoad: (t: KTX2Texture) => void,
    onProgress?: (e: ProgressEvent) => void,
    onError?: (e: unknown) => void,
    skipLevels: number = this.defaultSkip,
  ): void {
    if (this.disposed) { onError?.(new Error('KTX2LoaderTiered: loader disposed.')); return; }
    if (this.workerConfig === null) throw new Error('KTX2LoaderTiered: call detectSupport(renderer) first.');
    const loader = new FileLoader(this.manager);
    loader.setPath(this.path);
    loader.setCrossOrigin(this.crossOrigin);
    loader.setWithCredentials(this.withCredentials);
    loader.setRequestHeader(this.requestHeader);
    loader.setResponseType('arraybuffer');
    loader.load(url, (buffer) => this.parse(buffer as ArrayBuffer, onLoad, onError, skipLevels), onProgress, onError);
  }

  /** Promise form with an explicit skip. */
  loadWithSkip(url: string, skipLevels: number): Promise<KTX2Texture> {
    return new Promise((resolve, reject) => this.load(url, resolve, undefined, reject, skipLevels));
  }

  parse(buffer: ArrayBuffer, onLoad?: (t: KTX2Texture) => void, onError?: (e: unknown) => void, skipLevels: number = this.defaultSkip): void {
    if (this.disposed) { onError?.(new Error('KTX2LoaderTiered: loader disposed.')); return; }
    if (this.workerConfig === null) throw new Error('KTX2LoaderTiered: call detectSupport(renderer) first.');
    const cached = taskCache.get(buffer);
    if (cached) {
      cached.promise.then((t) => onLoad?.(t)).catch((e) => onError?.(e));
      return;
    }
    const restoreBuffer = buffer.slice(0);
    this.createTexture(buffer, skipLevels)
      .then((t) => {
        if (this.disposed) { t.dispose(); throw new Error('KTX2LoaderTiered: loader disposed.'); }
        this.restoreSources.set(t, { buffer: restoreBuffer, skip: skipLevels });
        const release = (): void => { this.restoreSources.delete(t); t.removeEventListener('dispose', release); };
        t.addEventListener('dispose', release);
        onLoad?.(t);
      })
      .catch((e) => onError?.(e));
  }

  async restoreTextures(): Promise<void> {
    // Two at a time to match the worker pool and bound temporary transcoded memory.
    const entries = [...this.restoreSources].filter(([t]) => t.userData.placeholder === true);
    let index = 0;
    const next = async (): Promise<void> => {
      while (!this.disposed && index < entries.length) {
        const [texture, source] = entries[index++];
        if (!this.restoreSources.has(texture)) continue;
        const fresh = await this.createTexture(source.buffer.slice(0), source.skip);
        if (this.disposed || !this.restoreSources.has(texture)) { fresh.dispose(); continue; }
        texture.image = fresh.image;
        texture.mipmaps = fresh.mipmaps;
        texture.format = fresh.format;
        texture.type = fresh.type;
        texture.minFilter = fresh.minFilter;
        texture.onUpdate = fresh.onUpdate;
        delete texture.userData.placeholder;
        delete texture.userData.mipsDropped;
        texture.needsUpdate = true;
        fresh.dispose();
      }
    };
    await Promise.all([next(), next()]);
  }

  /** A view bound to one skip level, for GLTFLoader.setKTX2Loader (shares the worker pool). */
  withSkip(skipLevels: number): KTX2SkipView {
    const self = this;
    return {
      isKTX2Loader: true,
      skipLevels,
      load(url, onLoad, onProgress, onError) {
        self.load(url, onLoad, onProgress, onError, skipLevels);
      },
      parse(buffer, onLoad, onError) {
        self.parse(buffer, onLoad, onError, skipLevels);
      },
      loadAsync(url) {
        return self.loadWithSkip(url, skipLevels);
      },
    };
  }

  private async createTexture(buffer: ArrayBuffer, skipLevels: number): Promise<KTX2Texture> {
    const container = read(new Uint8Array(buffer));
    const isBasisHDR = container.vkFormat === VK_FORMAT_ASTC_4x4_SFLOAT_BLOCK_EXT && container.dataFormatDescriptor[0].colorModel === 0xa7;
    const needsTranscoder = container.vkFormat === VK_FORMAT_UNDEFINED || (isBasisHDR && !this.workerConfig!.astcHDRSupported);
    if (!needsTranscoder) {
      const raw = await createRawTexture(container, skipLevels);
      if (this.dropMips) raw.onUpdate = dropMipsAfterUpload;
      return raw;
    }
    const pending = this.init()
      .then(() => this.workerPool.postMessage({ type: 'transcode', buffer, taskConfig: { skipLevels } }, [buffer]))
      .then((e) => this.createTextureFrom(e.data as TranscodeMessage, container));
    taskCache.set(buffer, { promise: pending });
    return pending;
  }

  private createTextureFrom(result: TranscodeMessage, container: KTX2Container): Promise<KTX2Texture> | KTX2Texture {
    const { type: messageType, error, data } = result;
    if (messageType === 'error') return Promise.reject(error);
    const { faces, width, height, format, type, dfdFlags } = data;
    let texture: KTX2Texture;
    if (container.faceCount === 6) {
      texture = new CompressedCubeTexture(faces as unknown as CompressedTexture[], format as never, type as never);
    } else {
      const mipmaps = faces[0].mipmaps as never;
      texture =
        container.layerCount > 1
          ? new CompressedArrayTexture(mipmaps, width, height, container.layerCount, format as never, type as never)
          : (new CompressedTexture(mipmaps, width, height, format as never, type as never) as CompressedTexture);
    }
    texture.minFilter = faces[0].mipmaps.length === 1 ? LinearFilter : LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    texture.colorSpace = parseColorSpace(container);
    texture.premultiplyAlpha = !!(dfdFlags & KHR_DF_FLAG_ALPHA_PREMULTIPLIED);
    texture.userData.ktx2 = { skipped: data.skipped, levels: data.levels, width, height };
    if (this.dropMips) texture.onUpdate = dropMipsAfterUpload;
    return texture;
  }

  dispose(): this {
    if (this.disposed) return this;
    this.disposed = true;
    this.workerPool.dispose();
    if (this.workerSourceURL) URL.revokeObjectURL(this.workerSourceURL);
    this.workerSourceURL = '';
    this.transcoderBinary = null;
    if (this.counted) activeLoaders = Math.max(0, activeLoaders - 1);
    this.counted = false;
    this.restoreSources.clear();
    return this;
  }
}

// ---- non-Basis textures (raw or zstd-supercompressed), r187 createRawTexture with skipLevels ---------

const UNCOMPRESSED_FORMATS = new Set<number>([RGBAFormat, RGBFormat, RGFormat, RedFormat]);
const NORMALIZED_VK_FORMATS = new Set<number>([VK_FORMAT_R16G16B16A16_UNORM]);

const FORMAT_MAP: Record<number, number> = {
  [VK_FORMAT_R32G32B32A32_SFLOAT]: RGBAFormat,
  [VK_FORMAT_R32G32_SFLOAT]: RGFormat,
  [VK_FORMAT_R32_SFLOAT]: RedFormat,
  [VK_FORMAT_R16G16B16A16_SFLOAT]: RGBAFormat,
  [VK_FORMAT_R16G16_SFLOAT]: RGFormat,
  [VK_FORMAT_R16_SFLOAT]: RedFormat,
  [VK_FORMAT_R16G16B16A16_UNORM]: RGBAFormat,
  [VK_FORMAT_R8G8B8A8_SRGB]: RGBAFormat,
  [VK_FORMAT_R8G8B8A8_UNORM]: RGBAFormat,
  [VK_FORMAT_R8G8_SRGB]: RGFormat,
  [VK_FORMAT_R8G8_UNORM]: RGFormat,
  [VK_FORMAT_R8_SRGB]: RedFormat,
  [VK_FORMAT_R8_UNORM]: RedFormat,
  [VK_FORMAT_E5B9G9R9_UFLOAT_PACK32]: RGBFormat,
  [VK_FORMAT_B10G11R11_UFLOAT_PACK32]: RGBFormat,
  [VK_FORMAT_ETC2_R8G8B8A8_SRGB_BLOCK]: RGBA_ETC2_EAC_Format,
  [VK_FORMAT_ETC2_R8G8B8_SRGB_BLOCK]: RGB_ETC2_Format,
  [VK_FORMAT_EAC_R11_UNORM_BLOCK]: R11_EAC_Format,
  [VK_FORMAT_EAC_R11_SNORM_BLOCK]: SIGNED_R11_EAC_Format,
  [VK_FORMAT_EAC_R11G11_UNORM_BLOCK]: RG11_EAC_Format,
  [VK_FORMAT_EAC_R11G11_SNORM_BLOCK]: SIGNED_RG11_EAC_Format,
  [VK_FORMAT_ASTC_4x4_SFLOAT_BLOCK_EXT]: RGBA_ASTC_4x4_Format,
  [VK_FORMAT_ASTC_4x4_SRGB_BLOCK]: RGBA_ASTC_4x4_Format,
  [VK_FORMAT_ASTC_4x4_UNORM_BLOCK]: RGBA_ASTC_4x4_Format,
  [VK_FORMAT_ASTC_6x6_SFLOAT_BLOCK_EXT]: RGBA_ASTC_6x6_Format,
  [VK_FORMAT_ASTC_6x6_SRGB_BLOCK]: RGBA_ASTC_6x6_Format,
  [VK_FORMAT_ASTC_6x6_UNORM_BLOCK]: RGBA_ASTC_6x6_Format,
  [VK_FORMAT_BC1_RGBA_SRGB_BLOCK]: RGBA_S3TC_DXT1_Format,
  [VK_FORMAT_BC1_RGBA_UNORM_BLOCK]: RGBA_S3TC_DXT1_Format,
  [VK_FORMAT_BC1_RGB_SRGB_BLOCK]: RGB_S3TC_DXT1_Format,
  [VK_FORMAT_BC1_RGB_UNORM_BLOCK]: RGB_S3TC_DXT1_Format,
  [VK_FORMAT_BC3_SRGB_BLOCK]: RGBA_S3TC_DXT5_Format,
  [VK_FORMAT_BC3_UNORM_BLOCK]: RGBA_S3TC_DXT5_Format,
  [VK_FORMAT_BC4_SNORM_BLOCK]: SIGNED_RED_RGTC1_Format,
  [VK_FORMAT_BC4_UNORM_BLOCK]: RED_RGTC1_Format,
  [VK_FORMAT_BC5_SNORM_BLOCK]: SIGNED_RED_GREEN_RGTC2_Format,
  [VK_FORMAT_BC5_UNORM_BLOCK]: RED_GREEN_RGTC2_Format,
  [VK_FORMAT_BC7_SRGB_BLOCK]: RGBA_BPTC_Format,
  [VK_FORMAT_BC7_UNORM_BLOCK]: RGBA_BPTC_Format,
  [VK_FORMAT_PVRTC1_4BPP_SRGB_BLOCK_IMG]: RGBA_PVRTC_4BPPV1_Format,
  [VK_FORMAT_PVRTC1_4BPP_UNORM_BLOCK_IMG]: RGBA_PVRTC_4BPPV1_Format,
  [VK_FORMAT_PVRTC1_2BPP_SRGB_BLOCK_IMG]: RGBA_PVRTC_2BPPV1_Format,
  [VK_FORMAT_PVRTC1_2BPP_UNORM_BLOCK_IMG]: RGBA_PVRTC_2BPPV1_Format,
};

const FLOAT_VK = new Set<number>([VK_FORMAT_R32G32B32A32_SFLOAT, VK_FORMAT_R32G32_SFLOAT, VK_FORMAT_R32_SFLOAT]);
const HALF_VK = new Set<number>([
  VK_FORMAT_R16G16B16A16_SFLOAT,
  VK_FORMAT_R16G16_SFLOAT,
  VK_FORMAT_R16_SFLOAT,
  VK_FORMAT_ASTC_4x4_SFLOAT_BLOCK_EXT,
  VK_FORMAT_ASTC_6x6_SFLOAT_BLOCK_EXT,
]);

function typeOfVk(vk: number): number {
  if (FLOAT_VK.has(vk)) return FloatType;
  if (HALF_VK.has(vk)) return HalfFloatType;
  if (vk === VK_FORMAT_R16G16B16A16_UNORM) return UnsignedShortType;
  if (vk === VK_FORMAT_E5B9G9R9_UFLOAT_PACK32) return UnsignedInt5999Type;
  if (vk === VK_FORMAT_B10G11R11_UFLOAT_PACK32) return UnsignedInt101111Type;
  return UnsignedByteType;
}

async function createRawTexture(container: KTX2Container, skipLevels: number): Promise<KTX2Texture> {
  const { vkFormat } = container;
  if (FORMAT_MAP[vkFormat] === undefined) throw new Error('KTX2LoaderTiered: Unsupported vkFormat: ' + vkFormat);
  let zstd: ZSTDDecoder | null = null;
  if (container.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD) {
    zstdPromise ??= (async () => {
      const z = new ZSTDDecoder();
      await z.init();
      return z;
    })();
    zstd = await zstdPromise;
  }
  const type = typeOfVk(vkFormat);
  const skip = Math.max(0, Math.min(skipLevels, container.levels.length - 1));
  const mipmaps: Array<{ data: ArrayBufferView; width: number; height: number; depth: number }> = [];
  for (let levelIndex = skip; levelIndex < container.levels.length; levelIndex++) {
    const levelWidth = Math.max(1, container.pixelWidth >> levelIndex);
    const levelHeight = Math.max(1, container.pixelHeight >> levelIndex);
    const levelDepth = container.pixelDepth ? Math.max(1, container.pixelDepth >> levelIndex) : 0;
    const level = container.levels[levelIndex];
    let levelData: Uint8Array;
    if (container.supercompressionScheme === KHR_SUPERCOMPRESSION_NONE) levelData = level.levelData;
    else if (container.supercompressionScheme === KHR_SUPERCOMPRESSION_ZSTD) levelData = zstd!.decode(level.levelData, level.uncompressedByteLength);
    else throw new Error('KTX2LoaderTiered: Unsupported supercompressionScheme.');
    let data: ArrayBufferView;
    if (type === FloatType) data = new Float32Array(levelData.buffer, levelData.byteOffset, levelData.byteLength / 4);
    else if (type === HalfFloatType || type === UnsignedShortType) data = new Uint16Array(levelData.buffer, levelData.byteOffset, levelData.byteLength / 2);
    else if (type === UnsignedInt5999Type || type === UnsignedInt101111Type) data = new Uint32Array(levelData.buffer, levelData.byteOffset, levelData.byteLength / 4);
    else data = levelData;
    mipmaps.push({ data, width: levelWidth, height: levelHeight, depth: levelDepth });
  }
  const useMipmaps = container.levelCount === 0 || mipmaps.length > 1;
  const w0 = mipmaps[0].width;
  const h0 = mipmaps[0].height;
  let texture: KTX2Texture;
  if (UNCOMPRESSED_FORMATS.has(FORMAT_MAP[vkFormat])) {
    texture =
      container.pixelDepth === 0
        ? new DataTexture(mipmaps[0].data as never, w0, h0)
        : new Data3DTexture(mipmaps[0].data as never, w0, h0, mipmaps[0].depth);
    texture.mipmaps = mipmaps as never;
    texture.minFilter = useMipmaps ? NearestMipmapNearestFilter : NearestFilter;
    texture.magFilter = NearestFilter;
    texture.generateMipmaps = container.levelCount === 0;
    (texture as DataTexture & { normalized?: boolean }).normalized = NORMALIZED_VK_FORMATS.has(vkFormat);
  } else {
    if (container.pixelDepth > 0) throw new Error('KTX2LoaderTiered: Unsupported pixelDepth.');
    if (container.faceCount === 6) {
      const faces = [];
      for (let face = 0; face < 6; face++) {
        const faceMipmaps = mipmaps.map((m) => {
          const len = (m.data as Uint8Array).length / 6;
          return { data: (m.data as Uint8Array).subarray(face * len, (face + 1) * len), width: m.width, height: m.height };
        });
        faces.push({ mipmaps: faceMipmaps, width: w0, height: h0 });
      }
      texture = new CompressedCubeTexture(faces as never);
    } else {
      texture = new CompressedTexture(mipmaps as never, w0, h0) as CompressedTexture;
    }
    texture.minFilter = useMipmaps ? LinearMipmapLinearFilter : LinearFilter;
    texture.magFilter = LinearFilter;
  }
  texture.type = type as never;
  texture.format = FORMAT_MAP[vkFormat] as never;
  texture.colorSpace = parseColorSpace(container);
  texture.needsUpdate = true;
  texture.userData.ktx2 = { skipped: skip, levels: container.levels.length, width: w0, height: h0 };
  return texture;
}

function parseColorSpace(container: KTX2Container): string {
  const dfd = container.dataFormatDescriptor[0];
  if (dfd.colorPrimaries === KHR_DF_PRIMARIES_BT709) {
    return dfd.transferFunction === KHR_DF_TRANSFER_SRGB ? SRGBColorSpace : LinearSRGBColorSpace;
  } else if (dfd.colorPrimaries === KHR_DF_PRIMARIES_DISPLAYP3) {
    return dfd.transferFunction === KHR_DF_TRANSFER_SRGB ? DisplayP3ColorSpace : LinearDisplayP3ColorSpace;
  } else if (dfd.colorPrimaries === KHR_DF_PRIMARIES_UNSPECIFIED) {
    return NoColorSpace;
  }
  console.warn(`KTX2LoaderTiered: Unsupported color primaries, "${dfd.colorPrimaries}"`);
  return NoColorSpace;
}
