// Ambient life (DESIGN §10 'Life' blocks, §15): species per world turned into looping, shader-animated
// paths (no CPU boids). Pure: this module builds the instances (deterministic per seed) and mirrors
// the GLSL path functions of fx/shader.ts, so tests can prove that no path ever enters the
// camera-to-gate volume (R4: |x| <= 5.2 m, y <= 5.5 m) — paths are built outside it by construction,
// and the shader also hides any instance that would be inside while a question is active.
//
// Instances live in a window around the runner (L m ahead incl. B m behind): the z of a path wraps,
// so the same few dozen creatures keep the whole run alive. world.json 'life' (WP07) overrides counts.
import { CELL } from './defs';

export type LifeKind = 'flyer' | 'flutter' | 'fall' | 'drift';

export interface LifeSpecies {
  name: string;
  kind: LifeKind;
  count: number;
  /** First atlas cell and flipbook frames (1 = fixed). */
  cell: number;
  frames: number;
  colors: string[];
  blend: 'alpha' | 'add';
  size: [number, number];
  /** |x| range of the path centre (both sides of the track). */
  absX: [number, number];
  y: [number, number];
  /** Flyers: speed along x (m/s, random sign) and z; flutter/drift/fall: path amplitude. */
  speed?: [number, number];
  speedZ?: [number, number];
  ampX?: number;
  ampY?: number;
  freq?: [number, number];
  /** Wing beats (Hz) or blink rate (drift). */
  flapHz?: [number, number];
  /** Fall: fall speed (m/s) and drop height (m). */
  fallSpeed?: [number, number];
  height?: [number, number];
  spin?: [number, number];
  /** Flock: instances share a centre and spread around it (m). */
  flockSize?: number;
  flockSpread?: number;
  soft?: boolean;
}

export interface LifeWindow {
  /** Window length (m) including `behind`. */
  length: number;
  behind: number;
  farFade: number;
}

export const LIFE_WINDOW: LifeWindow = { length: 150, behind: 15, farFade: 30 };

/** The camera-to-gate volume life must never enter (R4, §9.2). */
export const GATE_VOLUME = { halfX: 5.2, yMax: 5.5 } as const;
/** Paths keep this much extra clearance from the volume. */
export const LIFE_CLEARANCE = 0.5;

export interface LifeInstance {
  kind: LifeKind;
  blend: 'alpha' | 'add';
  x0: number;
  y0: number;
  z0: number;
  vx: number;
  vy: number;
  vz: number;
  /** Flyer: half width of the x wrap; fall: drop height. */
  w: number;
  size: number;
  rot: number;
  spin: number;
  ampX: number;
  ampY: number;
  freq: number;
  flapHz: number;
  color: string;
  cell: number;
  frames: number;
  seed: number;
  soft: boolean;
}

const C = CELL;

