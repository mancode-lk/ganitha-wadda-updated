// Decoders for the binary and image parts of a world pack (formats in ./types.ts). Pure functions:
// no DOM, no three objects, so they run in workers, in Node tests and in the pack validator.
import type { Zone } from '../../../data/levels';
import { decodePNG, type RGBAImage } from './png';
import {
  MASK_GRID,
  PROBE_GRID,
  SCATTER,
  ZONE_IDS,
  type MaskGrid,
  type PackId,
  type ProbeGrid,
  type SkySlot,
  type ZoneId,
} from './types';

// ---------------------------------------------------------------- zones

const ZONE_TO_ID: Record<Zone, ZoneId> = {
  Jungle: 'jungle',
  Beach: 'beach',
  City: 'city',
  'Tea Hills': 'tea-hills',
  Space: 'space',
};

/** Pack folder id of a game zone: 'Tea Hills' -> 'tea-hills'. */
export function zoneId(zone: Zone): ZoneId {
  const id = ZONE_TO_ID[zone];
  if (!id) throw new Error(`Unknown zone: ${String(zone)}`);
  return id;
}

export function isZoneId(id: string): id is ZoneId {
  return (ZONE_IDS as readonly string[]).includes(id);
}

export function isPackId(id: string): id is PackId {
  return id === 'testbed' || isZoneId(id);
}

/** URL of a pack folder relative to the app root (public/), ending in '/'. */
export function packUrl(id: PackId): string {
  return `./worlds/${id}/`;
}

// ---------------------------------------------------------------- scatter

export interface ScatterData {
  count: number;
  stride: typeof SCATTER.STRIDE;
  /** count * stride floats, field offsets in SCATTER. */
  data: Float32Array;
}

export interface ScatterInstance {
  species: number;
  lodClass: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  tint: number;
  windPhase: number;
  sunVis: number;
  skyVis: number;
  sunVisFinale: number;
}

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function toBytes(input: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(input);
}

/** chunks/<id>.scatter.bin -> records (Float32 little-endian, 12 per instance). */
export function decodeScatter(input: ArrayBuffer | ArrayBufferView): ScatterData {
  const bytes = toBytes(input);
  const recordBytes = SCATTER.STRIDE * 4;
  if (bytes.byteLength % recordBytes !== 0) {
    throw new Error(`decodeScatter: ${bytes.byteLength} bytes is not a multiple of ${recordBytes}`);
  }
  const floats = bytes.byteLength / 4;
  let data: Float32Array;
  if (LITTLE_ENDIAN && bytes.byteOffset % 4 === 0) {
    data = new Float32Array(bytes.buffer, bytes.byteOffset, floats).slice();
  } else {
    data = new Float32Array(floats);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < floats; i++) data[i] = view.getFloat32(i * 4, true);
  }
  return { count: floats / SCATTER.STRIDE, stride: SCATTER.STRIDE, data };
}

/** Field values of instance i (allocation-free when `out` is passed). */
export function readScatter(scatter: ScatterData, i: number, out: Partial<ScatterInstance> = {}): ScatterInstance {
  const o = i * SCATTER.STRIDE;
  const d = scatter.data;
  out.species = d[o + SCATTER.SPECIES];
  out.lodClass = d[o + SCATTER.LOD_CLASS];
  out.x = d[o + SCATTER.X];
  out.y = d[o + SCATTER.Y];
  out.z = d[o + SCATTER.Z];
  out.yaw = d[o + SCATTER.YAW];
  out.scale = d[o + SCATTER.SCALE];
  out.tint = d[o + SCATTER.TINT];
  out.windPhase = d[o + SCATTER.WIND_PHASE];
  out.sunVis = d[o + SCATTER.SUN_VIS];
  out.skyVis = d[o + SCATTER.SKY_VIS];
  out.sunVisFinale = d[o + SCATTER.SUN_VIS_FINALE];
  return out as ScatterInstance;
}

/** Sun visibility of instance i under the given sky. */
export function scatterSunVis(scatter: ScatterData, i: number, sky: SkySlot): number {
  return scatter.data[i * SCATTER.STRIDE + (sky === 'finale' ? SCATTER.SUN_VIS_FINALE : SCATTER.SUN_VIS)];
}

