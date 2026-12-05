// Test doubles for the run simulation: a DOM-free gate row (the real one draws canvas cards) and
// the real Coins and Obstacles (three.js only).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseLevels, type Level } from '../../src/data/levels';
import { Coins } from '../../src/game/entities/Coins';
import { Obstacles } from '../../src/game/entities/Obstacles';
import { runSpeed, secondsPerQuestion, type GateApproach } from '../../src/game/config';
import { mulberry32, shuffled } from '../../src/game/rng';
import { RunSim, type SimHooks } from '../../src/game/run/sim';
import type { GateRowLike, RunEntities } from '../../src/game/run/types';

const raw = JSON.parse(readFileSync(new URL('../../public/data/sample-levels.json', import.meta.url), 'utf8'));
export const LEVELS: Level[] = parseLevels(raw);

/** The gate row's rules without its canvas cards: show, answer, hold, a 0.3 s sink, hide. */
export class FakeGates implements GateRowLike {
  readonly group = new THREE.Group();
  active = false;
  answered = false;
  z = 0;
  shows = 0;
  options: string[] = [];
  private dismissing = -1;
  show(z: number, options: string[]): void {
    this.z = z;
    this.options = options;
    this.active = true;
    this.answered = false;
    this.dismissing = -1;
    this.shows++;
  }
  markAnswer(): void {
    this.answered = true;
  }
  setZ(z: number): void {
    this.z = z;
  }
  dismiss(): void {
    if (this.dismissing < 0) this.dismissing = 0;
  }
  hide(): void {
    this.active = false;
    this.dismissing = -1;
  }
  update(dt: number): void {
    if (this.dismissing >= 0) {
      this.dismissing += dt;
      if (this.dismissing >= 0.3) this.hide();
    }
  }
  dispose(): void {}
}

export function makeEntities(): RunEntities & { gates: FakeGates } {
  return { gates: new FakeGates(), coins: new Coins(), obstacles: new Obstacles(false) };
}

export interface SimRig {
  sim: RunSim;
  entities: ReturnType<typeof makeEntities>;
  log: string[];
}

/** A level-N run with a seeded Rng, like RunScene builds it. */
export function makeSim(opts: { seed: number; level?: number; approach?: GateApproach; hooks?: SimHooks } = { seed: 7 }): SimRig {
  const level = LEVELS[(opts.level ?? 1) - 1];
  const rng = mulberry32(opts.seed);
  const questions = shuffled(level.questions, rng).slice(0, Math.max(1, Math.min(50, level.questionCount)));
  const entities = makeEntities();
  const log: string[] = [];
  const hooks: SimHooks = {
    go: (o) => log.push(`go ${o}`),
    questionStart: (i) => log.push(`q${i}`),
    answer: (a) => log.push(`a ${a.correct ? 'ok' : 'no'} ${a.lane}`),
    hit: (k) => log.push(`hit ${k}`),
    coins: (n) => log.push(`coin ${n}`),
    finishStart: (s) => log.push(`finish ${s}`),
    finished: (r) => log.push(`done ${r.stars} ${r.score} ${r.coins}`),
    ...opts.hooks,
  };
  const sim = new RunSim(
    {
      questions,
      secondsPerQuestion: secondsPerQuestion(level.number, level.timeLimit, 'runner'),
      cruise: runSpeed(level.speed, 'runner'),
      levelNumber: level.number,
      gateApproach: opts.approach ?? 'current',
      rng,
    },
    entities,
    hooks,
  );
  return { sim, entities, log };
}

/**
 * A deterministic bot (the play-test bot's rules): steers to the right lane while the row is
 * closer than 48 m except on question 3 (one deliberate mistake), jumps barriers and cones, dodges
 * crates when there is time.
 */
export function botStep(rig: SimRig): void {
  const { sim, entities } = rig;
  if (sim.phase !== 'running') return;
  let target = sim.lane;
  const d = sim.asking ? sim.gateDistance() : null;
  if (d !== null && d < 48) {
    const q = sim.questions[sim.questionIndex];
    const correct = sim.options.indexOf(q.answer);
    target = sim.answered === 2 ? (correct + 1) % 4 : correct;
  }
  const ahead = entities.obstacles.ahead(sim.z, 14);
  const crateAt = (lane: number) => ahead.find((o) => o.lane === lane && o.kind === 'crate' && o.distance < 11);
  const crate = crateAt(target);
  const left = sim.timeLeft ?? Infinity;
  if (crate && crate.distance / Math.max(sim.speed, 1) < left - 0.3) {
    target = [target - 1, target + 1].find((l) => l >= 0 && l < 4 && !crateAt(l)) ?? target;
  }
  if (target < sim.lane) sim.input('left');
  else if (target > sim.lane) sim.input('right');
  else {
    const hurdle = ahead.find((o) => o.lane === sim.lane && o.kind !== 'crate' && o.distance > 1.2 && o.distance < 5.2);
    if (hurdle && sim.y === 0) sim.input('jump');
  }
}

/** Runs a whole level with the bot (input every `every` steps), returns the rig. */
export function playLevel(seed: number, opts: { level?: number; approach?: GateApproach; every?: number; maxSteps?: number } = {}): SimRig {
  const rig = makeSim({ seed, level: opts.level, approach: opts.approach });
  rig.sim.start();
  const every = opts.every ?? 4;
  const max = opts.maxSteps ?? 60 * 300;
  for (let i = 0; i < max && rig.sim.phase !== 'done'; i++) {
    if (i % every === 0) botStep(rig);
    rig.sim.step(1 / 60);
  }
  return rig;
}
