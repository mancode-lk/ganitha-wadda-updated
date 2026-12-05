// Loads the runner models (GLB with skin, morph targets Blink/Smile/Fist and seven clips) and
// wraps each one in a small controller: play a clip by role, drive the face morphs.
//
// Models load through the render core's shared loaders (gfx/Loaders: GLTFLoader with the tiered
// KTX2 loader and the meshopt decoder, texture class 'character'), packed by scripts/sync-assets.mjs:
// KTX2 textures, meshopt geometry with quantization, LOD index ranges and a shadow proxy (§14.1).
// prepareCharacterAsset (character/lod.ts) readies each loaded model once; every RunnerCharacter
// then picks its LOD and shadow casting per instance:
//   menus (default)  full detail, the visible meshes cast for the menu's own lights
//   runs             setLodMode('gameplay' | 'cinematic') per tier (§14.2) and the shadow proxy on
//                    layer 1 casts for the shadow rig (createRunner(id, { run: true }))
// In a run the runner also gets the world-lighting CharacterPatch (materials/CharacterPatch.ts):
// SH9 ambient, probe sun/sky visibility, horizon rim, the cinematic fill and the grade.
// After a WebGL context is recreated, the loaders' textures have dropped their CPU data: every
// loaded model's textures are reloaded in place (whenCharactersReady() resolves when done).
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { prepareRunnerAsset, RunnerShading } from './character/materials';
import { ContactShadow } from './character/contactShadow';
import { disposeSkeletons } from './character/disposeSkeletons';
import { RunnerMotion } from './character/motion';
import { CharacterLod, prepareCharacterAsset, type LodMode, type ShadowCasting } from './character/lod';
import { getRenderHost, type RenderHost } from './gfx/RenderHost';
import { applyCharacterPatch, type CharacterPatchHandle } from './materials/CharacterPatch';

export type RunnerId = 'navi' | 'tharu' | 'kavi';
export type ClipRole = 'idle' | 'run' | 'jump' | 'left' | 'right' | 'cheer' | 'tryAgain';

export const RUNNER_MODELS: Record<RunnerId, { url: string; height: number }> = {
  navi: { url: './models/navi.glb', height: 2.05 },
  tharu: { url: './models/tharu.glb', height: 2.0 },
  kavi: { url: './models/kavi.glb', height: 2.0 },
};

// Clip names exported from Blender, matched case-insensitively.
const CLIP_NAMES: Record<ClipRole, string> = {
  idle: 'idle',
  run: 'run',
  jump: 'jump',
  left: 'lanechangeleft',
  right: 'lanechangeright',
  cheer: 'celebrate',
  tryAgain: 'tryagain',
};
const ONE_SHOT: ClipRole[] = ['jump', 'left', 'right', 'cheer', 'tryAgain'];

const cache = new Map<string, Promise<GLTF>>();
let watchedHost: RenderHost | null = null;
let reloading: Promise<void> = Promise.resolve();

/**
 * Kept for Stage (it calls this once with the renderer): the models now load through the render
 * core's loaders (one KTX2 worker pool and transcoder for the whole app), so there is nothing to set.
 */
export function configureRunnerTextures(_renderer?: THREE.WebGLRenderer): void {
  watchHost();
}

function watchHost(): RenderHost | null {
  const host = getRenderHost();
  if (host && host !== watchedHost) {
    watchedHost = host;
    host.onChange((c) => {
      if (c.kind === 'recreate') reloading = reloadAllTextures();
    });
  }
  return host;
}

/** Resolves once the models' textures are valid on the current context (after a recreate). */
export function whenCharactersReady(): Promise<void> {
  return reloading;
}

/** All maps, including embedded character maps, are restored in place by the shared KTX2 loader. */
async function reloadAllTextures(): Promise<void> {
  const host = getRenderHost();
  if (!host) return;
  await host.loaders.whenRestored();
}

