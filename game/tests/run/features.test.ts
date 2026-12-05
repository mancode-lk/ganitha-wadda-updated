// FEATURES: power-ups (shield, maths book), the wrong-answer recovery moment, the jump window of
// an authored clip, and the bot level still winning with 2 stars with every feature on.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HEARTS, LANE_X, runSpeed, secondsPerQuestion } from '../../src/game/config';
import { Coins } from '../../src/game/entities/Coins';
import { Obstacles } from '../../src/game/entities/Obstacles';
import { PowerUps, POWERUP } from '../../src/game/entities/PowerUps';
import { mulberry32, shuffled } from '../../src/game/rng';
import { POWERUP_AHEAD, POWERUP_PLAN, RECOVERY, RunSim, opOf, type SimHooks } from '../../src/game/run/sim';
import { jumpWindowOf } from '../../src/game/character/motion';
import { FakeGates, LEVELS, botStep, type SimRig } from './helpers';

const H = 1 / 60;

function rig(seed: number, hooks: SimHooks = {}, level = 1) {
  const lv = LEVELS[level - 1];
  const rng = mulberry32(seed);
  const questions = shuffled(lv.questions, rng).slice(0, lv.questionCount);
  const entities = { gates: new FakeGates(), coins: new Coins(), obstacles: new Obstacles(false), powerUps: new PowerUps() };
  const sim = new RunSim(
    { questions, secondsPerQuestion: secondsPerQuestion(lv.number, lv.timeLimit, 'runner'), cruise: runSpeed(lv.speed, 'runner'), levelNumber: lv.number, gateApproach: 'current', rng },
    entities,
    hooks,
  );
  return { sim, entities };
}

/** Steps until `done()` or the step limit. */
function until(sim: RunSim, done: () => boolean, max = 60 * 60, each?: () => void): void {
  for (let i = 0; i < max && !done(); i++) {
    each?.();
    sim.step(H);
  }
}

/** Steers to the right lane (or the wrong one when `miss`) once the row is closer than 48 m. */
function steer(sim: RunSim, miss: boolean): void {
  if (!sim.asking || sim.gateDistance() > 48) return;
  const q = sim.questions[sim.questionIndex];
  const correct = sim.options.indexOf(q.answer);
  const target = miss ? (correct + 1) % 4 : correct;
  if (target < sim.lane) sim.input('left');
  else if (target > sim.lane) sim.input('right');
}

