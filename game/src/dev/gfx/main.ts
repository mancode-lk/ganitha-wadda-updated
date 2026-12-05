// dev/gfx.html: the render-core test scene (DESIGN §21 P0; WP02 step 6). Dev server only.
//   Scene     instanced boxes and a ground on the shadow caster layer, a KTX2 texture made by
//             Ktx2Fixture (each mip level has its own colour, so the tier's skip is visible), a Basis
//             KTX2 from public/common/materials when present, the skinned runner (createRunner), and a
//             gate-card overlay half hidden behind a box (CardOverlay: hardware depth on Direct, the
//             manual depth test against the composer depth on Composer).
//   Panel     PerfHud; tier buttons (reload with ?tier=), in-place switches through prepareLevel()
//             (recreate() when the pipeline changes), DOF toggle, ladder walk, context-loss test.
//   ?walk=1   scripted ladder walk: window.__gfxWalk = { before, steps[{programs}], after, identical }.
//   ?loss=1   forces a context loss: window.__gfxLoss = { before, after, events, recreated }.
import * as THREE from 'three';
import { Stage, type SceneController } from '../../game/Stage';
import { createRunner, type RunnerCharacter } from '../../game/characters';
import { CARD_DEPTH_GLSL } from '../../game/gfx/CardOverlay';
import { ladderStages } from '../../game/gfx/Dynres';
import { makeKtx2Fixture } from '../../game/gfx/Ktx2Fixture';
import { TIERS, type GraphicsPreference } from '../../game/gfx/Quality';
import type { RenderHost } from '../../game/gfx/RenderHost';

const params = new URLSearchParams(location.search);
const logEl = document.getElementById('log') as HTMLPreElement;
const panel = document.getElementById('panel') as HTMLDivElement;

function log(...parts: unknown[]): void {
  const line = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  console.info('[gfx-test]', line);
  logEl.textContent = `${line}\n${logEl.textContent ?? ''}`.slice(0, 6000);
}

