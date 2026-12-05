// Zone modules: per-world behaviour that the generic pack data cannot express (DESIGN §20).
// A zone folder src/game/world/zones/<zone>/index.ts default-exports a ZoneModule factory; the
// world runtime (WP08) collects them with import.meta.glob and calls init once per level load,
// update every frame and dispose on level exit. Keep modules small: geometry, materials and
// placement come from the pack.
import type * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { TextureClass } from '../../gfx/Quality';
import type { SharedUniformSet } from '../../gfx/SharedUniforms';
import type { SkySlot, WorldPack } from './types';

/** A shared uniform object ({ value }), as in gfx/SharedUniforms (WP02). */
export interface SharedUniform<T = unknown> {
  value: T;
}

/**
 * Texture classes for the tiered KTX2 loader (DESIGN §8.5). The one definition lives in gfx/Quality
 * (WP02), so ZoneLoaders accepts every class gfx Loaders does ('trim', 'skypano' and 'ui' included)
 * and RenderHost.loaders can be passed as ZoneContext.loaders as it is.
 */
export type { TextureClass };

/** The loaders a zone may use; gfx/Loaders (WP02) provides this shape. */
export interface ZoneLoaders {
  loadGLTF(url: string, textureClass?: TextureClass): Promise<GLTF>;
  loadKTX2(url: string, textureClass: TextureClass): Promise<THREE.Texture>;
}

export interface ZoneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  pack: WorldPack;
  /** URL of the folder holding world.json, ending in '/'. Pack paths resolve against it. */
  packUrl: string;
  /** Which sky the level uses (levels 1-7 of a world: 'main', 8-10: 'finale'). */
  sky: SkySlot;
  /** gfx SharedUniforms (WP02), passed as it is: the session's shared { value } objects. */
  sharedUniforms: SharedUniformSet;
  loaders: ZoneLoaders;
}

/** Per-frame state handed to zone modules (a subset of the run frame of WP06). */
export interface ZoneFrame {
  /** Interpolated runner position (unbent world metres). */
  runnerPos: { x: number; y: number; z: number };
  speed: number;
  /** Seconds since the level started (game clock, paused with the game). */
  time: number;
  questionActive: boolean;
  reduceMotion: boolean;
}

export interface ZoneModule {
  init(ctx: ZoneContext): void | Promise<void>;
  update(dt: number, frame: ZoneFrame): void;
  dispose(): void;
}

/** What src/game/world/zones/<zone>/index.ts default-exports. */
export type ZoneModuleFactory = () => ZoneModule;

/** A module that does nothing: zones whose pack data says everything. */
export function emptyZoneModule(): ZoneModule {
  return { init() {}, update() {}, dispose() {} };
}

/** Sky slot of a level inside its world: levels 1-7 use 'main', 8-10 'finale' (DESIGN §6.1). */
export function skySlotForLevel(levelNumber: number): SkySlot {
  const inWorld = ((Math.max(1, Math.floor(levelNumber)) - 1) % 10) + 1;
  return inWorld >= 8 ? 'finale' : 'main';
}
