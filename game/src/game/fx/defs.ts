// Effect data (DESIGN §15) in the game-vfx brief format ('ig_vfx' v1 subset, adapted to stateless GPU
// particles). These are the built-in defaults; scripts/fx/encode-fx.mjs writes one
// public/common/fx/<id>.json per effect from them, and Effects loads those files at level load and
// merges them over these defaults (so effects can be tuned without a rebuild).
// Self-contained (no imports): scripts/fx/encode-fx.mjs imports it under Node's type stripping.
//
// Units: metres, seconds, degrees; world axes (+y up, the runner runs towards -z). Colours are sRGB hex
// (converted to linear at load); `intensity` > 1 is for additive sparkles (bloom on Composer tiers,
// glow sprites on Direct). Reserved colours (R3): mint #3EE6A0 = correct, coral #FF6B5A = wrong,
// gold = coin, gate cyan #5AD7FF only on the gate beams.

/**
 * The VFX atlas map (public/common/fx/atlas.ktx2, 1024², 8 x 8 cells of 128 px, painted by
 * scripts/blender/vfx_atlas.py, whose docstring has the same map). Index = row * 8 + col, row 0 at the
 * top of the image (KTX2 textures are not flipped: v = 0 is the top row).
 */
export const CELL = {
  puff: 0, // 0-7
  star4: 8,
  star6: 9,
  glow: 10,
  twinkle: 11,
  ringThin: 12,
  ringSoft: 13,
  pulse: 14,
  streak: 15,
  confettiRect: 16,
  confettiCurl: 17,
  confettiDisc: 18,
  confettiStar: 19,
  leaf: 20, // 20-23
  splash: 24, // 24-27 flipbook
  droplet: 28,
  sand: 29,
  splinter: 30,
  print: 31,
  mist: 32, // 32-35
  bird: 36, // 36-39 flap flipbook
  butterfly: 40, // 40-43 flap
  dragonfly: 44, // 44-45
  kite: 46,
  gull: 47,
  splashRing: 48, // 48-51 flipbook
  glint: 52,
  bubble: 53,
  dizzy: 54,
  spray: 55,
  petal: 56,
  pollen: 57,
} as const;

export type FxBlend = 'alpha' | 'add';
export type FxBillboard = 'camera' | 'ground' | 'stretched' | 'screen' | 'y_axis' | 'orbit';
export type FxAnchor = 'world' | 'runner' | 'gate';
export type FxFrameMode = 'over_life' | 'random' | 'fixed';

export interface FxShape {
  type: 'point' | 'sphere' | 'hemisphere' | 'disc' | 'ring' | 'box' | 'cone';
  radius?: number;
  /** Box half extents. */
  size?: [number, number, number];
  /** Cone half angle around `dir` (deg). */
  angleDeg?: number;
}

export interface FxEmitterDef {
  name: string;
  blend: FxBlend;
  /** First and last atlas cell (inclusive). */
  cells: [number, number];
  frameMode: FxFrameMode;
  billboard: FxBillboard;
  anchor?: FxAnchor;
  /** Burst count (min, max). */
  count: [number, number];
  shape: FxShape;
  offset?: [number, number, number];
  /** Emission direction (unit-ish, world) for cones and the speed vector. */
  dir?: [number, number, number];
  lifeS: [number, number];
  speedMps: [number, number];
  /** Exponential drag (1/s). */
  drag?: number;
  /** World gravity on y (m/s², negative = down). */
  gravity?: number;
  sizeM: [number, number];
  /** Size multiplier at the end of life. */
  sizeEnd?: number;
  rotationDeg?: [number, number];
  spinDps?: [number, number];
  /** One colour per particle, picked at random. */
  colors: string[];
  /** End colour (default: the start colour). */
  colorEnd?: string;
  /** Opacity at start and end. */
  alpha?: [number, number];
  /** HDR multiplier (additive only). */
  intensity?: number;
  /** Fade in until this life fraction, fade out from this fraction. */
  fade?: [number, number];
  /** Lateral sway amplitude (m) and flutter (Hz) for confetti, leaves. */
  sway?: number;
  flutterHz?: number;
  /** Length / width for stretched billboards. */
  stretch?: number;
  /** Orbit radius (m) and angular speed (rev/s) for 'orbit'. */
  orbit?: [number, number];
  /** Fraction of the runner's forward velocity the particles inherit. */
  inherit?: number;
  /** Soft fade where the sprite meets the ground plane (y = 0). */
  soft?: boolean;
  /** Per-particle start delay (s): staggered rings and pulses from one burst. */
  delayS?: [number, number];
}

