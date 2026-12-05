// What a companion does.
//
// RunCompanion (RunScene): Mithu flies off the runner's right shoulder (drawn 1.3x in the chase
// view so he reads on a phone), Ali trots on the left, both a little behind. They swap sides in the
// outer lane on their side so they stay on screen and follow lane changes with a little lag (Mithu
// banks and glides into them, then flaps again, and hops over the runner's head when the runner cuts
// across; Ali swings round behind). A correct gate: they play Celebrate (Ali trumpets as he trots).
// A wrong gate: they help, pointing towards the right lane while the HUD shows their bubble: Mithu
// swoops across and holds his wing out to it, Ali turns his head and trunk to it. A bump: they
// flinch. For the opening 3-2-1 Mithu perches on the track beside the runner and takes off at GO,
// Ali stands beside them, both turned to the camera. At the finish, above the results card, Mithu
// hovers at the runner's shoulder with his wings up in a V (cheering after a win) and Ali, who drops
// back as they slow down, stands well behind the runner and rears up to cheer every few seconds.
// Ali trots with his head turned towards the runner and his trunk carried up in an S.
//
// MenuCompanion (ShowcaseScene): the chosen companion beside the runner on the floating island,
// Mithu perched on a little stump, Ali standing; a hello when chosen, small idle actions now and then.
//
// World space of a level: the runner runs towards -z and +x is the runner's right (screen right).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LANE_COUNT, TRACK_WIDTH } from '../config';
import { createCompanion, type Companion, type CompanionId } from './Companion';
import { RECOVERY } from '../run/recoveryTimeline';
import { GATE_DIM } from '../entities/geometry';

const clamp = THREE.MathUtils.clamp;
const smooth = (x: number): number => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
/** 0 -> 1 over `a` seconds, 1 until `until`, then 1 -> 0 over `r` seconds. */
const envelope = (t: number, a: number, until: number, r: number): number =>
  t < 0 ? 0 : t < a ? smooth(t / a) : t < until ? 1 : 1 - smooth((t - until) / r);
/** Frame-rate independent exponential approach. */
const damp = (from: number, to: number, rate: number, dt: number): number => to + (from - to) * Math.exp(-rate * dt);
/** Angle wrapped to (-PI, PI]. */
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const easeOutBack = (t: number): number => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);

