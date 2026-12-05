// Extension seams of a run (WP06) that wave 3 plugs into:
//   WP08 world runtime   registerWorldProvider((ctx) => new WorldRuntime(ctx))       -> WorldAdapter
//   WP09 gates/coins/obs createEntities(ctx) in src/game/entities/index.ts           -> RunEntities
//   WP10 VFX and water   registerRunExtension((ctx) => new Effects(ctx)) + ctx.bus.on(...)
//   WP11 UI              HudState (RunScene.ts) and ctx.settings
// Register from a module in src/game/extensions/ (loaded by run/registry.ts with import.meta.glob).
import type * as THREE from 'three';
import type { Level } from '../../data/levels';
import type { RunnerCharacter } from '../characters';
import type { GateApproach } from '../config';
import type { CinematicShot, EventBus, PowerUpKind, RunEventMap } from '../events';
import type { RenderHost } from '../gfx/RenderHost';
import type { QualityPreset } from '../gfx/Quality';
import type { SettingsStore } from '../settings';
import type { ZoneId } from '../world/pack/types';
import type { ObstacleKind } from '../entities/Obstacles';

export type RunPhase = 'loading' | 'countdown' | 'running' | 'finishing' | 'done';

/**
 * What the run looks like this rendered frame. Positions are interpolated between the last two
 * fixed simulation steps (render positions, not the simulation's own). One object per run,
 * updated in place every frame: read it inside update(), do not keep references to its vectors.
 */
export interface RunFrame {
  /** Rendered-frame dt in seconds (visual; slowed during the celebration's slow motion). */
  readonly dt: number;
  /** Seconds since the run scene started (visual clock). */
  readonly time: number;
  /** Runner position for rendering (interpolated). */
  readonly runnerPos: THREE.Vector3;
  readonly speed: number;
  readonly lane: number;
  readonly phase: RunPhase;
  /** The gate row's world z (interpolated), or null when no row is shown. */
  readonly gateRowZ: number | null;
  readonly questionActive: boolean;
  readonly questionElapsed: number;
  readonly questionDuration: number;
  readonly gateApproach: GateApproach;
  /** The opening countdown is running (intro camera shots, keep 2 chunks behind). */
  readonly intro: boolean;
  readonly cinematic: CinematicShot | null;
  readonly reduceMotion: boolean;
  readonly paused: boolean;
  /** Simulation-clock train-impact timeline; -1 outside recovery. */
  readonly recoveryTime?: number;
  readonly recoveryFinal?: boolean;
  readonly recoveryBody?: THREE.Vector3;
  readonly recoveryHead?: THREE.Vector3;
  readonly turbo?: number;
}

/** Light at a point from the world's probe strips (§5.4); the legacy world answers a neutral sky. */
export interface ProbeSample {
  sunVis: number;
  skyVis: number;
  local: THREE.Color;
  bounce: THREE.Color;
}

export interface WorldAdapter {
  /** Builds and loads the world (before the level's warm-up); never rejects for missing content. */
  load(): Promise<void>;
  /** Once per rendered frame, after the camera moved. */
  update(frame: RunFrame): void;
  /** Probe light at a world position (writes and returns `out`). */
  sampleProbe(x: number, y: number, z: number, out: ProbeSample): ProbeSample;
  /** Height of an overhead structure (tunnel, bridge, arch) above the track at z, or null. */
  overheadAt(z: number): number | null;
  /** Chunks kept behind the runner: 2 during the intro and after the last answer (reverse shots), else 1. */
  setKeepBehind(n: number): void;
  dispose(): void;
}

/** A per-run system (VFX, water, ambient life...). */
export interface RunExtension {
  update(frame: RunFrame): void;
  dispose(): void;
}

// ---- entities (WP09 replaces the internals, the public APIs stay) ------------------------------------------

export interface GateRowLike {
  readonly group: THREE.Object3D;
  active: boolean;
  answered: boolean;
  z: number;
  show(z: number, options: string[]): void;
  markAnswer(chosenLane: number, correctLane: number): void;
  setZ(z: number): void;
  dismiss(): void;
  hide(): void;
  update(dt: number, time: number): void;
  dispose(): void;
}

export interface CoinsLike {
  readonly mesh: THREE.Object3D;
  add(x: number, z: number, y?: number): void;
  collect(rx: number, ry: number, rz: number): number;
  removeBetween(zFar: number, zNear: number, lane: number | null, laneX: number[]): void;
  update(dt: number, time: number, runnerZ: number): void;
  clear(): void;
  dispose(): void;
}

export interface ObstaclesLike {
  readonly group: THREE.Object3D;
  add(kind: ObstacleKind, lane: number, z: number): boolean;
  checkHit(rx: number, feetY: number, rz: number): ObstacleKind | null;
  occupied(lane: number, zFar: number, zNear: number): boolean;
  ahead(runnerZ: number, range: number): Array<{ lane: number; distance: number; kind: ObstacleKind }>;
  update(dt: number, runnerZ: number): void;
  clear(): void;
  dispose(): void;
  /** §9.1: removes active, not-hit obstacles in [zFar, zNear] with a soft poof; returns how many. */
  dissolveBetween?(zFar: number, zNear: number): number;
}

/** Power-up pickups on the track (FEATURES, entities/PowerUps.ts). */
export interface PowerUpsLike {
  readonly group: THREE.Object3D;
  /** Places a pickup (world x of a lane centre, z); returns false when the pool is full. */
  add(kind: PowerUpKind, lane: number, z: number): boolean;
  /** The pickup the runner touched this step (and removes it), or null. */
  collect(rx: number, ry: number, rz: number): PowerUpKind | null;
  /** Live pickups within `range` m ahead of the runner (bots, play-tests). */
  ahead(runnerZ: number, range: number): Array<{ lane: number; distance: number; kind: PowerUpKind }>;
  /** Simulation step: pickups far behind the runner are recycled. */
  update(dt: number, runnerZ: number): void;
  clear(): void;
  dispose(): void;
}

export interface RunEntities {
  gates: GateRowLike;
  coins: CoinsLike;
  obstacles: ObstaclesLike;
  /** Optional (tests and dev pages run without): power-up pickups. */
  powerUps?: PowerUpsLike;
}

// ---- context ---------------------------------------------------------------------------------------------

export interface RunContext {
  readonly scene: THREE.Scene;
  /** Gate cards (and anything else drawn after the composer, straight to the canvas): RunScene.overlay. */
  readonly overlay: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly level: Level;
  readonly zoneId: ZoneId;
  /** The tier's preset after prepareLevel() (read tier features from here). */
  readonly quality: QualityPreset | null;
  readonly host: RenderHost | null;
  readonly bus: EventBus<RunEventMap>;
  readonly settings: SettingsStore;
  /** The runner (null until the model has loaded). */
  readonly runner: RunnerCharacter | null;
  /** Interpolated state of the current rendered frame. */
  readonly frame: RunFrame;
  /** The world (null until created; the legacy World until WP08 registers a provider). */
  readonly world: WorldAdapter | null;
  readonly entities: RunEntities | null;
  /** True when the run was built with real-time shadows (the tier after prepareLevel). */
  readonly shadows: boolean;
}

export type WorldProvider = (ctx: RunContext) => WorldAdapter | null;
export type RunExtensionFactory = (ctx: RunContext) => RunExtension | null;
