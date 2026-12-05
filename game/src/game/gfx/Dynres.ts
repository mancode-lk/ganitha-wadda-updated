// Runtime controller (DESIGN §4.4, replaces Stage.watchPerformance): dynamic resolution (DRS) and
// the feature ladder. Pure logic, no DOM or GL, so it is unit-tested with synthetic frame samples.
//
// Metrics: p90 / EMA of the rendered-frame interval over 2 s windows, JS time per frame, GPU time
// from the timer query where it exists.
//   - GPU-bound (p90 > 1.08 x expected interval, i.e. 18.0 ms at 60 fps or 36 ms at 30 fps, for 1 s
//     while JS p90 < 8 ms): DRS one step down at the next safe window.
//   - DRS up: GPU p90 < 13 ms (26 ms at 30 fps) for 4 s; without a GPU timer, no missed frames for
//     4 s, with a doubling back-off when an up-step is followed by a down-step within 10 s.
//     Never above step 1 of the tier (index 0).
//   - Feature ladder: starts after DRS sat at its lowest step for 10 s and frames are still over
//     budget; one stage per 10 s; every stage is a uniform, count or render-target-size change
//     (none recompiles). Stages come back in reverse order after 30 s under 0.7 x budget.
//   - CPU-bound (JS p90 > 9 ms, 18 ms at 30 fps): ladder steps 2, 3 and 5 first; on Medium the
//     shadow map also updates every 2nd frame.
//   - Thermal: headroom >= 0.85 or SEVERE -> DRS down 1 and ladder down 1 pre-emptively;
//     CRITICAL -> 30 fps pacing.
//   - Throttle guard: when the platform can cap rAF (iOS Low Power Mode, Android battery saver) and
//     intervals sit steadily at a multiple of the vsync while JS and GPU stay low, nothing is lowered.
//   - Safe windows: render-target reallocations (DRS, shadow map size) and ladder moves happen only
//     while the caller reports a safe window (setSafeWindow). Until a caller manages windows for the
//     current level, every moment counts as safe ("auto" mode).

export type LadderStageId = '1a' | '1b' | '2' | '3' | '4' | '5' | '6' | '7' | '8';

/** What the ladder currently asks of every system. Systems change counts and sizes only. */
export interface LadderState {
  /** GPU grass blade count multiplier: 1, 0.5, then 0 (off). */
  grassScale: number;
  vegetationScale: number;
  lodRadiusScale: number;
  /** Shadow map size multiplier: 1024 -> 512 (Medium/High), 2048 -> 1024 (Ultra). */
  shadowMapScale: number;
  particleScale: number;
  lifeScale: number;
  /** Composer only. */
  ssao: boolean;
  godRays: boolean;
  bloomLevelsDelta: number;
  /** 30 fps pacing (FramePacer N doubled). */
  pacingDoubled: boolean;
  /** One tier down at the next level load (may switch pipeline). */
  demoteNextLevel: boolean;
  /** CPU-bound on Medium: the shadow map renders every N-th frame. */
  shadowUpdateDivisor: number;
}

export interface LadderStep {
  step: number;
  label: string;
  composerOnly?: boolean;
  stages: ReadonlyArray<{ id: LadderStageId; apply: Partial<LadderState> }>;
}