/** A damped spring, integrated at 240 Hz so it behaves the same at any frame rate. */
class Spring {
  v = 0;
  constructor(
    public x: number,
    private readonly omega: number,
    private readonly zeta = 1,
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

  snap(x: number): void {
    this.x = x;
    this.v = 0;
  }
}

// ---- in a level ------------------------------------------------------------------------------------

interface RunTuning {
  /** Side of the runner the companion prefers: +1 right (world +x), -1 left. */
  side: number;
  /** Distance from the runner's centre line, metres. */
  spacing: number;
  /** Height of the feet while following (Mithu flies beside the runner's head). */
  height: number;
  /** Depth offset; + is behind the runner (towards the chase camera). */
  back: number;
  /** Seconds of help after a wrong answer. */
  help: number;
  /** Seconds between cheers once the level is won. */
  cheerEvery: number;
  /**
   * Size while following in front of the chase camera, about the middle of the body. Mithu (0.76 m)
   * is drawn larger there so he reads on a phone screen; in the close countdown and finish shots
   * both companions are true to size.
   */
  chaseScale: number;
  /**
   * Camera fill when the camera sees the companion's back (the chase view), and the fresnel rim
   * strength in a level: Ali's blue-grey back and ears went dark on the grey gravel with the
   * runner's 0.25, so he takes more of both.
   */
  fillBehind: number;
  rim: number;
  /** Where the companion waits at the finish, beside (x) and behind (z, + towards +z) the runner. */
  finishX: number;
  finishZ: number;
}

const RUN_TUNING: Record<CompanionId, RunTuning> = {
  mithu: {
    side: 1, spacing: 0.95, height: 1.65, back: 0.15, help: 2.4, cheerEvery: 3.1, chaseScale: 1.3,
    fillBehind: 0.45, rim: 1.2, finishX: 1.0, finishZ: 0.4,
  },
  // Ali stands well behind the runner at the finish: the camera there is in front and looks down,
  // so only standing further back lifts his feet above the results card (at 0.9 m it hid him up to
  // the chin; the card's top edge is about 42 % down a portrait screen).
  ali: {
    side: -1, spacing: 1.0, height: 0, back: 0.25, help: 2.0, cheerEvery: 3.6, chaseScale: 1,
    fillBehind: 0.6, rim: 1.6, finishX: 1.3, finishZ: 2.8,
  },
};
/** Ali turns his head this far towards the runner while trotting, so the chase camera sees his trunk. */
const TROT_HEAD_TURN = 0.42;

/** Ali keeps clear of the kerbs. */
const TRACK_EDGE = TRACK_WIDTH / 2 - 0.55;
/** They point at the right lane this far ahead of the runner. */
const HELP_AHEAD = 4;

export class RunCompanion {
  readonly companion: Companion;
  private readonly tune: RunTuning;
  private readonly flies: boolean;
  private time = 0;
  private placed = false;
  private side: number;
  private readonly offX: Spring;
  private readonly lagX = new Spring(0, 11, 0.8);
  private readonly height = new Spring(0, 5.5, 0.85);
  private readonly offZ: Spring;
  private readonly yaw = new Spring(Math.PI, 9, 0.85);
  private readonly roll = new Spring(0, 10, 0.65);
  private readonly pitch = new Spring(0, 8, 0.9);
  private lastX = 0;
  private lastY = 0;
  private vx = 0;
  private vy = 0;
  private sink = 0;
  private cheerT = -1;
  private helpT = -1;
  private helpX = 0;
  private perch: { x: number; z: number; from: THREE.Vector3 } | null = null;
  private bumpT = -1;
  private glideLeft = 0;
  private flapLeft = 2.5 + Math.random() * 1.5;
  private finishKind: 'none' | 'win' | 'lose' = 'none';
  private stopT = -1;
  private nextCheer = 0;
  private scale = 1;
  private headYaw = 0;
  private moving = false;
  /** The camera's position as of the last frame (fillFromCamera), for facing it in close shots. */
  private cameraPos: THREE.Vector3 | null = null;

  constructor(companion: Companion) {
    this.companion = companion;
    this.tune = RUN_TUNING[companion.id];
    this.flies = companion.spec.flies;
    this.side = this.tune.side;
    this.offX = new Spring(this.side * this.tune.spacing, 6.5, 0.9);
    this.offZ = new Spring(this.tune.back, 5, 0.9);
    companion.root.rotation.y = Math.PI; // the models face +z; run away from the camera
    companion.shading.setRim(this.tune.rim); // separates the silhouette from the gravel and sleepers
  }

  get id(): CompanionId {
    return this.companion.id;
  }

  get root(): THREE.Object3D {
    return this.companion.root;
  }

  /**
   * A correct gate: Celebrate (Mithu loops the loop; Ali trumpets with his trunk up as he trots
   * on, and rears up only when he is standing). A bump into an obstacle: a flinch.
   */
  react(kind: 'correct' | 'bump'): void {
    const c = this.companion;
    if (kind === 'correct') {
      this.cheerT = 0;
      if (this.flies || !this.moving) c.play('cheer', 0.2, this.flies ? 1.1 : 1.25);
      c.shading.flash();
      c.blink(0.15);
    } else {
      this.bumpT = 0;
      c.blink(0.02);
    }
  }

  /**
   * A wrong gate: for a couple of seconds, point towards the right lane (its centre at world x,
   * HELP_AHEAD in front of the runner) while the HUD shows the companion's bubble.
   */
  help(laneX: number, rowZ?: number): void {
    this.helpT = 0;
    this.helpX = laneX;
    this.glideLeft = 0;
    if (this.flies && rowZ !== undefined) this.perch = { x: laneX, z: rowZ, from: this.root.position.clone() };
    if (this.flies) this.companion.play('point', 0.2);
    this.companion.blink(0.05);
  }

