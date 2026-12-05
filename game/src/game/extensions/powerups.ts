// FEATURES run extension: what the power-ups look like around the runner (the pickups themselves
// are entities/PowerUps.ts, the rules are RunSim's).
//   Shield   a glowing periwinkle bubble around the runner while it is carried (a billboard ring and
//            a faint fill, two orbiting glints, a slow 0.6 Hz breath, R4); it pops with an
//            expanding ring and a burst of glints when it saves a bump or a wrong answer's heart.
//   Book     the hint dims two of the three wrong gates of the open question (WP09's 'dim' gate
//            state: 45 % saturation, faint beacon; the digits stay white and readable, R2).
//   Pickup   a short burst of glints in the power-up's colour.
// Bus events: 'powerUp', 'shieldUsed', 'hint'. One additive GlowBatch (the glow program the gates
// and coins already compile), CPU positions at the runner (the curve origin: no bend needed there).
import * as THREE from 'three';
import { registerRunExtension } from '../run/registry';
import type { RunContext, RunExtension, RunFrame } from '../run/types';
import { GlowBatch } from '../entities/glow';
import { GLOW_SHAPE } from '../entities/materials';
import { POWERUP_COLORS } from '../entities/PowerUps';
import type { PowerUpKind } from '../events';

/** Looks of the shield bubble (metres, seconds). */
export const SHIELD_BUBBLE = { radius: 1.15, centreY: 1.08, grow: 0.3, pop: 0.45 } as const;

interface Burst {
  t: number;
  x: number;
  y: number;
  z: number;
  color: THREE.Color;
}

const BURST_SECONDS = 0.6;
const BURST_GLINTS = 10;

class PowerUpFx implements RunExtension {
  private readonly glow: GlowBatch;
  private readonly offs: Array<() => void> = [];
  private shield = false;
  /** 0..1 grow-in of the bubble. */
  private grow = 0;
  /** Seconds into the pop, or -1. */
  private popT = -1;
  private readonly popAt = new THREE.Vector3();
  private readonly bursts: Burst[] = [];
  private hintLanes: number[] = [];
  private hintOn = false;
  private readonly shieldColor = new THREE.Color(POWERUP_COLORS.shield);
  private readonly bookColor = new THREE.Color(POWERUP_COLORS.book);
  private readonly white = new THREE.Color(1, 1, 1);
  private readonly camRight = new THREE.Vector3(1, 0, 0);
  private readonly camUp = new THREE.Vector3(0, 1, 0);

  constructor(private readonly ctx: RunContext) {
    this.glow = new GlowBatch(64, { blending: 'additive' }, 14);
    this.glow.mesh.name = 'PowerUpFx';
    this.glow.mesh.visible = false;
    // The bubble encloses the runner: drawn over the body and never cut by the track.
    this.glow.material.depthTest = false;
    ctx.scene.add(this.glow.mesh);
    const bus = ctx.bus;
    this.offs.push(
      bus.on('powerUp', (e) => {
        this.burst(e.kind, e.x, e.y + 1.2, e.z);
        if (e.kind === 'shield') {
          if (!this.shield) this.grow = 0;
          this.shield = true;
        }
      }),
      bus.on('shieldUsed', (e) => {
        this.shield = false;
        this.popT = 0;
        const f = this.ctx.frame;
        this.popAt.set(e.x, f.runnerPos.y + SHIELD_BUBBLE.centreY, e.z);
        this.burst('shield', e.x, this.popAt.y, e.z);
      }),
      bus.on('hint', (e) => {
        this.hintOn = e.on;
        this.hintLanes = e.on ? [...e.dimLanes] : [];
        this.applyHint();
      }),
    );
  }

  private burst(kind: PowerUpKind, x: number, y: number, z: number): void {
    if (this.bursts.length >= 4) this.bursts.shift();
    this.bursts.push({ t: 0, x, y, z, color: kind === 'shield' ? this.shieldColor : this.bookColor });
  }

