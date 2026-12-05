// GPU table (DESIGN §4.1): regexes on WEBGL_debug_renderer_info UNMASKED_RENDERER_WEBGL.
// Returns the table tier, or null for "benchmark only" GPUs (Apple GPU, desktop GPUs, emulators and
// unknown strings). The benchmark may later promote or demote a table tier by one (§4.3).
import type { MajorTier } from './Quality';

export type GpuFamily =
  | 'adreno'
  | 'mali'
  | 'immortalis'
  | 'powervr'
  | 'xclipse'
  | 'apple'
  | 'software'
  | 'emulator'
  | 'desktop'
  | 'unknown';

export interface GpuClass {
  family: GpuFamily;
  /** Model number or name as matched ("618", "G57", "GE8320"), null when unknown. */
  model: string | null;
  /** Table tier, or null when the tier must come from the benchmark. */
  tier: MajorTier | null;
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i;

const ADRENO_MEDIUM = new Set([610, 612, 613, 616, 618, 619, 620, 630, 640, 643, 644, 650, 710]);
const ADRENO_HIGH = new Set([660, 663, 680, 690, 720, 725, 730, 732, 735]);

/** Adreno by model number; listed numbers follow §4.1, the gaps follow the nearest listed range. */
export function adrenoTier(n: number, suffix = ''): MajorTier {
  if (n === 642 && suffix.toUpperCase() === 'L') return 'medium';
  if (ADRENO_MEDIUM.has(n)) return 'medium';
  if (ADRENO_HIGH.has(n)) return 'high';
  if (n <= 512) return 'low';
  if (n >= 605 && n <= 608) return 'low';
  if (n >= 740) return 'ultra'; // 740, 750 and the 8xx series
  if (n < 600) return 'medium'; // 530, 540 (older flagships, not in the table)
  if (n < 660) return 'medium'; // other 6xx below 660 (615, 642 ...)
  if (n < 700) return 'high'; // other 66x-69x
  if (n < 720) return 'medium'; // 702-719 around the listed 710
  return 'high'; // 72x-73x
}

const MALI_LOW = new Set(['G31', 'G51', 'G52', 'G71', 'G72', 'G310']);
const MALI_MEDIUM = new Set(['G57', 'G68', 'G76', 'G510']);
const MALI_HIGH = new Set(['G77', 'G78', 'G610', 'G615', 'G710']);
const MALI_ULTRA = new Set(['G715', 'G720', 'G925']);

export function maliTier(model: string): MajorTier | null {
  const m = model.toUpperCase();
  if (m.startsWith('T8') || m.startsWith('T7') || m.startsWith('T6')) return 'low';
  if (MALI_LOW.has(m)) return 'low';
  if (MALI_MEDIUM.has(m)) return 'medium';
  if (MALI_HIGH.has(m)) return 'high';
  if (MALI_ULTRA.has(m)) return 'ultra';
  return null; // unknown Mali: benchmark
}

export function classifyGpu(renderer: string | null | undefined): GpuClass {
  const s = (renderer ?? '').trim();
  if (!s) return { family: 'unknown', model: null, tier: null };
  if (SOFTWARE.test(s)) return { family: 'software', model: null, tier: 'low' };

  if (/immortalis/i.test(s)) {
    const m = /Immortalis[-\s]*([A-Z]?\d+)/i.exec(s);
    return { family: 'immortalis', model: m ? m[1].toUpperCase() : null, tier: 'ultra' };
  }

  const adreno = /Adreno[^0-9]*(\d{3})\s*([A-Z]?)/i.exec(s);
  if (adreno) {
    const n = Number(adreno[1]);
    return { family: 'adreno', model: adreno[1] + (adreno[2] || ''), tier: adrenoTier(n, adreno[2]) };
  }

  const mali = /Mali[-\s]*([TG]\d+)/i.exec(s);
  if (mali) return { family: 'mali', model: mali[1].toUpperCase(), tier: maliTier(mali[1]) };

  const pvr = /PowerVR[^A-Z]*(?:Rogue\s*)?(G[EM]\d{4})/i.exec(s);
  if (pvr) return { family: 'powervr', model: pvr[1].toUpperCase(), tier: 'low' };
  if (/PowerVR/i.test(s)) return { family: 'powervr', model: null, tier: null };

  const xclipse = /Xclipse\s*(\d{3})/i.exec(s);
  if (xclipse) {
    const n = Number(xclipse[1]);
    return { family: 'xclipse', model: xclipse[1], tier: n >= 940 ? 'ultra' : n >= 920 ? 'high' : null };
  }

  // The Android emulator wraps the host GPU name; it is benchmark-only like a desktop GPU.
  if (/Android Emulator|Emulator OpenGL/i.test(s)) return { family: 'emulator', model: null, tier: null };
  if (/Apple/i.test(s)) return { family: 'apple', model: null, tier: null };
  if (/NVIDIA|GeForce|Quadro|RTX|Radeon|AMD|Intel|Iris|UHD Graphics|Direct3D|ANGLE \(/i.test(s)) {
    return { family: 'desktop', model: null, tier: null };
  }
  return { family: 'unknown', model: null, tier: null };
}