  /** The level ends: celebrate with the runner once they stop, or keep them company. */
  finish(success: boolean): void {
    this.finishKind = success ? 'win' : 'lose';
    this.stopT = -1;
    this.nextCheer = 0.15;
  }

  /** Once per frame while the level plays (not while paused), after the runner moved. */
  update(dt: number, phase: string, rx: number, ry: number, rz: number, speed: number, lane: number, opening: boolean, recoveryTime = -1, rescue?: THREE.Vector3): void {
    const c = this.companion;
    const t = this.tune;
    dt = clamp(dt, 0, 0.1);
    if (rescue && recoveryTime >= RECOVERY.downAt) {
      const arrive = smooth((recoveryTime - RECOVERY.downAt) / .9);
      const side = this.flies ? 1 : -1;
      const x = rescue.x + side * 1.05;
      const z = rescue.z - .5 + (1 - arrive) * 3;
      c.root.position.set(x, this.flies ? 1.1 + .08 * Math.sin(recoveryTime * 5) : 0, z);
      c.root.rotation.y = Math.atan2(rescue.x - x, rescue.z - z);
      c.root.scale.setScalar(arrive);
      c.pivot.rotation.set(0, 0, 0);
      c.setLoop(this.flies ? 'hover' : arrive < 1 ? 'move' : 'point', .2);
      c.setOverlay('point', this.flies ? 0 : arrive);
      c.update(dt);
      return;
    }
    if (this.perch && recoveryTime >= 0) {
      const p = this.perch;
      const arrive = smooth(recoveryTime / 0.58);
      const depart = smooth((recoveryTime - (RECOVERY.end - .4)) / .4);
      const gateY = GATE_DIM.height;
      c.root.position.set(
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(p.from.x, p.x, arrive), rx + this.tune.spacing, depart),
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(p.from.y, gateY, arrive) + Math.sin(Math.PI * arrive) * 0.6, this.tune.height, depart),
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(p.from.z, p.z, arrive), rz + this.tune.back, depart),
      );
      c.root.rotation.y = damp(c.root.rotation.y, 0, 8, dt);
      c.pivot.rotation.set(0, 0, 0);
      c.pivot.scale.setScalar(1);
      c.setLoop(arrive >= 1 && depart === 0 ? 'idle' : 'glide', 0.12);
      c.update(dt);
      return;
    }
    if (this.perch) { this.perch = null; this.helpT = -1; this.placed = false; }
    this.time += dt;
    // Its own side, except in the outer lane on that side, where it would leave the screen.
    const outer = t.side > 0 ? lane >= LANE_COUNT - 1 : lane <= 0;
    this.side = outer ? -t.side : t.side;
    const ready = phase === 'countdown' && opening;
    // The runner stands still through a countdown (also the one after a pause).
    const ground = phase === 'countdown' ? 0 : speed;
    this.moving = ground > 0.8;
    if (this.cheerT >= 0 && (this.cheerT += dt) > 2.5) this.cheerT = -1;
    if (this.helpT >= 0 && (this.helpT += dt) > t.help) this.helpT = -1;
    if (this.bumpT >= 0 && (this.bumpT += dt) > 0.8) this.bumpT = -1;
    const stopped = this.finishKind !== 'none' && speed < 1.2;
    if (stopped) this.stopT = this.stopT < 0 ? 0 : this.stopT + dt;
    const helping = this.helpT >= 0 && !stopped;
    const help = helping ? envelope(this.helpT, 0.3, t.help - 0.45, 0.45) : 0;
    const helpDx = this.helpX - rx; // from the runner across to the right lane

    // ---- where to be, relative to the runner ---------------------------------------------------
    let ax = this.side * t.spacing;
    let ay = t.height;
    let az = t.back;
    if (ready) {
      // Perched (Mithu) or standing (Ali) beside the runner for the opening 3-2-1, a little behind
      // him, so the front three-quarter camera keeps them clear of the swipe hint.
      ax = this.side * (this.flies ? 0.9 : 1.2);
      ay = 0;
      az = this.flies ? 0.7 : 0.1;
    } else if (stopped || (this.finishKind !== 'none' && !this.flies && !helping)) {
      // The finish camera comes round to the front: Mithu hovers just behind the runner's shoulder
      // (higher, cheering, after a win); Ali drops back as they slow down and stands well behind
      // him, so both are clear above the results card.
      ax = this.side * t.finishX;
      ay = this.flies ? (this.finishKind === 'win' ? 1.45 : 1.15) : 0;
      az = t.finishZ;
    } else if (this.flies) {
      ay += ry * 0.45; // stays above the runner's jumps
      if (helping) {
        // Swoops across towards the right lane, a little ahead, staying over the track, where the
        // chase camera sees him against the sleepers rather than the green verge.
        ax = Math.sign(helpDx) * Math.min(Math.abs(helpDx) * 0.6, 1.4);
        ay = 1.5;
        az = -1.1;
      }
    } else if (helping) {
      // Trots a little ahead and towards the right lane while pointing with his trunk.
      ax += clamp(helpDx, -1, 1) * 0.35;
      az = -0.5;
    }
    const scale = ready || stopped ? 1 : t.chaseScale;

    if (!this.placed) {
      this.offX.snap(ax);
      this.lagX.snap(rx);
      this.height.snap(ay);
      this.offZ.snap(az);
      this.lastX = rx + ax;
      this.lastY = ay;
      this.scale = scale;
    }
    this.scale = damp(this.scale, scale, 2.5, dt);
    c.pivot.scale.setScalar(this.scale);
    const offX = this.offX.step(ax, dt);
    const lag = clamp(this.lagX.step(rx, dt) - rx, -0.4, 0.4);
    let x = rx + offX + lag;
    if (!this.flies) x = clamp(x, -TRACK_EDGE, TRACK_EDGE);
    // Close to the runner (a side swap, or the runner cutting across): Mithu hops over the head,
    // Ali swings round behind.
    const near = 1 - Math.min(1, Math.abs(x - rx) / 0.85);
    let y = this.height.step(ay, dt);
    const airborne = this.flies && y > 0.3;
    const z = rz + this.offZ.step(az, dt) + (this.flies ? 0 : 1.3 * near);
    if (airborne) {
      y += 0.6 * near * Math.min(1, y / 1.2);
      // A gentle bob, sinking a little while gliding; a flutter up when the runner bumps.
      this.sink = damp(this.sink, this.glideLeft > 0 ? -0.06 : 0, 3, dt);
      y += 0.07 * Math.sin(this.time * 4.4) + this.sink;
      if (this.bumpT >= 0) y += 0.3 * envelope(this.bumpT, 0.12, 0.25, 0.45);
    } else if (!this.flies) {
      if (this.bumpT >= 0) y += 0.22 * Math.sin(Math.PI * Math.min(1, this.bumpT / 0.36));
      // Cheering on the move: little hops while he trumpets.
      if (this.cheerT >= 0 && this.cheerT < 1.5 && this.moving) y += 0.15 * Math.abs(Math.sin((this.cheerT * Math.PI) / 0.38)) * (1 - this.cheerT / 1.5);
    }

    // ---- facing, banking ---------------------------------------------------------------------------
    if (this.placed && dt > 0) {
      this.vx = damp(this.vx, (x - this.lastX) / dt, 14, dt);
      this.vy = damp(this.vy, (y - this.lastY) / dt, 10, dt);
    }
    this.lastX = x;
    this.lastY = y;
    this.placed = true;
    let face = 0; // turn from facing down the track; + turns towards world -x
    let headYaw = 0;
    if (helping) {
      const toward = Math.atan2(this.helpX - x, rz - HELP_AHEAD - z); // world direction to the right lane
      if (this.flies) {
        // His Point clip holds the right wing out to his right side: turn that side to the lane
        // (for a lane on the left he turns round to face the player and points across).
        face = wrap(toward - Math.PI / 2) * help;
      } else {
        // The body turns a little, the head and the pointing trunk the rest of the way.
        const want = wrap(toward - Math.PI);
        face = clamp(want, -0.5, 0.5) * help;
        headYaw = clamp(want - face, -0.8, 0.8) * help;
      }
    } else if ((ready || stopped) && this.cameraPos) {
      // In the close countdown and finish shots they turn towards the camera (the player), and
      // back to the track as it swings round behind.
      const rel = wrap(Math.atan2(this.cameraPos.x - x, this.cameraPos.z - z) - Math.PI);
      face = 0.6 * clamp(rel, -0.9, 0.9) * Math.max(0, Math.cos(rel));
    } else {
      face -= clamp(this.vx * (this.flies ? 0.03 : 0.05), -0.35, 0.35); // turn into sideways moves
      // Ali trots with his head turned towards the runner (the chase camera sees his face side and
      // the trunk he carries raised, not just a round head and two ears).
      if (!this.flies && this.moving) headYaw = this.side * TROT_HEAD_TURN;
    }
    c.root.position.set(x, y, z);
    c.root.rotation.y = this.yaw.step(Math.PI + face, dt);
    // Mithu banks into sideways moves (relative to the way he faces); Ali only sways a little.
    const sideways = this.vx * Math.cos(c.root.rotation.y - Math.PI);
    const bank = this.flies ? clamp(sideways * 0.07, -0.65, 0.65) : clamp(sideways * 0.012, -0.1, 0.1);
    c.pivot.rotation.set(this.pitch.step(airborne ? clamp(-this.vy * 0.12, -0.3, 0.3) : 0, dt), 0, this.roll.step(bank, dt));
    this.headYaw = damp(this.headYaw, headYaw, 8, dt);
    c.headYaw = this.headYaw;

    // ---- clips ---------------------------------------------------------------------------------------
    if (stopped && this.finishKind === 'win' && this.stopT >= this.nextCheer) {
      this.nextCheer = this.stopT + t.cheerEvery;
      c.play('cheer', 0.25);
      c.blink(0.1);
    }
    if (this.flies) {
      if (ay === 0) {
        // Perched for the 3-2-1; gliding down to land.
        c.setLoop(this.height.x < 0.35 ? 'idle' : 'glide', 0.35);
      } else if (helping) {
        c.setLoop('point', 0.25); // hovers, his wing held out towards the right lane
      } else if (stopped) {
        // Hovers beside the runner with his wings held up in a V and small quick beats (a flap
        // caught at mid-stroke read as a scarecrow with straight wings).
        this.glideLeft = 0;
        c.setLoop('hover', 0.35);
      } else {
        // Flaps for a few seconds, glides for one or two, and glides into lane changes.
        if (Math.abs(this.vx) > 3.5) this.glideLeft = Math.max(this.glideLeft, 0.6);
        if (this.glideLeft > 0) {
          this.glideLeft -= dt;
          if (this.glideLeft <= 0) this.flapLeft = 2.4 + Math.random() * 1.8;
        } else if ((this.flapLeft -= dt) <= 0) {
          this.glideLeft = 1.1 + Math.random() * 0.9;
        }
        c.setLoop(this.glideLeft > 0 ? 'glide' : 'move', 0.3);
        c.setSpeed('move', (this.bumpT >= 0 ? 1.6 : 1) * (1 + Math.min(ground, 18) * 0.012));
      }
    } else {
      // The trot cadence follows the ground speed (strides per second, whatever the clip length).
      c.setLoop(this.moving ? 'move' : 'idle', 0.3);
      if (this.moving) c.setSpeed('move', clamp(1.45 + 0.11 * ground, 1.6, 3.4) * c.clipDuration('move'));
      // Points his trunk at the right lane, and trumpets with it raised after a correct gate, as he
      // trots on (upper-body overlays of Point and Celebrate).
      c.setOverlay('point', help);
      c.setOverlay('cheer', this.moving && this.cheerT >= 0 ? envelope(this.cheerT, 0.15, 1.1, 0.4) : 0);
    }
    c.update(dt);
  }

  /**
   * Character-only fill from the camera, as on the runner but stronger from behind (also
   * remembers where the camera is).
   */
  fillFromCamera(camera: THREE.Camera): void {
    this.cameraPos = camera.position;
    this.companion.fillFromCamera(camera, this.tune.fillBehind, 1.5);
  }

  /** For the automated play-test. */
  debugState() {
    const p = this.companion.root.position;
    return { id: this.companion.id, clip: this.companion.playing, x: p.x, y: p.y, z: p.z, side: this.side, helping: this.helpT >= 0, perching: this.perch !== null };
  }

  dispose(): void {
    this.companion.dispose();
  }
}

