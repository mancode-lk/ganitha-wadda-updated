// SkyDome (DESIGN §6.3): the camera-centred box that draws the photographic sky with
// materials/Sky.ts. It follows the camera in onBeforeRender (so it needs no update call), is drawn
// last among opaques at the far plane (z = w, LessEqual, no depth write) and is never bent.
// Textures: band.ktx2 ('skyband') and pano.ktx2 ('skypano') through gfx Loaders with sky.json's
// own per-tier skipLevels (WAVE1 G1), the IBL equirect (ibl.hdr) as the fallback above, below and
// while the band loads. The texel density of the uploaded level drives the explicit sky LOD.
import * as THREE from 'three';
import type { Loaders } from '../gfx/Loaders';
import type { MajorTier } from '../gfx/Quality';
import { createMaterial } from '../materials/MaterialFactory';
import '../materials/families';
import { skyUniformsOf, type SkyUniforms } from '../materials/Sky';
import { sunDiscCentre, type SkyData } from '../materials/skyData';

const DEG = Math.PI / 180;

export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  readonly uniforms: SkyUniforms;
  private band: THREE.Texture | null = null;
  private pano: THREE.Texture | null = null;
  private disposed = false;

  constructor() {
    this.material = createMaterial<THREE.ShaderMaterial>('SkyMaterial');
    this.uniforms = skyUniformsOf(this.material)!;
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.name = 'SkyDome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1_000_000; // last among opaques: only uncovered pixels shade the sky
    this.mesh.matrixAutoUpdate = false;
    this.mesh.onBeforeRender = (_renderer, _scene, camera) => {
      this.mesh.matrixWorld.makeTranslation(camera.matrixWorld.elements[12], camera.matrixWorld.elements[13], camera.matrixWorld.elements[14]);
      this.mesh.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, this.mesh.matrixWorld);
    };
  }

  /** Geometry and sun of a sky.json (call before or after the textures arrive). */
  configure(sky: SkyData): void {
    const u = this.uniforms;
    const b = sky.band;
    u.uBandRect.value.set(b.azimuthDeg[0] * DEG, b.azimuthDeg[1] * DEG, b.elevationDeg[0] * DEG, b.elevationDeg[1] * DEG);
    u.uFeather.value = (b.featherDeg || 3) * DEG;
    u.uPanoEl.value.set(sky.pano.elevationDeg[0] * DEG, sky.pano.elevationDeg[1] * DEG);
    u.uEncExposure.value = sky.encoding.exposure;
    const disc = sky.sun.disc.visible ? sunDiscCentre(sky) : [0, 0, 0];
    u.uSunDisc.value.set(disc[0], disc[1], disc[2]);
    u.uSunRadius.value = sky.sun.disc.radiusDeg * DEG;
    u.uLimbU.value = sky.sun.disc.limbU;
    u.uGlowIntensity.value = sky.sun.glow.intensity;
    u.uGlowPower.value = sky.sun.glow.power;
    const h = sky.fog.horizonColor;
    u.uSkyFallback.value.setRGB(h[0], h[1], h[2]);
  }

  /** The IBL equirect (HalfFloat DataTexture, flipY) as the fallback sky. */
  setIbl(tex: THREE.Texture | null): void {
    this.uniforms.uIbl.value = tex ?? this.uniforms.uIbl.value;
    this.uniforms.uHave.value.z = tex ? 1 : 0;
  }

  /** Loads band and panorama for the tier (sky.json skip levels). Resolves when both settled. */
  async loadTextures(folderUrl: string, sky: SkyData, loaders: Loaders, major: MajorTier): Promise<void> {
    const load = async (file: string, cls: 'skyband' | 'skypano', skip: number): Promise<THREE.Texture | null> => {
      try {
        const t = await loaders.loadKTX2(`${folderUrl}${file}`, cls, skip);
        t.wrapS = cls === 'skypano' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        t.anisotropy = 1;
        t.name = `${folderUrl}${file}`;
        return t;
      } catch (e) {
        console.warn('[sky] texture failed', `${folderUrl}${file}`, e);
        return null;
      }
    };
    const [band, pano] = await Promise.all([
      load(sky.band.file, 'skyband', sky.band.skipLevels[major]),
      load(sky.pano.file, 'skypano', sky.pano.skipLevels[major]),
    ]);
    if (this.disposed) {
      band?.dispose();
      pano?.dispose();
      return;
    }
    this.setBand(band, sky);
    this.setPano(pano, sky);
  }

  setBand(tex: THREE.Texture | null, sky: SkyData): void {
    this.band?.dispose();
    this.band = tex;
    const u = this.uniforms;
    if (!tex) {
      u.uHave.value.x = 0;
      return;
    }
    const img = tex.image as { width: number; height: number };
    const az = (sky.band.azimuthDeg[1] - sky.band.azimuthDeg[0]) * DEG;
    const el = (sky.band.elevationDeg[1] - sky.band.elevationDeg[0]) * DEG;
    u.uBandTexPerRad.value.set(img.width / az, img.height / el);
    u.uBand.value = tex;
    u.uHave.value.x = 1;
  }

  setPano(tex: THREE.Texture | null, sky: SkyData): void {
    this.pano?.dispose();
    this.pano = tex;
    const u = this.uniforms;
    if (!tex) {
      u.uHave.value.y = 0;
      return;
    }
    const img = tex.image as { width: number; height: number };
    const el = (sky.pano.elevationDeg[1] - sky.pano.elevationDeg[0]) * DEG;
    u.uPanoTexPerRad.value.set(img.width / (2 * Math.PI), img.height / el);
    u.uPano.value = tex;
    u.uHave.value.y = 1;
  }

  dispose(): void {
    this.disposed = true;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.band?.dispose();
    this.pano?.dispose();
    this.band = null;
    this.pano = null;
  }
}