/** §10 Life defaults per world (WP07's world.json 'life' block overrides the Jungle counts). */
export const LIFE_DEFAULTS: Record<string, LifeSpecies[]> = {
  jungle: [
    { name: 'parrots', kind: 'flyer', count: 24, flockSize: 12, flockSpread: 7, cell: C.bird, frames: 4, colors: ['#4FB848', '#62C452', '#3FA544'], blend: 'alpha', size: [0.4, 0.5], absX: [0, 40], y: [14, 30], speed: [6, 9], speedZ: [-2, 2], ampY: 1.2, freq: [0.4, 0.8], flapHz: [6, 8] },
    { name: 'hornbills', kind: 'flyer', count: 2, flockSize: 2, flockSpread: 2.5, cell: C.bird, frames: 4, colors: ['#6E6A62'], blend: 'alpha', size: [0.85, 0.95], absX: [10, 40], y: [18, 26], speed: [4, 5], speedZ: [-1, 1], ampY: 0.8, freq: [0.3, 0.4], flapHz: [2.5, 3.2] },
    { name: 'butterflies', kind: 'flutter', count: 12, cell: C.butterfly, frames: 4, colors: ['#FFB23E', '#FFE15A', '#7FB8FF', '#FF9AD2'], blend: 'alpha', size: [0.2, 0.26], absX: [7.2, 11], y: [0.6, 1.4], ampX: 0.8, ampY: 0.9, freq: [0.5, 0.9], flapHz: [8, 11] },
    { name: 'leaves', kind: 'fall', count: 40, cell: C.leaf, frames: 1, colors: ['#7DA343', '#A7B84A', '#C7A84A', '#8F6E3A'], blend: 'alpha', size: [0.14, 0.2], absX: [6.6, 16], y: [8, 12], ampX: 0.6, freq: [0.8, 1.4], fallSpeed: [0.7, 1.1], height: [7, 11], spin: [-2.5, 2.5] },
    { name: 'dragonflies', kind: 'flutter', count: 8, cell: C.dragonfly, frames: 2, colors: ['#5FC0B8', '#4F9FD8'], blend: 'alpha', size: [0.18, 0.22], absX: [8.5, 14], y: [0.5, 1.2], ampX: 1.4, ampY: 0.4, freq: [0.7, 1.2], flapHz: [24, 30] },
  ],
  beach: [
    { name: 'gulls', kind: 'flyer', count: 10, flockSize: 2, flockSpread: 6, cell: C.gull, frames: 1, colors: ['#F4F4F0', '#E8E9E6'], blend: 'alpha', size: [0.6, 0.75], absX: [0, 50], y: [10, 22], speed: [3, 5], speedZ: [-1.5, 1.5], ampY: 1.6, freq: [0.25, 0.45], flapHz: [0, 0] },
    { name: 'kites', kind: 'drift', count: 3, cell: C.kite, frames: 1, colors: ['#FF6FA0', '#FFC94A', '#8F7BFF'], blend: 'alpha', size: [1.3, 1.6], absX: [22, 38], y: [15, 22], ampX: 1.2, ampY: 1.0, freq: [0.35, 0.6], flapHz: [0, 0] },
    { name: 'spray', kind: 'drift', count: 6, cell: C.spray, frames: 1, colors: ['#FFFFFF'], blend: 'alpha', size: [1.2, 1.8], absX: [36, 44], y: [0.6, 1.2], ampX: 0.6, ampY: 0.4, freq: [0.8, 1.2], flapHz: [1.6, 2.2] },
  ],
  city: [
    { name: 'pigeons', kind: 'flyer', count: 12, flockSize: 6, flockSpread: 4, cell: C.bird, frames: 4, colors: ['#8A8E96', '#6F737B'], blend: 'alpha', size: [0.32, 0.4], absX: [0, 30], y: [9, 18], speed: [6, 8], speedZ: [-2, 2], ampY: 0.8, freq: [0.4, 0.7], flapHz: [7, 9] },
    { name: 'crows', kind: 'flyer', count: 4, flockSize: 2, flockSpread: 3, cell: C.bird, frames: 4, colors: ['#2C2C30'], blend: 'alpha', size: [0.42, 0.5], absX: [10, 35], y: [12, 20], speed: [4, 6], speedZ: [-1, 1], ampY: 1, freq: [0.3, 0.5], flapHz: [4, 5] },
    { name: 'kites', kind: 'drift', count: 5, cell: C.kite, frames: 1, colors: ['#FF6FA0', '#FFC94A', '#8F7BFF', '#5FD08A', '#FF9B4A'], blend: 'alpha', size: [1.1, 1.4], absX: [16, 34], y: [16, 26], ampX: 1, ampY: 1, freq: [0.35, 0.6], flapHz: [0, 0] },
  ],
  'tea-hills': [
    { name: 'mynas', kind: 'flyer', count: 16, flockSize: 8, flockSpread: 5, cell: C.bird, frames: 4, colors: ['#4B3A2C', '#5A4636'], blend: 'alpha', size: [0.34, 0.42], absX: [0, 40], y: [10, 22], speed: [6, 8], speedZ: [-2, 2], ampY: 1, freq: [0.4, 0.7], flapHz: [7, 9] },
    { name: 'butterflies', kind: 'flutter', count: 10, cell: C.butterfly, frames: 4, colors: ['#FFFFFF', '#FFE15A', '#FFB23E'], blend: 'alpha', size: [0.18, 0.24], absX: [7.2, 11], y: [0.6, 1.4], ampX: 0.8, ampY: 0.9, freq: [0.5, 0.9], flapHz: [8, 11] },
    { name: 'petals', kind: 'fall', count: 20, cell: C.petal, frames: 1, colors: ['#FFFFFF', '#FFE6F0'], blend: 'alpha', size: [0.08, 0.12], absX: [6.6, 14], y: [6, 9], ampX: 0.5, freq: [0.8, 1.4], fallSpeed: [0.5, 0.8], height: [5, 8], spin: [-3, 3] },
  ],
  space: [
    { name: 'comets', kind: 'flyer', count: 2, flockSize: 1, flockSpread: 0, cell: C.glow, frames: 1, colors: ['#E8F0FF'], blend: 'add', size: [3, 4], absX: [0, 200], y: [70, 120], speed: [28, 36], speedZ: [-2, 2], ampY: 0, freq: [0.1, 0.1], flapHz: [0, 0] },
    { name: 'drones', kind: 'drift', count: 6, cell: C.glow, frames: 1, colors: ['#FFB86B', '#B48CFF'], blend: 'add', size: [0.5, 0.7], absX: [9, 22], y: [6.5, 11], ampX: 1.5, ampY: 0.6, freq: [0.25, 0.45], flapHz: [2.5, 3] },
    { name: 'stardust', kind: 'drift', count: 24, cell: C.pollen, frames: 1, colors: ['#D6C8FF'], blend: 'add', size: [0.12, 0.2], absX: [7, 20], y: [1, 8], ampX: 0.8, ampY: 0.8, freq: [0.15, 0.3], flapHz: [1, 2] },
  ],
};

