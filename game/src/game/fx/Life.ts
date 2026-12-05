// Ambient life (DESIGN §10 'Life', §15): flocks, butterflies, falling leaves, dragonflies, kites, gulls,
// drones, comets... as shader-animated loops on the fx program (fx/shader.ts life modes). The CPU
// writes every instance once at load; per frame it only sets the clock, the runner's z (the window
// the paths wrap into) and the camera-to-gate volume (R4). Paths are built outside the volume
// (fx/lifePaths.ts, checked by tests/fx); the shader also hides anything inside it during a question.
//
// Budget: the instances are reserved out of the particle cap (Particles.reserveLife) and thinned by
// the Dynres ladder's lifeScale (inactive records collapse in the shader, §4.4 step 5).
import type { RunFrame } from '../run/types';
import { FxUniforms, blankRecord, linearColor, type ParticleSystem, type ParticleRecord, type Particles } from './Particles';
import { LIFE_MODE, LIFE_WINDOW, buildLifeInstances, speciesFor, type LifeInstance } from './lifePaths';

export interface LifeOptions {
  zone: string;
  /** world.json 'life' block (WP07 format) or null for the defaults. */
  life?: unknown;
  /** Share of the particle cap life may take (default 0.35). */
  maxShare?: number;
  seed?: number;
}

export class Life {
  private readonly systems: Array<{ sys: ParticleSystem; count: number }> = [];
  readonly instances: LifeInstance[];
  private scale = 1;

  constructor(
    private readonly particles: Particles,
    opts: LifeOptions,
  ) {
    const species = speciesFor(opts.zone, opts.life ?? null);
    let all = buildLifeInstances(species, opts.seed ?? 7);
    // Never more than a share of the tier's cap (Low: 300 x 0.35 = 105).
    const maxN = Math.floor(particles.cap * (opts.maxShare ?? 0.35));
    if (all.length > maxN) all = thin(all, maxN);
    this.instances = all;
    const byBlend: Record<'alpha' | 'add', LifeInstance[]> = { alpha: [], add: [] };
    for (const i of all) byBlend[i.blend].push(i);
    for (const [blend, list] of Object.entries(byBlend) as Array<['alpha' | 'add', LifeInstance[]]>) {
      if (!list.length) continue;
      // Life modes already share the event particle shader/material. Reserve a persistent prefix
      // instead of allocating a separate draw per blend mode; life still precedes event instances.
      const sys = blend === 'add' ? particles.add : particles.alpha;
      const records: ParticleRecord[] = [];
      const r = blankRecord();
      for (const i of shuffle(list, opts.seed ?? 7)) {
        const c = linearColor(i.color);
        r.x = i.x0;
        r.y = i.y0;
        r.z = i.z0;
        r.t0 = 0;
        r.vx = i.vx;
        r.vy = i.vy;
        r.vz = i.vz;
        r.life = i.w; // aV.w: flyer wrap half width / fall height
        r.size = i.size;
        r.sizeEnd = 1;
        r.rot = i.rot;
        r.spin = i.spin;
        r.gravity = i.ampX; // aF.x
        r.drag = i.ampY; // aF.y
        r.sway = i.freq; // aF.z
        r.flutterHz = i.flapHz; // aF.w
        r.r0 = r.r1 = c.r * (blend === 'add' ? 1.6 : 1);
        r.g0 = r.g1 = c.g * (blend === 'add' ? 1.6 : 1);
        r.b0 = r.b1 = c.b * (blend === 'add' ? 1.6 : 1);
        r.a0 = r.a1 = blend === 'add' ? 0.9 : 1;
        r.cell = i.cell;
        r.frames = i.frames;
        r.seed = i.seed;
        r.mode = LIFE_MODE[i.kind];
        r.fadeIn = LIFE_WINDOW.length; // aE.x
        r.fadeOut = LIFE_WINDOW.behind; // aE.y
        r.stretch = LIFE_WINDOW.farFade; // aE.z
        r.anchor = 0;
        r.soft = i.soft;
        records.push({ ...r });
      }
      sys.setPersistent(records);
      sys.flush(0);
      this.systems.push({ sys, count: list.length });
    }
    particles.reserveLife(all.length);
  }

  get count(): number {
    return this.instances.length;
  }

  /** Dynres ladder lifeScale; collapse inactive life without disturbing the shared event ring. */
  setScale(lifeScale: number): void {
    if (lifeScale === this.scale) return;
    this.scale = lifeScale;
    let total = 0;
    for (const { sys, count } of this.systems) {
      const n = Math.max(0, Math.round(count * lifeScale));
      sys.setPersistentCount(n);
      total += n;
    }
    this.particles.reserveLife(total);
  }

  update(frame: RunFrame, cameraZ: number): void {
    const u = FxUniforms;
    u.uLifeTime.value = frame.time;
    u.uLifeOriginZ.value = frame.runnerPos.z;
    if (frame.questionActive && frame.gateRowZ !== null) {
      // zNear = the camera side, zFar = the gate row (the volume between them, §9.2)
      u.uGateVol.value.set(5.2, Math.max(cameraZ, frame.gateRowZ) + 1, Math.min(cameraZ, frame.gateRowZ) - 1, 1);
    } else {
      u.uGateVol.value.w = 0;
    }
  }

  dispose(): void {
    for (const { sys } of this.systems) { sys.setPersistent([]); sys.flush(this.particles.time); }
    this.systems.length = 0;
    this.particles.reserveLife(0);
  }
}

/** Keeps n of the instances, spread over every species (every k-th). */
function thin<T>(list: T[], n: number): T[] {
  if (n <= 0) return [];
  const step = list.length / n;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(list[Math.floor(i * step)]);
  return out;
}

/** Deterministic shuffle, so the ladder's instance-count cut thins every species evenly. */
function shuffle<T>(list: T[], seed: number): T[] {
  const a = list.slice();
  let s = seed >>> 0 || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