/** The 8-step ladder (§4.4) as pure data. Step 1 has two stages (grass x 0.5, then off). */
export const LADDER: readonly LadderStep[] = [
  {
    step: 1,
    label: 'Grass x 0.5, then off',
    stages: [
      { id: '1a', apply: { grassScale: 0.5 } },
      { id: '1b', apply: { grassScale: 0 } },
    ],
  },
  { step: 2, label: 'Vegetation density x 0.75', stages: [{ id: '2', apply: { vegetationScale: 0.75 } }] },
  { step: 3, label: 'LOD and impostor radii x 0.8', stages: [{ id: '3', apply: { lodRadiusScale: 0.8 } }] },
  { step: 4, label: 'Shadow map 1024 -> 512 (2048 -> 1024 on Ultra)', stages: [{ id: '4', apply: { shadowMapScale: 0.5 } }] },
  { step: 5, label: 'Particles x 0.5, ambient life x 0.5', stages: [{ id: '5', apply: { particleScale: 0.5, lifeScale: 0.5 } }] },
  {
    step: 6,
    label: 'Composer: SSAO off, god rays off, bloom levels - 2',
    composerOnly: true,
    stages: [{ id: '6', apply: { ssao: false, godRays: false, bloomLevelsDelta: -2 } }],
  },
  { step: 7, label: '30 fps pacing (N doubled)', stages: [{ id: '7', apply: { pacingDoubled: true } }] },
  { step: 8, label: 'One tier down at the next level load', stages: [{ id: '8', apply: { demoteNextLevel: true } }] },
];

export const LADDER_DEFAULT: Readonly<LadderState> = {
  grassScale: 1,
  vegetationScale: 1,
  lodRadiusScale: 1,
  shadowMapScale: 1,
  particleScale: 1,
  lifeScale: 1,
  ssao: true,
  godRays: true,
  bloomLevelsDelta: 0,
  pacingDoubled: false,
  demoteNextLevel: false,
  shadowUpdateDivisor: 1,
};

/**
 * What each ladder field changes in the systems that listen (dynres.onChange). §4.4: every step is a
 * uniform, instance-count or render-target-size change; none recompiles. 'pass' toggles a separate
 * composer pass through `enabled` only; 'level' acts at the next level load.
 */
export const LADDER_EFFECTS: Readonly<Record<keyof LadderState, 'count' | 'size' | 'pass' | 'pacing' | 'level'>> = {
  grassScale: 'count',
  vegetationScale: 'count',
  lodRadiusScale: 'count',
  shadowMapScale: 'size',
  particleScale: 'count',
  lifeScale: 'count',
  ssao: 'pass',
  godRays: 'pass',
  bloomLevelsDelta: 'size',
  pacingDoubled: 'pacing',
  demoteNextLevel: 'level',
  shadowUpdateDivisor: 'pacing',
};

/** Canonical stage order for a pipeline (step 6 exists on the Composer only). */
export function ladderStages(composer: boolean): LadderStageId[] {
  const out: LadderStageId[] = [];
  for (const step of LADDER) {
    if (step.composerOnly && !composer) continue;
    for (const st of step.stages) out.push(st.id);
  }
  return out;
}

const STAGE_INDEX = new Map<LadderStageId, number>(ladderStages(true).map((id, i) => [id, i]));

/** The ladder state for a set of applied stages (applied in canonical order). */
export function ladderStateFor(applied: readonly LadderStageId[], shadowUpdateDivisor = 1): LadderState {
  const state: LadderState = { ...LADDER_DEFAULT, shadowUpdateDivisor };
  const sorted = [...applied].sort((a, b) => (STAGE_INDEX.get(a) ?? 0) - (STAGE_INDEX.get(b) ?? 0));
  for (const id of sorted) {
    for (const step of LADDER) {
      const st = step.stages.find((s) => s.id === id);
      if (st) Object.assign(state, st.apply);
    }
  }
  return state;
}

/** Step number (1-8) of a stage id. */
export function stepOfStage(id: LadderStageId): number {
  return Number(id[0]);
}

export interface DynresOptions {
  fps: 30 | 60;
  drsSteps: readonly number[];
  /** Index into drsSteps where the level starts (Medium-Lite: 1). */
  startStep: number;
  composer: boolean;
  /** Medium: CPU-bound also halves the shadow update rate. */
  medium: boolean;
  drsEnabled?: boolean;
  ladderEnabled?: boolean;
  /** The platform can cap rAF (iOS Low Power Mode, Android battery saver). */
  throttleHint?: boolean;
}

export interface FrameSample {
  /** Timestamp of the rendered frame (ms). */
  now: number;
  /** Interval since the previous rendered frame (ms). */
  intervalMs: number;
  /** CPU time of the frame's update + render submission (ms). */
  jsMs: number;
  /** GPU time from the timer query (ms), or null. */
  gpuMs: number | null;
  /** Expected interval for the current pacing (divisor x vsync) (ms). */
  expectedMs: number;
}

