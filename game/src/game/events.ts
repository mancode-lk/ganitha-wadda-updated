// The run's typed event bus (WP06). RunScene emits gameplay moments; wave-3 systems listen
// (WP09 gate states and finish arch, WP10 VFX, footsteps, life and water, WP11 HUD extras).
//
//   const off = bus.on('coin', (e) => sparkles.burst(e.x, e.y, e.z, e.count));
//   off();  // unsubscribe
//
// Payloads are reused objects (no allocation per event): read them inside the listener and copy
// what you keep. Listeners run synchronously inside RunScene's frame, so keep them short.
import type { ObstacleKind } from './entities/Obstacles';

export type CinematicShot = 'intro' | 'celebrate' | 'fail';

export interface RunEventMap {
  /** A question opened: the gate row appears (rowZ, world z) and the timer starts. */
  questionStart: { index: number; total: number; duration: number; rowZ: number; options: readonly string[] };
  /** The runner reached the fixed row: their physical lane and the right one. */
  gateAnswered: { correct: boolean; lane: number; correctLane: number; rowZ: number };
  /** Coins picked up this step at the runner's position. */
  coin: { x: number; y: number; z: number; count: number };
  /** The runner ran into an obstacle (half a heart). */
  obstacleHit: { kind: ObstacleKind; x: number; z: number };
  jump: { x: number; z: number };
  land: { x: number; z: number };
  /** A foot planted in the Run clip (phases 0.0 and 0.5); side -1 = left foot, +1 = right. */
  footstep: { side: -1 | 1; x: number; z: number };
  /** The last answer resolved (success) or the last heart was lost. */
  finishStart: { success: boolean };
  /** A camera shot started (shot) or ended (null): intro, celebrate, fail. */
  cinematic: { shot: CinematicShot | null };
  // ---- FEATURES (power-ups and the wrong-answer recovery moment) ----
  /** A power-up was picked up at the runner's position. */
  powerUp: { kind: PowerUpKind; x: number; y: number; z: number };
  /** The shield bubble absorbed a bump or a wrong answer's heart, and popped. */
  shieldUsed: { cause: 'bump' | 'wrong'; x: number; z: number };
  /** The Maths Book hint for the open question: two wrong gates dim (`dimLanes`), or off. */
  hint: { on: boolean; correctLane: number; dimLanes: readonly number[] };
  /**
   * Wrong-answer recovery: start, train impact, screen contact, get-up/hop to the correct
   * lane, then end. All phases share the simulation clock in recoveryTimeline.ts.
   */
  recovery: { phase: 'start' | 'impact' | 'screen' | 'hop' | 'end'; lane: number; correctLane: number; rowZ: number; final: boolean };
}

/** The two power-ups (FEATURES): a Shield bubble and the Maths Book hint. */
export type PowerUpKind = 'shield' | 'book';

export type RunEventType = keyof RunEventMap;
type Listener<T> = (payload: T) => void;

export class EventBus<M extends object = RunEventMap> {
  private readonly listeners = new Map<keyof M, Array<Listener<never> | null>>();
  /** Emits in progress; removals during an emit leave a null slot, compacted afterwards. */
  private emitting = 0;
  private dirty = false;

  on<K extends keyof M>(type: K, fn: Listener<M[K]>): () => void {
    let list = this.listeners.get(type);
    if (!list) {
      list = [];
      this.listeners.set(type, list);
    }
    list.push(fn as Listener<never>);
    return () => this.off(type, fn);
  }

  off<K extends keyof M>(type: K, fn: Listener<M[K]>): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const i = list.indexOf(fn as Listener<never>);
    if (i < 0) return;
    if (this.emitting > 0) {
      list[i] = null;
      this.dirty = true;
    } else {
      list.splice(i, 1);
    }
  }

  emit<K extends keyof M>(type: K, payload: M[K]): void {
    const list = this.listeners.get(type);
    if (!list || list.length === 0) return;
    this.emitting++;
    // Listeners added during this emit wait for the next one (n is fixed); removed ones are null.
    for (let i = 0, n = list.length; i < n; i++) {
      const fn = list[i];
      if (!fn) continue;
      try {
        (fn as Listener<M[K]>)(payload);
      } catch (e) {
        console.error(`[bus] ${String(type)} listener failed`, e);
      }
    }
    if (--this.emitting === 0 && this.dirty) {
      this.dirty = false;
      for (const [k, l] of this.listeners) {
        const kept = l.filter((f) => f !== null);
        if (kept.length !== l.length) this.listeners.set(k, kept);
      }
    }
  }

  /** Number of listeners for a type (tests, debug). */
  count(type: keyof M): number {
    return this.listeners.get(type)?.filter((f) => f !== null).length ?? 0;
  }

  clear(): void {
    this.listeners.clear();
  }
}

/** A new bus for one run. */
export function createRunBus(): EventBus<RunEventMap> {
  return new EventBus<RunEventMap>();
}
