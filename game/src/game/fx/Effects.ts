// Event effects of a run (DESIGN §15), a WP06 RunExtension listening on the run bus:
//   gateAnswered  correct: light ring sweeping down the lane, 120 metallic confetti, 24 star sparkles,
//                 ground pulse, +0.1 EV for 0.15 s (SharedUniforms.uExposureOffset); the other gates
//                 power down into sparkles. wrong: coral pulse on the chosen gate, 20 dust puffs,
//                 16 mint sparkles at the correct gate, 0.8 s desaturation pulse (uSatPulse).
//   obstacleHit   30 dust, 12 splinters (crates), dizzy stars for 0.8 s
//   coin          8-12 sparkles and a ring flash (ring flashes <= 3 Hz, R4)
//   jump / land   dust rings and puffs
//   footstep      Footsteps (per world, <= 40 live)
//   questionStart gate power-on: beams climb the gate posts, sparkles at the pads
//   top speed     speed lines at the screen edges only (outside the central 60 %), off under Reduce motion
// Plus the ambient life (Life) and, on Direct tiers, glow sprites standing in for bloom (GlowSprites).
// Live particles never exceed the tier cap (Particles); the ladder scales counts only.
import { LANE_X, RUN } from '../config';
import type { RunEventMap } from '../events';
import { SharedUniforms } from '../gfx/SharedUniforms';
import { registerSceneLoad } from '../materials/sceneLoads';
import type { RunContext, RunExtension, RunFrame } from '../run/types';
import { loadFxAtlas, loadFxEffects } from './assets';
import { DUST_TINT, EFFECTS, PALETTE, type FxEffectDef } from './defs';
import { FlashEnvelope, FlashGate } from './flash';
import { Footsteps, type WetQuery } from './Footsteps';
import { GlowSprites } from './GlowSprites';
import { Life } from './Life';
import { FxUniforms, Particles, blankRecord, linearColor, tierCountScale, type ParticleStats } from './Particles';

/** Speed (m/s) where the speed lines start, and where they are at full strength. */
export const SPEED_LINES_FROM = 14;
export const SPEED_LINES_FULL = RUN.maxSpeed;
/** The central share of the screen speed lines never enter (§15). */
export const SPEED_LINES_CLEAR = 0.6;
/** Half the longest streak (size 0.02 x stretch 14 / 2 = 0.14 NDC height units) plus a little. */
export const SPEED_LINE_MARGIN = 0.145;

/** Gate post offset from the lane centre (m): beams climb the posts, never the number plate (R2). */
const POST_X = 0.85;

let current: Effects | null = null;

/** The running Effects (water and dev tools reach the particles through it), or null. */
export function activeEffects(): Effects | null {
  return current;
}

export interface FxDebug {
  particles: ParticleStats;
  footsteps: { live: number; peak: number };
  life: number;
  glow: number;
  /** Screen coverage of the live event particles now (§3.6 overdraw budget, in screens). */
  overdraw: number;
  /** Highest coverage seen since debug() was first asked (sampled every 2nd frame from then on). */
  overdrawPeak: number;
  exposureOffset: number;
  satPulse: number;
  counts: Record<string, number>;
}

export class Effects implements RunExtension {
  readonly particles: Particles;
  readonly glow: GlowSprites | null;
  life: Life | null;
  footsteps: Footsteps;
  private effects: Record<string, FxEffectDef> = { ...EFFECTS };
  private readonly offs: Array<() => void> = [];
  private readonly exposure = new FlashEnvelope({ attack: 0.03, hold: 0.07, release: 0.05 });
  private readonly sat = new FlashEnvelope({ attack: 0.12, hold: 0.25, release: 0.43 });
  private readonly coinRing = new FlashGate(3);
  private readonly origin = { x: 0, y: 0, z: 0 };
  private readonly tint: string;
  private readonly direct: boolean;
  private satOwned = false;
  private speedAcc = 0;
  private turboAcc = 0;
  private time = 0;
  private wet: WetQuery | null = null;
  private readonly counts: Record<string, number> = {};
  private lastStats: ParticleStats | null = null;

