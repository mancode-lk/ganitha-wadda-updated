// Type declarations for untyped vendor modules used by the render core.

declare module 'three/examples/jsm/libs/ktx-parse.module.js' {
  export interface KTX2BasicFormatSample {
    bitOffset: number;
    bitLength: number;
    channelType: number;
    samplePosition: number[];
    sampleLower: number;
    sampleUpper: number;
  }
  export interface KTX2DataFormatDescriptorBasic {
    vendorId?: number;
    descriptorType?: number;
    versionNumber?: number;
    colorModel: number;
    colorPrimaries: number;
    transferFunction: number;
    flags: number;
    texelBlockDimension?: number[];
    bytesPlane?: number[];
    samples?: KTX2BasicFormatSample[];
  }
  export interface KTX2Level {
    levelData: Uint8Array;
    uncompressedByteLength: number;
  }
  export interface KTX2Container {
    vkFormat: number;
    typeSize: number;
    pixelWidth: number;
    pixelHeight: number;
    pixelDepth: number;
    layerCount: number;
    faceCount: number;
    levelCount: number;
    supercompressionScheme: number;
    levels: KTX2Level[];
    dataFormatDescriptor: KTX2DataFormatDescriptorBasic[];
    keyValue: Record<string, unknown>;
    globalData?: unknown;
  }
  export function read(data: Uint8Array): KTX2Container;
  export function write(container: KTX2Container, options?: { keepWriter?: boolean }): Uint8Array;
  export function createDefaultContainer(): KTX2Container;

  export const KHR_DF_MODEL_RGBSDA: number;
  export const KHR_DF_TRANSFER_LINEAR: number;
  export const KHR_DF_CHANNEL_RGBSDA_RED: number;
  export const KHR_DF_CHANNEL_RGBSDA_GREEN: number;
  export const KHR_DF_CHANNEL_RGBSDA_BLUE: number;
  export const KHR_DF_CHANNEL_RGBSDA_ALPHA: number;

  export const KHR_DF_FLAG_ALPHA_PREMULTIPLIED: number;
  export const KHR_DF_PRIMARIES_BT709: number;
  export const KHR_DF_PRIMARIES_DISPLAYP3: number;
  export const KHR_DF_PRIMARIES_UNSPECIFIED: number;
  export const KHR_DF_TRANSFER_SRGB: number;
  export const KHR_SUPERCOMPRESSION_NONE: number;
  export const KHR_SUPERCOMPRESSION_ZSTD: number;
  export const VK_FORMAT_UNDEFINED: number;
  export const VK_FORMAT_ASTC_4x4_SFLOAT_BLOCK_EXT: number;
  export const VK_FORMAT_ASTC_6x6_SFLOAT_BLOCK_EXT: number;
  export const VK_FORMAT_ASTC_4x4_SRGB_BLOCK: number;
  export const VK_FORMAT_ASTC_4x4_UNORM_BLOCK: number;
  export const VK_FORMAT_ASTC_6x6_SRGB_BLOCK: number;
  export const VK_FORMAT_ASTC_6x6_UNORM_BLOCK: number;
  export const VK_FORMAT_BC1_RGBA_SRGB_BLOCK: number;
  export const VK_FORMAT_BC1_RGBA_UNORM_BLOCK: number;
  export const VK_FORMAT_BC1_RGB_SRGB_BLOCK: number;
  export const VK_FORMAT_BC1_RGB_UNORM_BLOCK: number;
  export const VK_FORMAT_BC3_SRGB_BLOCK: number;
  export const VK_FORMAT_BC3_UNORM_BLOCK: number;
  export const VK_FORMAT_BC4_SNORM_BLOCK: number;
  export const VK_FORMAT_BC4_UNORM_BLOCK: number;
  export const VK_FORMAT_BC5_SNORM_BLOCK: number;
  export const VK_FORMAT_BC5_UNORM_BLOCK: number;
  export const VK_FORMAT_BC7_SRGB_BLOCK: number;
  export const VK_FORMAT_BC7_UNORM_BLOCK: number;
  export const VK_FORMAT_ETC2_R8G8B8_SRGB_BLOCK: number;
  export const VK_FORMAT_ETC2_R8G8B8A8_SRGB_BLOCK: number;
  export const VK_FORMAT_EAC_R11_UNORM_BLOCK: number;
  export const VK_FORMAT_EAC_R11_SNORM_BLOCK: number;
  export const VK_FORMAT_EAC_R11G11_UNORM_BLOCK: number;
  export const VK_FORMAT_EAC_R11G11_SNORM_BLOCK: number;
  export const VK_FORMAT_PVRTC1_4BPP_SRGB_BLOCK_IMG: number;
  export const VK_FORMAT_PVRTC1_4BPP_UNORM_BLOCK_IMG: number;
  export const VK_FORMAT_PVRTC1_2BPP_SRGB_BLOCK_IMG: number;
  export const VK_FORMAT_PVRTC1_2BPP_UNORM_BLOCK_IMG: number;
  export const VK_FORMAT_R16G16B16A16_SFLOAT: number;
  export const VK_FORMAT_R16G16B16A16_UNORM: number;
  export const VK_FORMAT_R16G16_SFLOAT: number;
  export const VK_FORMAT_R16_SFLOAT: number;
  export const VK_FORMAT_R32G32B32A32_SFLOAT: number;
  export const VK_FORMAT_R32G32_SFLOAT: number;
  export const VK_FORMAT_R32_SFLOAT: number;
  export const VK_FORMAT_R8G8B8A8_SRGB: number;
  export const VK_FORMAT_R8G8B8A8_UNORM: number;
  export const VK_FORMAT_R8G8_SRGB: number;
  export const VK_FORMAT_R8G8_UNORM: number;
  export const VK_FORMAT_R8_SRGB: number;
  export const VK_FORMAT_R8_UNORM: number;
  export const VK_FORMAT_E5B9G9R9_UFLOAT_PACK32: number;
  export const VK_FORMAT_B10G11R11_UFLOAT_PACK32: number;
}

declare module 'n8ao' {
  import type { Camera, Color, Scene, Texture } from 'three';
  import { Pass } from 'postprocessing';

  export interface N8AOConfiguration {
    aoSamples: number;
    aoRadius: number;
    aoTones: number;
    denoiseSamples: number;
    denoiseRadius: number;
    distanceFalloff: number;
    intensity: number;
    denoiseIterations: number;
    renderMode: 0 | 1 | 2 | 3 | 4;
    biasOffset: number;
    biasMultiplier: number;
    color: Color;
    gammaCorrection: boolean;
    depthBufferType: 1 | 2 | 3;
    screenSpaceRadius: boolean;
    halfRes: boolean;
    depthAwareUpsampling: boolean;
    colorMultiply: boolean;
    transparencyAware: boolean;
    accumulate: boolean;
    neuralDenoise: boolean;
  }

  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    scene: Scene;
    camera: Camera;
    configuration: N8AOConfiguration;
    autoDetectTransparency: boolean;
    autosetGamma: boolean;
    depthTexture: Texture | null;
    setQualityMode(mode: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
    firstFrame(): void;
  }
}
