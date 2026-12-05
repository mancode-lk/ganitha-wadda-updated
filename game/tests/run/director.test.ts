import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CameraDirector, createDirectorInput, type DirectorInput } from '../../src/game/camera/CameraDirector';
import { CAMERA, COUNTDOWN_TOTAL } from '../../src/game/config';
import { QUALITY_PRESETS } from '../../src/game/gfx/Quality';
import { SharedUniforms } from '../../src/game/gfx/SharedUniforms';

const H = 1 / 60;
const FOV = 76.45; // the portrait gameplay fov (fitFov at 390x844)

describe('train-impact framing', () => {
  it('keeps the fallen runner and the correct gate/parrot in frame for every wrong-lane pairing', () => {
    for (const x of [-3,-1,1,3]) for (const correctX of [-3,-1,1,3]) {
      if (x===correctX) continue;
      const r=rig('low');
      Object.assign(r.input,{dt:1/60,phase:'running',x,correctX,recoveryTime:.8});
      r.dir.update(r.input);r.camera.updateMatrixWorld();
      for(const point of [[correctX-.9,2.3,0],[correctX+.9,2.3,0],[correctX,3.9,0],[x-.4,.2,1.5],[x+.4,.2,1.5]]){
        const p=new THREE.Vector3(...point).project(r.camera);
        expect(Math.abs(p.x)).toBeLessThan(.95);
        expect(p.y).toBeLessThan(.42); // below the feedback HUD
        expect(p.y).toBeGreaterThan(-.95);
      }
      expect(r.dir.shot).toBe('recovery');
    }
  });
});

function rig(tier: 'low' | 'medium' | 'high' | 'ultra', reduce = false) {
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 390 / 844, 0.1, 260);
  const dir = new CameraDirector(camera, { preset: QUALITY_PRESETS[tier], reduceMotion: () => reduce });
  dir.setBaseFov(FOV);
  const input = createDirectorInput();
  input.x = -1;
  input.z = 0;
  return { camera, dir, input };
}

/** Plays the 2.55 s intro; returns camera positions per frame and the shots seen. */
function playIntro(r: ReturnType<typeof rig>) {
  const { camera, dir, input } = r;
  input.phase = 'countdown';
  input.intro = true;
  const pos: THREE.Vector3[] = [];
  const shots = new Set<string>();
  const cinematic = new Set<string | null>();
  for (let t = 0; t <= COUNTDOWN_TOTAL + 1e-6; t += H) {
    input.dt = H;
    input.countdownElapsed = t;
    dir.update(input);
    pos.push(camera.position.clone());
    shots.add(dir.shot);
    cinematic.add(dir.cinematic);
  }
  let cuts = 0;
  let maxStep = 0;
  for (let i = 1; i < pos.length; i++) {
    const d = pos[i].distanceTo(pos[i - 1]);
    if (d > 3) cuts++;
    else maxStep = Math.max(maxStep, d);
  }
  return { pos, shots, cinematic, cuts, maxStep };
}

const chaseOf = (x: number, z: number) => new THREE.Vector3(x * CAMERA.followX, CAMERA.offset.y, z + CAMERA.offset.z);

describe('CameraDirector intro (§16.2)', () => {
  it('Low and Medium: one crane from high in front, no cuts, landing exactly on the chase pose', () => {
    for (const tier of ['low', 'medium'] as const) {
      const r = rig(tier);
      const res = playIntro(r);
      expect([...res.shots]).toEqual(['crane']);
      expect(res.cuts).toBe(0);
      expect(res.maxStep).toBeLessThan(0.6);
      const first = res.pos[0];
      expect(first.y).toBeCloseTo(7.5, 1);
      expect(first.z).toBeLessThan(-8); // in front of the runner, looking back
      expect(res.pos[res.pos.length - 1].distanceTo(chaseOf(-1, 0))).toBeLessThan(0.02);
      expect(res.cinematic.has('intro')).toBe(true);
    }
  });

  it('High and Ultra: drone reveal, low hero dolly, crane; one cut (A to B), ends on the chase pose', () => {
    for (const tier of ['high', 'ultra'] as const) {
      const r = rig(tier);
      const res = playIntro(r);
      expect([...res.shots]).toEqual(['A', 'B', 'C']);
      expect(res.cuts).toBe(1);
      expect(res.pos[0].y).toBeGreaterThan(12); // the drone
      const bFrame = Math.round(1.2 / H);
      expect(res.pos[bFrame].y).toBeCloseTo(0.9, 2); // the hero dolly
      expect(res.pos[res.pos.length - 1].distanceTo(chaseOf(-1, 0))).toBeLessThan(0.02);
    }
  });

  it('Reduce motion: today’s countdown orbit, no cuts, no letterbox', () => {
    const r = rig('ultra', true);
    const res = playIntro(r);
    expect([...res.shots]).toEqual(['countdown']);
    expect(res.cuts).toBe(0);
    expect([...res.cinematic]).toEqual([null]);
  });
});

