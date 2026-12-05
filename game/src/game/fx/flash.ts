// Flash envelopes and the 3 Hz rule (DESIGN §1.2 R4: flashes <= 3 Hz while a question is active; we
// apply it always). Pure logic, unit-tested in tests/fx/flash.test.ts.
//
//   const ev = new FlashEnvelope({ attack: 0.03, hold: 0.06, release: 0.06 });   // the +0.1 EV lift
//   ev.trigger(now, 0.1);  ...  SharedUniforms.uExposureOffset.value = ev.value(now);
//   const gate = new FlashGate(3);  if (gate.allow(now)) spawnRingFlash();

/** Minimum seconds between two flashes at `hz` flashes per second at most. */
export function minFlashInterval(hz = 3): number {
  return 1 / hz;
}

/** Allows at most `hz` flashes per second (one flash per 1/hz s window, measured start to start). */
export class FlashGate {
  private last = -Infinity;
  constructor(private readonly hz = 3) {}

  allow(now: number): boolean {
    if (now - this.last < minFlashInterval(this.hz) - 1e-9) return false;
    this.last = now;
    return true;
  }

  reset(): void {
    this.last = -Infinity;
  }
}

export interface EnvelopeShape {
  /** Seconds to the peak. */
  attack: number;
  /** Seconds at the peak. */
  hold: number;
  /** Seconds back to zero. */
  release: number;
}

/**
 * A one-shot attack-hold-release envelope with smooth edges. A trigger during a running envelope
 * restarts it from the current value (no hard jump), and the FlashGate inside keeps restarts <= 3 Hz.
 */
export class FlashEnvelope {
  private start = -Infinity;
  private peak = 0;
  private from = 0;
  private readonly gate: FlashGate;

  constructor(
    readonly shape: EnvelopeShape,
    hz = 3,
  ) {
    this.gate = new FlashGate(hz);
  }

  get duration(): number {
    return this.shape.attack + this.shape.hold + this.shape.release;
  }

  /** Starts the envelope toward `peak`; returns false when the 3 Hz rule refused it. */
  trigger(now: number, peak: number): boolean {
    if (!this.gate.allow(now)) return false;
    this.from = this.value(now);
    this.peak = peak;
    this.start = now;
    return true;
  }

  value(now: number): number {
    const t = now - this.start;
    const { attack, hold, release } = this.shape;
    if (!(t >= 0) || t >= attack + hold + release) return 0;
    const smooth = (x: number): number => x * x * (3 - 2 * x);
    if (t < attack) return this.from + (this.peak - this.from) * smooth(attack > 0 ? t / attack : 1);
    if (t < attack + hold) return this.peak;
    return this.peak * (1 - smooth((t - attack - hold) / Math.max(release, 1e-6)));
  }

  active(now: number): boolean {
    const t = now - this.start;
    return t >= 0 && t < this.duration;
  }

  reset(): void {
    this.start = -Infinity;
    this.gate.reset();
  }
}

/**
 * Counts how many distinct flashes (rising edges above `threshold`) a sampled signal has in any
 * 1-second window: the R4 test helper. `samples` are [time, value] pairs in time order.
 */
export function maxFlashesPerSecond(samples: ReadonlyArray<readonly [number, number]>, threshold = 1e-3): number {
  const rises: number[] = [];
  let prev = 0;
  for (const [t, v] of samples) {
    if (v > threshold && prev <= threshold) rises.push(t);
    prev = v;
  }
  let best = 0;
  for (let i = 0; i < rises.length; i++) {
    let j = i;
    while (j < rises.length && rises[j] - rises[i] < 1) j++;
    best = Math.max(best, j - i);
  }
  return best;
}
