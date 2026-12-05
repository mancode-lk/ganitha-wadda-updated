// Minimal PNG decoder for data images (probe strips, masks): exact 8-bit values, no colour
// management and no premultiplied alpha (a canvas round trip would damage RGB where A is small).
// Supports non-interlaced PNGs of colour type 0, 2, 3, 4 and 6 at bit depth 8 (and 16, reduced
// to the high byte; palettes at 1-8 bits). Works in browsers, workers and Node.
import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';

export interface RGBAImage {
  width: number;
  height: number;
  /** RGBA8, rows top to bottom. */
  data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function readU32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function isPNG(bytes: Uint8Array): boolean {
  return bytes.length > 8 && SIGNATURE.every((v, i) => bytes[i] === v);
}

export function decodePNG(input: ArrayBuffer | ArrayBufferView): RGBAImage {
  const bytes =
    input instanceof Uint8Array
      ? input
      : ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input);
  if (!isPNG(bytes)) throw new Error('decodePNG: not a PNG file');
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let o = 8;
  while (o + 8 <= bytes.length) {
    const len = readU32(bytes, o);
    const type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7]);
    const body = bytes.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = readU32(body, 0);
      height = readU32(body, 4);
      bitDepth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (!width || !height) throw new Error('decodePNG: missing IHDR');
  if (interlace) throw new Error('decodePNG: interlaced PNGs are not supported');
  const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = CHANNELS[colorType];
  if (!channels) throw new Error(`decodePNG: colour type ${colorType} not supported`);
  if (colorType !== 3 && bitDepth !== 8 && bitDepth !== 16) throw new Error(`decodePNG: bit depth ${bitDepth} not supported`);
  let total = 0;
  for (const c of idat) total += c.length;
  const z = new Uint8Array(total);
  let p = 0;
  for (const c of idat) {
    z.set(c, p);
    p += c.length;
  }
  const raw = unzlibSync(z);
  const bitsPerPixel = channels * bitDepth;
  const bpp = Math.max(1, bitsPerPixel >> 3); // filter byte distance
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  if (raw.length < (stride + 1) * height) throw new Error('decodePNG: truncated image data');
  const lines = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = lines.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) v += paeth(a, b, c);
      else if (filter !== 0) throw new Error(`decodePNG: bad filter ${filter}`);
      cur[i] = v & 255;
    }
    prev = cur;
  }
  const out = new Uint8Array(width * height * 4);
  const step = bitDepth === 16 ? 2 : 1;
  for (let y = 0; y < height; y++) {
    const row = lines.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4;
      if (colorType === 3) {
        const bit = x * bitDepth;
        const idx = bitDepth === 8 ? row[x] : (row[bit >> 3] >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1);
        out[d] = palette ? palette[idx * 3] : 0;
        out[d + 1] = palette ? palette[idx * 3 + 1] : 0;
        out[d + 2] = palette ? palette[idx * 3 + 2] : 0;
        out[d + 3] = trns && idx < trns.length ? trns[idx] : 255;
        continue;
      }
      const s = x * channels * step;
      const ch = (k: number) => row[s + k * step];
      if (colorType === 0) {
        out[d] = out[d + 1] = out[d + 2] = ch(0);
        out[d + 3] = 255;
      } else if (colorType === 2) {
        out[d] = ch(0);
        out[d + 1] = ch(1);
        out[d + 2] = ch(2);
        out[d + 3] = 255;
      } else if (colorType === 4) {
        out[d] = out[d + 1] = out[d + 2] = ch(0);
        out[d + 3] = ch(1);
      } else {
        out[d] = ch(0);
        out[d + 1] = ch(1);
        out[d + 2] = ch(2);
        out[d + 3] = ch(3);
      }
    }
  }
  return { width, height, data: out };
}
