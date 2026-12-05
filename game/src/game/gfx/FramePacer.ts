// Frame pacing (DESIGN §2.4.2). At start-up the vsync interval is measured as the median of 30
// rAF deltas; the app then renders every N-th vsync, where N is the smallest integer with
// N x interval >= 16.0 ms (60 Hz -> 60 fps, 120 Hz -> 60, 90 Hz -> 45 with even pacing).
// 30 fps targets (Low, Battery saver, idle menus, ladder step 7, thermal CRITICAL) use 32.0 ms.
// On Android the DevicePerf plugin first asks the window for a 60 Hz mode; the interval is then
// measured again.

/** Frame-time threshold (ms) a rendered frame must reach for each target rate. */
export const PACING_THRESHOLD_MS: Readonly<Record<30 | 60, number>> = { 60: 16.0, 30: 32.0 };

/** Smallest N with N x vsyncMs >= threshold of the target fps. */
export function divisorFor(vsyncMs: number, targetFps: 30 | 60): number {
  const v = vsyncMs > 0.5 ? vsyncMs : 1000 / 60;
  const threshold = PACING_THRESHOLD_MS[targetFps];
  // A hair of tolerance so 2 x 16.67 counts as >= 32.0 and 1 x 16.67 as >= 16.0 despite jitter.
  return Math.max(1, Math.ceil((threshold - 0.05) / v));
}

export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export class FramePacer {
  /** Measured vsync interval (ms); 60 Hz until measured. */
  vsyncMs = 1000 / 60;
  /** True while the start-up measurement collects rAF deltas (every vsync renders meanwhile). */
  measuring = true;
  private readonly samples: number[] = [];
  private lastVsync = -1;
  private lastRender = -Infinity;
  private targetFps: 30 | 60;
  private doubled = false; // ladder step 7 / thermal CRITICAL
  private idle = false; // menus with nothing animating
  private cachedDivisor = 1;

  constructor(targetFps: 30 | 60 = 60, private readonly sampleCount = 30) {
    this.targetFps = targetFps;
    this.recompute();
  }

  /** The tier's frame rate (Low and Battery saver: 30). */
  setTargetFps(fps: 30 | 60): void {
    this.targetFps = fps;
    this.recompute();
  }

  /** Ladder step 7 and thermal CRITICAL: render half as often (N doubled). */
  setDoubled(on: boolean): void {
    this.doubled = on;
    this.recompute();
  }

  /** Menus render at 30 fps when nothing animates (SceneController.idle). */
  setIdle(on: boolean): void {
    if (this.idle === on) return;
    this.idle = on;
    this.recompute();
  }

  /** Measure the vsync interval again (after a display-mode change). */
  remeasure(): void {
    this.samples.length = 0;
    this.measuring = true;
    this.lastVsync = -1;
  }

  /** Effective target frame rate after idle and ladder adjustments. */
  get effectiveFps(): 30 | 60 {
    return this.idle ? 30 : this.targetFps;
  }

  /** Render every N-th vsync. */
  get divisor(): number {
    return this.cachedDivisor;
  }

  /** Expected interval between rendered frames (ms). */
  get expectedIntervalMs(): number {
    return this.cachedDivisor * this.vsyncMs;
  }

  /** Manually set the vsync interval (tests, or a value reported by the display). */
  setVsyncInterval(ms: number): void {
    this.vsyncMs = ms;
    this.measuring = false;
    this.recompute();
  }

  /**
   * Call once per requestAnimationFrame with its timestamp. Returns true when this vsync renders.
   * Time-based with half an interval of tolerance, so a late rAF never shifts the cadence twice.
   */
  onFrame(now: number): boolean {
    if (this.measuring) {
      if (this.lastVsync >= 0) {
        const d = now - this.lastVsync;
        // Ignore hiccups (tab switch, long tasks while loading) so the median stays a vsync.
        if (d > 2 && d < 70) this.samples.push(d);
        if (this.samples.length >= this.sampleCount) {
          this.vsyncMs = median(this.samples);
          this.measuring = false;
          this.recompute();
        }
      }
      this.lastVsync = now;
      this.lastRender = now;
      return true;
    }
    this.lastVsync = now;
    const n = this.cachedDivisor;
    if (n <= 1) {
      this.lastRender = now;
      return true;
    }
    const due = this.lastRender + n * this.vsyncMs - 0.5 * this.vsyncMs;
    if (now < due) return false;
    // Keep an even cadence: advance by whole periods unless we fell more than one period behind.
    const period = n * this.vsyncMs;
    this.lastRender = now - this.lastRender > 2 * period ? now : Math.max(this.lastRender + period, now - 0.5 * this.vsyncMs);
    return true;
  }

  private recompute(): void {
    const base = divisorFor(this.vsyncMs, this.effectiveFps);
    this.cachedDivisor = this.doubled ? base * 2 : base;
  }
}
