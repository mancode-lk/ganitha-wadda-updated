// Procedural motion and facial expressions layered on top of the runner clips.
//
// RunnerCharacter calls beforeMixer() and afterMixer() around every mixer update; RunScene (and,
// optionally, the menus) call the hooks: lane change, jump start and landing, gate reactions,
// the gate row distance, the countdown and the finish. Everything here only adds to the pose the
// clips produce, so a missing bone, clip or morph means less motion, never an error.
//
// What it adds:
// - Lane changes: the body banks and turns into the move (springs), the head leads, a small hop.
// - Jumps: a take-off stretch and a landing squash, and the hips kept at running height (no pop at
//   take-off). For older clips also bent "V" arms instead of the clip's straight ones and a deeper
//   tuck at the apex; an authored Jump (`authored`) keeps its own arms and tuck, and jumpWindow()
//   tells RunScene where its airborne part starts and ends so the take-off matches the physics.
// - Authored clips (Navi's 30 fps Idle, Jump, Celebrate, TryAgain) show as authored: the Ready
//   overlay, the procedural jump arms and the built-in try-again gesture apply only to runners
//   without them (Tharu, Kavi).
// - Running: cadence matched to ground speed, a stronger pelvis bob, arms swinging clear of the
//   body, a side-to-side chest roll in step with the feet.
// - Head: reads the gate row when a question opens, then looks towards the lane it is heading for.
// - Reactions: a look-back grin with a fist pump and a hop on a correct gate, an "oops" stumble
//   on a wrong gate, a "bonk" on an obstacle.
// - Idle: a confident "Ready" pose (fists on hips, chest up, head tilt, breathing, glances) with a
//   wave and two bounces every 6-10 s; a set crouch on "1" of the countdown and a burst at GO.
// - Finish: a skid into the celebration, then a hop-and-pump celebration loop; a scratch, sigh
//   and nod over the try-again pose. A Celebrate clip that hops by itself (Root translation over
//   8 cm, e.g. Navi's 2 s loop since 30 Nov 2026) is played as a loop instead, without the
//   procedural hop, knee-ups and fist pumps on top (clipHops).
// - Hair and backpack follow-through: damped springs driven by the head and chest acceleration,
//   applied as a weighted vertex offset after skinning. The shader patch is installed when the
//   motion layer is built (load time), so the level's warm-up compiles the jiggle programs.
// - Face: an expression mixer (eased targets with attack and release) and natural blinks.
//   Optional morphs (Happy, Surprised, Determined, ...) are used when the model has them; without
//   them the Smile, Blink and Fist morphs stand in.
// - Footsteps (DESIGN §14.5): onFootstep(side) when a foot plants in the Run clip (phases 0.0 and
//   0.5), for dust, sand kicks, splashes and energy prints (WP10, through the run's event bus).
// The camera shots that frame the runner (countdownShot, finishShot, keepOnOrbit) moved to
// src/game/camera/shots.ts (the CameraDirector).
//
// Model space (the glTF scene of every runner): +Y up, the runner faces +Z, his left side is +X.
// The rig's ".L" bones sit at -X. Bones point along their local +Y.
import * as THREE from 'three';
import type { ClipRole } from '../characters';

const DEG = Math.PI / 180;
const clamp = THREE.MathUtils.clamp;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
/** 0 -> 1 over `a` seconds, hold for `h`, 1 -> 0 over `r`. */
const envelope = (t: number, a: number, h: number, r: number): number =>
  t < 0 ? 0 : t < a ? smooth(t / a) : t < a + h ? 1 : 1 - smooth((t - a - h) / r);
/** Frame-rate independent exponential approach. */
const damp = (from: number, to: number, rate: number, dt: number): number => to + (from - to) * Math.exp(-rate * dt);
/** A decaying wobble that starts at 0, peaks at +1 after `rise` seconds and rings out. */
const wobble = (t: number, rise: number, decay: number, period: number): number =>
  t < 0 ? 0 : t < rise ? smooth(t / rise) : Math.exp(-(t - rise) / decay) * Math.cos((2 * Math.PI * (t - rise)) / period);

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/** §14.5: lean into lane changes, at most 0.18 rad (the spec allows 0.27), critically damped. */
export const LEAN_MAX = 0.18;
/** §14.5: landing squash of about 3 %: the impulse that gives the squash spring (30/s, 0.5) a 3 % peak. */
export const LANDING_IMPULSE = 1.65;

/** What the motion layer needs from its RunnerCharacter. */
export interface MotionHost {
  readonly root: THREE.Object3D;
  readonly model: THREE.Object3D;
  readonly morphMeshes: readonly THREE.Mesh[];
  action(role: ClipRole): THREE.AnimationAction | undefined;
  current(): ClipRole | null;
  play(role: ClipRole, fade: number): void;
}

export type Reaction = 'correct' | 'wrong' | 'bump';

// ---- springs -----------------------------------------------------------------------------------

class Spring {
  x = 0;
  v = 0;
  constructor(
    private readonly omega: number,
    private readonly zeta: number,
  ) {}