describe('CameraDirector gameplay rig (§16.1)', () => {
  function running(r: ReturnType<typeof rig>, patch: Partial<DirectorInput>) {
    const { dir, input } = r;
    Object.assign(input, { phase: 'running', intro: false, speed: 12, ...patch });
    return dir;
  }
  const rollOf = (camera: THREE.PerspectiveCamera): number => {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    return Math.asin(Math.max(-1, Math.min(1, up.dot(right))));
  };

  it('rolls into lane changes, but nothing moves in the last 2 s of a question', () => {
    const lane = (left: number | null) => {
      const r = rig('high');
      const dir = running(r, { questionActive: left !== null, questionLeft: left });
      let x = -1;
      let maxRoll = 0;
      for (let i = 0; i < 20; i++) {
        x += 0.1; // 6 m/s sideways
        r.input.x = x;
        r.input.dt = H;
        dir.update(r.input);
        maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.camera)));
      }
      return maxRoll;
    };
    expect(lane(null)).toBeGreaterThan(0.002);
    expect(lane(5)).toBeGreaterThan(0.002);
    expect(lane(1)).toBeLessThan(1e-4);
  });

  it('Reduce motion: no roll, no bump shake, no speed FOV', () => {
    const r = rig('high', true);
    const dir = running(r, { speed: 18, sinceBump: 0.05 });
    const a: THREE.Vector3[] = [];
    for (let i = 0; i < 5; i++) {
      r.input.dt = H;
      dir.update(r.input);
      a.push(r.camera.position.clone());
    }
    expect(r.camera.fov).toBeCloseTo(FOV, 5);
    // A steady runner: the camera settles without jitter.
    expect(a[4].distanceTo(a[3])).toBeLessThan(0.05);
  });

  it('adds the speed FOV (+0.46 deg per m/s above 11.5, at most +3)', () => {
    const r = rig('medium');
    const dir = running(r, { speed: 18 });
    r.input.dt = H;
    dir.update(r.input);
    expect(r.camera.fov).toBeCloseTo(FOV + 2.99, 1);
  });
});

describe('CameraDirector finish (§16.3)', () => {
  it('win: slow motion at the cheer, then the results framing in front of the runner', () => {
    const r = rig('high');
    Object.assign(r.input, { phase: 'finishing', finishSuccess: true, turn: 0.01, intro: false });
    const scales: number[] = [];
    for (let t = 0; t < 3; t += H) {
      r.input.dt = H;
      r.input.turn = Math.min(1, r.input.turn + H * 1.1);
      r.dir.update(r.input);
      scales.push(r.dir.timeScale);
    }
    expect(scales[5]).toBeCloseTo(0.6, 5);
    expect(scales[scales.length - 1]).toBe(1);
    expect(r.dir.cinematic).toBe('celebrate');
    expect(r.camera.position.z).toBeLessThan(-3); // in front of the runner (who runs to -z)
    expect(r.camera.position.y).toBeGreaterThan(1.2);
    expect(r.camera.position.y).toBeLessThan(2.3);
  });

  it('fail: a gentle pull-up with 20 % desaturation, reset on dispose', () => {
    const r = rig('medium');
    Object.assign(r.input, { phase: 'finishing', finishSuccess: false, turn: 0.01, intro: false });
    for (let t = 0; t < 2; t += H) {
      r.input.dt = H;
      r.input.turn = Math.min(1, r.input.turn + H * 0.8);
      r.dir.update(r.input);
    }
    expect(r.dir.cinematic).toBe('fail');
    expect(SharedUniforms.uSatPulse.value).toBeGreaterThan(0.15);
    expect(SharedUniforms.uSatPulse.value).toBeLessThanOrEqual(0.2 + 1e-6);
    r.dir.dispose();
    expect(SharedUniforms.uSatPulse.value).toBe(0);
  });
});