function frames(n: number): Promise<void> {
  return new Promise((resolve) => {
    let left = n;
    const step = (): void => {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

async function waitFor(test: () => boolean, timeoutMs: number): Promise<boolean> {
  const t0 = performance.now();
  while (!test()) {
    if (performance.now() - t0 > timeoutMs) return false;
    await frames(1);
  }
  return true;
}

function placeholderTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function cardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 368;
  c.height = 260;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0a1628';
  g.beginPath();
  g.roundRect(4, 4, 360, 252, 40);
  g.fill();
  g.strokeStyle = 'rgba(90, 215, 255, 0.4)';
  g.lineWidth = 4;
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = '700 190px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('7', 184, 140);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class GfxTestScene implements SceneController {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.25, 1200);
  readonly overlay = new THREE.Scene();
  readonly environmentIntensity = 0.6;
  private runner: RunnerCharacter | null = null;
  private readonly runnerPos = new THREE.Vector3();
  private readonly look = new THREE.Vector3(0, 1.6, -2.5);
  private readonly cardMaterial: THREE.ShaderMaterial;
  private readonly fixtureMaterial: THREE.MeshStandardMaterial;
  private readonly basisMaterial: THREE.MeshStandardMaterial;
  private angle = 0;
  info: Record<string, unknown> = {};

  constructor(private readonly host: RenderHost) {
    this.scene.background = new THREE.Color('#9fd8f0');
    this.scene.add(new THREE.HemisphereLight('#dff3ff', '#8f6c4a', 0.7));

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7aa860', roughness: 0.92 }));
    ground.receiveShadow = true;
    this.scene.add(ground);

    // 24 x 24 instanced boxes around an open centre; they cast on caster layer 1.
    const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.1 }), 576);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let i = 0;
    for (let gx = 0; gx < 24; gx++) {
      for (let gz = 0; gz < 24; gz++) {
        const x = (gx - 11.5) * 2.2;
        const z = (gz - 11.5) * 2.2 - 6;
        const open = Math.abs(x) < 3.5 && z > -10 && z < 6;
        dummy.position.set(open ? x * 4 : x, 0.4 + ((gx * 7 + gz * 3) % 5) * 0.15, open ? z - 40 : z);
        dummy.rotation.set(0, (gx * 13 + gz * 7) * 0.1, 0);
        dummy.updateMatrix();
        boxes.setMatrixAt(i, dummy.matrix);
        boxes.setColorAt(i, color.setHSL(((gx * 24 + gz) % 37) / 37, 0.55, 0.6));
        i++;
      }
    }
    boxes.castShadow = true;
    boxes.receiveShadow = true;
    boxes.layers.enable(1);
    this.scene.add(boxes);

    // A box between the camera and the gate card: the card must be hidden behind it on every tier.
    const blocker = new THREE.Mesh(new THREE.BoxGeometry(1, 1.2, 1), new THREE.MeshStandardMaterial({ color: '#f2c94c', roughness: 0.4 }));
    blocker.position.set(0.75, 2.45, -3.2);
    blocker.castShadow = true;
    blocker.layers.enable(1);
    this.scene.add(blocker);

    // KTX2 panels: the fixture (mip colour shows the skip) and a real Basis file.
    this.fixtureMaterial = new THREE.MeshStandardMaterial({ map: placeholderTexture(), roughness: 0.8 });
    const fixture = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), this.fixtureMaterial);
    fixture.position.set(-3.2, 1.6, -5);
    fixture.rotation.y = 0.35;
    this.scene.add(fixture);
    this.basisMaterial = new THREE.MeshStandardMaterial({ map: placeholderTexture(), roughness: 0.8 });
    const basis = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), this.basisMaterial);
    basis.position.set(3.4, 1.6, -5.5);
    basis.rotation.y = -0.35;
    this.scene.add(basis);

    // The gate card overlay.
    this.cardMaterial = new THREE.ShaderMaterial({
      name: 'TestGateCard',
      defines: host.composer ? { MANUAL_DEPTH: '' } : {},
      uniforms: { map: { value: cardTexture() }, ...host.cardOverlay.uniforms },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vViewZ;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewZ = mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        #ifdef MANUAL_DEPTH
        ${CARD_DEPTH_GLSL}
        #endif
        uniform sampler2D map;
        varying vec2 vUv;
        varying float vViewZ;
        void main() {
          #ifdef MANUAL_DEPTH
          if (cardSceneViewZ(gl_FragCoord.xy) > vViewZ + 0.05) discard;
          #endif
          gl_FragColor = texture2D(map, vUv);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const card = new THREE.Mesh(new THREE.PlaneGeometry(1.84, 1.3), this.cardMaterial);
    card.position.set(0, 2.5, -6);
    card.renderOrder = 1000;
    this.overlay.add(card);

    this.attachRig();
    host.onChange((c) => {
      if (c.kind === 'contextlost') return;
      // A pipeline switch changes the card's depth test; the rig may have been replaced.
      const manual = this.host.composer !== null;
      if (manual !== ('MANUAL_DEPTH' in this.cardMaterial.defines)) {
        this.cardMaterial.defines = manual ? { MANUAL_DEPTH: '' } : {};
        this.cardMaterial.needsUpdate = true;
      }
      this.attachRig();
      // KTX2LoaderTiered drops mip data after upload: a new context needs the files again (the
      // contract for every pack owner).
      if (c.kind === 'recreate') void this.loadTextures();
    });
  }

  private attachRig(): void {
    const rig = this.host.shadowRig;
    rig.attach(this.scene);
    rig.setSun(new THREE.Vector3(-0.45, 0.8, 0.4), '#fff1d6', 2.4);
  }

  /** The two KTX2 panels (again after a context recreation). */
  async loadTextures(): Promise<void> {
    const loaders = this.host.loaders;
    const skip = loaders.skipFor('terrain');
    const url = URL.createObjectURL(new Blob([makeKtx2Fixture({ width: 512, height: 512 })]));
    const fixture = await loaders.ktx2.loadWithSkip(url, skip);
    URL.revokeObjectURL(url);
    fixture.wrapS = fixture.wrapT = THREE.RepeatWrapping;
    this.fixtureMaterial.map?.dispose();
    this.fixtureMaterial.map = fixture;
    this.info.fixture = { skip, width: (fixture.image as { width: number }).width, levels: fixture.mipmaps?.length };
    try {
      const basis = await loaders.loadKTX2('./common/materials/clay_roof_tiles_02/albedo_rough.ktx2', 'prop');
      basis.wrapS = basis.wrapT = THREE.RepeatWrapping;
      this.basisMaterial.map?.dispose();
      this.basisMaterial.map = basis;
      this.info.basis = { skip: loaders.skipFor('prop'), width: (basis.image as { width: number }).width, format: basis.format, levels: basis.mipmaps?.length };
    } catch (e) {
      this.info.basis = `not loaded: ${String(e)}`;
    }
  }

  async load(): Promise<void> {
    await this.loadTextures();
    try {
      const runner = await createRunner('navi');
      runner.root.rotation.y = 0.2;
      runner.setLoop('run', 0);
      runner.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.layers.enable(1);
      });
      this.scene.add(runner.root);
      this.runner = runner;
    } catch (e) {
      this.info.runner = `not loaded: ${String(e)}`;
    }
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    this.angle += dt * 0.25;
    const a = Math.sin(this.angle) * 0.5;
    this.camera.position.set(Math.sin(a) * 9, 4.2, Math.cos(a) * 9);
    this.camera.lookAt(this.look);
    this.runner?.update(dt);
    this.host.shadowRig.follow(this.runnerPos);
  }
}