/** One model through the shared loaders, prepared once (texture sampling, LODs, proxy, morphs). */
function loadCharacter(url: string): Promise<GLTF> {
  let entry = cache.get(url);
  if (!entry) {
    const host = watchHost();
    entry = host
      ? host.loaders.loadGLTF(url, 'character').then((gltf) => {
          // Texture sampling once per model, before anything draws it (see character/materials).
          prepareRunnerAsset(gltf.scene);
          prepareCharacterAsset(gltf.scene);
          return gltf;
        })
      : Promise.reject(new Error('characters: the render core does not exist yet (create the Stage first)'));
    entry.catch(() => cache.delete(url));
    cache.set(url, entry);
  }
  return entry;
}

export function preloadRunner(id: RunnerId): Promise<GLTF> {
  return loadCharacter(RUNNER_MODELS[id].url);
}

/**
 * Loads another character model (the companions, see companions/Companion.ts) with the same
 * loaders, cache and preparation as the runners.
 */
export function preloadModel(url: string): Promise<GLTF> {
  return loadCharacter(url);
}

export interface RunnerOptions {
  /**
   * A runner for a level: the world-lighting CharacterPatch, the shadow proxy as the caster and
   * the tier's gameplay LOD (the menus leave this off: full detail and their studio lights).
   */
  run?: boolean;
}

export class RunnerCharacter {
  readonly root = new THREE.Group();
  /** Whole-body recovery pose, separate from the authored skeleton and ground shadow. */
  readonly recoveryPose = new THREE.Group();
  /** Per-instance materials and cues: rim, camera fill, grace pulse, answer flash. */
  readonly shading: RunnerShading;
  /** World lighting (CharacterPatch: probes, SH9, rim, cinematic fill) in runs; null in the menus. */
  readonly lighting: CharacterPatchHandle | null;
  /** LOD draw ranges and shadow casting for this instance (§14.2). */
  readonly lod: CharacterLod;
  /** Soft blob under the feet; set `contactShadow.ground = null` on moving platforms. */
  readonly contactShadow = new ContactShadow();
  /** A foot planted in the Run clip: -1 left, +1 right (RunScene forwards it to the bus). */
  onFootstep: ((side: -1 | 1) => void) | null = null;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<ClipRole, THREE.AnimationAction>();
  private readonly morphMeshes: THREE.Mesh[] = [];
  private current: ClipRole | null = null;
  private loopRole: ClipRole = 'idle';
  /** Procedural motion and expressions on top of the clips (lean, squash, look, reactions, face). */
  readonly motion: RunnerMotion;
  /** Resting smile, eased by the motion layer. Navi's Smile key folds the cheeks above about 0.6
   *  until it is re-sculpted, so 1.0 is kept for correct answers and the celebration. */
  smile = 0.6;
  fist = 0;