/** Encode records (pack tools and tests); the inverse of decodeScatter. */
export function encodeScatter(records: ArrayLike<number>): Uint8Array {
  if (records.length % SCATTER.STRIDE !== 0) throw new Error('encodeScatter: length is not a multiple of 12');
  const out = new Uint8Array(records.length * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < records.length; i++) view.setFloat32(i * 4, records[i], true);
  return out;
}

// ---------------------------------------------------------------- images

function toImage(input: ArrayBuffer | ArrayBufferView | RGBAImage): RGBAImage {
  if ((input as RGBAImage).data !== undefined && (input as RGBAImage).width !== undefined) return input as RGBAImage;
  return decodePNG(input as ArrayBuffer | ArrayBufferView);
}

/**
 * lm/<sky>/<id>.probes.png (9 x 96 RGBA) -> Float32Array of 9 * 96 * 4 values in 0..1, index
 * (row * 9 + column) * 4 + channel (R sunVis, G skyVis, B local light, A bounce / bounceScale).
 * Pass the PNG bytes, or an RGBAImage already decoded off the main thread.
 */
export function decodeProbes(input: ArrayBuffer | ArrayBufferView | RGBAImage, grid: ProbeGrid = PROBE_GRID): Float32Array {
  const img = toImage(input);
  if (img.width !== grid.width || img.height !== grid.height) {
    throw new Error(`decodeProbes: expected ${grid.width}x${grid.height}, got ${img.width}x${img.height}`);
  }
  const out = new Float32Array(grid.width * grid.height * 4);
  for (let i = 0; i < out.length; i++) out[i] = img.data[i] / 255;
  return out;
}

/**
 * Bilinear probe sample at chunk-frame x and distance d (clamped to the strip), written to
 * out[0..3]. About 40 flops: cheap enough for every frame on the CPU (DESIGN §5.4).
 */
export function sampleProbes(
  strip: Float32Array,
  x: number,
  d: number,
  out: Float32Array | number[],
  grid: ProbeGrid = PROBE_GRID,
): Float32Array | number[] {
  const fx = Math.min(Math.max((x - grid.x0) / grid.dx, 0), grid.width - 1);
  const fy = Math.min(Math.max((d - grid.d0) / grid.dd, 0), grid.height - 1);
  const x0 = Math.min(Math.floor(fx), grid.width - 2);
  const y0 = Math.min(Math.floor(fy), grid.height - 2);
  const tx = fx - x0;
  const ty = fy - y0;
  const w = grid.width;
  const i00 = (y0 * w + x0) * 4;
  const i10 = i00 + 4;
  const i01 = i00 + w * 4;
  const i11 = i01 + 4;
  for (let c = 0; c < 4; c++) {
    const a = strip[i00 + c] + (strip[i10 + c] - strip[i00 + c]) * tx;
    const b = strip[i01 + c] + (strip[i11 + c] - strip[i01 + c]) * tx;
    out[c] = a + (b - a) * ty;
  }
  return out;
}

export interface MaskData {
  width: number;
  height: number;
  /** RGBA8 rows top (chunk start) to bottom: R grass, G flowers, B debris. */
  data: Uint8Array;
  grid: MaskGrid;
  length: number;
}

/** chunks/<id>.mask.png (64 x 128 RGBA) -> mask data. */
export function decodeMask(
  input: ArrayBuffer | ArrayBufferView | RGBAImage,
  length = 48,
  grid: MaskGrid = MASK_GRID,
): MaskData {
  const img = toImage(input);
  if (img.width !== grid.width || img.height !== grid.height) {
    throw new Error(`decodeMask: expected ${grid.width}x${grid.height}, got ${img.width}x${img.height}`);
  }
  return { width: img.width, height: img.height, data: img.data, grid, length };
}

export type MaskChannel = 'grass' | 'flowers' | 'debris';
const MASK_CHANNEL: Record<MaskChannel, number> = { grass: 0, flowers: 1, debris: 2 };

/** Nearest-texel mask value (0..1) at chunk-frame x and distance d; 0 outside the grid. */
export function sampleMask(mask: MaskData, x: number, d: number, channel: MaskChannel): number {
  const { grid } = mask;
  if (x < grid.xMin || x >= grid.xMax || d < 0 || d >= mask.length) return 0;
  const c = Math.floor(((x - grid.xMin) / (grid.xMax - grid.xMin)) * mask.width);
  const r = Math.floor((d / mask.length) * mask.height);
  return mask.data[(r * mask.width + c) * 4 + MASK_CHANNEL[channel]] / 255;
}