export async function createRunCompanion(id: CompanionId): Promise<RunCompanion> {
  return new RunCompanion(await createCompanion(id));
}

// ---- on the menu island ------------------------------------------------------------------------------

/**
 * Where each companion sits on the island (the runner stands at the origin facing the camera):
 * Mithu on a stump to the right of the runner as seen, Ali standing on the left, the sides they keep
 * in a level as seen from the chase camera. Both turn a little towards the runner and the camera.
 */
const MENU_SPOT: Record<CompanionId, { x: number; z: number; yaw: number; perch: number }> = {
  mithu: { x: 1.0, z: 0.05, yaw: -0.5, perch: 0.62 },
  // A step behind the runner, where the fern in front stays below him (and behind the crew cards)
  // and the close crew camera still frames both of them.
  ali: { x: -1.15, z: -0.9, yaw: 0.5, perch: 0 },
};
/** Sideways camera shift, as a share of the companion's x, that frames both. */
const MENU_FRAME_SHIFT = 0.34;

/** A tree stump in the island's flat-shaded, vertex-coloured style; its top is `height` + 0.027. */
function perchStump(height: number): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, color: string): void => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.deleteAttribute('uv');
    const c = new THREE.Color(color);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 3) {
      const k = 1 + (Math.random() - 0.5) * 0.1;
      for (let j = 0; j < 3 && i + j < n; j++) colors.set([c.r * k, c.g * k, c.b * k], (i + j) * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  };
  add(new THREE.CylinderGeometry(0.15, 0.2, height, 9).translate(0, height / 2, 0), '#8a5a32');
  add(new THREE.CylinderGeometry(0.27, 0.32, 0.1, 9).translate(0, 0.05, 0), '#734726');
  add(new THREE.CylinderGeometry(0.135, 0.15, 0.03, 9).translate(0, height + 0.012, 0), '#e2bd84');
  add(new THREE.IcosahedronGeometry(0.09, 0).scale(1.3, 0.55, 1).translate(0.1, height - 0.02, 0.08), '#5fae3c');
  add(new THREE.IcosahedronGeometry(0.07, 0).scale(1.2, 0.6, 1).translate(-0.12, height * 0.45, 0.13), '#4f9a3a');
  const geo = mergeGeometries(parts)!;
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.name = 'Perch stump';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** The chosen companion beside the runner on the menu island; swaps models as the choice changes. */
export class MenuCompanion {
  private companion: Companion | null = null;
  private id: CompanionId | null = null;
  private loading: Promise<void> | null = null;
  private stump: THREE.Mesh | null = null;
  private appear = 1;
  private nextAct = 6;
  private acts = 0;
  private flutterT = -1;
  private greetPending = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly island: THREE.Object3D,
    private readonly fill: number,
    private readonly rim: number,
  ) {}

  /** The companion shown (or loading); null when travelling solo. */
  get current(): CompanionId | null {
    return this.id;
  }

  /** Sideways camera shift that frames the runner and the companion together. */
  get frameShift(): number {
    return this.id && this.companion ? MENU_SPOT[this.id].x * MENU_FRAME_SHIFT : 0;
  }

  /** Show a companion beside the runner (its model loads the first time), or none. */
  set(id: CompanionId | null): Promise<void> {
    if (id === this.id) return this.loading ?? Promise.resolve();
    this.id = id;
    this.greetPending = false;
    if (!id) {
      this.clear();
      this.loading = null;
      return Promise.resolve();
    }
    const loading = createCompanion(id).then(
      (c) => {
        if (this.id !== id) {
          c.dispose();
          return;
        }
        this.clear();
        this.place(c, id);
      },
      () => undefined,
    );
    this.loading = loading;
    return loading;
  }

  /** A hello (Celebrate), e.g. when the companion is chosen on the crew screen. */
  greet(): void {
    if (!this.id) return;
    if (this.companion?.id === this.id && this.appear >= 1) this.cheer();
    else this.greetPending = true; // once it has loaded and popped in
  }

  update(dt: number, islandY: number): void {
    const c = this.companion;
    if (!c || !this.id) return;
    const spot = MENU_SPOT[this.id];
    this.appear = Math.min(1, this.appear + dt / 0.45);
    c.root.scale.setScalar(Math.max(0.001, easeOutBack(this.appear)));
    if (this.greetPending && this.appear >= 1) {
      this.greetPending = false;
      this.cheer();
    }
    // Now and then: Mithu flutters his wings (every third time a backflip), Ali rears up and trumpets.
    this.nextAct -= dt;
    if (this.nextAct <= 0 && c.playing === c.looping && this.flutterT < 0) {
      this.acts++;
      if (this.id === 'mithu' && this.acts % 3 !== 0) {
        this.flutterT = 0;
        c.setLoop('move', 0.2);
        c.blink(0.05);
      } else {
        this.cheer();
      }
      this.nextAct = this.id === 'mithu' ? 6 + Math.random() * 4 : 10 + Math.random() * 5;
    }
    let lift = 0;
    if (this.flutterT >= 0) {
      this.flutterT += dt;
      lift = 0.09 * envelope(this.flutterT, 0.15, 0.75, 0.25);
      if (this.flutterT > 1) {
        this.flutterT = -1;
        c.setLoop('idle', 0.3);
      }
    }
    c.root.position.set(spot.x, islandY + (spot.perch > 0 ? spot.perch + 0.026 : 0) + lift, spot.z);
    c.update(dt);
  }

  dispose(): void {
    this.id = null;
    this.loading = null;
    this.clear();
  }

  private cheer(): void {
    const c = this.companion;
    if (!c) return;
    c.play('cheer', 0.25);
    c.blink(0.1);
  }

  private place(c: Companion, id: CompanionId): void {
    const spot = MENU_SPOT[id];
    this.companion = c;
    // The menu's studio rig lights it like the runner: less fresnel rim, a soft camera fill,
    // and it shadows itself.
    c.shading.setFill(this.fill);
    c.shading.setRim(this.rim);
    c.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o !== c.contactShadow.mesh) o.receiveShadow = true;
    });
    c.contactShadow.ground = null; // rides with the floating island
    c.contactShadow.mesh.visible = spot.perch === 0; // a perched bird's real shadow falls on the stump
    if (spot.perch > 0) {
      this.stump = perchStump(spot.perch);
      this.stump.position.set(spot.x, 0, spot.z);
      this.island.add(this.stump);
    }
    c.root.rotation.y = spot.yaw;
    c.root.scale.setScalar(0.001);
    c.setLoop('idle', 0);
    this.appear = 0;
    this.nextAct = 4 + Math.random() * 3;
    this.flutterT = -1;
    this.scene.add(c.root);
  }

  private clear(): void {
    this.companion?.dispose();
    this.companion = null;
    if (this.stump) {
      this.stump.removeFromParent();
      this.stump.geometry.dispose();
      (this.stump.material as THREE.Material).dispose();
      this.stump = null;
    }
  }
}
