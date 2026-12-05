// Shared asset loaders (DESIGN §8.6): GLTFLoader with KTX2LoaderTiered (2 workers) and the meshopt
// decoder (2 workers). Every texture is requested with the mip skip of its class for the session
// tier (Quality.mipSkipFor), and everything loaded here is entered into the MemoryLedger.
//   loadGLTF(url, textureClass)  -> GLTF   (KTX2 textures inside use the class's skip)
//   loadKTX2(url, textureClass)  -> texture
// The Basis transcoder lives in public/basis/ (copied from three/examples/jsm/libs/basis/).
import type * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { KTX2LoaderTiered, type KTX2Texture } from './KTX2LoaderTiered';
import { MemoryLedger } from './MemoryLedger';
import { mipSkipFor, type QualityPreset, type TextureCaps, type TextureClass } from './Quality';

/** public/basis/ relative to the app base ('./' in builds, '/' on the dev server). */
export function basisTranscoderPath(): string {
  let base = './';
  try {
    base = import.meta.env?.BASE_URL || './';
  } catch {
    base = './';
  }
  return `${base.endsWith('/') ? base : base + '/'}basis/`;
}

let meshoptWorkers = false;

export class Loaders {
  readonly ktx2: KTX2LoaderTiered;
  private readonly gltf = new Map<number, GLTFLoader>();
  private preset: QualityPreset;
  private caps: TextureCaps;
  private restoring: Promise<void> = Promise.resolve();

  constructor(
    renderer: THREE.WebGLRenderer,
    preset: QualityPreset,
    caps: TextureCaps,
    private readonly ledger: MemoryLedger,
  ) {
    this.preset = preset;
    this.caps = caps;
    this.ktx2 = new KTX2LoaderTiered().setTranscoderPath(basisTranscoderPath()).setWorkerLimit(2).detectSupport(renderer);
    if (!meshoptWorkers) {
      meshoptWorkers = true;
      try {
        MeshoptDecoder.useWorkers?.(2);
      } catch {
        // workers unavailable (tests): decode on the main thread
      }
    }
  }

  /** After RenderHost.recreate(): the transcode targets follow the new context. */
  setRenderer(renderer: THREE.WebGLRenderer): void {
    this.ktx2.detectSupport(renderer);
    this.restoring = this.ktx2.restoreTextures();
  }

  whenRestored(): Promise<void> { return this.restoring; }

  /** Tier change at a level load. */
  setQuality(preset: QualityPreset, caps: TextureCaps): void {
    this.preset = preset;
    this.caps = caps;
  }

  /** Mip levels skipped for a class on this tier and device. */
  skipFor(cls: TextureClass): number {
    return mipSkipFor(this.preset, cls, this.caps);
  }

  /** A GLTFLoader whose KTX2 textures use the skip of `cls` (one loader per distinct skip). */
  gltfLoader(cls: TextureClass): GLTFLoader {
    const skip = this.skipFor(cls);
    let loader = this.gltf.get(skip);
    if (!loader) {
      loader = new GLTFLoader();
      loader.setKTX2Loader(this.ktx2.withSkip(skip) as unknown as KTX2Loader);
      loader.setMeshoptDecoder(MeshoptDecoder);
      this.gltf.set(skip, loader);
    }
    return loader;
  }

  async loadGLTF(url: string, textureClass: TextureClass = 'trim'): Promise<GLTF> {
    const gltf = await this.gltfLoader(textureClass).loadAsync(url);
    const seen = new Set<number>();
    gltf.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) this.ledger.trackGeometry(mesh.geometry);
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const m of mats) {
        for (const v of Object.values(m as unknown as Record<string, unknown>)) {
          const t = v as THREE.Texture;
          if (t && t.isTexture && !seen.has(t.id)) {
            seen.add(t.id);
            this.ledger.trackTexture(t, textureClass);
          }
        }
      }
    });
    return gltf;
  }

  /**
   * `skipLevels` overrides the class table for files whose packer recorded their own per-tier skip
   * (material.json maps[].skipLevels, sky.json band/pano.skipLevels): those files ship at sizes other
   * than the §8.5 "Shipped" column, so the class's fixed skip count would land on the wrong size.
   */
  async loadKTX2(url: string, textureClass: TextureClass, skipLevels: number = this.skipFor(textureClass)): Promise<KTX2Texture> {
    const texture = await this.ktx2.loadWithSkip(url, skipLevels);
    this.ledger.trackTexture(texture, textureClass, MemoryLedger.textureBytes(texture));
    return texture;
  }

  dispose(): void {
    this.ktx2.dispose();
    this.gltf.clear();
  }
}
