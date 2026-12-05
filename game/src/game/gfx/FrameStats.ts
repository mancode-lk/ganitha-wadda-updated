// Rolling frame statistics for perf() and the dev PerfHud: rendered-frame intervals, JS time and
// GPU time over the last N frames. Recording is allocation-free; percentiles are computed on demand.

export interface FrameSummary {
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  jsP50: number;
  jsP95: number;
  gpuP50: number | null;
  gpuP95: number | null;
}

export class FrameStats {
  private readonly interval: Float32Array;
  private readonly js: Float32Array;
  private readonly gpu: Float32Array;
  private head = 0;
  private count = 0;

  constructor(private readonly capacity = 600) {
    this.interval = new Float32Array(capacity);
    this.js = new Float32Array(capacity);
    this.gpu = new Float32Array(capacity);
  }

  record(intervalMs: number, jsMs: number, gpuMs: number | null): void {
    const i = this.head;
    this.interval[i] = intervalMs;
    this.js[i] = jsMs;
    this.gpu[i] = gpuMs === null ? -1 : gpuMs;
    this.head = (i + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
  }

  reset(): void {
    this.head = 0;
    this.count = 0;
  }

  summary(): FrameSummary {
    const n = this.count;
    const pick = (arr: Float32Array, filterNegative: boolean): number[] => {
      const out: number[] = [];
      for (let k = 0; k < n; k++) {
        const v = arr[(this.head - 1 - k + this.capacity) % this.capacity];
        if (!filterNegative || v >= 0) out.push(v);
      }
      return out.sort((a, b) => a - b);
    };
    const q = (s: number[], p: number): number => (s.length ? round(s[Math.min(s.length - 1, Math.floor(p * s.length))]) : 0);
    const iv = pick(this.interval, false);
    const js = pick(this.js, false);
    const gpu = pick(this.gpu, true);
    const total = iv.reduce((a, b) => a + b, 0);
    return {
      frames: n,
      fps: total > 0 ? Math.round((n / total) * 1000 * 10) / 10 : 0,
      p50: q(iv, 0.5),
      p95: q(iv, 0.95),
      p99: q(iv, 0.99),
      max: iv.length ? round(iv[iv.length - 1]) : 0,
      jsP50: q(js, 0.5),
      jsP95: q(js, 0.95),
      gpuP50: gpu.length ? q(gpu, 0.5) : null,
      gpuP95: gpu.length ? q(gpu, 0.95) : null,
    };
  }
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