export interface FxEffectDef {
  format: 'ig_vfx';
  version: 1;
  id: string;
  class: 'feedback' | 'impact' | 'ambient' | 'footstep' | 'water' | 'screen';
  durationS: number;
  notes: string;
  /** Peak particles this effect may add (checked by tests against the sum of emitter maxima). */
  budget: number;
  emitters: FxEmitterDef[];
}

export const PALETTE = {
  gold: '#FFC94A',
  goldLight: '#FFE7A0',
  mint: '#3EE6A0',
  coral: '#FF6B5A',
  white: '#F5F7FF',
  pink: '#FF8FC7',
  violet: '#A98BFF',
  orange: '#FFA54A',
  gateCyan: '#5AD7FF',
  dustJungle: '#B79C7E',
  dustTea: '#A99179',
  sand: '#E8D3A8',
  water: '#E2EEF4',
  energy: '#B48CFF',
  splinter: '#C89A66',
  mist: '#EEF3F2',
} as const;

const P = PALETTE;

const fx = (d: Omit<FxEffectDef, 'format' | 'version'>): FxEffectDef => ({ format: 'ig_vfx', version: 1, ...d });

export const EFFECTS: Record<string, FxEffectDef> = {
  correct: fx({
    id: 'correct',
    class: 'feedback',
    durationS: 2.2,
    notes:
      'Correct answer (§15): the child must feel a win without losing sight of the next row. Metallic confetti bursts from the answered gate, star sparkles twinkle, a light ring sweeps down the lane and a pulse spreads on the ground. Never covers the next question (all of it is gone in 2.2 s, the next row starts 30 m away).',
    budget: 150,
    emitters: [
      { name: 'confetti', blend: 'alpha', cells: [CELL.confettiRect, CELL.confettiStar], frameMode: 'random', billboard: 'camera', anchor: 'world', count: [120, 120], shape: { type: 'disc', radius: 1.1 }, offset: [0, 3.1, 1.0], dir: [0, 1, 0.5], lifeS: [1.4, 2.0], speedMps: [4, 8], drag: 1.4, gravity: -6, sizeM: [0.13, 0.2], sizeEnd: 0.9, rotationDeg: [0, 360], spinDps: [-540, 540], colors: [P.gold, P.mint, P.white, P.pink, P.violet, P.orange], alpha: [1, 1], fade: [0.02, 0.75], sway: 0.25, flutterHz: 5, inherit: 0.85 },
      { name: 'stars', blend: 'add', cells: [CELL.star4, CELL.star4], frameMode: 'fixed', billboard: 'camera', anchor: 'world', count: [24, 24], shape: { type: 'sphere', radius: 1.2 }, offset: [0, 2.2, 0.8], dir: [0, 1, 0], lifeS: [0.6, 1.1], speedMps: [0.8, 2.2], drag: 2.5, gravity: 0.6, sizeM: [0.26, 0.42], sizeEnd: 0.2, rotationDeg: [0, 90], spinDps: [-90, 90], colors: [P.goldLight, P.white, P.mint], alpha: [1, 0.6], intensity: 2.6, fade: [0.1, 0.4], inherit: 0.7 },
      { name: 'ringSweep', blend: 'add', cells: [CELL.ringThin, CELL.ringThin], frameMode: 'fixed', billboard: 'ground', anchor: 'world', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.06, -0.5], dir: [0, 0, -1], lifeS: [0.8, 0.8], speedMps: [20, 20], drag: 0.6, sizeM: [1.3, 1.3], sizeEnd: 1.8, colors: [P.mint], alpha: [0.9, 0], intensity: 1.8, fade: [0.05, 0.3] },
      { name: 'pulse', blend: 'add', cells: [CELL.pulse, CELL.pulse], frameMode: 'fixed', billboard: 'ground', anchor: 'runner', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.05, 0], lifeS: [0.55, 0.55], speedMps: [0, 0], sizeM: [0.8, 0.8], sizeEnd: 3.2, colors: [P.mint], colorEnd: P.goldLight, alpha: [0.8, 0], intensity: 1.4, fade: [0.0, 0.25] },
    ],
  }),
  wrong: fx({
    id: 'wrong',
    class: 'feedback',
    durationS: 2.4,
    notes:
      'Wrong answer (§15): gentle, never scary. A coral pulse on the chosen gate, a little dust, and mint sparkles that rise around the foot of the correct gate to point the way while it stays on screen (drag keeps them below its number plate, R2). The desaturation pulse is a grade uniform (Effects).',
    budget: 42,
    emitters: [
      { name: 'coralPulse', blend: 'add', cells: [CELL.ringSoft, CELL.ringSoft], frameMode: 'fixed', billboard: 'camera', anchor: 'gate', count: [3, 3], delayS: [0, 0.36], shape: { type: 'point' }, offset: [0, 2.6, 0.5], lifeS: [0.5, 0.6], speedMps: [0, 0], sizeM: [1.3, 1.4], sizeEnd: 1.4, colors: [P.coral], alpha: [0.9, 0], intensity: 1.7, fade: [0.05, 0.25] },
      { name: 'dust', blend: 'alpha', cells: [CELL.puff, CELL.puff + 7], frameMode: 'random', billboard: 'camera', anchor: 'gate', count: [20, 20], shape: { type: 'box', size: [0.9, 0.1, 0.3] }, offset: [0, 0.25, 0.4], dir: [0, 1, 0.3], lifeS: [0.6, 1.0], speedMps: [0.5, 1.6], drag: 2.2, gravity: 0.3, sizeM: [0.3, 0.48], sizeEnd: 1.7, rotationDeg: [0, 360], spinDps: [-40, 40], colors: [P.dustJungle], alpha: [0.7, 0], fade: [0.08, 0.3], soft: true },
      { name: 'hint', blend: 'add', cells: [CELL.star4, CELL.twinkle], frameMode: 'random', billboard: 'camera', anchor: 'gate', count: [18, 18], shape: { type: 'box', size: [0.95, 0.3, 0.05] }, offset: [0, 0.4, 0.3], dir: [0, 1, 0], lifeS: [1.4, 2.2], speedMps: [0.8, 1.6], drag: 1.2, sizeM: [0.3, 0.45], sizeEnd: 0.5, rotationDeg: [0, 90], colors: [P.mint], alpha: [1, 0], intensity: 2.6, fade: [0.08, 0.6] },
    ],
  }),
  bump: fx({
    id: 'bump',
    class: 'impact',
    durationS: 1.2,
    notes:
      'Obstacle bump (§15): a soft "bonk". Dust puffs at the contact point, wood splinters for crates (friendly chips, no sharp shards) and cartoon dizzy stars circling the runner for 0.8 s.',
    budget: 50,
    emitters: [
      { name: 'dust', blend: 'alpha', cells: [CELL.puff, CELL.puff + 7], frameMode: 'random', billboard: 'camera', anchor: 'world', count: [30, 30], shape: { type: 'box', size: [0.5, 0.2, 0.2] }, offset: [0, 0.35, -0.4], dir: [0, 0.6, 1], lifeS: [0.5, 1.0], speedMps: [1.0, 3.0], drag: 3.0, gravity: 0.2, sizeM: [0.22, 0.34], sizeEnd: 1.7, rotationDeg: [0, 360], spinDps: [-60, 60], colors: [P.dustJungle], alpha: [0.75, 0], fade: [0.05, 0.3], inherit: 0.3, soft: true },
      { name: 'splinters', blend: 'alpha', cells: [CELL.splinter, CELL.splinter], frameMode: 'fixed', billboard: 'camera', anchor: 'world', count: [12, 12], shape: { type: 'sphere', radius: 0.3 }, offset: [0, 0.5, -0.4], dir: [0, 1, 0.6], lifeS: [0.7, 1.0], speedMps: [2.5, 4.5], drag: 0.8, gravity: -11, sizeM: [0.14, 0.24], sizeEnd: 1, rotationDeg: [0, 360], spinDps: [-720, 720], colors: [P.white], alpha: [1, 1], fade: [0, 0.8], inherit: 0.3 },
      { name: 'dizzy', blend: 'alpha', cells: [CELL.dizzy, CELL.dizzy], frameMode: 'fixed', billboard: 'orbit', anchor: 'runner', count: [5, 5], shape: { type: 'point' }, offset: [0, 2.05, 0], lifeS: [0.8, 0.8], speedMps: [0, 0], sizeM: [0.26, 0.3], sizeEnd: 0.8, rotationDeg: [0, 360], spinDps: [180, 240], colors: [P.goldLight], alpha: [1, 1], fade: [0.1, 0.7], orbit: [0.42, 1.25] },
    ],
  }),
  coin: fx({
    id: 'coin',
    class: 'feedback',
    durationS: 0.6,
    notes: 'Coin pickup (§15): 8-12 gold sparkles and a ring flash; the ring flash is rate-limited to 3 Hz (R4), sparkles are not flashes.',
    budget: 13,
    emitters: [
      { name: 'sparkles', blend: 'add', cells: [CELL.star4, CELL.twinkle], frameMode: 'random', billboard: 'camera', anchor: 'runner', count: [8, 12], shape: { type: 'sphere', radius: 0.25 }, offset: [0, 0.2, -0.3], dir: [0, 1, 0], lifeS: [0.3, 0.55], speedMps: [1.0, 2.8], drag: 3.5, gravity: -1, sizeM: [0.12, 0.22], sizeEnd: 0.3, rotationDeg: [0, 90], colors: [P.gold, P.goldLight], alpha: [1, 0.4], intensity: 2.4, fade: [0.05, 0.4] },
      { name: 'ring', blend: 'add', cells: [CELL.ringThin, CELL.ringThin], frameMode: 'fixed', billboard: 'camera', anchor: 'runner', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.2, -0.3], lifeS: [0.22, 0.22], speedMps: [0, 0], sizeM: [0.3, 0.3], sizeEnd: 3, colors: [P.goldLight], alpha: [0.9, 0], intensity: 1.8, fade: [0, 0.2] },
    ],
  }),
  jump: fx({
    id: 'jump',
    class: 'impact',
    durationS: 0.8,
    notes: 'Take-off (§15): a dust ring and a few puffs kicked back.',
    budget: 8,
    emitters: [
      { name: 'ring', blend: 'alpha', cells: [CELL.ringSoft, CELL.ringSoft], frameMode: 'fixed', billboard: 'ground', anchor: 'world', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.05, 0], lifeS: [0.5, 0.5], speedMps: [0, 0], sizeM: [0.6, 0.6], sizeEnd: 2.6, colors: [P.dustJungle], alpha: [0.5, 0], fade: [0, 0.2] },
      { name: 'puffs', blend: 'alpha', cells: [CELL.puff, CELL.puff + 7], frameMode: 'random', billboard: 'camera', anchor: 'world', count: [6, 6], shape: { type: 'ring', radius: 0.35 }, offset: [0, 0.12, 0], dir: [0, 0.4, 1], lifeS: [0.4, 0.7], speedMps: [0.8, 1.8], drag: 3, sizeM: [0.25, 0.4], sizeEnd: 2, rotationDeg: [0, 360], colors: [P.dustJungle], alpha: [0.5, 0], fade: [0.05, 0.3], soft: true },
    ],
  }),
  land: fx({
    id: 'land',
    class: 'impact',
    durationS: 0.9,
    notes: 'Landing (§15): a wider dust ring and puffs that spread sideways.',
    budget: 12,
    emitters: [
      { name: 'ring', blend: 'alpha', cells: [CELL.ringSoft, CELL.ringSoft], frameMode: 'fixed', billboard: 'ground', anchor: 'world', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.05, 0], lifeS: [0.6, 0.6], speedMps: [0, 0], sizeM: [0.8, 0.8], sizeEnd: 3, colors: [P.dustJungle], alpha: [0.55, 0], fade: [0, 0.2] },
      { name: 'puffs', blend: 'alpha', cells: [CELL.puff, CELL.puff + 7], frameMode: 'random', billboard: 'camera', anchor: 'world', count: [10, 10], shape: { type: 'ring', radius: 0.4 }, offset: [0, 0.12, 0], dir: [0, 0.3, 0], lifeS: [0.45, 0.8], speedMps: [1.2, 2.4], drag: 3.2, sizeM: [0.2, 0.34], sizeEnd: 1.9, rotationDeg: [0, 360], colors: [P.dustJungle], alpha: [0.55, 0], fade: [0.05, 0.3], soft: true },
    ],
  }),
  gateOn: fx({
    id: 'gateOn',
    class: 'feedback',
    durationS: 1.0,
    notes: 'Gate power-on (§15): a light beam climbs each gate post from its pad and sparkles pop at the pads. Beams stay on the posts, never across the number plate (R2).',
    budget: 24,
    emitters: [
      { name: 'beams', blend: 'add', cells: [CELL.streak, CELL.streak], frameMode: 'fixed', billboard: 'y_axis', anchor: 'gate', count: [2, 2], shape: { type: 'point' }, offset: [0, 0.2, 0], dir: [0, 1, 0], lifeS: [0.55, 0.65], speedMps: [5.5, 6.5], drag: 0.5, sizeM: [0.22, 0.22], sizeEnd: 1, colors: [P.gateCyan], alpha: [1, 0], intensity: 2.2, fade: [0.05, 0.5], stretch: 5 },
      { name: 'pads', blend: 'add', cells: [CELL.twinkle, CELL.twinkle], frameMode: 'fixed', billboard: 'camera', anchor: 'gate', count: [4, 4], shape: { type: 'sphere', radius: 0.15 }, offset: [0, 0.25, 0], dir: [0, 1, 0], lifeS: [0.35, 0.55], speedMps: [0.3, 1.0], drag: 2, sizeM: [0.25, 0.4], sizeEnd: 0.3, rotationDeg: [0, 90], colors: [P.gateCyan, P.white], alpha: [1, 0], intensity: 2, fade: [0.05, 0.4] },
    ],
  }),
  gateOff: fx({
    id: 'gateOff',
    class: 'feedback',
    durationS: 1.2,
    notes: 'Gate power-down (§15): the gates that were not chosen dissolve into soft sparkles drifting up.',
    budget: 8,
    emitters: [
      { name: 'dissolve', blend: 'add', cells: [CELL.glow, CELL.glow], frameMode: 'fixed', billboard: 'camera', anchor: 'gate', count: [8, 8], shape: { type: 'box', size: [0.8, 1.2, 0.05] }, offset: [0, 1.4, 0], dir: [0, 1, 0], lifeS: [0.6, 1.0], speedMps: [0.5, 1.3], drag: 1, sizeM: [0.12, 0.22], sizeEnd: 0.2, colors: [P.gateCyan, P.white], alpha: [0.9, 0], intensity: 1.6, fade: [0.1, 0.4] },
    ],
  }),
  speedLines: fx({
    id: 'speedLines',
    class: 'screen',
    durationS: 0.4,
    notes: 'Top speed (§15): thin streaks at the screen edges only, outside the central 60 %; off under Reduce motion (R8).',
    budget: 1,
    emitters: [
      { name: 'line', blend: 'add', cells: [CELL.streak, CELL.streak], frameMode: 'fixed', billboard: 'screen', anchor: 'world', count: [1, 1], shape: { type: 'point' }, lifeS: [0.22, 0.32], speedMps: [2.5, 3.5], sizeM: [0.014, 0.02], sizeEnd: 1, colors: [P.white], alpha: [0.55, 0], intensity: 1.6, fade: [0.15, 0.4], stretch: 14 },
    ],
  }),
  footDust: fx({
    id: 'footDust',
    class: 'footstep',
    durationS: 0.7,
    notes: 'Footsteps, Jungle and Tea Hills (§15): two small dust puffs kicked back per step (<= 40 live).',
    budget: 2,
    emitters: [
      { name: 'puff', blend: 'alpha', cells: [CELL.puff, CELL.puff + 7], frameMode: 'random', billboard: 'camera', anchor: 'world', count: [2, 2], shape: { type: 'disc', radius: 0.08 }, offset: [0, 0.08, 0.05], dir: [0, 0.5, 1], lifeS: [0.4, 0.65], speedMps: [0.6, 1.2], drag: 3, sizeM: [0.16, 0.26], sizeEnd: 2.2, rotationDeg: [0, 360], colors: [P.dustJungle], alpha: [0.45, 0], fade: [0.05, 0.25], inherit: 0.35, soft: true },
    ],
  }),
  footSand: fx({
    id: 'footSand',
    class: 'footstep',
    durationS: 0.7,
    notes: 'Footsteps, Beach (§15): a sand kick (grains thrown back) and a pale puff.',
    budget: 3,
    emitters: [
      { name: 'grains', blend: 'alpha', cells: [CELL.sand, CELL.sand], frameMode: 'fixed', billboard: 'camera', anchor: 'world', count: [2, 2], shape: { type: 'disc', radius: 0.06 }, offset: [0, 0.06, 0.05], dir: [0, 0.9, 1], lifeS: [0.35, 0.5], speedMps: [1.4, 2.4], drag: 1.2, gravity: -9, sizeM: [0.2, 0.28], sizeEnd: 1.1, rotationDeg: [0, 360], colors: [P.sand], alpha: [1, 0.6], fade: [0, 0.6], inherit: 0.4 },
      { name: 'puff', blend: 'alpha', cells: [CELL.puff, CELL.puff + 7], frameMode: 'random', billboard: 'camera', anchor: 'world', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.08, 0.05], dir: [0, 0.4, 1], lifeS: [0.35, 0.5], speedMps: [0.5, 0.9], drag: 3, sizeM: [0.16, 0.22], sizeEnd: 2, colors: [P.sand], alpha: [0.35, 0], fade: [0.05, 0.25], inherit: 0.35, soft: true },
    ],
  }),
  footSplash: fx({
    id: 'footSplash',
    class: 'footstep',
    durationS: 0.6,
    notes: 'Footsteps, City (§15): a small splash on the wet road.',
    budget: 3,
    emitters: [
      { name: 'crown', blend: 'alpha', cells: [CELL.splash, CELL.splash + 3], frameMode: 'over_life', billboard: 'camera', anchor: 'world', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.12, 0.05], lifeS: [0.3, 0.3], speedMps: [0, 0], sizeM: [0.32, 0.32], sizeEnd: 1.3, colors: [P.water], alpha: [0.7, 0.2], fade: [0, 0.7], inherit: 0.5 },
      { name: 'drops', blend: 'alpha', cells: [CELL.droplet, CELL.droplet], frameMode: 'fixed', billboard: 'stretched', anchor: 'world', count: [2, 2], shape: { type: 'disc', radius: 0.05 }, offset: [0, 0.05, 0.05], dir: [0, 1, 0.8], lifeS: [0.3, 0.45], speedMps: [1.2, 2.2], gravity: -9.8, sizeM: [0.05, 0.07], sizeEnd: 0.8, colors: [P.water], alpha: [0.8, 0.4], fade: [0, 0.6], stretch: 2, inherit: 0.4 },
    ],
  }),
  footEnergy: fx({
    id: 'footEnergy',
    class: 'footstep',
    durationS: 0.9,
    notes: 'Footsteps, Space (§15): a violet energy print that glows and fades on the deck (violet, never gate cyan, R3).',
    budget: 2,
    emitters: [
      { name: 'print', blend: 'add', cells: [CELL.print, CELL.print], frameMode: 'fixed', billboard: 'ground', anchor: 'world', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.04, 0], lifeS: [0.8, 0.8], speedMps: [0, 0], sizeM: [0.34, 0.34], sizeEnd: 1.15, rotationDeg: [180, 180], colors: [P.energy], alpha: [0.9, 0], intensity: 1.8, fade: [0, 0.3] },
      { name: 'spark', blend: 'add', cells: [CELL.glow, CELL.glow], frameMode: 'fixed', billboard: 'camera', anchor: 'world', count: [1, 1], shape: { type: 'point' }, offset: [0, 0.1, 0], dir: [0, 1, 0], lifeS: [0.3, 0.4], speedMps: [0.4, 0.8], sizeM: [0.2, 0.24], sizeEnd: 0.3, colors: [P.energy], alpha: [0.8, 0], intensity: 1.6, fade: [0, 0.3] },
    ],
  }),
  waterfallMist: fx({
    id: 'waterfallMist',
    class: 'water',
    durationS: 3.2,
    notes: 'Waterfall base (§12.2): about 30 mist sprites live, billowing out of the plunge pool; emitted continuously by Waterfall.ts at the base of every visible waterfall.',
    budget: 1,
    emitters: [
      { name: 'mist', blend: 'alpha', cells: [CELL.mist, CELL.mist + 3], frameMode: 'random', billboard: 'camera', anchor: 'world', count: [1, 1], shape: { type: 'box', size: [1.2, 0.3, 2.6] }, offset: [0, 0.6, 0], dir: [0.4, 1, 0], lifeS: [2.4, 3.2], speedMps: [0.6, 1.4], drag: 0.6, gravity: 0.15, sizeM: [2.2, 3.4], sizeEnd: 2.2, rotationDeg: [0, 360], spinDps: [-12, 12], colors: [P.mist], alpha: [0.38, 0], fade: [0.15, 0.45] },
    ],
  }),
  waterfallSplash: fx({
    id: 'waterfallSplash',
    class: 'water',
    durationS: 1.1,
    notes: 'Waterfall splash ring (§12.2): foam rings spreading on the pool, plus spray droplets.',
    budget: 4,
    emitters: [
      { name: 'ring', blend: 'alpha', cells: [CELL.splashRing, CELL.splashRing + 3], frameMode: 'over_life', billboard: 'ground', anchor: 'world', count: [1, 1], shape: { type: 'box', size: [0.6, 0, 2.2] }, offset: [0, 0.05, 0], lifeS: [0.9, 1.1], speedMps: [0, 0], sizeM: [2.2, 2.8], sizeEnd: 1.8, rotationDeg: [0, 360], colors: [P.white], alpha: [0.75, 0], fade: [0.05, 0.5] },
      { name: 'spray', blend: 'alpha', cells: [CELL.spray, CELL.spray], frameMode: 'fixed', billboard: 'camera', anchor: 'world', count: [3, 3], shape: { type: 'box', size: [0.6, 0.2, 2.4] }, offset: [0, 0.4, 0], dir: [0.5, 1, 0], lifeS: [0.6, 0.9], speedMps: [2, 4], drag: 0.6, gravity: -6, sizeM: [0.6, 1.0], sizeEnd: 1.8, rotationDeg: [0, 360], colors: [P.white], alpha: [0.5, 0], fade: [0.05, 0.4] },
    ],
  }),
};

/** Footstep effect per world (DESIGN §15 table). */
export const FOOTSTEP_EFFECT: Record<string, string> = {
  jungle: 'footDust',
  'tea-hills': 'footDust',
  beach: 'footSand',
  city: 'footSplash',
  space: 'footEnergy',
};

/** Dust tint per world for the shared dust emitters (bump, jump, land, wrong). */
export const DUST_TINT: Record<string, string> = {
  // lighter than the ground they rise from, so they read against dark ballast and cobbles
  jungle: '#D2BC9C',
  'tea-hills': '#C9B497',
  beach: PALETTE.sand,
  city: '#B9B4AC',
  space: '#9C93B8',
};

/** Largest possible burst of an effect (sum of emitter maxima). */
export function effectPeak(def: FxEffectDef): number {
  return def.emitters.reduce((s, e) => s + e.count[1], 0);
}