  /** Dims the hinted gates (WP09's GateRow keeps a public per-lane state array). */
  private applyHint(): void {
    const gates = this.ctx.entities?.gates as unknown as { states?: string[]; active: boolean; answered: boolean } | undefined;
    if (!gates?.states || !gates.active || gates.answered) return;
    for (let i = 0; i < gates.states.length; i++) {
      const want = this.hintOn && this.hintLanes.includes(i) ? 'dim' : 'idle';
      if (gates.states[i] === 'idle' || gates.states[i] === 'dim') gates.states[i] = want;
    }
  }

  update(frame: RunFrame): void {
    const dt = frame.dt;
    const cam = this.ctx.camera;
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    this.camRight.set(e[0], e[1], e[2]).normalize();
    this.camUp.set(e[4], e[5], e[6]).normalize();
    // Keep the hinted gates dim for the whole question (a new row resets its states).
    if (this.hintOn) this.applyHint();

    const g = this.glow;
    const direct = (this.ctx.quality?.pipeline ?? 'direct') === 'direct';
    const k = direct ? 1 : 1.9;
    const reduce = frame.reduceMotion;
    g.begin();
    const p = frame.runnerPos;
    // The bubble: grows in, breathes slowly, two glints orbit it.
    if (this.shield && frame.phase !== 'done') {
      this.grow = Math.min(1, this.grow + dt / SHIELD_BUBBLE.grow);
      const s = 1 - Math.pow(1 - this.grow, 3);
      const breathe = reduce ? 1 : 1 + 0.03 * Math.sin(frame.time * Math.PI * 2 * 0.6);
      const r = SHIELD_BUBBLE.radius * s * breathe;
      const cy = p.y + SHIELD_BUBBLE.centreY;
      // The ring shape peaks at 0.78 of the quad: a quad of r / 0.78 puts the rim at r.
      g.billboard(p.x, cy, p.z, r / 0.78, (r * 1.08) / 0.78, this.camRight, this.camUp, this.shieldColor, 1, GLOW_SHAPE.ring, 0.75 * k);
      g.billboard(p.x, cy, p.z, r, r * 1.08, this.camRight, this.camUp, this.shieldColor, 1, GLOW_SHAPE.disc, 0.12 * k);
      if (!reduce) {
        for (let i = 0; i < 2; i++) {
          const a = frame.time * 1.6 + i * Math.PI;
          const gx = p.x + Math.cos(a) * r * 0.95;
          const gy = cy + Math.sin(a) * r * 1.0;
          g.billboard(gx, gy, p.z + 0.05, 0.16, 0.16, this.camRight, this.camUp, this.white, 1, GLOW_SHAPE.star, 2.2 * k);
        }
      }
    }
    // The pop: an expanding ring that fades.
    if (this.popT >= 0) {
      this.popT += dt;
      const u = Math.min(1, this.popT / SHIELD_BUBBLE.pop);
      if (u >= 1) this.popT = -1;
      else {
        const r = SHIELD_BUBBLE.radius * (1 + 0.8 * u);
        g.billboard(p.x, this.popAt.y, p.z, r / 0.78, r / 0.78, this.camRight, this.camUp, this.shieldColor, 1, GLOW_SHAPE.ring, 1.8 * k * (1 - u));
      }
    }
    // Glint bursts (pickups and the pop), following the runner forward.
    for (let b = this.bursts.length - 1; b >= 0; b--) {
      const burst = this.bursts[b];
      burst.t += dt;
      const u = burst.t / BURST_SECONDS;
      if (u >= 1) {
        this.bursts.splice(b, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - u, 2);
      for (let i = 0; i < BURST_GLINTS; i++) {
        const a = i * 2.399;
        const rad = 0.3 + 1.3 * ease;
        const gx = p.x + Math.cos(a) * rad;
        const gy = burst.y + Math.sin(a) * rad * 0.8 + 0.4 * ease;
        const size = 0.22 * (1 - u) + 0.04;
        g.billboard(gx, gy, p.z, size, size, this.camRight, this.camUp, i % 3 === 0 ? this.white : burst.color, 1, GLOW_SHAPE.star, 2.4 * k * (1 - u));
      }
    }
    g.end();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.glow.dispose();
  }
}

registerRunExtension((ctx) => new PowerUpFx(ctx));
