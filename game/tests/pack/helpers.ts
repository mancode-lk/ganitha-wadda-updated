// Test helpers for the world pack format: a tiny PNG encoder (all five filter types) and a minimal valid
// WorldPack (testbed-shaped) that tests mutate to check individual validation rules.
import { crc32, deflateSync } from 'node:zlib';
import type { PackChunk, WorldPack } from '../../src/game/world/pack/types';

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

/** Encode 8-bit pixels (channels 1, 2, 3 or 4 -> colour type 0, 4, 2, 6); row r uses filter (r % 5) when cycleFilters. */
export function encodePNG(width: number, height: number, channels: 1 | 2 | 3 | 4, pixels: Uint8Array, cycleFilters = true): Uint8Array {
  const colorType = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = cycleFilters ? y % 5 : 0;
    raw[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i++) {
      const cur = pixels[y * stride + i];
      const a = i >= channels ? pixels[y * stride + i - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + i] : 0;
      const c = y > 0 && i >= channels ? pixels[(y - 1) * stride + i - channels] : 0;
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
      raw[y * (stride + 1) + 1 + i] = (cur - pred) & 255;
    }
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]));
}

function chunkEntry(id: string, overrides: Partial<PackChunk> = {}): PackChunk {
  return {
    id,
    theme: 'test',
    setPiece: false,
    length: 48,
    glb: `chunks/${id}.glb`,
    scatter: `chunks/${id}.scatter.bin`,
    scatterCount: 10,
    mask: `chunks/${id}.mask.png`,
    probes: { main: `lm/main/${id}.probes.png`, finale: `lm/finale/${id}.probes.png` },
    lightmaps: {
      main: { url: `lm/main/${id}.ktx2`, width: 1024, height: 1024, scale: 1, neutral: false, codec: 'uastc' },
      finale: { url: 'lm/finale/_neutral.ktx2', width: 1, height: 1, scale: 1, neutral: true, codec: 'etc1s' },
    },
    atlas: { width: 1024, height: 1024, planar: { xMin: -14, xMax: 14, u0: 0, u1: 0.625 } },
    overhead: [],
    emissive: [],
    water: [],
    localLight: [1, 0.85, 0.7],
    tris: { lod0: 12000, lod1: 1400 },
    meshes: 3,
    draws: { lod0: 3, lod1: 3 },
    bounds: { yMin: -0.3, yMax: 7.6, xMin: -60, xMax: 60 },
    ...overrides,
  };
}

/** A structurally valid testbed pack (2 chunks, 1 species, no impostors, no backdrop yet). */
export function minimalPack(): WorldPack {
  return {
    version: 1,
    zone: 'testbed',
    skies: { main: '../jungle/sky/main/sky.json', finale: '../jungle/sky/main/sky.json' },
    lut: { main: null, finale: null },
    loop: ['a', 'b'],
    chunkLength: 48,
    chunks: { a: chunkEntry('a'), b: chunkEntry('b') },
    materials: {
      ground: { color: [0.1, 0.08, 0.05], roughness: 0.9, metalness: 0, tile: 2, textures: {}, set: null, source: ['custom'] },
    },
    species: [
      {
        id: 'fern/a', species: 'fern', variant: 'a', lods: [{ url: '../jungle/species/fern/fern_lod0.glb', tris: 1500 }],
        impostorFrame: null, wind: 'shrub', shadow: 'none', radius: 0.7, height: 0.5, placeholder: false,
        speciesJson: '../jungle/species/fern/species.json', source: 'fern_02',
      },
    ],
    impostors: null,
    farStrips: [],
    backdrop: null,
    landmarks: [],
    movers: [],
    water: [],
    life: null,
    windStrength: 0.25,
    grassPalette: { base: [0.03, 0.07, 0.02], tip: [0.16, 0.25, 0.05], dry: [0.24, 0.19, 0.08] },
    gateSkin: 'teak-brass',
    obstacleSkin: 'jungle',
    lightmapLayout: { width: 1024, height: 1024, planar: { xMin: -14, xMax: 14, u0: 0, u1: 0.625 }, islands: { u0: 0.625, u1: 1 }, density: { planar: 22, terrain: 4, structures: 16 }, marginPx: 4 },
    probeGrid: { width: 9, height: 96, x0: -8, dx: 2, d0: 0.25, dd: 0.5, y: 1.2 },
    maskGrid: { width: 64, height: 128, xMin: -24, xMax: 24 },
    lightmapOpenSky: { main: 1.07, finale: 1.07 },
    probeBounceScale: 0.25,
    probeLocalScale: 1,
    budgets: { limitBytes: 1048576, totalBytes: 600000, items: {} },
    sources: ['custom', 'fern_02'],
    generator: { script: 'scripts/assets/pack-world.mjs', version: 1, date: '2026-11-29', neutral: false },
  };
}
