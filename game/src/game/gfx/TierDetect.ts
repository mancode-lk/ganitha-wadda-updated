// Tier detection (DESIGN §4.2-4.3). Detection runs in a throwaway 1x1 WebGL2 probe context first
// (GPU string, extensions, benchmark, then WEBGL_lose_context); only then is the real context made,
// because its flags cannot change later.
//
// Final tier (§4.3), implemented by decideTier():
//   1. Start from clamp(benchTier, tableTier - 1, tableTier + 1); with no table entry, benchTier.
//      Until the benchmark constants are calibrated (P0), table devices use the GPU table alone.
//      iOS ("Apple GPU", no memory signal): High, Ultra only when the benchmark reaches its threshold.
//   2. Memory caps: plugin RAM (<= 2.2 GB or isLowRamDevice: Low, <= 3.2 GB: Medium-Lite,
//      <= 4.5 GB: High) or, without the plugin, navigator.deviceMemory read only as 2 and 4
//      (<= 1: Low, 2: Medium-Lite, >= 4: none). Never keyed on 3 or 6. No EXT_color_buffer_half_float:
//      capped at Medium (the Composer needs RGBA16F targets).
//   3. Thermal SEVERE or worse at launch: one tier down for the session. Battery saver with
//      Graphics = Auto: Battery saver preset (Low, 30 fps).
// Cache: @capacitor/preferences key 'ganitha-gfx' {appVersion, webView, gpu, soc, score, tier}
// (mirrored in localStorage for the synchronous start-up read); detection re-runs when a key changes.
// Dev builds (DEV or VITE_PLAYTEST): ?tier=low|lite|medium|high|ultra, ?ladder=off, ?bench=1.
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import pkg from '../../../package.json';
import { classifyGpu, type GpuClass } from './GpuTable';
import { BENCH_CONSTANTS, BENCH_THRESHOLDS, benchTier, runBenchmarkSync, type BenchResult } from './Benchmark';
import {
  capTier,
  isTierId,
  lowerTier,
  majorOf,
  majorRank,
  MAJOR_TIERS,
  preferenceTier,
  tierRank,
  type GraphicsPreference,
  type MajorTier,
  type TierId,
} from './Quality';

export const APP_VERSION: string = (pkg as { version?: string }).version ?? '0';
export const GFX_CACHE_KEY = 'ganitha-gfx';
const MIRROR_KEY = 'ganitha-gfx-mirror';

export type Platform = 'android' | 'ios' | 'web';

export interface ProbeInfo {
  ok: boolean;
  gpu: string;
  vendor: string;
  /** failIfMajorPerformanceCaveat rejected the context (software rendering). */
  majorPerformanceCaveat: boolean;
  /** EXT_color_buffer_half_float or EXT_color_buffer_float: RGBA16F render targets. */
  halfFloat: boolean;
  floatColor: boolean;
  astc: boolean;
  etc: boolean;
  etc1: boolean;
  s3tc: boolean;
  bptc: boolean;
  maxTextureSize: number;
  maxSamples: number;
  timerQuery: boolean;
  parallelCompile: boolean;
}

export interface Probe {
  info: ProbeInfo;
  gl: WebGL2RenderingContext | null;
  /** WEBGL_lose_context on the probe (call once detection is done). */
  release(): void;
}

const EMPTY_PROBE: ProbeInfo = {
  ok: false,
  gpu: '',
  vendor: '',
  majorPerformanceCaveat: false,
  halfFloat: false,
  floatColor: false,
  astc: false,
  etc: false,
  etc1: false,
  s3tc: false,
  bptc: false,
  maxTextureSize: 0,
  maxSamples: 0,
  timerQuery: false,
  parallelCompile: false,
};

