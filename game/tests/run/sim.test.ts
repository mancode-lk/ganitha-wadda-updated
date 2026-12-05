import { describe, expect, it } from 'vitest';
import { COUNTDOWN, COUNTDOWN_TOTAL, SPAWN_WINDOW, gateApproach } from '../../src/game/config';
import { mulberry32, shuffled, urlSeed } from '../../src/game/rng';
import { makeSim, playLevel } from './helpers';

const H = 1 / 60;

describe('gate approach (§13.1)', () => {
  it('reads ?gate=spec|current in dev and test builds, default current', () => {
    expect(gateApproach('?gate=spec')).toBe('spec');
    expect(gateApproach('?gate=current')).toBe('current');
    expect(gateApproach('?gate=nonsense')).toBe('current');
    expect(gateApproach('')).toBe('current');
  });

  it('plants each row in world space and resolves only when the runner reaches it, in both modes', () => {
    for (const approach of ['current', 'spec'] as const) {
      const rig = makeSim({ seed: 3, approach });
      const { sim } = rig;
      let startStep = -1;
      let answerStep = -1;
      let firstDistance = -1;
      let lastDistance = -1;
      let fixedZ: number | null = null;
      const startingCruise = sim.cruise;
      sim.start();
      for (let i = 0; i < 60 * 30 && answerStep < 0; i++) {
        sim.step(H);
        if (startStep < 0 && sim.asking) {
          startStep = i;
          firstDistance = sim.gateDistance();
          fixedZ = sim.gateZ;
        }
        if (fixedZ !== null) expect(sim.gateZ).toBe(fixedZ);
        if (sim.asking) lastDistance = sim.gateDistance();
        if (startStep >= 0 && sim.answered > 0) answerStep = i;
      }
      expect(firstDistance).toBeCloseTo(sim.secondsPerQuestion * startingCruise, 3);
      expect(lastDistance).toBeLessThan(0.5);
      const steps = answerStep - startStep;
      expect(steps * H).toBeGreaterThanOrEqual(sim.secondsPerQuestion);
      expect(sim.z).toBe(sim.gateZ);
      sim.step(H);
      expect(sim.gateZ).toBe(fixedZ);
    }
  });
});

describe('countdown', () => {
  it('counts exactly 3, 2, 1 (0.85 s each), then GO, on the fixed step', () => {
    const { sim } = makeSim({ seed: 1 });
    sim.start();
    const seen: Array<{ n: number; from: number }> = [];
    let goStep = -1;
    for (let i = 0; i < 400 && goStep < 0; i++) {
      const n = sim.countdownNumber;
      if (n > 0 && seen[seen.length - 1]?.n !== n) seen.push({ n, from: i });
      sim.step(H);
      if (sim.phase === 'running') goStep = i + 1;
    }
    expect(seen.map((s) => s.n)).toEqual([3, 2, 1]);
    const beat = Math.round(COUNTDOWN.beat / H);
    expect(seen[1].from - seen[0].from).toBeGreaterThanOrEqual(beat - 1);
    expect(seen[1].from - seen[0].from).toBeLessThanOrEqual(beat + 1);
    expect(seen[2].from - seen[1].from).toBeGreaterThanOrEqual(beat - 1);
    expect(Math.abs(goStep * H - COUNTDOWN_TOTAL)).toBeLessThanOrEqual(2 * H);
    expect(sim.goLeft).toBeGreaterThan(0);
  });

  it('never counts up: a negative or huge step cannot add a beat ("3, 4, 3, 2, 1")', () => {
    const { sim } = makeSim({ seed: 1 });
    sim.start();
    sim.step(-0.85);
    expect(sim.countdownNumber).toBe(3);
    expect(sim.countdownLeft).toBeLessThanOrEqual(COUNTDOWN_TOTAL);
    for (let i = 0; i < 30; i++) sim.step(H);
    sim.step(-5);
    expect(sim.countdownNumber).toBeLessThanOrEqual(3);
  });

  it('a resume countdown restarts the 3-2-1 without moving the runner', () => {
    const { sim } = makeSim({ seed: 2 });
    sim.start();
    for (let i = 0; i < 400; i++) sim.step(H);
    expect(sim.phase).toBe('running');
    const z = sim.z;
    expect(sim.resumeWithCountdown()).toBe(true);
    expect(sim.countdownNumber).toBe(3);
    for (let i = 0; i < 60; i++) sim.step(H);
    expect(sim.z).toBe(z);
    expect(sim.intro).toBe(false); // intro shots only before the first question
  });
});

