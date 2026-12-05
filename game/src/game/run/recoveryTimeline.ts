/** One simulation-clock timeline for the train, fall, camera and companion. */
export const RECOVERY = { impactAt: 0.38, screenAt: 0.82, releaseAt: 1.08, downAt: 1.65, riseAt: 2.05, hopAt: 2.55, hopTime: 0.42, hopHeight: 0.18, end: 3.1 } as const;
const smooth = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
export const recoveryEnd = (final = false): number => final ? 5 : RECOVERY.end;
export const recoveryRise = (final = false): number => final ? 3.7 : RECOVERY.riseAt;
export const recoveryStand = (final = false): number => final ? 4.45 : RECOVERY.hopAt;
/** .08 simulated seconds at .2x = .4 seconds of real-time impact; no wall-clock timers. */
export function recoveryRate(t: number, reduce = false, final = false): number {
  if (reduce || t < 0) return 1;
  if (t >= RECOVERY.impactAt && t < RECOVERY.impactAt + .08) return .2;
  if (final && t >= RECOVERY.releaseAt && t < RECOVERY.downAt) return .55;
  return 1;
}

/** Backwards fall, a readable grounded beat, then a controlled get-up. */
export function recoveryPose(t: number, reduce = false, final = false) {
  if (t < 0 || t >= recoveryEnd(final)) return { pitch: 0, lift: 0, back: 0, weight: 0 };
  const down = smooth((t - (reduce ? RECOVERY.impactAt : RECOVERY.releaseAt)) / (RECOVERY.downAt - (reduce ? RECOVERY.impactAt : RECOVERY.releaseAt)));
  const up = smooth((t - recoveryRise(final)) / (recoveryEnd(final) - recoveryRise(final)));
  const weight = down * (1 - up);
  return { pitch: -(reduce ? 0.48 : 1.38) * weight, lift: 0.14 * weight, back: 0.5 * weight, weight };
}

/** Camera-space flight: launch, contact with the glass, then slide back down to the track. */
export function screenFlight(t: number, reduce = false): number {
  if (reduce || t < RECOVERY.impactAt || t >= RECOVERY.downAt) return 0;
  if (t < RECOVERY.screenAt) { const u=(t-RECOVERY.impactAt)/(RECOVERY.screenAt-RECOVERY.impactAt); return 1-(1-u)*(1-u); }
  return 1 - smooth((t - RECOVERY.releaseAt) / (RECOVERY.downAt - RECOVERY.releaseAt));
}

/** After contact only height changes: gravity accelerates the drop at a fixed world X/Z. */
export function screenLanding(t: number, final = false) {
  const u = Math.max(0, Math.min(1, (t - RECOVERY.releaseAt) / (RECOVERY.downAt - RECOVERY.releaseAt)));
  const bounceT = t - RECOVERY.downAt;
  const bounce = bounceT > 0 && bounceT < .32 ? .12 * Math.sin(Math.PI * bounceT / .32) * (1 - bounceT / .32) : 0;
  return { drop: u * u, stand: smooth((t - recoveryRise(final)) / (recoveryStand(final) - recoveryRise(final))), hop: final ? 0 : smooth((t - RECOVERY.hopAt) / RECOVERY.hopTime), bounce };
}

/** The train never reverses or shrinks: its buffer crosses the gate at impact and continues. */
export function trainTravel(t: number): number { return (t - RECOVERY.impactAt) * 24; }

export function screenCrack(t: number, reduce = false): number {
  if (reduce || t < RECOVERY.screenAt || t >= 2.45) return 0;
  return 1 - smooth((t - 1.55) / .9);
}