/** Creates the throwaway 1x1 WebGL2 probe context and reads the GPU string and capabilities. */
export function createProbe(): Probe {
  if (typeof document === 'undefined') return { info: { ...EMPTY_PROBE }, gl: null, release: () => undefined };
  const attrs: WebGLContextAttributes = {
    antialias: false,
    depth: false,
    stencil: false,
    alpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: true,
  };
  const make = (caveatOk: boolean): WebGL2RenderingContext | null => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    try {
      return canvas.getContext('webgl2', { ...attrs, failIfMajorPerformanceCaveat: !caveatOk }) as WebGL2RenderingContext | null;
    } catch {
      return null;
    }
  };
  let caveat = false;
  let gl = make(false);
  if (!gl) {
    gl = make(true);
    caveat = !!gl;
  }
  if (!gl) return { info: { ...EMPTY_PROBE }, gl: null, release: () => undefined };
  const ext = new Set(gl.getSupportedExtensions() ?? []);
  const dbg = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number; UNMASKED_VENDOR_WEBGL: number } | null;
  const read = (p: number): string => {
    try {
      return String(gl!.getParameter(p) ?? '');
    } catch {
      return '';
    }
  };
  const info: ProbeInfo = {
    ok: true,
    gpu: dbg ? read(dbg.UNMASKED_RENDERER_WEBGL) : read(gl.RENDERER),
    vendor: dbg ? read(dbg.UNMASKED_VENDOR_WEBGL) : read(gl.VENDOR),
    majorPerformanceCaveat: caveat,
    halfFloat: ext.has('EXT_color_buffer_half_float') || ext.has('EXT_color_buffer_float'),
    floatColor: ext.has('EXT_color_buffer_float'),
    astc: ext.has('WEBGL_compressed_texture_astc'),
    etc: ext.has('WEBGL_compressed_texture_etc'),
    etc1: ext.has('WEBGL_compressed_texture_etc1'),
    s3tc: ext.has('WEBGL_compressed_texture_s3tc'),
    bptc: ext.has('EXT_texture_compression_bptc'),
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0,
    maxSamples: Number(gl.getParameter(gl.MAX_SAMPLES)) || 0,
    timerQuery: ext.has('EXT_disjoint_timer_query_webgl2'),
    parallelCompile: ext.has('KHR_parallel_shader_compile'),
  };
  let released = false;
  return {
    info,
    gl,
    release: () => {
      if (released) return;
      released = true;
      try {
        (gl!.getExtension('WEBGL_lose_context') as { loseContext(): void } | null)?.loseContext();
      } catch {
        // already lost
      }
    },
  };
}

// ---- pure rules (unit-tested) ------------------------------------------------------------------

const GB = 1024; // MiB per GiB

/** Plugin memory cap (§4.2). */
export function memoryCapFromPlugin(totalMemMB: number | null | undefined, isLowRamDevice?: boolean | null): TierId | null {
  if (isLowRamDevice) return 'low';
  if (typeof totalMemMB !== 'number' || !(totalMemMB > 0)) return null;
  if (totalMemMB <= 2.2 * GB) return 'low';
  if (totalMemMB <= 3.2 * GB) return 'lite';
  if (totalMemMB <= 4.5 * GB) return 'high';
  return null;
}

/**
 * navigator.deviceMemory fallback. Chrome rounds down to a power of two (3 GB reads 2, 6 GB reads 4),
 * so only the boundaries 2 and 4 are used: < 2 Low, 2..3.99 Medium-Lite, >= 4 none.
 */
export function memoryCapFromDeviceMemory(deviceMemory: number | null | undefined): TierId | null {
  if (typeof deviceMemory !== 'number' || !(deviceMemory > 0)) return null;
  if (deviceMemory < 2) return 'low';
  if (deviceMemory < 4) return 'lite';
  return null;
}

/** Major tier of a 5-level tier id; lite counts as Medium. */
function major(t: TierId): number {
  return majorRank(majorOf(t));
}

function majorToTier(rank: number): TierId {
  return MAJOR_TIERS[Math.max(0, Math.min(MAJOR_TIERS.length - 1, rank))];
}

export interface TierInputs {
  platform: Platform;
  gpu: GpuClass;
  /** failIfMajorPerformanceCaveat rejected the probe, or the GPU string is a software renderer. */
  software: boolean;
  bench: Pick<BenchResult, 'score'> | null;
  benchCalibrated: boolean;
  halfFloat: boolean;
  plugin: { totalMemMB: number | null; isLowRamDevice: boolean | null } | null;
  deviceMemory: number | null;
  /** PowerManager thermal status at launch (Android), else null. */
  thermalStatus: number | null;
  powerSave: boolean | null;
  preference: GraphicsPreference;
  /** Dev override (?tier=...). */
  forced: TierId | null;
  /** Session demotions (ladder step 8, context loss). */
  demotions: number;
}

