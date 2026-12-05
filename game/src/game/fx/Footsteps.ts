// Footstep effects (DESIGN §15): two per stride from WP06's 'footstep' bus event (Run clip phases
// 0.0 and 0.5). Dust in Jungle and Tea Hills, sand kicks on the Beach, splashes on the wet City road
// and in any puddle (world/water/Puddles registers where they are), violet energy prints in Space.
// At most 40 footstep particles live at once (its own small budget inside the tier cap).
import type { FxEffectDef } from './defs';
import { FOOTSTEP_EFFECT } from './defs';
import type { Particles } from './Particles';

export const FOOTSTEP_LIVE_MAX = 40;

/** Something that knows whether a world point is in a puddle (world/water/Puddles). */
export interface WetQuery {
  isWet(x: number, z: number): boolean;
}

export class Footsteps {
  private readonly deaths = new Float32Array(FOOTSTEP_LIVE_MAX).fill(-1);
  private readonly effect: FxEffectDef | null;
  private readonly splash: FxEffectDef | null;
  private readonly origin = { x: 0, y: 0, z: 0 };
  /** Footstep particles alive now (tests and stats). */
  live = 0;
  peak = 0;

  constructor(
    private readonly particles: Particles,
    zone: string,
    effects: Record<string, FxEffectDef>,
    private readonly wet: WetQuery | null = null,
    private readonly tint: string | null = null,
  ) {
    this.effect = effects[FOOTSTEP_EFFECT[zone] ?? 'footDust'] ?? null;
    this.splash = effects.footSplash ?? null;
  }

  private countLive(now: number): number {
    let n = 0;
    for (const d of this.deaths) if (d > now) n++;
    return n;
  }

  /** A foot planted at (x, z); `speed` is the runner's forward speed (m/s). */
  step(x: number, z: number, side: -1 | 1, speed: number): void {
    const now = this.particles.time;
    const fx = this.wet?.isWet(x, z) ? this.splash : this.effect;
    if (!fx) return;
    let room = FOOTSTEP_LIVE_MAX - this.countLive(now);
    this.origin.x = x + side * 0.12;
    this.origin.y = 0;
    this.origin.z = z;
    for (const e of fx.emitters) {
      if (room <= 0) break;
      const want = e.count[1];
      const scale = Math.min(1, room / Math.max(1, want));
      const n = this.particles.emit(e, this.origin, { countScale: scale, runnerSpeed: speed, tint: e.name === 'puff' && this.tint ? this.tint : undefined });
      // record their deaths (worst case: the longest life)
      for (let i = 0; i < n; i++) {
        let slot = 0;
        for (let k = 1; k < FOOTSTEP_LIVE_MAX; k++) if (this.deaths[k] < this.deaths[slot]) slot = k;
        this.deaths[slot] = now + e.lifeS[1];
      }
      room -= n;
    }
    this.live = this.countLive(now);
    if (this.live > this.peak) this.peak = this.live;
  }

  update(): void {
    this.live = this.countLive(this.particles.time);
  }
}
