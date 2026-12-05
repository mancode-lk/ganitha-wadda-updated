// Loads the companion models (Mithu the parrot, Ali the baby elephant) and wraps each one in a
// small controller: clips by role with cross-fades, upper-body overlays and a head turn (Ali points
// his trunk while he trots), natural blinks on the Blink morph, the runners' per-instance shading (rim, camera fill,
// answer flash: character/materials) and a contact shadow. Where a companion goes and what it does
// is decided in ./behaviour.ts.
//
// Model space (scripts/export-companion.py in the web project): +Y up, the companion faces +Z, its
// feet stand at y = 0 and it is modelled in metres at game scale (Mithu 0.76 m, Ali 1.08 m), so it
// is used at scale 1 beside runners normalised to about 2 m. The clips play in place.
import * as THREE from 'three';
import { disposeSkeletons } from '../character/disposeSkeletons';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { preloadModel } from '../characters';
import { RunnerShading } from '../character/materials';
import { ContactShadow } from '../character/contactShadow';

export type CompanionId = 'mithu' | 'ali';

/** What a clip is for; each model maps the roles it has to its own clip names. */
export type CompanionRole = 'idle' | 'move' | 'glide' | 'hover' | 'cheer' | 'point';

export interface CompanionSpec {
  url: string;
  /** Mithu flies beside the runner; Ali trots on the ground. */
  flies: boolean;
  clips: Partial<Record<CompanionRole, string>>;
  /** Roles whose clips loop (the rest are one-shots that return to the loop). */
  loops: readonly CompanionRole[];
  /** Height of the middle of the body above the feet: banking and pitching turn about it. */
  pivot: number;
  /** Contact shadow size relative to a runner's (across, along). */
  shadow: [number, number];
  /** Bones an upper-body overlay may move (three.js node names, dots removed). */
  upperBody: RegExp | null;
}

export const COMPANION_MODELS: Record<CompanionId, CompanionSpec> = {
  mithu: {
    url: './models/mithu.glb',
    flies: true,
    // Fly: 0.5 s loop, two flaps (4 Hz), wings beating about a V. Glide: 2 s loop, wings held in a V.
    // Both turn the wing tops towards a chase camera behind and above him. Hover: 1 s loop, wings
    // high in a V with small quick beats (the finish). Celebrate: 1.9 s backflip, then wings up.
    // Perch: 3 s idle loop, wings folded. Point: 1 s loop of two hover flaps with the right wing
    // held out to his right side (so he turns his right side to what he shows). His beak rests
    // closed in a smile and opens only in Celebrate and Point (a Jaw bone in the clips).
    clips: { idle: 'Perch', move: 'Fly', glide: 'Glide', hover: 'Hover', cheer: 'Celebrate', point: 'Point' },
    loops: ['idle', 'move', 'glide', 'hover', 'point'],
    pivot: 0.36,
    shadow: [0.6, 0.6],
    upperBody: null,
  },
  ali: {
    url: './models/ali.glb',
    flies: false,
    // Idle: 3 s loop, trunk curled up. Trot: 0.5 s loop (one stride). Celebrate: 2 s, rears up and
    // trumpets. Point: 1.5 s, the trunk points ahead and holds.
    clips: { idle: 'Idle', move: 'Trot', cheer: 'Celebrate', point: 'Point' },
    loops: ['idle', 'move', 'glide'],
    pivot: 0.5,
    shadow: [0.85, 1.3],
    upperBody: /^(Head|Trunk\d|Ear)/,
  },
};

const FALLBACK: Record<CompanionRole, CompanionRole | null> = {
  hover: 'glide',
  glide: 'move',
  move: 'idle',
  point: 'move',
  cheer: 'idle',
  idle: null,
};
const BLINK_CLOSE = 0.06;
const BLINK_HOLD = 0.04;
const BLINK_OPEN = 0.1;
/** Overlay weight relative to the base clip: three.js averages by weight, so 4 gives the overlay 80 %. */
const OVERLAY_DOMINANCE = 4;
const UP = new THREE.Vector3(0, 1, 0);
const tmpAxis = new THREE.Vector3();
const tmpParent = new THREE.Quaternion();
const tmpFigure = new THREE.Quaternion();
const tmpTurn = new THREE.Quaternion();