describe('power-ups (FEATURES)', () => {
  it('places the planned pickups 18 m ahead at the start of questions 2, 5 and 8, in a free lane', () => {
    expect(POWERUP_PLAN).toEqual({ 1: 'shield', 4: 'book', 7: 'either' });
    const r = rig(7);
    const { sim, entities } = r;
    sim.start();
    const placed: Array<{ q: number; kind: string; distance: number }> = [];
    let lastQ = -1;
    let i = 0;
    until(
      sim,
      () => sim.phase === 'done',
      60 * 400,
      () => {
        if (i++ % 4 === 0) botStep({ ...r, log: [] } as unknown as SimRig);
        if (sim.questionIndex !== lastQ && sim.asking) {
          lastQ = sim.questionIndex;
          for (const p of entities.powerUps.ahead(sim.z, 40)) if (Math.abs(p.distance - POWERUP_AHEAD) < 0.5) placed.push({ q: lastQ, kind: p.kind, distance: p.distance });
          // Never inside the gate row: the row starts 30 m ahead, the pickup 18 m.
          expect(sim.gateDistance()).toBeGreaterThan(POWERUP_AHEAD + 5);
        }
      },
    );
    expect(placed.map((p) => p.q)).toEqual([1, 4, 7]);
    expect(placed[0].kind).toBe('shield');
    expect(placed[1].kind).toBe('book');
  });

  it('a shield takes a wrong answer\'s heart (the mistake still counts) and pops', () => {
    const log: string[] = [];
    const { sim, entities } = rig(5, { shieldUsed: (c) => log.push(`shield ${c}`), powerUp: (k) => log.push(`pick ${k}`) });
    sim.start();
    until(sim, () => sim.asking);
    // Hand the runner a shield on its lane, just ahead.
    entities.powerUps.add('shield', sim.lane, sim.z - 2);
    until(sim, () => sim.shield, 120);
    expect(sim.shield).toBe(true);
    expect(log).toContain('pick shield');
    const hearts = sim.hearts;
    until(sim, () => sim.answered >= 1, 60 * 20, () => steer(sim, true));
    expect(sim.mistakes).toBe(1);
    expect(sim.hearts).toBe(hearts);
    expect(sim.shield).toBe(false);
    expect(sim.powerUpsTaken.saves).toBe(1);
    expect(log).toContain('shield wrong');
  });

  it('a shield takes a bump instead of half a heart', () => {
    const { sim, entities } = rig(9);
    sim.start();
    until(sim, () => sim.phase === 'running');
    sim.shield = true;
    entities.obstacles.add('crate', sim.lane, sim.z - 1.5);
    const hearts = sim.hearts;
    until(sim, () => !sim.shield, 120);
    expect(sim.shield).toBe(false);
    expect(sim.hearts).toBe(hearts);
    expect(sim.lastHitAt).toBe(-1);
  });

  it('a book collected during a question dims two wrong lanes on the next question only', () => {
    const hints: Array<{ on: boolean; lanes: readonly number[]; correct: number }> = [];
    const { sim, entities } = rig(11, { hint: (on, correct, lanes) => hints.push({ on, lanes: [...lanes], correct }) });
    sim.start();
    until(sim, () => sim.asking);
    entities.powerUps.add('book', sim.lane, sim.z - 2);
    until(sim, () => sim.hintPending, 120);
    expect(sim.hintPending).toBe(true);
    expect(sim.hintLanes).toBeNull();
    expect(hints).toEqual([]);
    until(sim, () => sim.asking && sim.questionIndex === 1, 60 * 25, () => steer(sim, false));
    expect(sim.hintPending).toBe(false);
    const q = sim.questions[sim.questionIndex];
    const correct = sim.options.indexOf(q.answer);
    expect(sim.hintLanes).toHaveLength(2);
    expect(sim.hintLanes).not.toContain(correct);
    expect(hints[0]).toMatchObject({ on: true, correct });
    // The hint ends with the answer.
    until(sim, () => sim.answered >= 2, 60 * 20, () => steer(sim, false));
    expect(sim.hintLanes).toBeNull();
    expect(hints.at(-1)?.on).toBe(false);
  });

  it('a book picked up between questions helps the next one', () => {
    const { sim, entities } = rig(13);
    sim.start();
    until(sim, () => sim.phase === 'running');
    expect(sim.asking).toBe(false);
    entities.powerUps.add('book', sim.lane, sim.z - 1);
    until(sim, () => sim.hintPending || sim.hintLanes !== null, 60);
    until(sim, () => sim.asking, 60 * 5);
    expect(sim.hintLanes).toHaveLength(2);
  });

  it('pickups have a readable hit box and are not taken from high in a jump', () => {
    const p = new PowerUps();
    p.add('shield', 1, -10);
    expect(p.collect(LANE_X[1], 2.5, -10)).toBeNull(); // feet above maxFeetY
    expect(p.collect(LANE_X[2], 0, -10)).toBeNull(); // the next lane
    expect(p.collect(LANE_X[1] + POWERUP.halfWidth - 0.05, 0, -10.5)).toBe('shield');
    expect(p.collect(LANE_X[1], 0, -10)).toBeNull(); // taken once
  });
});