export interface DynresChange {
  drsStep: number;
  drsScale: number;
  applied: readonly LadderStageId[];
  ladderStep: number;
  state: Readonly<LadderState>;
  thermalPacing: boolean;
  reason: string;
}

export interface DynresStats {
  p50: number;
  p90: number;
  p95: number;
  ema: number;
  jsP90: number;
  gpuP90: number | null;
  samples: number;
}

const WINDOW_MS = 2000;
const CAPACITY = 512;
const EVAL_EVERY_MS = 250;
const GPU_BOUND_HOLD_MS = 1000;
const UP_HOLD_MS = 4000;
const LADDER_START_MS = 10_000;
const LADDER_MOVE_MS = 10_000;
const LADDER_BACK_MS = 30_000;
const OSCILLATION_MS = 10_000;
const MAX_BACKOFF = 32;
const CPU_FIRST: readonly LadderStageId[] = ['2', '3', '5'];

export class Dynres {
  drsStep = 0;
  /** Applied ladder stages, in the order they were applied (unwound in reverse). */
  readonly applied: LadderStageId[] = [];
  state: LadderState = { ...LADDER_DEFAULT };
  thermalPacing = false;
  /** Last change reasons (newest last), for perf(). */
  readonly history: string[] = [];

  private opts: Required<DynresOptions>;
  private readonly times = new Float64Array(CAPACITY);
  private readonly intervals = new Float64Array(CAPACITY);
  private readonly js = new Float64Array(CAPACITY);
  private readonly gpu = new Float64Array(CAPACITY);
  private readonly scratch = new Float64Array(CAPACITY);
  private head = 0;
  private count = 0;
  private ema = 0;
  private expected = 1000 / 60;
  private lastEval = -Infinity;
  private gpuBoundSince: number | null = null;
  private cpuBoundSince: number | null = null;
  private goodSince: number | null = null;
  private lowestSince: number | null = null;
  private lastLadderMove = -Infinity;
  private lastUpAt = -Infinity;
  private lastChangeAt = -Infinity;
  private backoff = 1;
  private pendingDrs: number | null = null;
  private pendingLadder: 'down' | 'cpu' | 'up' | null = null;
  private managed = false;
  private safe = true;
  private shadowDivisor = 1;
  private thermalHandled = false;
  private stats: DynresStats = { p50: 0, p90: 0, p95: 0, ema: 0, jsP90: 0, gpuP90: null, samples: 0 };
  private readonly listeners = new Set<(c: DynresChange) => void>();

  constructor(opts: DynresOptions) {
    this.opts = { drsEnabled: true, ladderEnabled: true, throttleHint: false, ...opts };
    this.drsStep = clampStep(opts.startStep, opts.drsSteps);
    this.expected = opts.fps === 30 ? 2000 / 60 : 1000 / 60;
  }

  /** New level (or tier): DRS back to the tier's start step, ladder cleared, auto safe windows. */
  reset(opts?: Partial<DynresOptions>): void {
    if (opts) this.opts = { ...this.opts, ...opts };
    this.drsStep = clampStep(this.opts.startStep, this.opts.drsSteps);
    this.applied.length = 0;
    this.shadowDivisor = 1;
    this.thermalPacing = false;
    this.thermalHandled = false;
    this.state = ladderStateFor(this.applied, 1);
    this.managed = false;
    this.safe = true;
    this.pendingDrs = null;
    this.pendingLadder = null;
    this.backoff = 1;
    this.clearWindow();
    this.lowestSince = null;
    this.lastLadderMove = -Infinity;
    this.emit('reset');
  }

  get drsScale(): number {
    return this.opts.drsSteps[this.drsStep] ?? 1;
  }

  /** Highest applied ladder step number (0 = none). */
  get ladderStep(): number {
    let n = 0;
    for (const id of this.applied) n = Math.max(n, stepOfStage(id));
    return n;
  }

