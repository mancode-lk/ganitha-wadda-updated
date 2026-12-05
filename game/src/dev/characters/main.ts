// Runner contact-sheet page (WP06; scripts/contact-sheet.mjs --characters drives it):
//   dev/characters.html?runner=navi|tharu|kavi&lod=0..3&view=gameplay|closeup&morph=none|blink|smile|fist
// One runner on a ground plane, at a fixed LOD, in the gameplay camera (behind, as in a run, with the
// shadow proxy casting on layer 1) or a face close-up, with one morph at 1.0. window.__charSheet
// reports the triangles drawn and ready = true once the frame is final.
import * as THREE from 'three';
import { Stage, fitFov, type SceneController } from '../../game/Stage';
import { createRunner, RUNNER_MODELS, type RunnerCharacter, type RunnerId } from '../../game/characters';
import { CAMERA } from '../../game/config';

const params = new URLSearchParams(location.search);
const runnerId = (params.get('runner') ?? 'navi') as RunnerId;
const lod = Math.max(0, Math.min(3, Number(params.get('lod') ?? 0)));
const view = params.get('view') === 'closeup' ? 'closeup' : 'gameplay';
const morph = params.get('morph') ?? 'none';
const morphs = params.get('morphs');
// rim=0..1 and fill=N set the runner's fresnel rim and camera fill (gameplay: rim 1, fill 0.25-1.5);
// cam=x,y,z&look=x,y,z place the close-up camera (metres, the runner's height is RUNNER_MODELS[runner].height).
const rim = params.get('rim');
const fill = params.get('fill');
const camAt = params.get('cam')?.split(',').map(Number);
const lookAt = params.get('look')?.split(',').map(Number);

const MORPH_NAMES: Record<string, string> = { blink: 'Blink', smile: 'Smile', fist: 'Fist' };

class SheetScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.05, 200);
  readonly environmentIntensity = 0.45;
  runner: RunnerCharacter | null = null;
  private readonly sun = new THREE.DirectionalLight('#fff2dc', 2.6);

  constructor() {
    this.scene.background = new THREE.Color('#9fc4d8');
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#8c9a7c', roughness: 0.95 }));
    ground.receiveShadow = true;
    this.scene.add(ground, new THREE.HemisphereLight('#eaf4ff', '#6b5a48', 1.1));
    this.sun.position.set(-3, 7, 4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 20 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    // Gameplay: the proxy (layer 1) casts, as with the render core's shadow rig; close-up: the meshes.
    this.sun.shadow.camera.layers.set(view === 'gameplay' ? 1 : 0);
    this.scene.add(this.sun, this.sun.target);
  }

  async load(): Promise<void> {
    // Menu-style materials (no world lighting rig here), the requested LOD, and in the gameplay view
    // the run's shadow setup: only the layer-1 proxy casts.
    const runner = await createRunner(runnerId);
    this.runner = runner;
    runner.root.rotation.y = view === 'gameplay' ? Math.PI : 0.25;
    runner.setLoop('idle', 0);
    runner.lod.setLevel(lod);
    runner.setShadowCasting(view === 'gameplay' ? 'proxy' : 'meshes');
    if (rim !== null) runner.shading.setRim(Number(rim));
    if (fill !== null) runner.shading.setFill(Number(fill));
    this.scene.add(runner.root);
    // Settle the idle pose, then hold one morph at 1.0 (no more updates: the face layer would ease it).
    for (let i = 0; i < 20; i++) runner.update(1 / 60);
    // morphs=Smile:1,Happy:1,HappyEyes:0.8 (any target names) overrides morph=...; morphs=none zeroes all.
    const mix: Record<string, number> = {};
    if (morphs !== null) {
      for (const item of morphs.split(',')) {
        const [name, value] = item.split(':');
        if (name && name !== 'none') mix[name] = Number(value ?? 1);
      }
    } else if (MORPH_NAMES[morph]) {
      mix[MORPH_NAMES[morph]] = 1;
    }
    if (morphs !== null || MORPH_NAMES[morph]) {
      runner.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.morphTargetDictionary || !m.morphTargetInfluences) return;
        m.morphTargetInfluences.fill(0);
        for (const [name, value] of Object.entries(mix)) {
          const i = m.morphTargetDictionary[name];
          if (i !== undefined) m.morphTargetInfluences[i] = value;
        }
      });
    }
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.fov = view === 'gameplay' ? fitFov(this.camera.aspect, CAMERA.fov, CAMERA.minHorizontalFov) : 24;
    this.camera.updateProjectionMatrix();
    this.place();
  }

  private place(): void {
    const h = RUNNER_MODELS[runnerId].height;
    if (view === 'gameplay') {
      this.camera.position.set(0, CAMERA.offset.y, CAMERA.offset.z);
      this.camera.lookAt(0, CAMERA.lookHeight, -CAMERA.lookAhead);
    } else if (camAt?.length === 3 && lookAt?.length === 3) {
      this.camera.position.set(camAt[0], camAt[1], camAt[2]);
      this.camera.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    } else {
      this.camera.position.set(0.25, h * 0.78, 2.4);
      this.camera.lookAt(0, h * 0.74, 0);
    }
  }

  update(): void {
    this.place();
  }
}

async function main(): Promise<void> {
  const label = document.getElementById('label')!;
  const stage = new Stage(document.getElementById('stage') as HTMLDivElement);
  const host = stage.gfx;
  host.prepareLevel();
  const sheet = new SheetScene();
  await sheet.load();
  await host.warmUp(sheet.scene, sheet.camera, null);
  stage.setController(sheet);
  stage.start();
  await new Promise((r) => setTimeout(r, 600));
  const tris = sheet.runner?.lod.triangles ?? 0;
  label.textContent = `${runnerId}  LOD${lod}  ${view}${morph !== 'none' ? `  ${MORPH_NAMES[morph] ?? morph} 1.0` : ''}\n${Math.round(tris).toLocaleString()} tris (LOD'd primitives)`;
  (window as unknown as Record<string, unknown>).__charSheet = { ready: true, tris, tier: host.tier, perf: host.perf() };
}

void main().catch((e) => {
  console.error(e);
  (window as unknown as Record<string, unknown>).__charSheet = { ready: true, error: String(e) };
});