  constructor(private readonly ctx: RunContext) {
    const preset = ctx.quality;
    const cap = preset?.particleCap ?? 1500;
    this.particles = new Particles(ctx.scene, { cap, countScale: tierCountScale(preset?.major ?? 'medium') });
    this.direct = (preset?.bloom.kind ?? 'sprites') === 'sprites';
    this.glow = this.direct ? new GlowSprites(ctx.scene) : null;
    this.tint = DUST_TINT[ctx.zoneId] ?? PALETTE.dustJungle;
    let life: Life | null = null;
    try {
      life = new Life(this.particles, { zone: ctx.zoneId, life: null, seed: (ctx.level.number * 7919) >>> 0 });
    } catch (e) {
      console.warn('[fx] ambient life failed to start', e);
    }
    this.life = life;
    const wetProxy: WetQuery = { isWet: (x, z) => this.isWet(x, z) };
    this.footsteps = new Footsteps(this.particles, ctx.zoneId, this.effects, wetProxy, this.tint);
    this.subscribe();
    current = this;
    // Atlas and effect data load behind the loading card (Stage waits for scene loads).
    const host = ctx.host;
    registerSceneLoad(
      ctx.scene,
      Promise.all([loadFxAtlas(host), loadFxEffects(), this.loadWorldLife()]).then(([atlas, effects]) => {
        if (atlas) {
          FxUniforms.uAtlas.value = atlas;
          this.glow?.setAtlas(atlas);
        }
        this.effects = effects;
        this.rebuildFootsteps();
      }),
    );
  }

  /** world.json 'life' of a pack world replaces the defaults (WP07 block). */
  private async loadWorldLife(): Promise<void> {
    if (this.ctx.zoneId !== 'jungle' || typeof fetch !== 'function') return;
    try {
      const res = await fetch('./worlds/jungle/world.json');
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return;
      const pack = (await res.json()) as { life?: unknown };
      if (!pack.life || !this.life) return;
      // Rebuild life with the pack counts (same materials; before warm-up). Dispose first: it releases
      // the old reservation, the new Life reserves its own.
      this.life.dispose();
      this.life = new Life(this.particles, { zone: this.ctx.zoneId, life: pack.life, seed: (this.ctx.level.number * 7919) >>> 0 });
    } catch {
      // keep the defaults
    }
  }

  private rebuildFootsteps(): void {
    this.footsteps = new Footsteps(this.particles, this.ctx.zoneId, this.effects, { isWet: (x, z) => this.isWet(x, z) }, this.tint);
  }

  /** The effect data in use (defaults merged with public/common/fx/*.json). */
  get effectsData(): Record<string, FxEffectDef> {
    return this.effects;
  }

  /** Water (Puddles) tells Effects where the ground is wet. */
  setWetQuery(q: WetQuery | null): void {
    this.wet = q;
  }

  private isWet(x: number, z: number): boolean {
    return this.wet?.isWet(x, z) ?? false;
  }

  private count(name: string): void {
    this.counts[name] = (this.counts[name] ?? 0) + 1;
  }

  private play(id: string, origin: { x: number; y: number; z: number }, only?: string[], opts: { tint?: boolean; mirrorZ?: boolean; countScale?: number } = {}): void {
    const def = this.effects[id];
    if (!def) return;
    this.count(id);
    const speed = this.ctx.frame.speed;
    for (const e of def.emitters) {
      if (only && !only.includes(e.name)) continue;
      const dusty = opts.tint && e.blend === 'alpha' && e.cells[0] <= 7;
      this.particles.emit(e, origin, { runnerSpeed: speed, tint: dusty ? this.tint : undefined, mirrorZ: opts.mirrorZ, countScale: opts.countScale });
    }
  }

  private subscribe(): void {
    const bus = this.ctx.bus;
    this.offs.push(
      bus.on('gateAnswered', (e) => this.onAnswer(e)),
      bus.on('coin', (e) => this.onCoin(e)),
      bus.on('obstacleHit', (e) => this.onHit(e)),
      bus.on('jump', (e) => this.at('jump', e.x, e.z)),
      bus.on('land', (e) => this.at('land', e.x, e.z)),
      bus.on('footstep', (e) => this.footsteps.step(e.x, e.z, e.side, this.ctx.frame.speed)),
      bus.on('questionStart', (e) => this.onQuestion(e)),
      bus.on('finishStart', (e) => this.onFinish(e)),
    );
  }