  get demoteAtNextLevel(): boolean {
    return this.state.demoteNextLevel;
  }

  get options(): Readonly<Required<DynresOptions>> {
    return this.opts;
  }

  get currentStats(): Readonly<DynresStats> {
    return this.stats;
  }

  get isSafe(): boolean {
    return !this.managed || this.safe;
  }

  onChange(fn: (c: DynresChange) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Callers report safe windows (§4.4): the countdown, the feedback window after a gate resolves,
   * the first 2 s of a question while the gate is >= 45 m away, and menus. Never the last 3 s of a
   * question. Pending changes apply when a window opens.
   */
  setSafeWindow(on: boolean, now = performanceNow()): void {
    this.managed = true;
    this.safe = on;
    if (on) this.flushPending(now);
  }

  /** Thermal status from the Android plugin (PowerManager THERMAL_STATUS_*), headroom forecast. */
  thermal(status: number | null, headroom: number | null, now = performanceNow()): void {
    const severe = (status !== null && status >= 3) || (headroom !== null && headroom >= 0.85);
    const critical = status !== null && status >= 4;
    if (critical !== this.thermalPacing) {
      this.thermalPacing = critical;
      this.emit(critical ? 'thermal critical: 30 fps' : 'thermal: pacing restored');
    }
    if (severe && !this.thermalHandled) {
      this.thermalHandled = true;
      if (this.opts.drsEnabled && this.drsStep < this.opts.drsSteps.length - 1) this.pendingDrs = this.drsStep + 1;
      if (this.opts.ladderEnabled) this.pendingLadder = 'down';
      this.flushPending(now, 'thermal');
    } else if (!severe) {
      this.thermalHandled = false;
    }
  }

  /** Feed one rendered frame. Allocation-free; statistics are re-evaluated 4 times a second. */
  sample(s: FrameSample): void {
    const i = this.head;
    this.times[i] = s.now;
    this.intervals[i] = s.intervalMs;
    this.js[i] = s.jsMs;
    this.gpu[i] = s.gpuMs === null ? -1 : s.gpuMs;
    this.head = (i + 1) % CAPACITY;
    if (this.count < CAPACITY) this.count++;
    this.ema = this.ema === 0 ? s.intervalMs : this.ema + (s.intervalMs - this.ema) * 0.1;
    this.expected = s.expectedMs > 0 ? s.expectedMs : this.expected;
    if (s.now - this.lastEval >= EVAL_EVERY_MS) {
      this.lastEval = s.now;
      this.evaluate(s.now);
    }
  }

  /**
   * Forget the frame window (pacing, scene or canvas changed): intervals measured under the old
   * conditions must not trigger a step under the new ones (e.g. 33 ms frames after 30 fps pacing ends).
   */
  restartWindow(): void {
    this.clearWindow();
    this.gpuBoundSince = null;
    this.cpuBoundSince = null;
    this.goodSince = null;
  }

  /** Dev tools and the scripted ladder walk: apply exactly the first n canonical stages. */
  setLadderLevel(n: number, now = performanceNow()): void {
    const order = ladderStages(this.opts.composer);
    this.applied.length = 0;
    for (let k = 0; k < Math.min(n, order.length); k++) this.applied.push(order[k]);
    this.state = ladderStateFor(this.applied, this.shadowDivisor);
    this.lastLadderMove = now;
    this.emit(`ladder set to ${n} stage(s)`);
  }

  /** Dev tools: force a DRS step index. */
  setDrsStep(step: number): void {
    this.drsStep = clampStep(step, this.opts.drsSteps);
    this.emit(`drs set to ${this.drsStep}`);
  }

  // ---- internals ------------------------------------------------------------------------------

  private evaluate(now: number): void {
    this.computeStats(now);
    const st = this.stats;
    if (st.samples < 8) return;
    const fps30 = this.opts.fps === 30 || this.expected > 25;
    const expected = this.expected;
    const downMs = expected * 1.08; // 18.0 ms at 60 fps, 36 ms at 30 fps
    const jsLimit = fps30 ? 16 : 8;
    const cpuMs = fps30 ? 18 : 9;
    const noMisses = st.p90 <= expected * 1.04;
    const throttled =
      this.opts.throttleHint &&
      st.p50 >= expected * 1.6 &&
      st.p90 - st.p50 < st.p50 * 0.1 &&
      st.jsP90 < st.p50 * 0.3 &&
      (st.gpuP90 === null || st.gpuP90 < st.p50 * 0.5);

    const gpuBound = !throttled && st.p90 > downMs && st.jsP90 < jsLimit;
    const cpuBound = st.jsP90 > cpuMs;

    this.gpuBoundSince = gpuBound ? (this.gpuBoundSince ?? now) : null;
    this.cpuBoundSince = cpuBound ? (this.cpuBoundSince ?? now) : null;

    const lastStep = this.opts.drsSteps.length - 1;
    if (this.drsStep === lastStep) this.lowestSince ??= now;
    else this.lowestSince = null;

    // Down: GPU-bound for 1 s.
    if (this.gpuBoundSince !== null && now - this.gpuBoundSince >= GPU_BOUND_HOLD_MS) {
      if (this.opts.drsEnabled && this.drsStep < lastStep) {
        if (now - this.lastUpAt < OSCILLATION_MS) this.backoff = Math.min(MAX_BACKOFF, this.backoff * 2);
        this.pendingDrs = this.drsStep + 1;
      } else if (
        this.opts.ladderEnabled &&
        (this.lowestSince !== null || !this.opts.drsEnabled) &&
        now - (this.lowestSince ?? now) >= (this.opts.drsEnabled ? LADDER_START_MS : 0) &&
        now - this.lastLadderMove >= LADDER_MOVE_MS
      ) {
        this.pendingLadder = 'down';
      }
    }
    // CPU-bound for 1 s: ladder steps 2, 3, 5 first (DRS does not help the CPU).
    if (
      this.opts.ladderEnabled &&
      this.cpuBoundSince !== null &&
      now - this.cpuBoundSince >= GPU_BOUND_HOLD_MS &&
      now - this.lastLadderMove >= LADDER_MOVE_MS
    ) {
      this.pendingLadder = 'cpu';
    }

    // Up: nothing over budget.
    if (!gpuBound && !cpuBound) {
      const good =
        st.gpuP90 !== null ? st.gpuP90 < (fps30 ? 26 : 13) && noMisses : noMisses && st.p90 < expected * 1.04;
      const relaxed = st.gpuP90 !== null ? st.gpuP90 < 0.7 * expected : noMisses;
      if (this.applied.length > 0) {
        this.goodSince = relaxed ? (this.goodSince ?? now) : null;
        if (this.goodSince !== null && now - this.goodSince >= LADDER_BACK_MS && now - this.lastLadderMove >= LADDER_BACK_MS) {
          this.pendingLadder = 'up';
        }
      } else if (this.opts.drsEnabled && this.drsStep > 0) {
        this.goodSince = good ? (this.goodSince ?? now) : null;
        if (this.goodSince !== null && now - this.goodSince >= UP_HOLD_MS * this.backoff) {
          this.pendingDrs = this.drsStep - 1;
        }
      } else {
        this.goodSince = null;
      }
      // Calm for a minute: forget the oscillation back-off.
      if (now - this.lastChangeAt > 60_000) this.backoff = 1;
    } else {
      this.goodSince = null;
    }

    this.flushPending(now);
  }

  private flushPending(now: number, why = ''): void {
    if (!this.isSafe) return;
    let changed = '';
    if (this.pendingDrs !== null && this.opts.drsEnabled) {
      const next = clampStep(this.pendingDrs, this.opts.drsSteps);
      if (next !== this.drsStep) {
        changed = `${why || 'drs'} ${this.drsStep}->${next}`;
        if (next < this.drsStep) this.lastUpAt = now;
        this.drsStep = next;
      }
    }
    this.pendingDrs = null;
    if (this.pendingLadder && this.opts.ladderEnabled) {
      const move = this.pendingLadder;
      const did = move === 'up' ? this.ladderUp() : this.ladderDown(move === 'cpu');
      if (did) {
        changed = `${changed ? changed + '; ' : ''}${why || 'ladder'} ${move} ${did}`;
        this.lastLadderMove = now;
      }
    }
    this.pendingLadder = null;
    if (changed) {
      this.lastChangeAt = now;
      this.gpuBoundSince = null;
      this.cpuBoundSince = null;
      this.goodSince = null;
      this.clearWindow();
      this.emit(changed);
    }
  }

  private ladderDown(cpu: boolean): LadderStageId | null {
    const order = ladderStages(this.opts.composer);
    let next: LadderStageId | undefined;
    if (cpu) {
      next = CPU_FIRST.find((id) => !this.applied.includes(id));
      if (this.opts.medium && this.shadowDivisor === 1) this.shadowDivisor = 2;
    }
    next ??= order.find((id) => !this.applied.includes(id) && (id !== '1b' || this.applied.includes('1a')));
    if (!next) {
      this.state = ladderStateFor(this.applied, this.shadowDivisor);
      return null;
    }
    this.applied.push(next);
    this.state = ladderStateFor(this.applied, this.shadowDivisor);
    return next;
  }

  private ladderUp(): LadderStageId | null {
    const last = this.applied.pop();
    if (!last) return null;
    if (this.applied.length === 0) this.shadowDivisor = 1;
    this.state = ladderStateFor(this.applied, this.shadowDivisor);
    return last;
  }

  private clearWindow(): void {
    this.head = 0;
    this.count = 0;
    this.ema = 0;
  }

  private computeStats(now: number): void {
    let n = 0;
    let nj = 0;
    let ng = 0;
    const tmp = this.scratch;
    // Intervals inside the 2 s window.
    for (let k = 0; k < this.count; k++) {
      const idx = (this.head - 1 - k + CAPACITY) % CAPACITY;
      if (now - this.times[idx] > WINDOW_MS) break;
      tmp[n++] = this.intervals[idx];
    }
    const sorted = tmp.subarray(0, n).sort();
    const p = (q: number): number => (n ? sorted[Math.min(n - 1, Math.floor(q * n))] : 0);
    const p50 = p(0.5);
    const p90 = p(0.9);
    const p95 = p(0.95);
    // JS and GPU p90 (reuse the scratch buffer after the interval stats are read).
    for (let k = 0; k < n; k++) {
      const idx = (this.head - 1 - k + CAPACITY) % CAPACITY;
      tmp[nj++] = this.js[idx];
    }
    const js = tmp.subarray(0, nj).sort();
    const jsP90 = nj ? js[Math.min(nj - 1, Math.floor(0.9 * nj))] : 0;
    for (let k = 0; k < n; k++) {
      const idx = (this.head - 1 - k + CAPACITY) % CAPACITY;
      const g = this.gpu[idx];
      if (g >= 0) tmp[ng++] = g;
    }
    let gpuP90: number | null = null;
    if (ng >= Math.max(4, n * 0.5)) {
      const g = tmp.subarray(0, ng).sort();
      gpuP90 = g[Math.min(ng - 1, Math.floor(0.9 * ng))];
    }
    this.stats = { p50, p90, p95, ema: this.ema, jsP90, gpuP90, samples: n };
  }

  private emit(reason: string): void {
    this.history.push(reason);
    if (this.history.length > 32) this.history.shift();
    const change: DynresChange = {
      drsStep: this.drsStep,
      drsScale: this.drsScale,
      applied: [...this.applied],
      ladderStep: this.ladderStep,
      state: this.state,
      thermalPacing: this.thermalPacing,
      reason,
    };
    for (const fn of this.listeners) fn(change);
  }
}

function clampStep(step: number, steps: readonly number[]): number {
  return Math.max(0, Math.min(steps.length - 1, Math.round(step)));
}

function performanceNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