  constructor(gltf: GLTF, id: RunnerId, options: RunnerOptions = {}) {
    const model = cloneSkinned(gltf.scene) as THREE.Group;
    // Normalise height so every runner stands the same size, feet on y = 0.
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const scale = RUNNER_MODELS[id].height / Math.max(size.y, 0.001);
    model.scale.setScalar(scale);
    model.position.y = -box.min.y * scale;
    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false; // skinned bounds are unreliable while animating
      if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) this.morphMeshes.push(mesh);
    });
    this.shading = new RunnerShading(model);
    // Runs: the realistic-world lighting rig, before the motion layer adds its jiggle patch (both
    // chain onBeforeCompile and the program cache key, so every program is known before warm-up).
    const host = getRenderHost();
    this.lighting = options.run ? applyCharacterPatch(model, { preset: host?.preset }) : null;
    this.lighting?.setProbe(1, 1, 0, [0.04, 0.035, 0.03]);
    this.lod = new CharacterLod(model);
    if (options.run) {
      this.lod.setShadowCasting('proxy');
      this.lod.setMode('gameplay', host?.preset);
    } else {
      this.lod.setShadowCasting('meshes');
      this.lod.setMode('full', null);
    }
    this.recoveryPose.add(model);
    this.root.add(this.recoveryPose, this.contactShadow.mesh);

    this.mixer = new THREE.AnimationMixer(model);
    for (const [role, name] of Object.entries(CLIP_NAMES) as [ClipRole, string][]) {
      const clip = gltf.animations.find((a) => a.name.toLowerCase() === name);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (ONE_SHOT.includes(role)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(role, action);
    }
    this.mixer.addEventListener('finished', (e) => {
      const finished = [...this.actions.entries()].find(([, a]) => a === e.action)?.[0];
      if (finished && finished === this.current && finished !== 'cheer' && finished !== 'tryAgain') {
        this.play(this.loopRole, 0.12);
      }
    });
    this.motion = new RunnerMotion({
      root: this.root,
      model,
      morphMeshes: this.morphMeshes,
      action: (role) => this.actions.get(role),
      current: () => this.current,
      play: (role, fade) => this.play(role, fade),
    });
    this.motion.onFootstep = (side) => this.onFootstep?.(side);
  }

  /**
   * The tier's gameplay or cinematic LOD (§14.2), or full detail. A draw-range change: no
   * recompile, no new geometry.
   */
  setLodMode(mode: LodMode): void {
    this.lod.setMode(mode, getRenderHost()?.preset);
  }

  /** 'proxy' (runs: the layer-1 shadow proxy casts) or 'meshes' (menus: the visible meshes cast). */
  setShadowCasting(mode: ShadowCasting): void {
    this.lod.setShadowCasting(mode);
  }

  /** Looping base motion (idle or run) that one-shots return to. */
  setLoop(role: 'idle' | 'run', fade = 0.25): void {
    this.loopRole = role;
    if (!this.current || !ONE_SHOT.includes(this.current) || this.current === 'cheer' || this.current === 'tryAgain') {
      this.play(role, fade);
    }
  }

  /**
   * Cross-fade to a clip. The looping clips (idle, run) keep their phase and speed when they come
   * back after a one-shot, so the legs never restart at frame 0; `startAt` (seconds) sets it.
   */
  play(role: ClipRole, fade = 0.15, timeScale?: number, startAt?: number): void {
    const resolved = this.actions.has(role) ? role : this.loopRole;
    const next = this.actions.get(resolved);
    if (!next) return;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    const loop = resolved === 'idle' || resolved === 'run';
    if (loop && next !== prev) {
      next.stopFading().stopWarping();
      next.enabled = true;
      next.paused = false;
      if (startAt !== undefined) next.time = startAt;
      if (timeScale !== undefined) next.setEffectiveTimeScale(timeScale);
    } else {
      next.reset();
      next.setEffectiveTimeScale(timeScale ?? 1);
      if (startAt !== undefined) next.time = startAt;
    }
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next) prev.crossFadeTo(next, fade, false);
    this.current = role;
  }

  /** Length of a clip in seconds (1 if the model has no such clip). */
  clipDuration(role: ClipRole): number {
    return this.actions.get(role)?.getClip().duration ?? 1;
  }

  setRunSpeed(timeScale: number): void {
    this.actions.get('run')?.setEffectiveTimeScale(timeScale);
  }

  /** Ground speed in m/s: the run cadence follows it (see RunnerMotion.setGroundSpeed). */
  setGroundSpeed(speed: number): void {
    this.motion.setGroundSpeed(speed);
  }

  /** Touchdown after a jump: squash, and straight back into the run at foot contact. */
  land(): void {
    this.motion.land();
    if (this.current === 'jump') {
      const contact = this.loopRole === 'run' ? 0.9 * this.clipDuration('run') : undefined;
      this.play(this.loopRole, 0.08, undefined, contact);
    }
  }

  update(dt: number): void {
    this.motion.beforeMixer();
    this.mixer.update(dt);
    // Secondary motion, face morphs (Smile, Fist and Blink plus optional expressions).
    this.motion.afterMixer(dt, this.smile, this.fist);
    this.shading.update(dt);
    this.contactShadow.update(this.root);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    disposeSkeletons(this.root);
    this.root.removeFromParent();
    this.lighting?.dispose();
    this.shading.dispose();
    this.contactShadow.dispose();
  }
}

export async function createRunner(id: RunnerId, options: RunnerOptions = {}): Promise<RunnerCharacter> {
  return new RunnerCharacter(await preloadRunner(id), id, options);
}