  private at(id: string, x: number, z: number): void {
    this.origin.x = x;
    this.origin.y = 0;
    this.origin.z = z;
    this.play(id, this.origin, undefined, { tint: true });
  }

  private onQuestion(e: RunEventMap['questionStart']): void {
    FxUniforms.uAnchorGateZ.value = e.rowZ;
    const def = this.effects.gateOn;
    if (!def) return;
    this.count('gateOn');
    const speed = this.ctx.frame.speed;
    for (let lane = 0; lane < LANE_X.length; lane++) {
      for (const side of [-1, 1]) {
        this.origin.x = LANE_X[lane] + side * POST_X;
        this.origin.y = 0;
        this.origin.z = 0; // gate anchor: z is relative to the row
        for (const em of def.emitters) this.particles.emit(em, this.origin, { runnerSpeed: speed, countScale: em.name === 'beams' ? 0.5 : 0.5 });
      }
    }
  }

  private onAnswer(e: RunEventMap['gateAnswered']): void {
    const now = this.time;
    FxUniforms.uAnchorGateZ.value = e.rowZ;
    const gx = LANE_X[e.lane] ?? 0;
    const p = this.ctx.frame.runnerPos;
    if (e.correct) {
      // confetti and stars from the chosen gate (world), the ring sweep from the runner, the pulse at his feet
      this.origin.x = gx;
      this.origin.y = 0;
      this.origin.z = e.rowZ;
      this.play('correct', this.origin, ['confetti', 'stars']);
      this.origin.x = p.x;
      this.origin.z = p.z;
      this.play('correct', this.origin, ['ringSweep']);
      this.origin.x = 0;
      this.origin.z = 0;
      if (!this.ctx.settings.get().reduceMotion) {
        this.play('correct', this.origin, ['pulse']);
        this.exposure.trigger(now, 0.1);
        this.glow?.flash({ x: gx, y: 2.0, z: e.rowZ }, PALETTE.mint, 2.4, 0.45, 0.9);
      }
      // the gates that were not chosen power down
      const off = this.effects.gateOff;
      if (off) {
        this.count('gateOff');
        for (let lane = 0; lane < LANE_X.length; lane++) {
          if (lane === e.lane) continue;
          this.origin.x = LANE_X[lane];
          this.origin.y = 0;
          this.origin.z = 0;
          for (const em of off.emitters) this.particles.emit(em, this.origin, { runnerSpeed: this.ctx.frame.speed });
        }
      }
    } else {
      this.origin.x = gx;
      this.origin.y = 0;
      this.origin.z = 0; // gate anchor
      this.play('wrong', this.origin, ['coralPulse', 'dust'], { tint: true });
      this.origin.x = LANE_X[e.correctLane] ?? 0;
      this.play('wrong', this.origin, ['hint']);
      if (this.ctx.frame.cinematic !== 'fail') this.sat.trigger(now, 0.3);
      if (!this.ctx.settings.get().reduceMotion) this.glow?.flash({ x: gx, y: 1.6, z: e.rowZ }, PALETTE.coral, 2.6, 0.5, 0.9);
    }
  }

  private onCoin(e: RunEventMap['coin']): void {
    const def = this.effects.coin;
    if (!def) return;
    this.count('coin');
    // runner anchor: an offset from the runner (the event is at the runner)
    const p = this.ctx.frame.runnerPos;
    this.origin.x = e.x - p.x;
    this.origin.y = e.y - p.y;
    this.origin.z = e.z - p.z;
    const ringOk = this.coinRing.allow(this.time);
    for (const em of def.emitters) {
      if (em.name === 'ring' && !ringOk) continue;
      this.particles.emit(em, this.origin, { runnerSpeed: this.ctx.frame.speed });
    }
    if (ringOk && !this.ctx.settings.get().reduceMotion) this.glow?.flash({ x: e.x, y: e.y + 0.4, z: e.z }, PALETTE.gold, 1.0, 0.25, 0.9);
  }

  private onHit(e: RunEventMap['obstacleHit']): void {
    this.origin.x = e.x;
    this.origin.y = 0;
    this.origin.z = e.z;
    this.play('bump', this.origin, e.kind === 'crate' ? ['dust', 'splinters'] : ['dust'], { tint: true });
    this.origin.x = 0;
    this.origin.z = 0;
    this.play('bump', this.origin, ['dizzy']);
  }