export interface TierDecision {
  tier: TierId;
  tableTier: MajorTier | null;
  benchTier: TierId | null;
  memoryCap: TierId | null;
  reasons: string[];
}

/** The final tier from all signals (pure). */
export function decideTier(inp: TierInputs): TierDecision {
  const reasons: string[] = [];
  const tableTier = inp.gpu.tier;
  const bTier = inp.bench ? benchTier(inp.bench.score) : null;
  const memoryCap = inp.plugin
    ? (memoryCapFromPlugin(inp.plugin.totalMemMB, inp.plugin.isLowRamDevice) ?? null)
    : memoryCapFromDeviceMemory(inp.deviceMemory);
  const memSource = inp.plugin ? 'plugin RAM' : 'deviceMemory';
  let tier: TierId;

  if (inp.forced) {
    tier = inp.forced;
    reasons.push(`forced ?tier=${inp.forced}`);
  } else if (inp.preference !== 'auto') {
    tier = preferenceTier(inp.preference) ?? 'medium';
    reasons.push(`Graphics setting ${inp.preference}`);
    if (memoryCap && tierRank(memoryCap) < tierRank(tier)) {
      reasons.push(`${memSource} cap ${memoryCap}`);
      tier = capTier(tier, memoryCap);
    }
  } else if (inp.software) {
    tier = 'low';
    reasons.push('software renderer');
  } else {
    if (tableTier) {
      let m = majorRank(tableTier);
      reasons.push(`GPU table ${tableTier}`);
      if (bTier && inp.benchCalibrated) {
        const clamped = Math.max(m - 1, Math.min(m + 1, major(bTier)));
        if (clamped !== m) reasons.push(`benchmark ${bTier} (clamped to ${majorToTier(clamped)})`);
        m = clamped;
      }
      tier = majorToTier(m);
      if (tier === 'medium' && inp.bench && inp.benchCalibrated && inp.bench.score < BENCH_THRESHOLDS.lite) {
        tier = 'lite';
        reasons.push('score < 1.0: Medium-Lite');
      }
    } else if (inp.platform === 'ios') {
      tier = 'high';
      reasons.push('iOS default High');
      if (inp.bench && inp.bench.score >= BENCH_THRESHOLDS.high) {
        tier = 'ultra';
        reasons.push('benchmark reaches Ultra');
      } else if (bTier && inp.benchCalibrated && major(bTier) < majorRank('high')) {
        tier = 'medium';
        reasons.push(`benchmark ${bTier}: Medium`);
      }
    } else if (bTier) {
      tier = bTier;
      reasons.push(`benchmark only: ${bTier} (score ${inp.bench!.score.toFixed(2)})`);
    } else {
      tier = 'medium';
      reasons.push('no table entry and no benchmark: Medium');
    }
    if (memoryCap && tierRank(memoryCap) < tierRank(tier)) {
      reasons.push(`${memSource} cap ${memoryCap}`);
      tier = memoryCap;
    }
    if (inp.thermalStatus !== null && inp.thermalStatus >= 3) {
      tier = lowerTier(tier);
      reasons.push('thermal SEVERE at launch: one tier down');
    }
    if (inp.powerSave) {
      tier = 'low';
      reasons.push('battery saver: Battery saver preset');
    }
  }

  if (!inp.halfFloat && tierRank(tier) > tierRank('medium')) {
    tier = 'medium';
    reasons.push('no EXT_color_buffer_half_float: capped at Medium');
  }
  for (let i = 0; i < inp.demotions; i++) tier = lowerTier(tier);
  if (inp.demotions > 0) reasons.push(`demoted ${inp.demotions}x this session`);
  return { tier, tableTier, benchTier: bTier, memoryCap, reasons };
}

// ---- dev overrides -------------------------------------------------------------------------------

export interface DevOverrides {
  tier: TierId | null;
  ladderOff: boolean;
  bench: boolean;
}