export class Companion {
  readonly id: CompanionId;
  readonly spec: CompanionSpec;
  /** Placed by the behaviour: feet on the ground (or in the air); rotation.y is the facing. */
  readonly root = new THREE.Group();
  /** Pitch (rotation.x, + = nose down) and roll (rotation.z, + = right side down) about the body's middle. */
  readonly pivot = new THREE.Group();
  /** Per-instance materials: rim, camera fill and the answer flash, as on the runners. */
  readonly shading: RunnerShading;
  /** Soft blob on the ground below (it fades with height, so a hovering Mithu keeps a faint one). */
  readonly contactShadow = new ContactShadow();
  /** Called when a one-shot clip (cheer, point) has played to its end. */
  onFinished: ((role: CompanionRole) => void) | null = null;
  /**
   * Extra turn of the head (with the trunk and ears) about the body's up axis, in radians on top of
   * the clips; + turns it to the companion's left. Ali looks along his pointing trunk with it.
   */
  headYaw = 0;
  private readonly figure: THREE.Object3D;
  private readonly head: THREE.Object3D | null;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<CompanionRole, THREE.AnimationAction>();
  private readonly overlays = new Map<CompanionRole, { action: THREE.AnimationAction; on: boolean }>();
  private readonly blinkSlots: Array<[THREE.Mesh, number]> = [];
  private current: CompanionRole | null = null;
  private loopRole: CompanionRole = 'idle';
  private blinkWait = 0.8 + Math.random() * 2;
  private blinkT = -1;
  private blinkSecond = false;