/**
 * Applies a world.json 'life' block (WP07 format: { parrotFlocks: {count, size, height}, butterflies:
 * {count}, fallingLeaves: n, dragonflies: {count}, hornbills: {count} ... }) to the defaults.
 */
export function speciesFor(zone: string, life: unknown): LifeSpecies[] {
  const list = (LIFE_DEFAULTS[zone] ?? []).map((s) => ({ ...s }));
  if (!life || typeof life !== 'object') return list;
  const L = life as Record<string, unknown>;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const field = (k: string, f: string): number | null => num((L[k] as Record<string, unknown> | undefined)?.[f]);
  for (const s of list) {
    if (s.name === 'parrots') {
      const n = field('parrotFlocks', 'count');
      const size = field('parrotFlocks', 'size');
      if (n !== null || size !== null) {
        s.flockSize = size ?? s.flockSize;
        s.count = Math.round((n ?? 2) * (s.flockSize ?? 12));
      }
      const h = (L.parrotFlocks as { height?: unknown } | undefined)?.height;
      if (Array.isArray(h) && h.length === 2 && num(h[0]) !== null && num(h[1]) !== null) s.y = [Math.max(8, h[0] as number), h[1] as number];
    } else if (s.name === 'hornbills') {
      s.count = field('hornbills', 'count') ?? s.count;
    } else if (s.name === 'butterflies') {
      s.count = field('butterflies', 'count') ?? s.count;
    } else if (s.name === 'leaves') {
      s.count = num(L.fallingLeaves) ?? s.count;
    } else if (s.name === 'dragonflies') {
      s.count = field('dragonflies', 'count') ?? s.count;
    }
  }
  return list;
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lowest |x| or y a path can reach, so construction keeps it out of the gate volume. */
function clampOutOfVolume(i: LifeInstance): void {
  const minX = GATE_VOLUME.halfX + LIFE_CLEARANCE;
  const minY = GATE_VOLUME.yMax + LIFE_CLEARANCE;
  if (i.kind === 'flyer') {
    // flyers cross the track high up: their lowest point stays above the volume
    i.y0 = Math.max(i.y0, minY + Math.abs(i.ampY));
    return;
  }
  const reachX = i.kind === 'flutter' ? 1.5 * i.ampX : i.ampX;
  const lowestY = i.kind === 'drift' ? i.y0 - Math.abs(i.ampY) : i.kind === 'fall' ? i.y0 - i.w : i.y0;
  if (lowestY >= minY) return;
  const side = i.x0 < 0 ? -1 : 1;
  if (Math.abs(i.x0) - reachX < minX) i.x0 = side * (minX + reachX);
}

/** Every instance of the species of a world, deterministic for a seed. */
export function buildLifeInstances(species: LifeSpecies[], seed = 7, win: LifeWindow = LIFE_WINDOW, scale = 1): LifeInstance[] {
  const rnd = mulberry(seed);
  const R = (a: [number, number] | undefined, d = 0): number => (a ? a[0] + (a[1] - a[0]) * rnd() : d);
  const out: LifeInstance[] = [];
  for (const s of species) {
    const count = Math.max(0, Math.round(s.count * scale));
    const flock = Math.max(1, s.flockSize ?? 1);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let cvx = 0;
    let cvz = 0;
    for (let k = 0; k < count; k++) {
      if (s.kind === 'flyer' && k % flock === 0) {
        const side = rnd() < 0.5 ? -1 : 1;
        cx = side * R(s.absX);
        cy = R(s.y);
        cz = -R([0, win.length - win.behind]);
        cvx = (rnd() < 0.5 ? -1 : 1) * R(s.speed, 5);
        cvz = R(s.speedZ);
      }
      const side = rnd() < 0.5 ? -1 : 1;
      const spread = s.flockSpread ?? 0;
      const inst: LifeInstance = {
        kind: s.kind,
        blend: s.blend,
        x0: s.kind === 'flyer' ? cx + (rnd() - 0.5) * spread * 2 : side * R(s.absX),
        y0: s.kind === 'flyer' ? cy + (rnd() - 0.5) * spread * 0.6 : R(s.y),
        z0: s.kind === 'flyer' ? cz + (rnd() - 0.5) * spread * 2 : -R([0, win.length - win.behind]),
        vx: s.kind === 'flyer' ? cvx : 0,
        vy: s.kind === 'fall' ? R(s.fallSpeed, 0.8) : 0,
        vz: s.kind === 'flyer' ? cvz : 0,
        w: s.kind === 'flyer' ? Math.max(60, (s.absX[1] ?? 40) + 20) : s.kind === 'fall' ? R(s.height, 8) : 0,
        size: R(s.size),
        rot: s.kind === 'fall' ? rnd() * Math.PI * 2 : 0,
        spin: s.spin ? R(s.spin) : 0,
        ampX: s.ampX ?? 0,
        ampY: s.ampY ?? 0,
        freq: R(s.freq, 0.5),
        flapHz: R(s.flapHz, 0),
        color: s.colors[Math.floor(rnd() * s.colors.length) % s.colors.length],
        cell: s.cell,
        frames: s.frames,
        seed: rnd(),
        soft: !!s.soft,
      };
      clampOutOfVolume(inst);
      out.push(inst);
    }
  }
  return out;
}

const mod = (x: number, y: number): number => x - y * Math.floor(x / y);

/** CPU mirror of the shader's life paths: unbent world position and visibility at clock t. */
export function lifePosition(i: LifeInstance, t: number, originZ: number, win: LifeWindow = LIFE_WINDOW): { x: number; y: number; z: number; alpha: number } {
  const ph = i.seed * Math.PI * 2;
  let x = i.x0;
  let y = i.y0;
  let z = i.z0;
  let alpha = 1;
  if (i.kind === 'flyer') {
    const W = i.w;
    x = mod(x + i.vx * t + W, 2 * W) - W;
    y += i.ampY * Math.sin(i.freq * t + ph);
    z += i.vz * t;
  } else if (i.kind === 'flutter') {
    x += i.ampX * Math.sin(i.freq * t + ph) + 0.5 * i.ampX * Math.sin(i.freq * 2.3 * t + ph * 1.7);
    y += i.ampY * (0.5 + 0.5 * Math.sin(i.freq * 1.7 * t + ph * 3));
    z += i.ampX * Math.cos(i.freq * 0.8 * t + ph * 2);
  } else if (i.kind === 'fall') {
    const H = i.w;
    const dropped = mod(t * i.vy + i.seed * H, H);
    y -= dropped;
    x += i.ampX * Math.sin(i.freq * t + ph);
    z += i.ampX * 0.6 * Math.cos(i.freq * 0.7 * t + ph * 2);
  } else {
    x += i.ampX * Math.sin(i.freq * t + ph);
    y += i.ampY * Math.sin(i.freq * 1.3 * t + ph * 2);
    z += i.ampX * Math.cos(i.freq * 0.9 * t + ph * 3);
  }
  const d = mod(originZ - z + win.behind, win.length) - win.behind;
  z = originZ - d;
  if (d > win.length - win.behind - win.farFade) alpha = Math.max(0, (win.length - win.behind - d) / win.farFade);
  return { x, y, z, alpha };
}

/** True when a point is inside the camera-to-gate volume (between zNear and zFar, any z when null). */
export function inGateVolume(p: { x: number; y: number; z: number }, zNear: number | null = null, zFar: number | null = null): boolean {
  if (Math.abs(p.x) > GATE_VOLUME.halfX || p.y > GATE_VOLUME.yMax) return false;
  if (zNear !== null && zFar !== null) return p.z <= zNear && p.z >= zFar;
  return true;
}

/** Shader kind index (fx/shader.ts). */
export const LIFE_MODE: Record<LifeKind, number> = { flyer: 8, flutter: 9, fall: 10, drift: 11 };