export function devOverridesAllowed(): boolean {
  try {
    return !!import.meta.env?.DEV || import.meta.env?.VITE_PLAYTEST === '1';
  } catch {
    return false;
  }
}

export function parseDevOverrides(search: string, allowed: boolean): DevOverrides {
  if (!allowed) return { tier: null, ladderOff: false, bench: false };
  const q = new URLSearchParams(search);
  const t = q.get('tier');
  return {
    tier: isTierId(t) ? t : null,
    ladderOff: q.get('ladder') === 'off',
    bench: q.get('bench') === '1',
  };
}

// ---- environment ------------------------------------------------------------------------------------

export function platformOf(): Platform {
  try {
    const p = Capacitor.getPlatform();
    return p === 'android' || p === 'ios' ? p : 'web';
  } catch {
    return 'web';
  }
}

/** WebView / browser version from the user agent ("Chrome/113.0.5672.136" -> "chrome-113.0.5672.136"). */
export function webViewVersion(ua: string): string {
  const chrome = /(?:Chrome|CriOS)\/([\d.]+)/.exec(ua);
  if (chrome) return `chrome-${chrome[1]}`;
  const safari = /Version\/([\d.]+).*Safari/.exec(ua);
  if (safari) return `safari-${safari[1]}`;
  const webkit = /AppleWebKit\/([\d.]+)/.exec(ua);
  if (webkit) return `webkit-${webkit[1]}`;
  const ff = /Firefox\/([\d.]+)/.exec(ua);
  return ff ? `firefox-${ff[1]}` : 'unknown';
}

// ---- cache --------------------------------------------------------------------------------------------

export interface GfxCacheEntry {
  v: 1;
  appVersion: string;
  webView: string;
  gpu: string;
  /** Build.SOC_MODEL on Android (API 31+), '' elsewhere or before the plugin answered. */
  soc: string;
  score: number | null;
  timing: string | null;
  tier: TierId;
  totalMemMB: number | null;
  isLowRamDevice: boolean | null;
  savedAt: number;
}

export function cacheMatches(c: GfxCacheEntry | null, keys: { appVersion: string; webView: string; gpu: string; soc?: string | null }): boolean {
  if (!c || c.v !== 1) return false;
  if (c.appVersion !== keys.appVersion || c.webView !== keys.webView || c.gpu !== keys.gpu) return false;
  if (keys.soc !== undefined && keys.soc !== null && c.soc && c.soc !== keys.soc) return false;
  return isTierId(c.tier);
}

function parseCache(raw: string | null | undefined): GfxCacheEntry | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as GfxCacheEntry;
    return c && c.v === 1 ? c : null;
  } catch {
    return null;
  }
}

/** Synchronous read (localStorage mirror) for the start-up decision. */
export function readCacheSync(): GfxCacheEntry | null {
  try {
    return parseCache(localStorage.getItem(MIRROR_KEY));
  } catch {
    return null;
  }
}

/** Authoritative read from @capacitor/preferences. */
export async function readCacheAsync(): Promise<GfxCacheEntry | null> {
  try {
    return parseCache((await Preferences.get({ key: GFX_CACHE_KEY })).value);
  } catch {
    return readCacheSync();
  }
}

export async function writeCache(entry: GfxCacheEntry): Promise<void> {
  const raw = JSON.stringify(entry);
  try {
    localStorage.setItem(MIRROR_KEY, raw);
  } catch {
    // storage blocked
  }
  try {
    await Preferences.set({ key: GFX_CACHE_KEY, value: raw });
  } catch {
    // storage blocked
  }
}

// ---- start-up detection ----------------------------------------------------------------------------

export interface DetectionState {
  probe: ProbeInfo;
  gpu: GpuClass;
  platform: Platform;
  webView: string;
  bench: BenchResult | null;
  /** Score from the cache when the benchmark did not run this launch. */
  cachedScore: number | null;
  overrides: DevOverrides;
  plugin: { totalMemMB: number | null; isLowRamDevice: boolean | null; socModel: string | null } | null;
  thermalStatus: number | null;
  powerSave: boolean | null;
  deviceMemory: number | null;
  cache: GfxCacheEntry | null;
  decision: TierDecision;
}