  constructor(gltf: GLTF, id: CompanionId) {
    this.id = id;
    this.spec = COMPANION_MODELS[id];
    const figure = cloneSkinned(gltf.scene);
    const doubleSided = new Set<THREE.Mesh>();
    figure.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false; // skinned bounds are unreliable while animating
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (materials.some((m) => m.side === THREE.DoubleSide)) doubleSided.add(mesh);
      const blink = mesh.morphTargetDictionary?.Blink;
      if (blink !== undefined && mesh.morphTargetInfluences) this.blinkSlots.push([mesh, blink]);
    });
    this.shading = new RunnerShading(figure);
    // The runner look-dev draws closed skin front faces only; feather cards, ears and the collar band
    // are thin sheets, so the companions keep the sidedness they were exported with.
    for (const mesh of doubleSided) {
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.side = THREE.DoubleSide;
    }
    figure.position.y = -this.spec.pivot;
    this.pivot.position.y = this.spec.pivot;
    this.pivot.add(figure);
    const blob = new THREE.Group();
    blob.scale.set(this.spec.shadow[0], 1, this.spec.shadow[1]);
    blob.add(this.contactShadow.mesh);
    this.root.add(this.pivot, blob);
    this.root.name = `Companion ${id}`;
    this.figure = figure;
    this.head = figure.getObjectByName('Head') ?? null;

    this.mixer = new THREE.AnimationMixer(figure);
    for (const [role, name] of Object.entries(this.spec.clips) as [CompanionRole, string][]) {
      const clip = gltf.animations.find((a) => a.name.toLowerCase() === name.toLowerCase());
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (!this.spec.loops.includes(role)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(role, action);
    }
    this.mixer.addEventListener('finished', (e) => {
      const role = [...this.actions.entries()].find(([, a]) => a === e.action)?.[0];
      if (!role || role !== this.current) return;
      this.play(this.loopRole, 0.3);
      this.onFinished?.(role);
    });
    this.play('idle', 0);
  }

  /** The clip playing (or fading in) now. */
  get playing(): CompanionRole | null {
    return this.current;
  }

  /** The loop that one-shots return to. */
  get looping(): CompanionRole {
    return this.loopRole;
  }

  has(role: CompanionRole): boolean {
    return this.actions.has(role);
  }

  /** Length of a clip in seconds (1 if the model has no such clip). */
  clipDuration(role: CompanionRole): number {
    const r = this.resolve(role);
    return (r && this.actions.get(r)?.getClip().duration) || 1;
  }

  private resolve(role: CompanionRole): CompanionRole | null {
    for (let r: CompanionRole | null = role; r; r = FALLBACK[r]) if (this.actions.has(r)) return r;
    return null;
  }

  /**
   * Cross-fade to a clip (a role the model lacks falls back: hover -> glide -> move -> idle). Loops keep their
   * phase and speed when they come back; one-shots start from the beginning.
   */
  play(role: CompanionRole, fade = 0.25, timeScale?: number): void {
    const resolved = this.resolve(role);
    const next = resolved ? this.actions.get(resolved) : undefined;
    if (!resolved || !next) return;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    const loop = this.spec.loops.includes(resolved);
    if (loop && next === prev) {
      if (timeScale !== undefined) next.setEffectiveTimeScale(timeScale);
      return;
    }
    if (loop) {
      next.stopFading().stopWarping();
      next.enabled = true;
      next.paused = false;
      if (timeScale !== undefined) next.setEffectiveTimeScale(timeScale);
    } else {
      next.reset();
      next.setEffectiveTimeScale(timeScale ?? 1);
    }
    next.setEffectiveWeight(1).play();
    if (prev && prev !== next) prev.crossFadeTo(next, fade, false);
    this.current = resolved;
  }

  /** Sets the loop one-shots return to, and switches to it now unless a one-shot is playing. */
  setLoop(role: CompanionRole, fade = 0.3): void {
    const resolved = this.resolve(role);
    if (!resolved) return;
    this.loopRole = resolved;
    if (this.current === resolved) return;
    if (!this.current || this.spec.loops.includes(this.current)) this.play(resolved, fade);
  }

  /** Playback speed of a clip (e.g. the trot cadence). */
  setSpeed(role: CompanionRole, timeScale: number): void {
    const r = this.resolve(role);
    const action = r ? this.actions.get(r) : undefined;
    if (action && Math.abs(action.getEffectiveTimeScale() - timeScale) > 1e-3) action.setEffectiveTimeScale(timeScale);
  }

  /**
   * Blends the upper-body part (spec.upperBody) of a one-shot clip over whatever plays, weight 0..1:
   * it starts from the clip's first frame when the weight rises from 0 and holds its last frame.
   */
  setOverlay(role: CompanionRole, weight: number): void {
    let entry = this.overlays.get(role);
    if (!entry) {
      const source = this.actions.get(role)?.getClip();
      const bones = this.spec.upperBody;
      if (!source || !bones || weight <= 0.001) return;
      const tracks = source.tracks.filter((t) => bones.test(t.name.split('.')[0]));
      if (!tracks.length) return;
      const action = this.mixer.clipAction(new THREE.AnimationClip(`${source.name} (upper body)`, source.duration, tracks));
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      entry = { action, on: false };
      this.overlays.set(role, entry);
    }
    if (weight <= 0.001) {
      if (entry.on) entry.action.stop();
      entry.on = false;
      return;
    }
    if (!entry.on) {
      entry.action.reset().play();
      entry.on = true;
    }
    entry.action.setEffectiveWeight(weight * OVERLAY_DOMINANCE);
  }

  /** Blink now (or after `delay` seconds), e.g. at a surprise or a change of mind. */
  blink(delay = 0.03): void {
    if (this.blinkT < 0) this.blinkWait = Math.min(this.blinkWait, delay);
  }

  update(dt: number): void {
    this.mixer.update(dt);
    if (this.head && Math.abs(this.headYaw) > 1e-4) this.turnHead(this.head, this.headYaw);
    this.updateBlink(dt);
    this.shading.update(dt);
    this.contactShadow.update(this.root);
  }

  /** Character-only fill from the camera: soft from behind, stronger when it sees the face. */
  fillFromCamera(camera: THREE.Camera, behind = 0.25, front = 1.5): void {
    this.shading.fillFromCamera(camera, this.root, behind, front);
  }

  /** Turns the head bone (as posed by the mixer this frame) about the figure's up axis. */
  private turnHead(head: THREE.Object3D, angle: number): void {
    const parent = head.parent;
    if (!parent) return;
    parent.getWorldQuaternion(tmpParent);
    this.figure.getWorldQuaternion(tmpFigure);
    tmpAxis.copy(UP).applyQuaternion(tmpFigure).applyQuaternion(tmpParent.invert()).normalize();
    head.quaternion.premultiply(tmpTurn.setFromAxisAngle(tmpAxis, angle));
  }

  /** Close 0.06 s, hold 0.04 s, open 0.1 s, every 2-5.5 s; one in six is a double blink. */
  private updateBlink(dt: number): void {
    let v = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const t = this.blinkT;
      v = t < BLINK_CLOSE ? t / BLINK_CLOSE : t < BLINK_CLOSE + BLINK_HOLD ? 1 : Math.max(0, 1 - (t - BLINK_CLOSE - BLINK_HOLD) / BLINK_OPEN);
      if (t >= BLINK_CLOSE + BLINK_HOLD + BLINK_OPEN) {
        this.blinkT = -1;
        const again = !this.blinkSecond && Math.random() < 0.16;
        this.blinkSecond = again;
        this.blinkWait = again ? 0.08 : 2 + Math.random() * 3.5;
      }
    } else {
      this.blinkWait -= dt;
      if (this.blinkWait <= 0) this.blinkT = 0;
    }
    const eased = v * v * (3 - 2 * v);
    for (const [mesh, index] of this.blinkSlots) mesh.morphTargetInfluences![index] = eased;
  }

  dispose(): void {
    this.mixer.stopAllAction();
    disposeSkeletons(this.root);
    this.mixer.uncacheRoot(this.figure);
    this.root.removeFromParent();
    this.shading.dispose();
    this.contactShadow.dispose();
  }
}

export function preloadCompanion(id: CompanionId): Promise<GLTF> {
  return preloadModel(COMPANION_MODELS[id].url);
}

export async function createCompanion(id: CompanionId): Promise<Companion> {
  return new Companion(await preloadCompanion(id), id);
}