  private onFinish(e: RunEventMap['finishStart']): void {
    if (!e.success) return;
    const p = this.ctx.frame.runnerPos;
    this.origin.x = p.x;
    this.origin.y = 0;
    this.origin.z = p.z - 3;
    this.play('correct', this.origin, ['confetti', 'stars']);
  }

  private speedLines(frame: RunFrame, dt: number): void {
    const turbo = frame.turbo ?? 0;
    if (frame.reduceMotion || frame.phase !== 'running' || frame.cinematic || (frame.recoveryTime ?? -1) >= 0 || (frame.speed < SPEED_LINES_FROM && turbo <= .01)) {
      this.speedAcc = 0;
      return;
    }
    const def = this.effects.speedLines?.emitters[0];
    if (!def) return;
    const k = Math.min(1, Math.max(turbo, (frame.speed - SPEED_LINES_FROM) / Math.max(0.1, SPEED_LINES_FULL - SPEED_LINES_FROM)));
    this.speedAcc += dt * (8 + 22 * k);
    const r = blankRecord();
    const c = linearColor(def.colors[0]);
    const I = def.intensity ?? 1;
    while (this.speedAcc >= 1) {
      this.speedAcc -= 1;
      // a point on the screen outside the central 60 % box, moving outward
      const pos = speedLinePosition(Math.random(), Math.random(), this.ctx.camera.aspect);
      const len = Math.hypot(pos[0], pos[1]) || 1;
      const sp = def.speedMps[0] + Math.random() * (def.speedMps[1] - def.speedMps[0]);
      r.x = pos[0];
      r.y = pos[1];
      r.z = 0;
      r.vx = (pos[0] / len) * sp;
      r.vy = (pos[1] / len) * sp;
      r.vz = 0;
      r.life = def.lifeS[0] + Math.random() * (def.lifeS[1] - def.lifeS[0]);
      r.size = def.sizeM[0] + Math.random() * (def.sizeM[1] - def.sizeM[0]);
      r.sizeEnd = 1;
      r.rot = 0;
      r.spin = 0;
      r.gravity = 0;
      r.drag = 0;
      r.sway = 0;
      r.flutterHz = 0;
      const a = (def.alpha ?? [0.35, 0])[0] * (0.4 + 0.6 * k);
      r.r0 = r.r1 = c.r * I;
      r.g0 = r.g1 = c.g * I;
      r.b0 = r.b1 = c.b * I;
      r.a0 = a;
      r.a1 = 0;
      r.cell = def.cells[0];
      r.frames = 1;
      r.seed = Math.random();
      r.mode = 3;
      r.fadeIn = (def.fade ?? [0.15, 0.4])[0];
      r.fadeOut = (def.fade ?? [0.15, 0.4])[1];
      r.stretch = def.stretch ?? 12;
      r.anchor = 0;
      r.soft = false;
      if (this.particles.spawn(r, 'add')) this.count('speedLine');
    }
  }

  /** Turbo reuses the event particle draw; short trails stay behind the runner and below plates. */
  private turboTrail(frame: RunFrame, dt: number): void {
    const turbo = frame.turbo ?? 0;
    if (frame.reduceMotion || frame.phase !== 'running' || frame.cinematic || (frame.recoveryTime ?? -1) >= 0 || turbo <= .01) { this.turboAcc = 0; return; }
    this.turboAcc += dt * 12 * turbo;
    while (this.turboAcc >= 1) {
      this.turboAcc--;
      for (const side of [-1, 1]) {
        const r = turboTrailRecord(frame.runnerPos.x, frame.runnerPos.y, frame.runnerPos.z, side, turbo);
        if (this.particles.spawn(r, 'add')) this.count('turboTrail');
      }
    }
  }

