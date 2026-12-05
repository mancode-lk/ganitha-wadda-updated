// The gameplay entities of a run (WP06 seam, WP09 internals): hover gates with SDF cards in
// ctx.overlay, minted PBR coins, per-world obstacle skins and the finish arch. RunSim only uses the
// public APIs (run/types.ts GateRowLike, CoinsLike, ObstaclesLike).
//
// Frame driving: RunSim steps gates.update and obstacles.update (timers that rules depend on) at the
// fixed step; RunScene calls coins.update once per rendered frame, and that call drives the visual
// update of every entity here (CPU curve drop, instance matrices, glows, cards, probes every 4th
// frame), so no RunScene change was needed. Every material is created here, before the warm-up.
//
// RunScene passes its whole RunContext; the narrower type keeps tests and dev pages simple.
import { GateRow } from './Gates';
import { Coins } from './Coins';
import { Obstacles } from './Obstacles';
import { FinishArch } from './FinishArch';
import { PowerUps } from './PowerUps';
import { EntityEnv, type EntityContext } from './env';
import type { RunEntities } from '../run/types';
import { declareCpuBending } from '../world/Curve';
import './materials';

// Every entity here applies bendY() each rendered frame, so the world may turn the curve on (§9.6,
// the WP08 x WP09 switch). One owner key per run, so a replay that creates the next run's entities
// before disposing the old ones never switches the curve off.
let entitySerial = 0;

export interface GameplayEntities extends RunEntities {
  gates: GateRow;
  coins: Coins;
  obstacles: Obstacles;
  /** The finish arch (spawns on the bus 'finishStart' of a win; `z`, `active`). */
  finishArch: FinishArch;
  powerUps: PowerUps;
  env: EntityEnv;
}

/** The gate row, coins, obstacles and finish arch of a run, added to the run's scene and overlay. */
export function createEntities(ctx: EntityContext): GameplayEntities {
  const env = new EntityEnv(ctx);
  const gates = new GateRow(env);
  const coins = new Coins({ env });
  const obstacles = new Obstacles(ctx.shadows, { env });
  const finishArch = new FinishArch(env);
  const powerUps = new PowerUps(env); // FEATURES: shield and maths-book pickups
  gates.group.add(finishArch.mesh);
  const bendOwner = `entities#${++entitySerial}`;
  declareCpuBending(bendOwner, true);
  const disposeGates = gates.dispose.bind(gates);
  gates.dispose = () => {
    declareCpuBending(bendOwner, false);
    finishArch.dispose();
    powerUps.dispose();
    disposeGates();
  };
  coins.onFrame = (dt, time, runnerZ) => {
    env.tick(dt, time, runnerZ);
    gates.render(dt, time);
    obstacles.render(dt);
    finishArch.render(dt);
    powerUps.render(dt, time);
  };
  ctx.scene.add(gates.group, coins.mesh, obstacles.group, powerUps.group);
  return { gates, coins, obstacles, finishArch, powerUps, env };
}

export { GateRow, Coins, Obstacles, FinishArch, EntityEnv };
