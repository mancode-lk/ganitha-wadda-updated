// Test helper: builds small uncompressed KTX2 files (RGBA8, full mip chain) in memory, so the tiered
// loader's skip path can be exercised without encoder tools (tests/gfx, dev/gfx.html). Each mip level
// is filled with its own colour (LEVEL_COLORS[level]) over a faint checker, so a skipped level is easy
// to see on screen and to assert in a test.
import {
  createDefaultContainer,
  write,
  KHR_DF_CHANNEL_RGBSDA_ALPHA,
  KHR_DF_CHANNEL_RGBSDA_BLUE,
  KHR_DF_CHANNEL_RGBSDA_GREEN,
  KHR_DF_CHANNEL_RGBSDA_RED,
  KHR_DF_MODEL_RGBSDA,
  KHR_DF_PRIMARIES_BT709,
  KHR_DF_TRANSFER_LINEAR,
  KHR_DF_TRANSFER_SRGB,
  KHR_SUPERCOMPRESSION_NONE,
  VK_FORMAT_R8G8B8A8_SRGB,
  VK_FORMAT_R8G8B8A8_UNORM,
} from 'three/examples/jsm/libs/ktx-parse.module.js';

/** RGB per mip level (level 0 red, 1 orange, 2 yellow, 3 green, ...). */
export const LEVEL_COLORS: ReadonlyArray<readonly [number, number, number]> = [
  [230, 60, 60],
  [240, 150, 40],
  [235, 220, 60],
  [80, 200, 90],
  [60, 190, 220],
  [70, 100, 230],
  [160, 80, 220],
  [230, 90, 180],
  [200, 200, 200],
  [120, 120, 120],
  [60, 60, 60],
  [20, 20, 20],
  [255, 255, 255],
];

export interface Ktx2FixtureOptions {
  width: number;
  height: number;
  /** sRGB transfer (colour maps) or linear (data maps). Default true. */
  srgb?: boolean;
  /** Mip levels to store; default the full chain down to 1x1. */
  levels?: number;
}

/** Number of levels of a full mip chain. */
export function fullMipCount(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(1, width, height))) + 1;
}

/** An uncompressed RGBA8 KTX2 file as an ArrayBuffer. */
export function makeKtx2Fixture(o: Ktx2FixtureOptions): ArrayBuffer {
  const srgb = o.srgb ?? true;
  const full = fullMipCount(o.width, o.height);
  const levels = Math.max(1, Math.min(o.levels ?? full, full));
  const c = createDefaultContainer();
  c.vkFormat = srgb ? VK_FORMAT_R8G8B8A8_SRGB : VK_FORMAT_R8G8B8A8_UNORM;
  c.typeSize = 1;
  c.pixelWidth = o.width;
  c.pixelHeight = o.height;
  c.pixelDepth = 0;
  c.layerCount = 0;
  c.faceCount = 1;
  c.levelCount = levels;
  c.supercompressionScheme = KHR_SUPERCOMPRESSION_NONE;
  const dfd = c.dataFormatDescriptor[0];
  dfd.colorModel = KHR_DF_MODEL_RGBSDA;
  dfd.colorPrimaries = KHR_DF_PRIMARIES_BT709;
  dfd.transferFunction = srgb ? KHR_DF_TRANSFER_SRGB : KHR_DF_TRANSFER_LINEAR;
  dfd.texelBlockDimension = [0, 0, 0, 0];
  dfd.bytesPlane = [4, 0, 0, 0, 0, 0, 0, 0];
  const LINEAR_QUALIFIER = 1 << 4; // alpha stays linear in sRGB files
  dfd.samples = [KHR_DF_CHANNEL_RGBSDA_RED, KHR_DF_CHANNEL_RGBSDA_GREEN, KHR_DF_CHANNEL_RGBSDA_BLUE, KHR_DF_CHANNEL_RGBSDA_ALPHA].map(
    (channel, i) => ({
      bitOffset: i * 8,
      bitLength: 7,
      channelType: channel === KHR_DF_CHANNEL_RGBSDA_ALPHA && srgb ? channel | LINEAR_QUALIFIER : channel,
      samplePosition: [0, 0, 0, 0],
      sampleLower: 0,
      sampleUpper: 255,
    }),
  );
  c.levels = [];
  for (let level = 0; level < levels; level++) {
    const w = Math.max(1, o.width >> level);
    const h = Math.max(1, o.height >> level);
    const data = new Uint8Array(w * h * 4);
    const [r, g, b] = LEVEL_COLORS[level % LEVEL_COLORS.length];
    const cell = Math.max(1, w >> 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4;
        const dark = ((Math.floor(x / cell) + Math.floor(y / cell)) & 1) === 1 ? 0.85 : 1;
        data[k] = Math.round(r * dark);
        data[k + 1] = Math.round(g * dark);
        data[k + 2] = Math.round(b * dark);
        data[k + 3] = 255;
      }
    }
    c.levels.push({ levelData: data, uncompressedByteLength: data.byteLength });
  }
  const bytes = write(c);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
