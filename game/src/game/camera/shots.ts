// Camera shots that frame the runner (DESIGN §16.2-16.3). Pure functions of time and the runner's
// position: `pos` and `look` hold the chase camera on input and receive the shot; lens and lighting
// go to a caller-owned ShotLens (no allocation per frame).
//
// World space: the runner at (x, 0, z) runs towards -z; the chase camera sits behind him (+z). An
// orbit angle of 0 is straight in front of him and pi is behind; `side` picks the half the camera
// swings through (over the track, never through the fence).
//
// countdownShot, finishShot and keepOnOrbit come from character/motion.ts (the motion pass, 29 Nov)
// unchanged: the Reduce-motion intro, Low's celebration swing and the try-again swing still use them.
import * as THREE from 'three';

const DEG = Math.PI / 180;
const RUNNER_HEIGHT = 2.05;
const clamp = THREE.MathUtils.clamp;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (x: number): number => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
export const smoother = (x: number): number => {
  const t = clamp01(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function orbitAngle(x: number, z: number, p: THREE.Vector3, side: number): number {
  const a = Math.atan2((p.x - x) * side, -(p.z - z));
  return a < 0 ? a + 2 * Math.PI : a;
}

/**
 * The opening 3-2-1 (t: 0 at "3", 1 at GO): a front three-quarter view of the runner in his Ready
 * pose, framed low so the centred numeral and "Ready?" sit above his head instead of on his face.
 * From 60 % it orbits round to the chase camera, still looking at him until 80 %, so the set
 * crouch on "1" is seen from the side and GO starts exactly at the play camera.
 * Returns the orbit radius (horizontal distance from the runner).
 */
export function countdownShot(t: number, x: number, z: number, fov: number, pos: THREE.Vector3, look: THREE.Vector3): number {
  const side = x > 0 ? -1 : 1;
  const tanHalf = Math.tan((fov * DEG) / 2);
  // On a portrait phone he spans about 59-91 % of the screen height: head below the numeral and
  // "Ready?" (centred), feet above the swipe hint at the bottom.
  const d = clamp(RUNNER_HEIGHT / (0.56 * tanHalf), 3.2, 6.5);
  const lookY = RUNNER_HEIGHT + 0.19 * d * tanHalf;
  const hold = smooth(t / 0.6);
  const k = smooth((t - 0.6) / 0.4);
  const angle = lerp(lerp(30, 40, hold) * DEG, orbitAngle(x, z, pos, side), k);
  const radius = lerp(d * lerp(1.04, 1, hold), Math.hypot(pos.x - x, pos.z - z), k);
  const height = lerp(1.6, pos.y, k);
  const w = smooth((t - 0.8) / 0.2);
  look.set(lerp(x, look.x, w), lerp(lerp(lookY, 1.3, k), look.y, w), lerp(z, look.z, w));
  pos.set(x + Math.sin(angle) * side * radius, height, z - Math.cos(angle) * radius);
  return radius;
}

/**
 * The finish (k: 0 -> 1 over the swing): the camera circles the runner at a near-constant radius
 * instead of cutting across him, round to the front for a win (amount 1) or to a three-quarter
 * front view for a try again (amount about 0.8). It ends low and looking down, so the runner
 * sits in the top half of the screen above the results card. Returns the orbit radius.
 */
export function finishShot(k: number, amount: number, x: number, z: number, pos: THREE.Vector3, look: THREE.Vector3): number {
  const side = x > 0 ? -1 : 1;
  const e = smooth(k);
  const angle = lerp(orbitAngle(x, z, pos, side), Math.atan2(0.6, 5.4), e * amount);
  const radius = lerp(Math.hypot(pos.x - x, pos.z - z), 5.45, e);
  const height = lerp(pos.y, 1.7, e);
  const w = smooth(k / 0.35); // look at the runner, not down the track
  look.set(lerp(look.x, x, w), lerp(look.y, lerp(1.0, -0.35, e), w), lerp(look.z, z, w));
  pos.set(x + Math.sin(angle) * side * radius, height, z - Math.cos(angle) * radius);
  return radius;
}

/** Puts a smoothed camera back on its orbit circle (smoothing alone cuts across the runner). */
export function keepOnOrbit(pos: THREE.Vector3, x: number, z: number, radius: number): void {
  const dx = pos.x - x;
  const dz = pos.z - z;
  const d = Math.hypot(dx, dz);
  if (d < 0.5 || radius <= 0) return;
  pos.x = x + (dx / d) * radius;
  pos.z = z + (dz / d) * radius;
}

/** A pose on a cylinder around the runner: angle 0 in front (-z), pi behind; side +1 swings via +x. */
export function orbitPose(x: number, z: number, angle: number, radius: number, height: number, side: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(x + Math.sin(angle) * side * radius, height, z - Math.cos(angle) * radius);
}

/** Look height that puts the runner's head `below` (0..1 of the half-screen) under the screen centre. */
export function lookAbove(distance: number, camHeight: number, fov: number, below: number): number {
  const tanHalf = Math.tan((fov * DEG) / 2);
  const headAngle = Math.atan2(RUNNER_HEIGHT - camHeight, Math.max(0.5, distance));
  const pitch = headAngle + Math.atan(below * tanHalf);
  return camHeight + Math.tan(pitch) * Math.max(0.5, distance);
}

/** Lens and character light of a shot, written by the shot functions. */
export interface ShotLens {
  /** Vertical field of view (deg). */
  fov: number;
  /** Depth of field on the Composer tiers: focus distance (m) and f-stop; dof false = off. */
  dof: boolean;
  focus: number;
  fstop: number;
  /** Which shot this frame belongs to (cuts happen where it changes). */
  shot: 'A' | 'B' | 'C' | 'crane' | 'countdown' | 'celebrate' | 'fail' | 'swing';
  /** Character lighting: camera-side cinematic fill 0..1 and backlit rim boost 0..1. */
  fill: number;
  rim: number;
}

export function createLens(): ShotLens {
  return { fov: 58, dof: false, focus: 6, fstop: 2.8, shot: 'countdown', fill: 0, rim: 0 };
}

function setLens(out: ShotLens, shot: ShotLens['shot'], fov: number, dof: boolean, focus: number, fstop: number, fill: number, rim: number): ShotLens {
  out.shot = shot;
  out.fov = fov;
  out.dof = dof;
  out.focus = focus;
  out.fstop = fstop;
  out.fill = fill;
  out.rim = rim;
  return out;
}

const distTo = (p: THREE.Vector3, x: number, y: number, z: number): number => Math.hypot(p.x - x, p.y - y, p.z - z);

/**
 * High and Ultra intro (§16.2), t in seconds of the 2.55 s countdown.
 *   A  drone reveal   0-0.9 s    from (x+6, 14, z-26) looking back at the runner, a slow push, f/4
 *   B  low hero dolly 0.9-1.8 s  (x+1.6, 0.9, z-3.5) -> (x-1.2, 0.9, z-3.0), f/2 on the runner
 *   C  crane          1.8-2.55 s smootherstep orbit into the gameplay pose, DOF off by 2.4 s
 * `pos`/`look` hold the gameplay pose on input and receive the shot.
 */
export function introThreeShots(tSec: number, x: number, z: number, gameplayFov: number, pos: THREE.Vector3, look: THREE.Vector3, tmp: THREE.Vector3, out: ShotLens): ShotLens {
  const gx = pos.x;
  const gy = pos.y;
  const gz = pos.z;
  const lx = look.x;
  const ly = look.y;
  const lz = look.z;
  if (tSec < 0.9) {
    const k = smooth(tSec / 0.9);
    pos.set(x + lerp(6, 5.2, k), lerp(14, 12.4, k), z - lerp(26, 22.5, k));
    // The runner in the lower third under the numeral: aim a little behind him and above the track.
    look.set(x + 0.6, lerp(3.4, 3.0, k), z + 4);
    return setLens(out, 'A', gameplayFov, true, distTo(pos, x, 1.1, z), 4, 0.6, 0.4);
  }
  const fovB = Math.min(gameplayFov, 60);
  const bEnd = tmp.set(x - 1.2, 0.9, z - 3.0);
  const rB = Math.hypot(bEnd.x - x, bEnd.z - z);
  if (tSec < 1.8) {
    const k = smooth((tSec - 0.9) / 0.9);
    pos.set(x + lerp(1.6, -1.2, k), 0.9, z - lerp(3.5, 3.0, k));
    const d = Math.hypot(pos.x - x, pos.z - z);
    look.set(x, lookAbove(d, 0.9, fovB, 0.25), z);
    return setLens(out, 'B', fovB, true, distTo(pos, x, 1.2, z), 2, 1, 1);
  }
  // C: from B's last pose round the runner's -x side up into the gameplay pose.
  const k = smoother((tSec - 1.8) / 0.75);
  const side = -1;
  const a0 = orbitAngle(x, z, bEnd, side);
  let a1 = orbitAngle(x, z, tmp.set(gx, gy, gz), side);
  if (a1 < a0) a1 += 2 * Math.PI;
  const r1 = Math.hypot(gx - x, gz - z);
  const r = lerp(rB, r1, k);
  const h = lerp(0.9, gy, k);
  orbitPose(x, z, lerp(a0, a1, k), r, h, side, pos);
  // The last 15 % lands exactly on the gameplay pose (the orbit's x differs from the chase cx).
  const land = smooth((k - 0.85) / 0.15);
  pos.set(lerp(pos.x, gx, land), lerp(pos.y, gy, land), lerp(pos.z, gz, land));
  // Eyes on the runner (head under the numeral) for most of the move, then the gameplay look.
  const fov = lerp(fovB, gameplayFov, k);
  const w = smooth((k - 0.7) / 0.3);
  look.set(lerp(x, lx, w), lerp(lookAbove(r, h, fov, 0.25 + 0.1 * k), ly, w), lerp(z, lz, w));
  return setLens(out, 'C', fov, tSec < 2.4, Math.max(1, distTo(pos, x, 1.1, z)), lerp(2, 5.6, k), 1 - k, 1 - k);
}

/**
 * Low and Medium intro (§16.2): one crane from (x+2.5, 7.5, z-10) looking back at the runner that
 * sweeps round the runner's +x side and down into the gameplay pose by GO. t in 0..1.
 */
export function introCrane(t: number, x: number, z: number, gameplayFov: number, pos: THREE.Vector3, look: THREE.Vector3, tmp: THREE.Vector3, out: ShotLens): ShotLens {
  const gx = pos.x;
  const gy = pos.y;
  const gz = pos.z;
  const lx = look.x;
  const ly = look.y;
  const lz = look.z;
  const side = 1;
  const a0 = orbitAngle(x, z, tmp.set(x + 2.5, 7.5, z - 10), side);
  const r0 = Math.hypot(2.5, 10);
  let a1 = orbitAngle(x, z, tmp.set(gx, gy, gz), side);
  if (a1 < a0) a1 += 2 * Math.PI;
  const r1 = Math.hypot(gx - x, gz - z);
  // A short hold on the opening view, then the sweep (smootherstep), landing on the chase pose.
  const k = smoother((t - 0.12) / 0.88);
  const r = lerp(r0, r1, k);
  const h = lerp(7.5, gy, k);
  orbitPose(x, z, lerp(a0, a1, k), r, h, side, pos);
  const land = smooth((k - 0.85) / 0.15);
  pos.set(lerp(pos.x, gx, land), lerp(pos.y, gy, land), lerp(pos.z, gz, land));
  // Eyes on the runner (head under the numeral) while the crane swings round, then the gameplay look.
  const w = smooth((k - 0.7) / 0.3);
  look.set(lerp(x, lx, w), lerp(lookAbove(r, h, gameplayFov, 0.35), ly, w), lerp(z, lz, w));
  return setLens(out, 'crane', gameplayFov, false, 6, 4, 1 - k, 0.5 * (1 - k));
}

/**
 * Win on Medium and above (§16.3): the swing to the front becomes a 160-degree hero orbit over 1.6 s
 * (radius easing to 4.2 m, height 1.6 -> 1.9 m), then it settles on today's results framing (runner
 * in the top half, above the results card). tc: seconds since the cheer. `pos`/`look` hold the chase
 * pose on input. Returns the orbit radius.
 */
export function celebrateShot(tc: number, x: number, z: number, pos: THREE.Vector3, look: THREE.Vector3, out: ShotLens): number {
  const side = x > 0 ? -1 : 1;
  const a0 = orbitAngle(x, z, pos, side);
  const r0 = Math.hypot(pos.x - x, pos.z - z);
  const h0 = pos.y;
  const lx = look.x;
  const ly = look.y;
  const lz = look.z;
  const o = clamp01(tc / 1.6);
  const k = smoother(o);
  const aEnd = Math.atan2(0.6, 5.4);
  // 160 degrees of orbit from behind the runner towards his front.
  const a = lerp(a0, Math.max(aEnd, a0 - 160 * DEG), k);
  const settle = smooth((tc - 1.6) / 0.7);
  const radius = lerp(lerp(r0, 4.2, smooth(o / 0.45)), 5.45, smooth((o - 0.55) / 0.45));
  const height = lerp(lerp(h0, 1.6, smooth(o / 0.35)), 1.9, smooth((o - 0.35) / 0.65));
  orbitPose(x, z, lerp(a, aEnd, settle), radius, lerp(height, 1.7, settle), side, pos);
  const w = smooth(o / 0.3);
  look.set(lerp(lx, x, w), lerp(lerp(ly, 1.15, w), -0.35, smooth((o - 0.7) / 0.3) * 0.6 + settle * 0.4), lerp(lz, z, w));
  setLens(out, 'celebrate', out.fov, true, Math.max(1, Math.hypot(pos.x - x, pos.y - 1.1, pos.z - z)), 2.2, 1, 1);
  return radius;
}

/** Fail (§16.3): the try-again swing to a three-quarter view with a gentle pull-up. tf: seconds since it began. */
export function failShot(turn: number, tf: number, x: number, z: number, pos: THREE.Vector3, look: THREE.Vector3, out: ShotLens): number {
  const r = finishShot(turn, 0.8, x, z, pos, look);
  const up = smooth(tf / 2.2);
  pos.y += 0.55 * up;
  const dx = pos.x - x;
  const dz = pos.z - z;
  const d = Math.hypot(dx, dz) || 1;
  pos.x += (dx / d) * 0.6 * up;
  pos.z += (dz / d) * 0.6 * up;
  look.y -= 0.15 * up;
  setLens(out, 'fail', out.fov, false, 6, 4, 0.6, 0.3);
  return r + 0.6 * up;
}