function deviceMemoryOf(): number | null {
  try {
    const dm = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    return typeof dm === 'number' ? dm : null;
  } catch {
    return null;
  }
}

/**
 * Synchronous start-up detection: probe, cache, benchmark (only when the tier depends on it and no
 * valid cache exists, or with ?bench=1), decision. The probe is returned unreleased so the caller can
 * lose it right before creating the real context.
 */
export function detectAtStartup(preference: GraphicsPreference): { state: DetectionState; probe: Probe } {
  const probe = createProbe();
  const platform = platformOf();
  const webView = webViewVersion(typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const overrides = parseDevOverrides(typeof location !== 'undefined' ? location.search : '', devOverridesAllowed());
  const gpu = classifyGpu(probe.info.gpu);
  const software = probe.info.majorPerformanceCaveat || gpu.family === 'software';
  const cached = readCacheSync();
  const valid = cacheMatches(cached, { appVersion: APP_VERSION, webView, gpu: probe.info.gpu });
  const cache = valid ? cached : null;

  // The score matters when the table has no entry (or once calibrated); ?bench=1 forces a run.
  const needsScore = !software && (gpu.tier === null || BENCH_CONSTANTS.calibrated);
  let bench: BenchResult | null = null;
  if (probe.gl && (overrides.bench || (needsScore && cache?.score == null))) {
    bench = runBenchmarkSync(probe.gl);
    if (bench) console.info('[gfx] benchmark', bench.timing, `score ${bench.score.toFixed(2)}`, `A ${bench.tA.toFixed(2)} ms`, `B ${bench.tB.toFixed(2)} ms`);
  }
  const score = bench?.score ?? cache?.score ?? null;
  const plugin = cache && cache.totalMemMB !== null ? { totalMemMB: cache.totalMemMB, isLowRamDevice: cache.isLowRamDevice, socModel: cache.soc || null } : null;
  const deviceMemory = deviceMemoryOf();
  const decision = decideTier({
    platform,
    gpu,
    software,
    bench: score !== null ? { score } : null,
    benchCalibrated: BENCH_CONSTANTS.calibrated,
    halfFloat: probe.info.halfFloat,
    plugin,
    deviceMemory,
    thermalStatus: null,
    powerSave: null,
    preference,
    forced: overrides.tier,
    demotions: 0,
  });
  return {
    probe,
    state: {
      probe: probe.info,
      gpu,
      platform,
      webView,
      bench,
      cachedScore: bench ? null : (cache?.score ?? null),
      overrides,
      plugin,
      thermalStatus: null,
      powerSave: null,
      deviceMemory,
      cache,
      decision,
    },
  };
}

/**
 * Recomputes the decision from the latest signals (preference changes, plugin answers, demotions).
 * ignoreForced: the device's own tier without the dev ?tier= override (what the cache stores).
 */
export function redecide(state: DetectionState, preference: GraphicsPreference, demotions: number, ignoreForced = false): TierDecision {
  const score = state.bench?.score ?? state.cachedScore;
  return decideTier({
    platform: state.platform,
    gpu: state.gpu,
    software: state.probe.majorPerformanceCaveat || state.gpu.family === 'software',
    bench: score !== null ? { score } : null,
    benchCalibrated: BENCH_CONSTANTS.calibrated,
    halfFloat: state.probe.halfFloat,
    plugin: state.plugin,
    deviceMemory: state.deviceMemory,
    thermalStatus: state.thermalStatus,
    powerSave: state.powerSave,
    preference,
    forced: ignoreForced ? null : state.overrides.tier,
    demotions,
  });
}

/** The cache entry for the current state. */
export function cacheEntryFor(state: DetectionState, tier: TierId): GfxCacheEntry {
  return {
    v: 1,
    appVersion: APP_VERSION,
    webView: state.webView,
    gpu: state.probe.gpu,
    soc: state.plugin?.socModel ?? '',
    score: state.bench?.score ?? state.cachedScore,
    timing: state.bench?.timing ?? state.cache?.timing ?? null,
    tier,
    totalMemMB: state.plugin?.totalMemMB ?? null,
    isLowRamDevice: state.plugin?.isLowRamDevice ?? null,
    savedAt: Date.now(),
  };
}