  update(frame: RunFrame): void {
    const host = this.ctx.host;
    const ladder = host?.dynres.state;
    if (ladder) {
      this.particles.setLadderScale(ladder.particleScale);
      this.life?.setScale(ladder.lifeScale);
    }
    this.time = frame.time;
    this.particles.update(frame.time, frame.runnerPos, frame.gateRowZ);
    this.life?.update(frame, this.ctx.camera.position.z);
    this.footsteps.update();
    this.speedLines(frame, frame.dt);
    this.turboTrail(frame, frame.dt);
    this.glow?.update(frame.time);
    // Grade pulses (Atmosphere folds uExposureOffset into the exposure every frame).
    SharedUniforms.uExposureOffset.value = frame.reduceMotion ? 0 : this.exposure.value(frame.time);
    if (frame.cinematic === 'fail') {
      this.satOwned = false; // CameraDirector owns it during the fail shot
    } else if (this.sat.active(frame.time)) {
      SharedUniforms.uSatPulse.value = this.sat.value(frame.time);
      this.satOwned = true;
    } else if (this.satOwned) {
      SharedUniforms.uSatPulse.value = 0;
      this.satOwned = false;
    }
    this.lastStats = this.particles.stats();
    if (this.coverageTracking && (this.coverageTick++ & 1) === 0) {
      const c = this.particles.coverage(this.ctx.camera);
      if (c > this.coveragePeak) this.coveragePeak = c;
    }
  }

  private coverageTracking = false;
  private coveragePeak = 0;
  private coverageTick = 0;

  /** Coverage now; turns on peak tracking (dev evidence only: it costs a scan of the live particles). */
  private trackCoverage(): number {
    this.coverageTracking = true;
    const c = this.particles.coverage(this.ctx.camera);
    if (c > this.coveragePeak) this.coveragePeak = c;
    return c;
  }

  debug(): FxDebug {
    return {
      particles: this.lastStats ?? this.particles.stats(),
      footsteps: { live: this.footsteps.live, peak: this.footsteps.peak },
      life: this.life?.count ?? 0,
      glow: this.glow?.liveCount ?? 0,
      overdraw: +this.trackCoverage().toFixed(4),
      overdrawPeak: +this.coveragePeak.toFixed(4),
      exposureOffset: SharedUniforms.uExposureOffset.value,
      satPulse: SharedUniforms.uSatPulse.value,
      counts: { ...this.counts },
    };
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.life?.dispose();
    this.glow?.dispose();
    this.particles.dispose();
    SharedUniforms.uExposureOffset.value = 0;
    if (this.satOwned) SharedUniforms.uSatPulse.value = 0;
    FxUniforms.uGateVol.value.w = 0;
    if (current === this) current = null;
  }
}

/** Deterministic world-space trail. Even its stretched leading tip stays behind the spawn point. */
export function turboTrailRecord(x: number, y: number, z: number, side: number, strength: number) {
  const r = blankRecord(), c = linearColor('#d9c8ff');
  r.x = x + Math.sign(side) * .58; r.y = y + .3; r.z = z + .65;
  r.vz = 5; r.life = .25; r.size = .045; r.sizeEnd = .3; r.stretch = 8; r.mode = 2;
  r.r0 = r.r1 = c.r; r.g0 = r.g1 = c.g; r.b0 = r.b1 = c.b;
  r.a0 = Math.max(0, Math.min(1, strength)) * .3; r.a1 = 0;
  r.cell = 10; r.fadeIn = .04; r.fadeOut = .8; r.anchor = 0;
  return r;
}

/**
 * Maps two uniform randoms to an NDC point outside the central `clear` box (§15: speed lines only at
 * the screen edges). Pure (tests): |x| >= clear or |y| >= clear, both within [-1, 1].
 */
export function speedLinePosition(a: number, b: number, aspect = 1, clear = SPEED_LINES_CLEAR, margin = SPEED_LINE_MARGIN): [number, number] {
  // The streak's centre keeps half its length from the clear box, so its inner end never crosses it.
  // Lengths are in NDC height units: along x they are 1 / aspect longer in NDC.
  const t = a * 4;
  const side = Math.floor(t) % 4;
  const along = (t - Math.floor(t)) * 2 - 1;
  const mx = Math.min(0.38, margin / Math.max(0.2, aspect));
  const edgeX = clear + mx + (1 - clear - mx) * b;
  const edgeY = clear + margin + (1 - clear - margin) * b;
  switch (side) {
    case 0:
      return [-edgeX, along];
    case 1:
      return [edgeX, along];
    case 2:
      return [along, -edgeY];
    default:
      return [along, edgeY];
  }
}