  step(target: number, dt: number): number {
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.omega * this.omega * (target - this.x) - 2 * this.zeta * this.omega * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** A mass on a damped spring that lags behind the acceleration of its anchor (world space). */
class Jiggle {
  private readonly x = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  readonly out = new THREE.Vector3();

  constructor(
    private readonly omega: number,
    private readonly zeta: number,
    private readonly max: number,
  ) {}

  step(accel: THREE.Vector3, dt: number): THREE.Vector3 {
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    const w2 = this.omega * this.omega;
    for (let i = 0; i < n; i++) {
      this.a.copy(this.x).multiplyScalar(-w2).addScaledVector(this.v, -2 * this.zeta * this.omega).sub(accel);
      this.v.addScaledVector(this.a, h);
      this.x.addScaledVector(this.v, h);
    }
    // Soft limit: never more than `max`, and no hard stop.
    const len = this.x.length();
    this.out.copy(this.x);
    if (len > 1e-6) this.out.multiplyScalar((this.max * Math.tanh(len / this.max)) / len);
    return this.out;
  }
}

// ---- rig ---------------------------------------------------------------------------------------

interface Arm {
  side: number; // sign of the shoulder's x
  upper: THREE.Bone;
  fore: THREE.Bone;
  hand: THREE.Bone;
  upperLen: number;
  foreLen: number;
  foreRest: THREE.Quaternion;
  /** Elbow hinge in the forearm's own frame; a positive angle flexes the elbow. */
  bend: THREE.Vector3;
}

interface Leg {
  side: number;
  thigh: THREE.Bone;
  calf: THREE.Bone;
  foot: THREE.Bone;
}

interface Rig {
  bones: THREE.Bone[];
  root: THREE.Bone;
  hips: THREE.Bone;
  chest: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  arms: Arm[]; // [-x side, +x side]
  legs: Leg[];
}

const BONE_KEYS = ['root', 'hips', 'chest', 'neck', 'head', 'upperarml', 'forearml', 'handl', 'upperarmr', 'forearmr', 'handr', 'thighl', 'calfl', 'footl', 'thighr', 'calfr', 'footr'];

function findRig(model: THREE.Object3D): Rig | null {
  const map = new Map<string, THREE.Bone>();
  model.traverse((o) => {
    if ((o as THREE.Bone).isBone) map.set(o.name.replace(/[^a-z]/gi, '').toLowerCase(), o as THREE.Bone);
  });
  if (BONE_KEYS.some((k) => !map.has(k))) return null;
  const b = (k: string): THREE.Bone => map.get(k)!;
  // Rest orientation in model space (the clone is still in its bind pose here).
  const restModelQ = (bone: THREE.Object3D): THREE.Quaternion => {
    const q = new THREE.Quaternion();
    for (let o: THREE.Object3D | null = bone; o && (o as THREE.Bone).isBone; o = o.parent) q.premultiply(o.quaternion);
    return q;
  };
  const arm = (s: 'l' | 'r'): Arm => {
    const upper = b(`upperarm${s}`);
    const fore = b(`forearm${s}`);
    const hand = b(`hand${s}`);
    // The elbow flexes about model -X at rest (the forearm swings forward); express that in the
    // forearm's own frame, which is how the clips bend it.
    const bend = new THREE.Vector3(-1, 0, 0).applyQuaternion(restModelQ(fore).invert()).normalize();
    return {
      side: Math.sign(upper.position.x) || (s === 'l' ? -1 : 1),
      upper,
      fore,
      hand,
      upperLen: fore.position.length(),
      foreLen: hand.position.length(),
      foreRest: fore.quaternion.clone(),
      bend,
    };
  };
  const leg = (s: 'l' | 'r'): Leg => {
    const thigh = b(`thigh${s}`);
    return { side: Math.sign(thigh.position.x) || (s === 'l' ? -1 : 1), thigh, calf: b(`calf${s}`), foot: b(`foot${s}`) };
  };
  const arms = [arm('l'), arm('r')].sort((p, q) => p.side - q.side);
  const legs = [leg('l'), leg('r')].sort((p, q) => p.side - q.side);
  return {
    bones: BONE_KEYS.map(b),
    root: b('root'),
    hips: b('hips'),
    chest: b('chest'),
    neck: b('neck'),
    head: b('head'),
    arms,
    legs,
  };
}

/** Linear sample of a vector track's y at time t. */
function trackY(track: THREE.KeyframeTrack, t: number): number {
  const times = track.times;
  const v = track.values;
  const n = times.length;
  if (n === 0) return 0;
  if (t <= times[0]) return v[1];
  if (t >= times[n - 1]) return v[(n - 1) * 3 + 1];
  let i = 1;
  while (i < n - 1 && times[i] < t) i++;
  const t0 = times[i - 1];
  const t1 = times[i];
  const k = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  return v[(i - 1) * 3 + 1] + (v[i * 3 + 1] - v[(i - 1) * 3 + 1]) * k;
}

/** The part of a jump clip that is in the air, and the cross-fade into it (seconds). */
export interface JumpWindow {
  takeoff: number;
  touchdown: number;
  fade: number;
}

interface JumpElbow {
  name: string;
  upper: THREE.Vector3; // shoulder-to-elbow direction in the upper arm's local frame
  fore: THREE.Vector3; // elbow-to-wrist direction in the forearm's local frame
}

/**
 * The airborne window of an authored Jump clip: after its crouch the pelvis (Root + Hips y) rises
 * back through its standing height (take-off) and, at the end, drops back through it (touchdown).
 * Navi's 30 fps Jump (1.1 s): crouch 0-0.1 s, take-off about 0.16 s, touchdown about 1.0 s.
 */
export function jumpWindowOf(clip: THREE.AnimationClip, rootName: string, hipsName: string, elbows: readonly JumpElbow[] = []): JumpWindow | null {
  const root = clip.tracks.find((t) => t.name === `${rootName}.position`);
  const hips = clip.tracks.find((t) => t.name === `${hipsName}.position`);
  if (!root && !hips) return null;
  const y = (t: number): number => (root ? trackY(root, t) : 0) + (hips ? trackY(hips, t) : 0);
  const d = clip.duration;
  const step = 1 / 240;
  const stand = y(0);
  let tMin = 0;
  let min = stand;
  for (let t = 0; t <= d * 0.45; t += step) {
    const v = y(t);
    if (v < min) {
      min = v;
      tMin = t;
    }
  }
  if (stand - min < 1e-4) return null; // no crouch: not an authored take-off
  let takeoff = -1;
  for (let t = tMin; t <= d; t += step) {
    if (y(t) >= stand) {
      takeoff = t;
      break;
    }
  }
  if (takeoff < 0) return null;
  let airborne = false;
  let touchdown = d;
  for (let t = takeoff; t <= d; t += step) {
    const height = y(t);
    if (height > stand + 1e-4) airborne = true;
    // The clip may return to standing *again* after its landing crouch.
    // Use the first descent through standing height to sync the feet.
    if (airborne && height <= stand) {
      touchdown = t;
      break;
    }
  }
  if (!airborne || touchdown <= takeoff + 0.2) return null;
  // Skip a brief straight-arm transition at launch. Looking at flexion of the actual joints
  // keeps an already-bent elbow in its take-off pose even when it twists later in the clip.
  return { takeoff: armsSetAfter(clip, elbows, takeoff, touchdown), touchdown, fade: 0.1 };
}

/** Evaluate the baked rotation between keys. Sparsely keyed elbows still move continuously. */
function rotationAt(track: THREE.KeyframeTrack, t: number, q: THREE.Quaternion, next: THREE.Quaternion): THREE.Quaternion {
  const times = track.times;
  let i = 0;
  while (i < times.length - 1 && times[i + 1] <= t) i++;
  q.fromArray(track.values, i * 4);
  if (i + 1 < times.length && t > times[i] && track.getInterpolation() !== THREE.InterpolateDiscrete) {
    const alpha = (t - times[i]) / (times[i + 1] - times[i]);
    q.slerp(next.fromArray(track.values, (i + 1) * 4), alpha);
  }
  return q;
}

function armsSetAfter(clip: THREE.AnimationClip, elbows: readonly JumpElbow[], takeoff: number, touchdown: number): number {
  const arms = elbows.flatMap((elbow) => {
    const track = clip.tracks.find((t) => t.name === `${elbow.name}.quaternion`);
    return track ? [{ ...elbow, track }] : [];
  });
  if (!arms.length) return takeoff;
  const q = new THREE.Quaternion();
  const next = new THREE.Quaternion();
  const direction = new THREE.Vector3();
  const flexed = Math.cos(50 * Math.PI / 180);
  const limit = Math.min(takeoff + .10, touchdown - .2);
  for (let t = takeoff; t <= limit; t += 1 / 240) {
    if (arms.every(({ track, upper, fore }) => direction.copy(fore).applyQuaternion(rotationAt(track, t, q, next)).dot(upper) <= flexed)) return t;
  }
  return takeoff;
}

/** True when a clip lifts the whole body itself (Root translation over 8 cm): an authored hop loop. */
function clipHops(clip: THREE.AnimationClip, rootName: string, metresPerUnit: number): boolean {
  const track = clip.tracks.find((t) => t.name === `${rootName}.position`);
  if (!track) return false;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < track.values.length; i += 3) {
    lo = Math.min(lo, track.values[i]);
    hi = Math.max(hi, track.values[i]);
  }
  return (hi - lo) * metresPerUnit > 0.08;
}

// ---- face --------------------------------------------------------------------------------------

type Channel = 'smile' | 'blink' | 'fist' | 'happy' | 'happyEyes' | 'surprised' | 'determined' | 'sheepish' | 'lookL' | 'lookR';

/** Morph names per expression channel; the first one a mesh has is used. */
const MORPHS: Record<Channel, string[]> = {
  smile: ['Smile'],
  blink: ['Blink'],
  fist: ['Fist'],
  happy: ['Happy', 'Laugh'],
  happyEyes: ['HappyEyes'],
  surprised: ['Surprised', 'Oops'],
  determined: ['Determined'],
  sheepish: ['Sheepish'],
  lookL: ['LookL', 'LookLeft'],
  lookR: ['LookR', 'LookRight'],
};

/** Easing rates (1/s) towards a higher and a lower target. */
const RATES: Record<Channel, [number, number]> = {
  smile: [8, 8],
  blink: [60, 60],
  fist: [12, 8],
  happy: [14, 5],
  happyEyes: [12, 6],
  surprised: [30, 7],
  determined: [7, 3],
  sheepish: [6, 3],
  lookL: [10, 10],
  lookR: [10, 10],
};

const CHANNELS = Object.keys(MORPHS) as Channel[];

class Face {
  private readonly slots = new Map<Channel, Array<[THREE.Mesh, number]>>();
  readonly value = {} as Record<Channel, number>;
  readonly target = {} as Record<Channel, number>;

  constructor(meshes: readonly THREE.Mesh[]) {
    for (const c of CHANNELS) {
      const list: Array<[THREE.Mesh, number]> = [];
      for (const mesh of meshes) {
        const dict = mesh.morphTargetDictionary;
        if (!dict || !mesh.morphTargetInfluences) continue;
        const name = MORPHS[c].find((n) => dict[n] !== undefined);
        if (name !== undefined) list.push([mesh, dict[name]]);
      }
      this.slots.set(c, list);
      this.value[c] = 0;
      this.target[c] = 0;
    }
  }

  has(c: Channel): boolean {
    return this.slots.get(c)!.length > 0;
  }

  ease(dt: number): void {
    for (const c of CHANNELS) {
      const [up, down] = RATES[c];
      const v = this.value[c];
      const t = this.target[c];
      this.value[c] = damp(v, t, t > v ? up : down, dt);
    }
  }