describe('fixed-step determinism (§2.4)', () => {
  it('reports one result even when the result screen keeps advancing frames', () => {
    const run = playLevel(7);
    expect(run.sim.phase).toBe('done');
    const result = run.sim.result;
    for (let i = 0; i < 600; i++) run.sim.step(H);
    expect(run.log.filter(event => event.startsWith('done '))).toHaveLength(1);
    expect(run.sim.result).toBe(result);
  });

  it('replays a whole level exactly with the same seed and inputs', () => {
    const a = playLevel(7);
    const b = playLevel(7);
    expect(a.sim.phase).toBe('done');
    expect(a.log).toEqual(b.log);
    expect(a.sim.result).toEqual(b.sim.result);
    expect(a.sim.z).toBe(b.sim.z);
    expect(a.sim.steps).toBe(b.sim.steps);
  });

  it('plays the bot level to a win with one deliberate mistake (2 stars)', () => {
    const a = playLevel(7);
    expect(a.sim.result?.success).toBe(true);
    expect(a.sim.result?.mistakes).toBe(1);
    expect(a.sim.result?.stars).toBe(2);
  });

  it('a different seed gives a different level', () => {
    const a = playLevel(7);
    const b = playLevel(8);
    expect(a.log).not.toEqual(b.log);
  });

  it('mulberry32 is stable, and ?seed= is read in dev builds', () => {
    const r = mulberry32(7);
    const first = [r(), r(), r()];
    const r2 = mulberry32(7);
    expect([r2(), r2(), r2()]).toEqual(first);
    expect(first.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(shuffled([1, 2, 3, 4, 5], mulberry32(1))).toEqual(shuffled([1, 2, 3, 4, 5], mulberry32(1)));
    expect(urlSeed('?seed=42')).toBe(42);
    expect(urlSeed('?tier=high')).toBeNull();
  });
});

describe('spawn rule (rebuild-spec §9.1, DESIGN §13.1)', () => {
  it('places no obstacle within 2 s and no coin within 0.5 s of the resolve', () => {
    for (const seed of [1, 2, 3, 7, 11]) {
      const rig = makeSim({ seed, level: 12 });
      const { sim, entities } = rig;
      const added: Array<{ kind: 'obstacle' | 'coin'; arrival: number; limit: number }> = [];
      const addObstacle = entities.obstacles.add.bind(entities.obstacles);
      entities.obstacles.add = (kind, lane, z) => {
        added.push({ kind: 'obstacle', arrival: sim.arrivalTime(sim.z - z), limit: sim.secondsPerQuestion - SPAWN_WINDOW.obstacle });
        return addObstacle(kind, lane, z);
      };
      const addCoin = entities.coins.add.bind(entities.coins);
      entities.coins.add = (x, z, y) => {
        added.push({ kind: 'coin', arrival: sim.arrivalTime(sim.z - z), limit: sim.secondsPerQuestion - SPAWN_WINDOW.coin });
        addCoin(x, z, y);
      };
      sim.start();
      for (let i = 0; i < 60 * 60 && sim.phase !== 'done'; i++) sim.step(H);
      expect(added.length).toBeGreaterThan(10);
      for (const a of added) expect(a.arrival).toBeLessThanOrEqual(a.limit + 1e-6);
    }
  });

  it('dissolves obstacles a stumble pushes into the window before the resolve', () => {
    const rig = makeSim({ seed: 5 });
    const { sim, entities } = rig;
    sim.start();
    for (let i = 0; i < 60 * 30 && !(sim.asking && sim.questionElapsed > 1 && sim.grace <= 0 && sim.speed > sim.cruise * 0.98); i++) sim.step(H);
    expect(sim.asking).toBe(true);
    entities.obstacles.clear();
    const left = sim.secondsPerQuestion - sim.questionElapsed;
    const other = (sim.lane + 2) % 4;
    // Arrives 2.2 s before the resolve: outside the window until a stumble delays the runner.
    const dB = (left - 2.2) * sim.cruise;
    expect(entities.obstacles.add('cone', other, sim.z - dB)).toBe(true);
    const near = (): boolean => entities.obstacles.ahead(sim.z, 400).some((o) => o.lane === other && o.kind === 'cone');
    expect(near()).toBe(true);
    // A crate right ahead in the runner's lane: a bump on the next steps.
    expect(entities.obstacles.add('crate', sim.lane, sim.z - 0.25)).toBe(true);
    const hearts = sim.hearts;
    for (let i = 0; i < 6; i++) sim.step(H);
    expect(sim.hearts).toBe(hearts - 0.5);
    expect(near()).toBe(false);
  });

  it('keeps obstacles outside the window when there is no stumble', () => {
    const rig = makeSim({ seed: 5 });
    const { sim, entities } = rig;
    sim.start();
    for (let i = 0; i < 60 * 30 && !(sim.asking && sim.questionElapsed > 1 && sim.speed > sim.cruise * 0.98); i++) sim.step(H);
    entities.obstacles.clear();
    const left = sim.secondsPerQuestion - sim.questionElapsed;
    const other = (sim.lane + 2) % 4;
    entities.obstacles.add('cone', other, sim.z - (left - 2.2) * sim.cruise);
    for (let i = 0; i < 6; i++) sim.step(H);
    expect(entities.obstacles.ahead(sim.z, 400).some((o) => o.lane === other)).toBe(true);
  });
});