async function ladderWalk(host: RenderHost): Promise<unknown> {
  const r = host.renderer;
  const programs = (): number => r.info.programs?.length ?? 0;
  await frames(90);
  const composer = host.composer !== null;
  const order = ladderStages(composer);
  const result = {
    tier: host.tier,
    pipeline: host.preset.pipeline,
    before: programs(),
    steps: [] as Array<Record<string, unknown>>,
    after: 0,
    identical: false,
    stages: order,
  };
  const record = (k: number): void => {
    result.steps.push({
      level: k,
      stage: host.dynres.applied[host.dynres.applied.length - 1] ?? null,
      ladderStep: host.dynres.ladderStep,
      programs: programs(),
      draws: r.info.render.calls,
      shadowMap: host.shadowRig.sunLight.shadow?.mapSize.x ?? 0,
      divisor: host.pacer.divisor,
      ao: host.composer?.dof.uniforms.get('aoEnabled')?.value ?? null,
      bloomLevels: host.composer?.bloom.mipmapBlurPass.levels ?? null,
    });
  };
  for (let k = 1; k <= order.length; k++) {
    host.dynres.setLadderLevel(k);
    await frames(30);
    record(k);
  }
  for (let k = order.length - 1; k >= 0; k--) {
    host.dynres.setLadderLevel(k);
    await frames(30);
    record(k);
  }
  result.after = programs();
  result.identical = result.after === result.before && result.steps.every((s) => s.programs === result.before);
  return result;
}

async function lossTest(host: RenderHost): Promise<unknown> {
  await frames(60);
  const before = { tier: host.tier, pipeline: host.preset.pipeline };
  const canvas = host.canvas;
  const events: string[] = [];
  const off = host.onChange((c) => events.push(`${c.kind}:${c.reason}:${c.tier}`));
  host.renderer.forceContextLoss();
  const recreated = await waitFor(() => !host.isContextLost && host.canvas !== canvas, 8000);
  await frames(90);
  off();
  const p = host.perf();
  return { before, after: { tier: host.tier, pipeline: host.preset.pipeline }, events, recreated, framesAfter: p.frames, fps: p.fps, demotions: p.demotions };
}

async function main(): Promise<void> {
  const stage = new Stage(document.getElementById('stage') as HTMLDivElement);
  const host = stage.gfx;
  host.showHud();
  host.prepareLevel(); // this page is a "level": pixel budget, DRS, ladder
  const test = new GfxTestScene(host);
  await test.load();
  await host.warmUp(test.scene, test.camera, test.overlay);
  stage.setController(test);
  stage.start();
  log('ready', { tier: host.tier, pipeline: host.preset.pipeline, ...test.info });
  (window as unknown as Record<string, unknown>).__gfxTest = { stage, host, test };

  const reloadWith = (key: string, value: string | null): void => {
    const q = new URLSearchParams(location.search);
    if (value === null) q.delete(key);
    else q.set(key, value);
    location.search = q.toString();
  };
  const button = (label: string, fn: () => void, on = false): void => {
    const b = document.createElement('button');
    b.textContent = label;
    if (on) b.className = 'on';
    b.onclick = fn;
    panel.appendChild(b);
  };
  for (const t of TIERS) button(t, () => reloadWith('tier', t), host.tier === t);
  const inPlace: Array<[string, GraphicsPreference]> = [
    ['=battery', 'battery'],
    ['=balanced', 'balanced'],
    ['=beautiful', 'beautiful'],
    ['=ultra', 'ultra'],
  ];
  for (const [label, pref] of inPlace) {
    button(label, () => {
      host.setGraphicsPreference(pref);
      const q = host.prepareLevel();
      void host.warmUp(test.scene, test.camera, test.overlay).then(() => log('in-place', pref, q));
    });
  }
  let dof = false;
  button('DOF', () => {
    dof = !dof;
    host.composer?.setDof(dof, 9, 2.8);
    log('dof', dof, host.composer ? 'composer' : 'direct: no DOF');
  });
  button('walk', () => void ladderWalk(host).then((r) => log('walk', r)));
  button('lose ctx', () => void lossTest(host).then((r) => log('loss', r)));

  if (params.get('walk') === '1') {
    const r = await ladderWalk(host);
    (window as unknown as Record<string, unknown>).__gfxWalk = r;
    log('walk', r);
  }
  if (params.get('loss') === '1') {
    const r = await lossTest(host);
    (window as unknown as Record<string, unknown>).__gfxLoss = r;
    log('loss', r);
  }
}

void main().catch((e) => {
  log('failed', String(e));
  console.error(e);
});