  write(c: Channel, v: number): void {
    for (const [mesh, i] of this.slots.get(c)!) mesh.morphTargetInfluences![i] = clamp01(v);
  }
}

// ---- hair and backpack follow-through ---------------------------------------------------------------

interface JiggleUniforms {
  uJiggle: { value: THREE.Vector3 };
  uJiggleShape: { value: THREE.Vector4 };
}

interface JiggleTarget {
  mesh: THREE.Mesh;
  uniforms: JiggleUniforms;
  spring: 'hair' | 'pack';
  /**
   * Geometry units per model unit for skinned meshes: KHR_mesh_quantization folds the positions'
   * dequantization into the inverse bind matrices, so the offset (added before skinning) is divided
   * by it (character/lod.ts prepareCharacterAsset stores it). 1 for rigid meshes.
   */
  skinScale: number;
}

const JIGGLE_KEY = '|runner-jiggle-1';
const JIGGLE_DECL = /* glsl */ `
uniform vec3 uJiggle;
uniform vec4 uJiggleShape;
float runnerJiggleWeight(vec3 p) {
  // 1 below uJiggleShape.x, 0 above .y (crown pinned); and 1 behind .z, 0 in front of .w.
  return (1.0 - smoothstep(uJiggleShape.x, uJiggleShape.y, p.y)) * (1.0 - smoothstep(uJiggleShape.z, uJiggleShape.w, p.z));
}
`;

/** Adds a weighted, uniform-driven vertex offset after skinning, once per material. */
export function patchJiggle(material: THREE.Material, shape: THREE.Vector4): JiggleUniforms {
  const data = material.userData as { runnerJiggle?: JiggleUniforms };
  if (data.runnerJiggle) { data.runnerJiggle.uJiggleShape.value.copy(shape); return data.runnerJiggle; }
  const uniforms: JiggleUniforms = { uJiggle: { value: new THREE.Vector3() }, uJiggleShape: { value: shape.clone() } };
  data.runnerJiggle = uniforms;
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
    previous.call(this, shader, renderer);
    if (!shader.vertexShader.includes('#include <project_vertex>')) return;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${JIGGLE_DECL}`)
      .replace('#include <project_vertex>', 'transformed += uJiggle * runnerJiggleWeight(position);\n#include <project_vertex>');
  };
  material.customProgramCacheKey = function (this: THREE.Material) {
    // The previous key as if this patch were not installed, so other patches keep their variants.
    const mine = this.onBeforeCompile;
    this.onBeforeCompile = previous;
    const key = previousKey.call(this);
    this.onBeforeCompile = mine;
    return key + JIGGLE_KEY;
  };
  material.needsUpdate = true;
  return uniforms;
}

// ---- the motion layer ------------------------------------------------------------------------------

interface ArmGoal {
  frame: 'chest' | 'hips';
  target: THREE.Vector3;
  pole: THREE.Vector3;
  weight: number;
}

export class RunnerMotion {
  /** Includes the whole-body glass/fall transform, keeping dizzy stars above the actual head. */
  headWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    return (this.rig?.head ?? this.host.model).getWorldPosition(target);
  }
  private readonly rig: Rig | null;
  private readonly face: Face;
  private readonly modelScale: number;
  /** The Celebrate clip is an authored loop with its own hops (see clipHops). */
  private readonly cheerLoops: boolean;
  /**
   * The runner has the authored 30 fps clip set (Navi since the 30 Nov 2026 clip pass: Idle, Jump,
   * Celebrate and TryAgain re-authored; its hopping Celebrate loop marks the set). Those clips show
   * as authored: no "Ready" fists-on-hips idle, no procedural jump arms or tuck, no built-in
   * try-again gesture. Runners without them (Tharu, Kavi) keep every procedural fallback.
   */
  readonly authored: boolean;
  private readonly jumpWin: JumpWindow;
  private readonly saved: Array<{ p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }> = [];
  private hasSaved = false;

  private time = 0;
  // Ground speed and cadence.
  private groundSpeed = 0;
  private goT = -1; // seconds since GO (cadence burst), -1 = none
  // Lateral motion (model frame: + = towards the runner's left).
  private readonly lastPos = new THREE.Vector3();
  private hasLastPos = false;
  private vLat = 0;
  private laneT = -1;
  private laneDur = 0.16;
  private laneDir = 0; // model frame
  // §14.5: the lean into lane changes is critically damped and at most LEAN_MAX.
  private readonly bankRoll = new Spring(22, 1);
  private readonly bankYaw = new Spring(22, 1);
  // Jump.
  private jumpT = -1;
  private jumpDur = 0.8;
  private jumpCount = 0;
  private landT = -1;
  /** Hands brace against the lens during the train's camera-space throw. */
  screenBrace = 0;
  dizzy = 0;
  private readonly squash = new Spring(30, 0.5);
  private runRootMean = Number.NaN;
  // Head look.
  private gateDist: number | null = null;
  private gateDx = 0;
  private questionT = -1;
  private lookYaw = 0;
  private lookPitch = 0;
  private glanceT = -1;
  private glanceSide = 1;
  private nextGlance = 3;
  private pointerYaw = 0;
  private pointerPitch = 0;
  private pointerOn = false;
  // Reactions.
  private reaction: Reaction | null = null;
  private reactionT = 0;
  private reactionSide = 1;
  private faceT = 99; // seconds since the last wrong/bump (for the surprised -> determined face)
  private happyT = 99; // seconds since the last correct gate
  // Countdown and finish.
  private count = -1;
  private countT = 0;
  private finishKind: 'none' | 'win' | 'lose' = 'none';
  private finishT = 0;
  private idleForBrake = false;
  private cheerT = -1;
  // Idle.
  private idleT = 0;
  private nextBreak = 6 + Math.random() * 4;
  private breakT = -1;
  private hopT = -1;
  // Blinks.
  private blinkWait = 1.5 + Math.random() * 2;
  private blinkT = -1;
  private blinkDouble = false;
  // Follow-through.
  private jiggleReady = false;
  private readonly jiggleTargets: JiggleTarget[] = [];
  private readonly hair = new Jiggle(18, 0.42, 0.03);
  private readonly pack = new Jiggle(13, 0.35, 0.022);
  private readonly headPrev = new THREE.Vector3();
  private readonly headVel = new THREE.Vector3();
  private readonly chestPrev = new THREE.Vector3();
  private readonly chestVel = new THREE.Vector3();
  private jiggleFrames = 0;

  // Scratch objects (no allocation per frame).
  private readonly q1 = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly qRoot = new THREE.Quaternion();
  private readonly qRootInv = new THREE.Quaternion();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly v4 = new THREE.Vector3();
  private readonly v5 = new THREE.Vector3();
  private readonly v6 = new THREE.Vector3();
  private readonly m1 = new THREE.Matrix4();
  private readonly m2 = new THREE.Matrix4();
  private readonly n3 = new THREE.Matrix3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly ikUpper = new THREE.Quaternion();
  private readonly ikFore = new THREE.Quaternion();
  private readonly qHinge = new THREE.Quaternion();
  private cheerLanded = -1;
  private readonly goals: ArmGoal[][] = [[], []];
  private readonly goalPool: ArmGoal[] = [];
  private goalCount = 0;

  /** A foot planted in the Run clip: -1 = the left foot (model +X), +1 = the right. */
  onFootstep: ((side: -1 | 1) => void) | null = null;
  private stepPhase = -1;

  constructor(private readonly host: MotionHost) {
    this.rig = findRig(host.model);
    this.face = new Face(host.morphMeshes);
    this.modelScale = host.model.scale.y || 1;
    const cheer = host.action('cheer');
    this.cheerLoops = !!cheer && !!this.rig && clipHops(cheer.getClip(), this.rig.root.name, this.modelScale);
    if (cheer && this.cheerLoops) cheer.setLoop(THREE.LoopRepeat, Infinity);
    this.authored = this.cheerLoops;
    const jump = host.action('jump');
    const whole: JumpWindow = { takeoff: 0, touchdown: jump?.getClip().duration ?? 1, fade: 0.08 };
    this.jumpWin = (this.authored && jump && this.rig ? jumpWindowOf(jump.getClip(), this.rig.root.name, this.rig.hips.name,
      this.rig.arms.map((a) => ({ name: a.fore.name, upper: a.fore.position.clone().normalize(), fore: a.hand.position.clone().normalize() }))) : null) ?? whole;
    if (this.rig) {
      for (let i = 0; i < this.rig.bones.length; i++) this.saved.push({ p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(1, 1, 1) });
      // The jiggle patch changes the materials' program cache keys: install it now (load time), so
      // the level's warm-up compiles those programs instead of the first frames of the run.
      this.setupJiggle();
    }
  }

  /**
   * Where the Jump clip starts and ends so its airborne part spans the physics airtime (RunScene:
   * play('jump', fade, (touchdown - takeoff) / jumpTime, takeoff)). Authored clips skip their crouch,
   * older clips span the whole airtime (takeoff 0, touchdown = duration).
   */
  jumpWindow(): JumpWindow {
    return this.jumpWin;
  }

  /** Clip and overlay state for play-test probes (the T-pose and clip checks). */
  debug(): { role: ClipRole | null; time: number; authored: boolean; weights: Record<string, number> } {
    const role = this.host.current();
    const a = role ? this.host.action(role) : undefined;
    const weights: Record<string, number> = {};
    for (const r of ['idle', 'run', 'jump', 'cheer', 'tryAgain'] as ClipRole[]) weights[r] = Math.round(this.weight(r) * 100) / 100;
    return { role, time: a ? Math.round(a.time * 1000) / 1000 : 0, authored: this.authored, weights };
  }

  /** True when the model has the named optional expression (e.g. 'surprised'). */
  hasExpression(name: Channel): boolean {
    return this.face.has(name);
  }

  // ---- hooks -----------------------------------------------------------------------------------

  /** Ground speed in m/s; sets the run cadence (cycles per second, independent of clip length). */
  setGroundSpeed(speed: number): void {
    this.groundSpeed = speed;
    const run = this.host.action('run');
    if (!run) return;
    const burst = this.goT >= 0 ? 1 + 0.3 * Math.max(0, 1 - this.goT / 0.6) : 1;
    const cps = clamp(0.95 + 0.07 * speed, 1.0, 2.3) * burst;
    run.setEffectiveTimeScale(cps * run.getClip().duration);
  }

  /** dir: -1 = towards world -x (screen left from the chase camera), +1 = world +x. */
  laneChange(dir: number, duration = 0.16): void {
    this.laneT = 0;
    this.laneDur = Math.max(0.05, duration);
    this.laneDir = this.worldXToModelSide(dir);
  }

  jumpStart(duration = 0.8): void {
    this.jumpT = 0;
    this.jumpDur = Math.max(0.2, duration);
    this.jumpCount++;
    this.landT = -1;
    this.squash.v += 3.2; // quick take-off stretch
  }

  /** Touchdown: a 3 % squash and spring back. */
  land(): void {
    if (this.jumpT >= 0) this.landT = 0;
    this.jumpT = -1;
    this.squash.v -= LANDING_IMPULSE;
  }

  /** towardX: world x offset from the runner to the camera (which side to look back over). */
  react(kind: Reaction, towardX = 0): void {
    this.reaction = kind;
    this.reactionT = 0;
    const side = this.worldXToModelSide(towardX);
    this.reactionSide = side !== 0 ? side : -this.reactionSide || 1;
    if (kind === 'correct') this.happyT = 0;
    else this.faceT = 0;
    this.blinkSoon(0.12);
  }

  /** While a question is open: distance to the gate row and the x offset (world) to the gate of the lane the runner is heading for. */
  watchGate(distance: number | null, gateDx = 0): void {
    if (distance !== null && this.gateDist === null) {
      this.questionT = 0;
      this.blinkSoon(0.05);
    }
    if (distance === null) this.questionT = -1;
    this.gateDist = distance;
    this.gateDx = gateDx;
  }

  /** Countdown number (3, 2, 1) or 0 at GO. */
  countdown(n: number): void {
    if (n === this.count) return;
    this.count = n;
    this.countT = 0;
    if (n === 0) {
      this.goT = 0;
      this.count = -1;
      this.blinkSoon(0.02);
    }
  }

  finish(success: boolean): void {
    this.finishKind = success ? 'win' : 'lose';
    this.finishT = 0;
    this.idleForBrake = false;
    this.cheerT = -1;
    this.jumpT = -1;
  }

  /** Menus: wave hello now (also happens by itself every 6-10 s while idle). */
  greet(): void {
    this.breakT = 0;
  }

  /** Menus: a happy hop (for a tap on the runner). */
  hop(): void {
    this.hopT = 0;
    this.happyT = 0;
    this.blinkSoon(0.05);
  }

  /** Menus: follow a pointer (x and y from -1 to 1 across the screen), or null to stop. */
  lookAtPointer(x: number | null, y = 0): void {
    this.pointerOn = x !== null;
    if (x !== null) {
      this.pointerYaw = clamp(x, -1, 1) * 20 * DEG;
      this.pointerPitch = clamp(-y, -1, 1) * 10 * DEG;
    }
  }

  // ---- per frame -------------------------------------------------------------------------------

  /** Undo last frame's offsets: the mixer only rewrites a bone when its clip value changes. */
  beforeMixer(): void {
    if (!this.rig || !this.hasSaved) return;
    const bones = this.rig.bones;
    for (let i = 0; i < bones.length; i++) {
      const s = this.saved[i];
      bones[i].position.copy(s.p);
      bones[i].quaternion.copy(s.q);
      bones[i].scale.copy(s.s);
    }
  }

  afterMixer(dt: number, baseSmile: number, baseFist: number): void {
    const rig = this.rig;
    if (rig) {
      const bones = rig.bones;
      for (let i = 0; i < bones.length; i++) {
        const s = this.saved[i];
        s.p.copy(bones[i].position);
        s.q.copy(bones[i].quaternion);
        s.s.copy(bones[i].scale);
      }
      this.hasSaved = true;
    }
    dt = Math.min(Math.max(dt, 0), 0.1);
    this.time += dt;
    this.root();
    this.advance(dt);
    if (rig) this.pose(rig, dt);
    this.expressions(dt, baseSmile, baseFist);
    if (rig && dt > 0) this.followThrough(dt);
    if (dt > 0) this.footsteps();
  }

  /** §14.5: footstep events at Run-clip phases 0.0 (left foot) and 0.5 (right foot). */
  private footsteps(): void {
    const run = this.host.action('run');
    if (!run || !this.onFootstep) return;
    const w = this.weight('run') * (1 - this.weight('jump'));
    if (w < 0.5 || this.jumpT >= 0 || this.groundSpeed < 1) {
      this.stepPhase = -1;
      return;
    }
    const phase = (run.time / Math.max(1e-3, run.getClip().duration)) % 1;
    const prev = this.stepPhase;
    this.stepPhase = phase;
    if (prev < 0) return;
    if (phase < prev - 0.5) this.onFootstep(-1); // wrapped past 0.0
    else if (prev < 0.5 && phase >= 0.5) this.onFootstep(1);
  }

  // ---- internals ---------------------------------------------------------------------------------

  private weight(role: ClipRole): number {
    const a = this.host.action(role);
    return a && a.enabled && a.isScheduled() ? a.getEffectiveWeight() : 0;
  }

  private root(): void {
    this.host.root.getWorldQuaternion(this.qRoot);
    this.qRootInv.copy(this.qRoot).invert();
  }

  /** Sign of a world-x direction in the model's lateral axis (+1 = the runner's left). */
  private worldXToModelSide(worldX: number): number {
    if (Math.abs(worldX) < 1e-4) return 0;
    this.host.root.getWorldQuaternion(this.q1);
    this.v1.set(worldX, 0, 0).applyQuaternion(this.q1.invert());
    return Math.sign(this.v1.x);
  }

  private blinkSoon(delay: number): void {
    if (this.blinkT < 0) this.blinkWait = Math.min(this.blinkWait, delay);
  }

  /** Timers, the lateral velocity estimate and state changes. */
  private advance(dt: number): void {
    const host = this.host;
    // Lateral velocity of the root, in the model frame.
    host.root.getWorldPosition(this.v1);
    if (this.hasLastPos && dt > 0) {
      this.v2.subVectors(this.v1, this.lastPos);
      if (this.v2.lengthSq() > 25) this.v2.set(0, 0, 0); // teleport (new run, new screen)
      this.v2.divideScalar(dt).applyQuaternion(this.qRootInv);
      this.vLat = damp(this.vLat, this.v2.x, 30, dt);
    }
    this.lastPos.copy(this.v1);
    this.hasLastPos = true;

    if (this.laneT >= 0) {
      this.laneT += dt;
      if (this.laneT > 0.6) this.laneT = -1;
    }
    if (this.jumpT >= 0) {
      this.jumpT += dt;
      if (this.jumpT > this.jumpDur + 0.3) this.jumpT = -1;
    }
    if (this.landT >= 0) {
      this.landT += dt;
      if (this.landT > 0.3) this.landT = -1;
    }
    if (this.goT >= 0) {
      this.goT += dt;
      if (this.goT > 1) this.goT = -1;
    }
    if (this.reaction) {
      this.reactionT += dt;
      if (this.reactionT > 1.0) this.reaction = null;
    }
    this.faceT += dt;
    this.happyT += dt;
    this.countT += dt;
    if (this.questionT >= 0) this.questionT += dt;
    if (this.hopT >= 0) {
      this.hopT += dt;
      if (this.hopT > 0.6) this.hopT = -1;
    }

    const role = host.current();
    // Idle: count time, schedule the wave break and glances.
    if (role === 'idle' && this.finishKind === 'none' && this.count < 0) {
      this.idleT += dt;
      if (this.breakT < 0 && this.idleT > this.nextBreak) {
        this.breakT = 0;
        this.nextBreak = this.idleT + 2.2 + 6 + Math.random() * 4;
      }
    } else if (role !== 'idle') {
      this.idleT = 0;
      this.nextBreak = 6 + Math.random() * 4;
    }
    if (this.breakT >= 0) {
      this.breakT += dt;
      if (this.breakT > 2.2) this.breakT = -1;
    }
    // Glances: between questions while running, and now and then while idle.
    if (this.glanceT >= 0) {
      this.glanceT += dt;
      if (this.glanceT > 0.9) this.glanceT = -1;
    } else {
      this.nextGlance -= dt;
      if (this.nextGlance <= 0) {
        if (this.gateDist === null && this.reaction === null && this.count < 0 && (role === 'run' || role === 'idle')) {
          this.glanceT = 0;
          this.glanceSide = Math.random() < 0.5 ? -1 : 1;
          if (role === 'idle') this.blinkSoon(0.05);
        }
        this.nextGlance = role === 'idle' ? 3.5 + Math.random() * 3 : 2.5 + Math.random() * 2.5;
      }
    }

    // Finish: on a win, brake into idle, then the celebration loop once the cheer clip is up.
    if (this.finishKind !== 'none') {
      this.finishT += dt;
      if (this.finishKind === 'win' && !this.idleForBrake && role === 'run' && this.groundSpeed < 3) {
        this.idleForBrake = true;
        host.play('idle', 0.35);
      }
      if (role === 'cheer') {
        if (this.cheerT < 0) {
          this.cheerT = 0;
          this.blinkSoon(0.02);
        } else this.cheerT += dt;
      }
    }
  }

  private takeGoal(arm: number, frame: 'chest' | 'hips', tx: number, ty: number, tz: number, px: number, py: number, pz: number, weight: number): void {
    if (weight <= 0.001) return;
    let g = this.goalPool[this.goalCount];
    if (!g) {
      g = { frame, target: new THREE.Vector3(), pole: new THREE.Vector3(), weight };
      this.goalPool.push(g);
    }
    this.goalCount++;
    g.frame = frame;
    g.target.set(tx, ty, tz);
    g.pole.set(px, py, pz);
    g.weight = clamp01(weight);
    this.goals[arm].push(g);
  }

  /** All bone and root offsets for this frame. */
  private pose(rig: Rig, dt: number): void {
    const role = this.host.current();
    const wIdle = this.weight('idle');
    const wRunClip = this.weight('run');
    const wJump = this.weight('jump');
    const wCheer = this.weight('cheer');
    const wTry = this.weight('tryAgain');
    const wRun = wRunClip * (1 - wJump);
    const S = 1 / this.modelScale; // metres -> model units
    // The "Ready" idle overlay (not while braking into the celebration), only for runners without
    // an authored Idle: Navi's own idle shows as authored.
    const readyW = this.finishKind === 'none' && !this.authored ? wIdle : 0;
    // The occasional wave (menus) stays on an authored idle too.
    const waveW = this.finishKind === 'none' ? wIdle : 0;
    // Procedural jump arms and tuck, and the built-in try-again gesture: fallbacks for older clips.
    const procJump = !this.authored;
    const procTry = !this.authored;

    // Running root height (for the bob and for keeping jumps at running height).
    if (wRunClip > 0.95 && this.jumpT < 0) {
      const y = rig.root.position.y;
      this.runRootMean = Number.isNaN(this.runRootMean) ? y : damp(this.runRootMean, y, 1.5, dt);
    }
    const runMean = Number.isNaN(this.runRootMean) ? -0.13 : this.runRootMean;

    // ---- whole body (root bone, pivot at the feet) --------------------------------------------
    let hop = 0; // metres
    let rootY = 0; // model units
    let pitch = 0; // + leans forward
    let roll = 0; // - leans towards +x (the runner's left)
    let yaw = 0;

    // Run: stronger pelvis bob.
    rootY += (rig.root.position.y - runMean) * 0.45 * wRun;
    // Jump: keep the hips at running height (the clip stands up straight).
    rootY += wJump * runMean;

    // Lane change: bank and turn into the move, small hop.
    const v = this.vLat;
    const speedLat = Math.abs(v);
    const rollTarget = -Math.sign(v) * Math.min(LEAN_MAX, 1.1 * DEG * speedLat);
    const yawTarget = Math.sign(v) * Math.min(12 * DEG, 0.6 * DEG * speedLat);
    roll += this.bankRoll.step(rollTarget, dt);
    yaw += this.bankYaw.step(yawTarget, dt);
    if (this.laneT >= 0 && this.laneT < this.laneDur) hop += 0.12 * Math.sin(Math.PI * (this.laneT / this.laneDur));

    // Reactions on the whole body.
    const rt = this.reactionT;
    if (this.reaction === 'correct') {
      hop += 0.25 * Math.sin(Math.PI * clamp01(rt / 0.42)) * (rt < 0.42 ? 1 : 0);
    } else if (this.reaction === 'wrong') {
      pitch += 10 * DEG * wobble(rt, 0.08, 0.16, 0.32);
    } else if (this.reaction === 'bump') {
      pitch -= 12 * DEG * wobble(rt, 0.06, 0.15, 0.3);
      roll += 6 * DEG * Math.exp(-rt / 0.2) * Math.sin((2 * Math.PI * rt) / 0.22);
    }
    if (this.hopT >= 0) hop += 0.22 * Math.sin(Math.PI * clamp01(this.hopT / 0.45)) * (this.hopT < 0.45 ? 1 : 0);

    // Finish: skid while braking into the celebration (fading out as the cheer clip fades in).
    if (this.finishKind === 'win') pitch -= 6 * DEG * smooth((7 - this.groundSpeed) / 5) * smooth(this.finishT / 0.3) * (1 - wCheer);

    // Countdown "1": set crouch; GO: release.
    const setW = this.count === 1 ? smooth(this.countT / 0.25) : this.goT >= 0 ? 1 - smooth(this.goT / 0.25) : 0;
    rootY -= 0.104 * setW;

    // Idle wave break: two bounces on the toes.
    const bt = this.breakT;
    if (bt >= 0 && bt < 1.0) hop += 0.07 * Math.abs(Math.sin((2 * Math.PI * bt) / 1.0)) * wIdle;

    // Celebration loop: hop, squash on landing, alternate knee-ups.
    let cheerLoopW = 0;
    let cheerPhase = 0;
    let cheerLeg = 0;
    if (wCheer > 0 && this.cheerT >= 0 && !this.cheerLoops) {
      const ct = this.cheerT - 0.45;
      if (ct > 0) {
        cheerLoopW = smooth(ct / 0.25) * wCheer;
        const period = 0.6;
        const n = Math.floor(ct / period);
        cheerPhase = (ct - n * period) / period;
        cheerLeg = n % 2 === 0 ? 1 : -1;
        if (cheerPhase >= 0.82 && this.cheerLanded !== n) {
          this.cheerLanded = n;
          this.squash.v -= 3.8; // squashed landing
        }
        const air = cheerPhase > 0.12 && cheerPhase < 0.82 ? Math.sin((Math.PI * (cheerPhase - 0.12)) / 0.7) : 0;
        hop += (0.3 * air - 0.05 * (cheerPhase < 0.12 ? Math.sin((Math.PI * cheerPhase) / 0.12) : 0)) * cheerLoopW;
      }
    } else this.cheerLanded = -1;

    const sq = this.squash.step(0, dt);
    const sy = clamp(1 + sq, 0.8, 1.15);
    const sxz = 1 / Math.sqrt(sy);

    rig.root.position.y += rootY + hop * S;
    if (pitch !== 0 || roll !== 0 || yaw !== 0) rig.root.quaternion.premultiply(this.q1.setFromEuler(this.euler.set(pitch, yaw, roll)));
    rig.root.scale.set(rig.root.scale.x * sxz, rig.root.scale.y * sy, rig.root.scale.z * sxz);

    // ---- spine and head -----------------------------------------------------------------------
    let chestPitch = 0;
    let chestRoll = 0;
    let chestYaw = 0;
    let headYaw = 0;
    let headPitch = 0;
    let headRoll = -0.5 * roll; // keep the head steadier than the bank
    headRoll += Math.sin(this.time * 9) * .08 * this.dizzy;
    headYaw += Math.sin(this.time * 13) * .14 * this.dizzy;

    // Run: chest roll over the stance foot (the +x foot is planted at phase 0).
    if (wRun > 0) {
      const run = this.host.action('run')!;
      const phase = run.time / run.getClip().duration;
      chestRoll += -4 * DEG * Math.cos(2 * Math.PI * phase) * wRun;
    }

    // Look: the gate row, glances, the pointer.
    let lookYaw = 0;
    let lookPitch = 0;
    if (this.gateDist !== null && role !== 'idle') {
      this.v1.set(this.gateDx, 0, -Math.max(1, this.gateDist)).applyQuaternion(this.qRootInv);
      lookYaw = clamp(Math.atan2(this.v1.x, this.v1.z) * 0.8, -20 * DEG, 20 * DEG);
      lookPitch = this.gateDist < 25 ? -4 * DEG : 0;
      const qt = this.questionT;
      if (qt >= 0 && qt < 2.0) lookYaw += 14 * DEG * Math.sin((2 * Math.PI * qt) / 1.7) * smooth(qt / 0.3) * (1 - smooth((qt - 1.5) / 0.4));
    }
    if (this.glanceT >= 0) lookYaw += this.glanceSide * (role === 'idle' ? 15 : 8) * DEG * envelope(this.glanceT, 0.15, 0.45, 0.3);
    if (this.pointerOn && role === 'idle') {
      lookYaw += this.pointerYaw;
      lookPitch += this.pointerPitch;
    }
    if (this.laneT >= 0) lookYaw += this.laneDir * 12 * DEG * envelope(this.laneT, 0.04, 0.1, 0.15);
    this.lookYaw = damp(this.lookYaw, lookYaw, 10, dt);
    this.lookPitch = damp(this.lookPitch, lookPitch, 8, dt);
    headYaw += this.lookYaw * 0.7;
    chestYaw += this.lookYaw * 0.3;
    headPitch += this.lookPitch;

    // Reactions on the upper body.
    if (this.reaction === 'correct') {
      const e = envelope(rt, 0.1, 0.3, 0.25);
      headYaw += this.reactionSide * 55 * DEG * e;
      chestYaw += this.reactionSide * 20 * DEG * e;
    } else if (this.reaction === 'wrong') {
      headYaw += 10 * DEG * Math.sin((2 * Math.PI * rt) / 0.3) * envelope(rt, 0.05, 0.45, 0.15);
    } else if (this.reaction === 'bump') {
      headPitch -= 8 * DEG * wobble(rt, 0.06, 0.15, 0.3);
    }

    // Jump: head up, looking down the track.
    const jumpP = this.jumpT >= 0 ? this.jumpT / this.jumpDur : -1;
    if (jumpP >= 0) headPitch -= 6 * DEG * Math.sin(Math.PI * clamp01(jumpP));

    // Countdown set crouch: chest forward, eyes on the track.
    chestPitch += 15 * DEG * setW;
    headPitch -= 12 * DEG * setW;

    // Idle "Ready": chest up, breathing, a slow sway and a head tilt.
    if (readyW > 0) {
      const it = this.time;
      chestPitch += (-3 * DEG + 1.5 * DEG * Math.sin((2 * Math.PI * it) / 1.6)) * readyW;
      chestRoll += 1.5 * DEG * Math.sin((2 * Math.PI * it) / 3.2) * readyW;
      headRoll += (4 * DEG + 2.5 * DEG * Math.sin((2 * Math.PI * it) / 3.2 + 1.2)) * readyW;
    }

    // Try again, as a 3.6 s loop: scratch, a sigh (shoulders drop), then an encouraging nod.
    const tryT = this.finishT < 0.3 || !procTry ? -1 : (this.finishT - 0.3) % 3.6;
    if (wTry > 0 && tryT >= 0) {
      chestPitch += 4 * DEG * Math.sin(Math.PI * clamp01(tryT / 1.6)) * wTry;
      headPitch += 7 * DEG * envelope(tryT - 1.7, 0.15, 0.05, 0.25) * wTry;
    }

    // Celebration: head back, laughing.
    headPitch -= 10 * DEG * cheerLoopW;

    // Apply in parent space; the mixer re-poses these bones every frame.
    if (chestPitch !== 0 || chestRoll !== 0 || chestYaw !== 0) rig.chest.quaternion.premultiply(this.q1.setFromEuler(this.euler.set(chestPitch, chestYaw, chestRoll)));
    if (headPitch !== 0 || headRoll !== 0 || headYaw !== 0) rig.head.quaternion.premultiply(this.q1.setFromEuler(this.euler.set(headPitch, headYaw, headRoll)));

    // ---- legs ---------------------------------------------------------------------------------
    for (const leg of rig.legs) {
      let flex = 0; // thigh forward
      let knee = 0; // calf flex
      let ankle = 0; // + points the toes down
      let abduct = 0;
      // Jump: deeper tuck at the apex, toes pointed (older clips; an authored jump tucks itself).
      if (procJump && jumpP >= 0 && jumpP <= 1) {
        const k = Math.pow(Math.sin(Math.PI * jumpP), 0.8) * wJump;
        flex += 16 * DEG * k;
        knee += 24 * DEG * k;
        ankle += 15 * DEG * k;
      }
      // Countdown set crouch (feet stay planted: knee = 2 x hip, ankle compensates).
      flex += 28 * DEG * setW;
      knee += 52 * DEG * setW;
      ankle -= 24 * DEG * setW;
      // Idle: feet a little apart, soft knees.
      abduct += 4 * DEG * readyW;
      flex += 4 * DEG * readyW;
      knee += 8 * DEG * readyW;
      ankle -= 4 * DEG * readyW;
      // Reflex knee tuck as the train launches the body towards the lens.
      flex += 32 * DEG * this.screenBrace;
      knee += 58 * DEG * this.screenBrace;
      ankle += 12 * DEG * this.screenBrace;
      // Celebration loop: alternate knee-ups while airborne (the clip's own knee-up is relaxed).
      if (cheerLoopW > 0) {
        const up = cheerPhase > 0.1 && cheerPhase < 0.85 ? Math.sin((Math.PI * (cheerPhase - 0.1)) / 0.75) : 0;
        const mine = leg.side === cheerLeg ? 1 : 0;
        flex += (mine * 55 * up + (1 - mine) * 8 * up) * DEG * cheerLoopW;
        knee += (mine * 70 * up + (1 - mine) * 15 * up) * DEG * cheerLoopW;
        ankle += mine * 20 * up * DEG * cheerLoopW;
      }
      if (flex !== 0 || abduct !== 0) {
        this.q1.setFromAxisAngle(X_AXIS, -flex);
        this.q2.setFromAxisAngle(Z_AXIS, leg.side * abduct);
        leg.thigh.quaternion.premultiply(this.q1).premultiply(this.q2);
      }
      if (knee !== 0) leg.calf.quaternion.multiply(this.q1.setFromAxisAngle(X_AXIS, knee));
      if (ankle !== 0) leg.foot.quaternion.multiply(this.q1.setFromAxisAngle(X_AXIS, ankle));
    }

    // ---- arms ---------------------------------------------------------------------------------
    this.goalCount = 0;
    this.goals[0].length = 0;
    this.goals[1].length = 0;
    for (let i = 0; i < 2; i++) {
      const s = rig.arms[i].side;
      // Lowest priority first; later goals override earlier ones by their weight.
      // Idle: fists on hips (Ready pose), one hand waving during the break.
      const waving = bt >= 0 && s > 0 ? envelope(bt - 0.25, 0.25, 1.15, 0.35) : 0;
      this.takeGoal(i, 'hips', s * 0.42, 0.2, 0.04, s, 0.2, -0.35, readyW);
      if (waving > 0) this.takeGoal(i, 'chest', s * (0.7 + 0.09 * Math.sin(2 * Math.PI * 2.4 * bt)), 0.66, 0.24, s, -1, -0.2, waving * waveW);
      // Try again: the free hand on the hip, the other one scratching the back of the head.
      const tryW = procTry ? wTry * smooth((this.finishT - 0.1) / 0.35) : 0;
      if (s < 0) this.takeGoal(i, 'hips', s * 0.42, 0.2, 0.04, s, 0.2, -0.35, tryW);
      else if (tryT >= 0) {
        const scratch = 0.035 * Math.sin(2 * Math.PI * 2.2 * tryT) * envelope(tryT - 0.25, 0.2, 1.0, 0.2);
        this.takeGoal(i, 'chest', s * 0.4, 0.8 + scratch, -0.18 + 0.5 * scratch, s, 0.35, 0.55, tryW);
      }
      // Countdown set: fists up.
      this.takeGoal(i, 'chest', s * 0.24, 0.12, 0.34, s * 0.6, -1, -0.2, setW);
      // Win brake: arms down and forward while skidding, not the idle clip's spread A-pose
      // (which reads as a T-pose from the chase camera). Fades out as the cheer fades in.
      if (this.finishKind === 'win') this.takeGoal(i, 'chest', s * 0.42, 0.04, 0.32, s, -0.5, -0.6, wIdle);
      // Jump: both fists above the shoulders with bent elbows (never straight and level, which
      // reads as a T-pose from behind): one arm leads forward-up, the other balances out-up.
      // (Older clips only: an authored Jump carries its own arms.)
      if (procJump && jumpP >= 0 && jumpP <= 1.05) {
        const lead = (this.jumpCount % 2 === 0 ? 1 : -1) === s;
        const w = smooth(jumpP / 0.18) * Math.max(wJump, 0.5);
        if (lead) this.takeGoal(i, 'chest', s * 0.62, 0.74, 0.38, s, -0.6, -0.3, w);
        else this.takeGoal(i, 'chest', s * 0.8, 0.54, -0.1, s * 0.5, -1, 0, w);
        // Arms come down and forward to meet the run as the feet reach for the ground.
        this.takeGoal(i, 'chest', s * 0.42, 0.04, 0.32, s, -0.5, -0.6, smooth((jumpP - 0.62) / 0.25));
      }
      if (procJump && this.landT >= 0) this.takeGoal(i, 'chest', s * 0.42, 0.04, 0.32, s, -0.5, -0.6, 1 - smooth(this.landT / 0.15));
      // Celebration: both fists pumping, wide of the (big) head.
      if (cheerLoopW > 0) {
        const up = cheerPhase > 0.1 && cheerPhase < 0.8 ? Math.sin((Math.PI * (cheerPhase - 0.1)) / 0.7) : 0;
        this.takeGoal(i, 'chest', s * lerp(0.7, 0.8, up), lerp(0.56, 0.82, up), lerp(0.22, 0.14, up), s, -0.6, -0.2, cheerLoopW);
      }
      // Correct gate: a fist pump on the camera side.
      if (this.reaction === 'correct' && s === this.reactionSide) {
        const w = envelope(rt, 0.1, 0.32, 0.2);
        const pump = rt > 0.1 && rt < 0.42 ? 0.06 * Math.sin((2 * Math.PI * (rt - 0.1)) / 0.16) : 0;
        this.takeGoal(i, 'chest', s * 0.62, 0.78 + pump, 0.1, s, -0.3, -0.6, w);
      }
    }
    for (let i = 0; i < 2; i++) {
      this.takeGoal(i, 'chest', rig.arms[i].side * .65, .55, .65, rig.arms[i].side, -.4, -.2, this.screenBrace);
      this.applyArmGoals(rig, rig.arms[i], this.goals[i]);
    }

    // Additive arm offsets on top.
    for (const arm of rig.arms) {
      let abduct = 12 * DEG * wRun; // fists swing clear of the body, readable from behind
      // Lane change: balance arms, the trailing arm higher.
      if (this.laneT >= 0) {
        const trailing = arm.side === -this.laneDir ? 1 : 0;
        abduct += (10 + 18 * trailing) * DEG * envelope(this.laneT, 0.06, 0.1, 0.25);
      }
      // Wrong gate or bump: arms flare.
      if (this.reaction === 'wrong') abduct += 35 * DEG * envelope(rt, 0.06, 0.2, 0.2);
      else if (this.reaction === 'bump') abduct += 22 * DEG * envelope(rt, 0.05, 0.15, 0.2);
      if (abduct !== 0) arm.upper.quaternion.premultiply(this.q1.setFromAxisAngle(Z_AXIS, arm.side * abduct));
    }
  }

  /** Blends the arm towards each goal in turn (two-bone IK with a real elbow hinge). */
  private applyArmGoals(rig: Rig, arm: Arm, goals: ArmGoal[]): void {
    for (const g of goals) {
      // Goals are given in the chest or hips frame; solve in the chest frame (the upper arm's parent).
      const target = this.v3.copy(g.target);
      const pole = this.v4.copy(g.pole);
      if (g.frame === 'hips') {
        // hips -> chest: inverse of the chest's local transform.
        this.q2.copy(rig.chest.quaternion).invert();
        target.sub(rig.chest.position).applyQuaternion(this.q2);
        pole.applyQuaternion(this.q2);
      }
      this.solveArm(arm, target, pole, this.ikUpper, this.ikFore);
      arm.upper.quaternion.slerp(this.ikUpper, g.weight);
      arm.fore.quaternion.slerp(this.ikFore, g.weight);
    }
  }

  /**
   * Two-bone IK in the chest frame. The elbow is a hinge about `arm.bend` (as the clips use), and
   * the upper arm is twisted so the elbow points towards `pole`. Writes the local rotations.
   */
  private solveArm(arm: Arm, target: THREE.Vector3, pole: THREE.Vector3, outUpper: THREE.Quaternion, outFore: THREE.Quaternion): void {
    const a = arm.upperLen;
    const b = arm.foreLen;
    const shoulder = arm.upper.position;
    const toTarget = this.v5.subVectors(target, shoulder);
    let d = toTarget.length();
    if (d < 1e-5) toTarget.set(0, -1, 0);
    d = clamp(d, Math.abs(a - b) + 1e-3, (a + b) * 0.999);
    const ut = toTarget.normalize();
    // Elbow angle: the cosine between the upper arm (+Y) and the forearm direction.
    const c = (d * d - a * a - b * b) / (2 * a * b);
    const h = this.v1.copy(arm.bend).applyQuaternion(arm.foreRest); // hinge in the upper-arm frame
    const f0 = this.v2.copy(Y_AXIS).applyQuaternion(arm.foreRest); // forearm direction at rest
    const yh = h.y;
    const hf = h.dot(f0);
    const A = f0.y - yh * hf;
    const B = this.v6.crossVectors(h, f0).y;
    const C = yh * hf;
    const R = Math.hypot(A, B) || 1;
    const phi = Math.atan2(B, A);
    const k = Math.acos(clamp((c - C) / R, -1, 1));
    let theta = phi + k;
    const alt = phi - k;
    const norm = (x: number): number => Math.atan2(Math.sin(x), Math.cos(x));
    theta = norm(theta);
    const theta2 = norm(alt);
    // Prefer the flexing solution closest to straight.
    if (theta < -0.15 || (theta2 >= -0.15 && theta2 < theta)) theta = theta2;
    theta = clamp(theta, -0.15, 2.7);
    outFore.copy(arm.foreRest).multiply(this.qHinge.setFromAxisAngle(arm.bend, theta));
    // Wrist in the upper-arm frame: a*Y + b*forearmDir.
    const fd = this.v6.copy(Y_AXIS).applyQuaternion(outFore);
    const wrist = this.v2.copy(Y_AXIS).multiplyScalar(a).addScaledVector(fd, b);
    const wn = wrist.normalize();
    const e = this.v1.copy(Y_AXIS).addScaledVector(wn, -wn.y);
    if (e.lengthSq() < 1e-8) e.set(1, 0, 0);
    e.normalize();
    // Desired frame in the chest: the wrist direction along `ut`, the elbow towards the pole.
    const p = this.v6.copy(pole).addScaledVector(ut, -pole.dot(ut));
    if (p.lengthSq() < 1e-8) p.set(arm.side, 0, 0).addScaledVector(ut, -arm.side * ut.x);
    p.normalize();
    this.m1.makeBasis(wn, e, this.v4.crossVectors(wn, e));
    this.m2.makeBasis(ut, p, this.v3.crossVectors(ut, p));
    this.m2.multiply(this.m1.transpose());
    outUpper.setFromRotationMatrix(this.m2);
  }

  /** Expression targets for this moment, eased, then written to the morphs (with fallbacks). */
  private expressions(dt: number, baseSmile: number, baseFist: number): void {
    const f = this.face;
    const T = f.target;
    const role = this.host.current();
    const cheering = role === 'cheer';
    const trying = role === 'tryAgain';
    T.smile = baseSmile;
    T.happy = role === 'run' ? 0.25 : 0;
    T.happyEyes = 0;
    T.surprised = 0;
    T.determined = 0;
    T.sheepish = 0;
    let fist = baseFist;
    if (this.jumpT >= 0) T.happy = Math.max(T.happy, 0.6);
    if (this.count >= 1) T.determined = 0.7;
    if (this.goT >= 0 && this.goT < 0.6) T.happy = Math.max(T.happy, 0.4);
    if (this.happyT < 0.8) {
      T.happy = 1;
      T.happyEyes = 0.5;
    }
    if (this.hopT >= 0) T.happy = 1;
    if (this.faceT < 0.35) T.surprised = 1;
    else if (this.faceT < 1.8) T.determined = Math.max(T.determined, 0.5);
    if (role === 'idle' && this.finishKind === 'none') {
      // Fists on hips in the "Ready" pose; an authored idle keeps its relaxed hands.
      if (!this.authored) fist = Math.max(fist, this.breakT >= 0 ? 0.3 : 1); // open hand to wave
      if (this.breakT >= 0) T.happy = Math.max(T.happy, 0.6);
    }
    if (this.count >= 1) fist = 1;
    if (cheering) {
      T.smile = 1;
      T.happy = 1;
      T.happyEyes = 0.8;
      fist = 1;
    }
    if (trying) {
      T.sheepish = 0.8;
      T.smile = Math.min(T.smile, 0.6);
    }
    if (this.screenBrace > 0) {
      T.smile *= 1-this.screenBrace;
      T.happy *= 1-this.screenBrace;
      T.determined *= 1-this.screenBrace;
      T.surprised = Math.max(T.surprised,this.screenBrace);
      fist *= 1-this.screenBrace;
    }
    T.fist = fist;
    // Eyes follow the head a little when the model can look sideways.
    const look = this.lookYaw / (20 * DEG);
    T.lookL = clamp(look, 0, 1);
    T.lookR = clamp(-look, 0, 1);
    f.ease(dt);
    const V = f.value;

    // Fallbacks for models without the optional expressions.
    let smile = V.smile;
    if (f.has('happy')) smile *= 1 - 0.6 * V.happy;
    else smile = Math.max(smile, V.happy);
    if (f.has('surprised')) smile *= 1 - V.surprised;
    else smile *= 1 - 0.7 * V.surprised;
    if (f.has('determined')) smile *= 1 - 0.5 * V.determined;
    else smile = THREE.MathUtils.lerp(smile, 0.4, 0.8 * V.determined);
    if (!f.has('sheepish')) smile = Math.min(smile, 1 - 0.5 * V.sheepish);

    // Blinks: close 0.05 s, hold 0.03 s, open 0.09 s; 15% are doubles. None while the eyes are
    // squeezed in joy or wide with surprise.
    const suppress = cheering || V.happyEyes > 0.5 || V.surprised > 0.5;
    let blink = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const bt = this.blinkT;
      blink = bt < 0.05 ? bt / 0.05 : bt < 0.08 ? 1 : bt < 0.17 ? 1 - (bt - 0.08) / 0.09 : 0;
      if (bt >= 0.17) {
        if (this.blinkDouble) {
          this.blinkDouble = false;
          this.blinkT = -0.06; // a short gap, then the second blink
        } else {
          this.blinkT = -1;
          this.blinkWait = 2 + Math.random() * 3;
        }
      }
    } else if (this.blinkT < -0.5) {
      this.blinkWait -= dt;
      if (this.blinkWait <= 0 && !suppress) {
        this.blinkT = 0;
        this.blinkDouble = Math.random() < 0.15;
      }
    } else {
      this.blinkT += dt; // gap before the second blink of a double
      if (this.blinkT >= 0) this.blinkT = 0;
    }
    if (!f.has('happyEyes') && cheering) blink = Math.max(blink, 0.3 * f.value.happy); // a joyful squint

    f.write('smile', smile);
    f.write('blink', blink);
    f.write('fist', V.fist);
    for (const c of ['happy', 'happyEyes', 'surprised', 'determined', 'sheepish', 'lookL', 'lookR'] as const) {
      if (f.has(c)) f.write(c, V[c]);
    }
  }

  /** Hair and backpack lag behind the head and chest (springs on their world acceleration). */
  private followThrough(dt: number): void {
    const rig = this.rig!;
    if (!this.jiggleReady) this.setupJiggle();
    if (!this.jiggleTargets.length) return;
    this.host.root.updateMatrixWorld(true);
    const head = this.v1.setFromMatrixPosition(rig.head.matrixWorld);
    const chest = this.v2.setFromMatrixPosition(rig.chest.matrixWorld);
    if (this.jiggleFrames++ === 0 || head.distanceToSquared(this.headPrev) > 4) {
      this.headPrev.copy(head);
      this.chestPrev.copy(chest);
      this.headVel.set(0, 0, 0);
      this.chestVel.set(0, 0, 0);
      return;
    }
    const accel = (pos: THREE.Vector3, prev: THREE.Vector3, vel: THREE.Vector3, out: THREE.Vector3, vertical: number): THREE.Vector3 => {
      // Smoothed velocity, then the acceleration, clamped (a lane change starts at ~37 m/s).
      // The steady running bob is damped down (`vertical`) so only jumps and landings really
      // throw the hair and the backpack up and down.
      const vx = (pos.x - prev.x) / dt;
      const vy = (pos.y - prev.y) / dt;
      const vz = (pos.z - prev.z) / dt;
      const k = 1 - Math.exp(-dt / 0.035);
      out.set(vel.x + (vx - vel.x) * k, vel.y + (vy - vel.y) * k, vel.z + (vz - vel.z) * k);
      const ax = (out.x - vel.x) / dt;
      const ay = (out.y - vel.y) / dt;
      const az = (out.z - vel.z) / dt;
      vel.copy(out);
      prev.copy(pos);
      out.set(ax, ay * vertical, az);
      const len = out.length();
      if (len > 30) out.multiplyScalar(30 / len);
      return out;
    };
    const hairOut = this.hair.step(accel(head, this.headPrev, this.headVel, this.v3, 0.25), dt);
    const packOut = this.pack.step(accel(chest, this.chestPrev, this.chestVel, this.v4, 0.3), dt);
    for (const target of this.jiggleTargets) {
      const world = target.spring === 'hair' ? hairOut : packOut;
      // World offset -> the mesh's local (bind) space.
      this.n3.setFromMatrix4(target.mesh.matrixWorld).invert();
      target.uniforms.uJiggle.value.copy(world).applyMatrix3(this.n3);
      if (target.skinScale !== 1) target.uniforms.uJiggle.value.divideScalar(target.skinScale);
    }
  }

  private setupJiggle(): void {
    this.jiggleReady = true;
    const meshes: Array<{ mesh: THREE.Mesh; name: string; count: number }> = [];
    this.host.model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      meshes.push({ mesh, name: (mesh.material as THREE.Material).name || '', count: mesh.geometry.attributes.position?.count ?? 0 });
    });
    const box = (mesh: THREE.Mesh): THREE.Box3 => {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!;
    };
    // Hair: the largest "Hair" mesh (Navi's eyebrows also use a hair material). The crown stays
    // pinned and the fringe and nape move.
    const skinScale = (mesh: THREE.Mesh): number => {
      const s = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? Number(mesh.userData.ganithaSkinScale) : 1;
      return Number.isFinite(s) && s > 0 ? s : 1;
    };
    const hair = meshes.filter((m) => /^hair/i.test(m.name)).sort((p, q) => q.count - p.count)[0];
    if (hair) {
      const bb = box(hair.mesh);
      const range = bb.max.y - bb.min.y;
      const shape = new THREE.Vector4(bb.min.y + 0.35 * range, bb.max.y - 0.1 * range, 98, 99);
      this.jiggleTargets.push({ mesh: hair.mesh, uniforms: patchJiggle(hair.mesh.material as THREE.Material, shape), spring: 'hair', skinScale: skinScale(hair.mesh) });
    }
    // Backpack: free at the bottom and the outer face, attached at the top and against the back.
    const pack = meshes.find((m) => /backpack/i.test(m.name));
    if (pack) {
      const bb = box(pack.mesh);
      const shape = new THREE.Vector4(bb.min.y, bb.max.y, bb.max.z - 0.6 * (bb.max.z - bb.min.z), bb.max.z - 0.02);
      this.jiggleTargets.push({ mesh: pack.mesh, uniforms: patchJiggle(pack.mesh.material as THREE.Material, shape), spring: 'pack', skinScale: skinScale(pack.mesh) });
      // Zip pulls and buckles on the backpack's outer face move with it.
      const hardware = meshes.find((m) => /hardware|buckle/i.test(m.name));
      if (hardware) this.jiggleTargets.push({ mesh: hardware.mesh, uniforms: patchJiggle(hardware.mesh.material as THREE.Material, shape), spring: 'pack', skinScale: skinScale(hardware.mesh) });
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