describe('the recovery moment (FEATURES)', () => {
  it('recovers to the correct lane after the screen-impact cinematic', () => {
    const phases: Array<{ p: string; t: number }> = [];
    let answerAt = -1;
    const { sim } = rig(3, {
      recovery: (phase) => phases.push({ p: phase, t: sim.time }),
      answer: () => (answerAt = sim.time),
    });
    sim.start();
    let correctLane = -1;
    until(sim, () => sim.answered >= 1, 60 * 30, () => {
      steer(sim, true);
      if (sim.asking) correctLane = sim.options.indexOf(sim.questions[sim.questionIndex].answer);
    });
    expect(phases[0]?.p).toBe('start');
    until(sim, () => phases.some((p) => p.p === 'end'), 60 * 4);
    const hop = phases.find((p) => p.p === 'hop');
    const end = phases.find((p) => p.p === 'end');
    expect(hop).toBeDefined();
    expect(hop!.t - answerAt).toBeCloseTo(RECOVERY.hopAt, 1);
    expect(end!.t - answerAt).toBeCloseTo(RECOVERY.end, 1);
    expect(sim.lane).toBe(correctLane);
    expect(Math.abs(sim.x - LANE_X[correctLane])).toBeLessThan(0.01);
    expect(sim.y).toBe(0);
    expect(sim.hearts).toBe(HEARTS.start - HEARTS.wrongAnswer);
  });

  it('keeps the bot level a win with one mistake (2 stars), the same with every replay', () => {
    const play = () => {
      const r = rig(7);
      r.sim.start();
      let i = 0;
      until(r.sim, () => r.sim.phase === 'done', 60 * 400, () => {
        if (i++ % 4 === 0) botStep({ ...r, log: [] } as unknown as SimRig);
      });
      return r.sim;
    };
    const a = play();
    const b = play();
    expect(a.result?.success).toBe(true);
    expect(a.result?.stars).toBe(2);
    expect(a.result?.mistakes).toBe(1);
    expect(a.result?.ops.add.asked).toBe(10);
    expect(a.result).toEqual(b.result);
    expect(a.z).toBe(b.z);
  });

  it('counts the operation of each question', () => {
    expect(opOf('3 + 4 = ?')).toBe('add');
    expect(opOf('8 - 6 = ?')).toBe('sub');
    expect(opOf('8 − 6 = ?')).toBe('sub');
    expect(opOf('2 × 5 = ?')).toBe('mul');
    expect(opOf('60 ÷ 10 = ?')).toBe('div');
  });
});

describe('authored jump clip window (Navi motion follow-up)', () => {
  it('waits for both elbows to fold and lands before the standing recovery at the end', () => {
    const times = [0, .1, .25, .55, .85, .95, 1.1];
    const pelvis = new THREE.VectorKeyframeTrack('Root.position', times, [0, -.12, .04, .25, 0, -.1, 0].flatMap((y) => [0, y, 0]));
    const elbow = (name: string, peak: number) => new THREE.QuaternionKeyframeTrack(name + '.quaternion', [0, .2, peak, .8, 1.1],
      [0, 0, 1.2, 2.5, 0].flatMap((angle) => [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)]));
    const clip = new THREE.AnimationClip('Jump', 1.1, [pelvis, elbow('left', .25), elbow('right', .30)]);
    const elbows = ['left', 'right'].map((name) => ({ name, upper: new THREE.Vector3(0, 1, 0), fore: new THREE.Vector3(0, 1, 0) }));
    const window = jumpWindowOf(clip, 'Root', 'Hips', elbows);
    expect(window!.takeoff).toBeCloseTo(.275, 2);
    expect(window!.touchdown).toBeCloseTo(.85, 2);
  });
  it('finds the take-off after the crouch and the touchdown, so the airborne part spans the physics', () => {
    // A 1.1 s clip at 30 fps: stand 0, crouch to -0.15 at 0.1 s, up through 0 at about 0.15 s,
    // airborne, back down through 0 at 1.0 s, landing crouch at 1.1 s (Navi's authored Jump).
    const times: number[] = [];
    const values: number[] = [];
    for (let f = 0; f <= 33; f++) {
      const t = f / 30;
      let y: number;
      if (t <= 0.1) y = -1.5 * t;
      else if (t <= 0.2) y = -0.15 + 3.3 * (t - 0.1);
      else if (t <= 0.9) y = 0.18;
      else y = 0.18 - 1.8 * (t - 0.9);
      times.push(t);
      values.push(0, y, 0);
    }
    const root = new THREE.VectorKeyframeTrack('Root.position', times, values);
    const hips = new THREE.VectorKeyframeTrack('Hips.position', [0, 1.1], [0, 1.37, 0, 0, 1.37, 0]);
    const w = jumpWindowOf(new THREE.AnimationClip('Jump', 1.1, [root, hips]), 'Root', 'Hips');
    expect(w).not.toBeNull();
    expect(w!.takeoff).toBeGreaterThan(0.12);
    expect(w!.takeoff).toBeLessThan(0.18);
    expect(w!.touchdown).toBeGreaterThan(0.95);
    expect(w!.touchdown).toBeLessThan(1.02);
    // A clip with no crouch is not treated as authored.
    const flat = new THREE.VectorKeyframeTrack('Root.position', [0, 1], [0, 0, 0, 0, 0.2, 0]);
    expect(jumpWindowOf(new THREE.AnimationClip('Jump', 1, [flat]), 'Root', 'Hips')).toBeNull();
  });
});
