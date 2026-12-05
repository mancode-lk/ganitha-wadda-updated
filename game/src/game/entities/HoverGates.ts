// The answer-gate row (DESIGN §13.1, §13.3; WP09): four hover gates on light pads, one per lane.
//   frames   one InstancedMesh (GameplayMaterial, the world's frame skin) with the inner light strip
//            and the pad undersides in the state colour (per-instance iGlow)
//   glows    one additive GlowBatch: beacons, ground glows, strip halos (Direct's bloom stand-in),
//            the correct answer's light ring
//   cards    one mesh in ctx.overlay (GateCardMaterial): dark plates with white SDF digits, drawn
//            after the composer on High/Ultra and last in the main pass on Low/Medium (R2)
// States (§13.3): idle cyan; the chosen gate turns mint x4 with a check, or coral x3 with a cross and
// a gentle wobble while the right gate keeps its number, glows mint and pulses its beacon (the
// learning cue); the others dim to 45 % saturation. Colour assist swaps to blue and orange. Every
// pulse is <= 1.6 Hz (R4). Power-up 0.4 s, power-down 0.25 s. Gate timing is RunSim's (WP06).
import * as THREE from 'three';
import { LANE_COUNT, LANE_X } from '../config';
import { createMaterial } from '../materials/MaterialFactory';
import { registerSceneLoad } from '../materials/sceneLoads';
import type { GateRowLike } from '../run/types';
import { EntityEnv } from './env';
import { GATE_DIM, gateFrameGeometry, gateStripRects } from './geometry';
import { GlowBatch } from './glow';
import { cardUniformsOf, GAMEPLAY_FAMILY, GLOW_SHAPE } from './materials';
import { CHECK, CROSS, layoutIcon, layoutNumber, loadDigitAtlas, type GlyphQuad } from './sdf';
import { CARD_COLORS, GATE_CYAN, GATE_SKINS, STATE_COLORS } from './skins';

export type GateState = 'idle' | 'correct' | 'wrong' | 'reveal' | 'dim';

/** Seconds of the power-up and power-down (§13.1). */
export const GATE_POWER = { up: 0.4, down: 0.25 } as const;
/** Beacons fade out below this distance ahead of the runner (§13.3). */
export const BEACON_FADE = { from: 30.5, to: 24 } as const;

const QUADS_PER_CARD = 5;

function srgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

interface CardQuad extends GlyphQuad {
  /** 0 plate (hairline), 0.5 plate (state border), 1 glyph. */
  mode: number;
  rgb: [number, number, number];
  alpha: number;
}

export class GateRow implements GateRowLike {
  readonly group = new THREE.Group();
  z = 0;
  active = false;
  answered = false;
  readonly env: EntityEnv;
  readonly frames: THREE.InstancedMesh;
  readonly frameMaterial: THREE.MeshStandardMaterial;
  readonly glow: GlowBatch;
  readonly card: THREE.Mesh;
  readonly cardMaterial: THREE.ShaderMaterial;
  /** Resolves when the digit atlas is on the card material (or the fallback is). */
  readonly ready: Promise<void>;
  readonly states: GateState[] = Array.from({ length: LANE_COUNT }, () => 'idle' as GateState);
  private readonly texts: string[] = Array.from({ length: LANE_COUNT }, () => '');
  private readonly cards: CardQuad[][] = Array.from({ length: LANE_COUNT }, () => []);
  private shown = false;
  private upT = 0;
  private downT = -1;
  private reaction = -1;
  private ringT = -1;
  private chosen = -1;
  /** The right lane of the answered row (-1 before markAnswer). */
  correctLane = -1;
  private assist = false;
  private readonly matrices: THREE.Matrix4[] = Array.from({ length: LANE_COUNT }, () => new THREE.Matrix4());
  private readonly sunVis = new Float32Array(LANE_COUNT).fill(1);
  private readonly skyVis = new Float32Array(LANE_COUNT).fill(1);
  private readonly iGlow: THREE.InstancedBufferAttribute;
  private readonly iProbe: THREE.InstancedBufferAttribute;
  private readonly cardPos: Float32Array;
  private readonly cardUv: Float32Array;
  private readonly cardCol: Float32Array;
  private readonly cardMode: Float32Array;
  private readonly tmpColor = new THREE.Color();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _euler = new THREE.Euler();
  private readonly colors = {
    cyan: new THREE.Color(GATE_CYAN),
    correct: new THREE.Color(STATE_COLORS.correct),
    wrong: new THREE.Color(STATE_COLORS.wrong),
    correctAssist: new THREE.Color(STATE_COLORS.correctAssist),
    wrongAssist: new THREE.Color(STATE_COLORS.wrongAssist),
  };

  constructor(env?: EntityEnv) {
    this.env = env ?? new EntityEnv(null);
    this.group.name = 'GateRow';
    const skin = GATE_SKINS[this.env.look.gateSkin];
    this.frameMaterial = createMaterial<THREE.MeshStandardMaterial>(GAMEPLAY_FAMILY.Lit, { rimColor: '#e6f7ff', rimStrength: 0.15, name: `GateFrame:${skin.id}` });
    const geo = gateFrameGeometry(skin, LANE_COUNT);
    this.frames = new THREE.InstancedMesh(geo, this.frameMaterial, LANE_COUNT);
    this.frames.name = 'GateFrames';
    this.frames.frustumCulled = false;
    this.frames.castShadow = this.env.ctx?.shadows ?? false;
    this.frames.receiveShadow = true;
    this.iGlow = geo.getAttribute('iGlow') as THREE.InstancedBufferAttribute;
    this.iProbe = geo.getAttribute('iProbe') as THREE.InstancedBufferAttribute;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < LANE_COUNT; i++) this.frames.setMatrixAt(i, zero);
    this.frames.visible = false;

    this.glow = new GlowBatch(40, { blending: 'additive' }, 20);
    this.glow.mesh.name = 'GateGlows';
    this.glow.mesh.visible = false;
    this.group.add(this.frames, this.glow.mesh);

    // Cards: 4 x (plate + up to 4 glyphs) quads, rewritten every frame in world space.
    this.cardMaterial = createMaterial<THREE.ShaderMaterial>(GAMEPLAY_FAMILY.Card, {});
    const quads = LANE_COUNT * QUADS_PER_CARD;
    const cg = new THREE.BufferGeometry();
    const dyn = (name: string, size: number): Float32Array => {
      const a = new THREE.BufferAttribute(new Float32Array(quads * 4 * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      cg.setAttribute(name, a);
      return a.array as Float32Array;
    };
    this.cardPos = dyn('position', 3);
    this.cardUv = dyn('aUv', 2);
    this.cardCol = dyn('aColor', 4);
    this.cardMode = dyn('aMode', 1);
    const idx = new Uint16Array(quads * 6);
    for (let i = 0; i < quads; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    cg.setIndex(new THREE.BufferAttribute(idx, 1));
    cg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    cg.setDrawRange(0, 0);
    this.card = new THREE.Mesh(cg, this.cardMaterial);
    this.card.name = 'GateCards';
    this.card.frustumCulled = false;
    this.card.renderOrder = 1000;
    this.card.matrixAutoUpdate = false;
    // Visible (and empty) until the first frame, so the warm-up compiles the card program.
    this.card.visible = true;
    const overlay = this.env.ctx?.overlay;
    (overlay ?? this.group).add(this.card);

    const u = cardUniformsOf(this.cardMaterial)!;
    if (typeof document !== 'undefined') {
      this.ready = loadDigitAtlas().then(
        ({ texture }) => {
          u.uSdf.value = texture;
        },
        (e) => console.warn('[gates] no digit atlas', e),
      );
      if (this.env.ctx?.scene) registerSceneLoad(this.env.ctx.scene, this.ready);
    } else {
      this.ready = Promise.resolve();
    }
  }

  // ---------------------------------------------------------------- GateRowLike

  /** Place the row at depth z with one option per lane (options.length must equal LANE_COUNT). */
  show(z: number, options: string[]): void {
    this.z = z;
    this.shown = true;
    this.active = true;
    this.answered = false;
    this.upT = 0;
    this.downT = -1;
    this.reaction = -1;
    this.ringT = -1;
    this.chosen = -1;
    this.correctLane = -1;
    for (let i = 0; i < LANE_COUNT; i++) {
      this.texts[i] = options[i] ?? '';
      this.states[i] = 'idle';
      this.layoutCard(i);
    }
  }

  /** Colour the chosen gate and reveal the right one. */
  markAnswer(chosenLane: number, correctLane: number): void {
    this.answered = true;
    this.reaction = 0;
    this.chosen = chosenLane;
    this.correctLane = correctLane;
    this.assist = this.env.colorAssist;
    const right = chosenLane === correctLane;
    for (let i = 0; i < LANE_COUNT; i++) {
      this.states[i] = i === chosenLane ? (right ? 'correct' : 'wrong') : i === correctLane ? 'reveal' : 'dim';
      this.layoutCard(i);
    }
    this.ringT = right ? 0 : -1;
  }

  setZ(z: number): void {
    this.z = z;
  }

  /** Send an answered row away: it powers down (0.25 s), then hides. */
  dismiss(): void {
    if (this.downT < 0) this.downT = 0;
  }

  hide(): void {
    this.shown = false;
    this.active = false;
    this.downT = -1;
    this.frames.visible = false;
    this.glow.mesh.visible = false;
    this.card.visible = false;
  }

  /** Simulation step: the timers the rules depend on (power-down ends the question row). */
  update(dt: number, _time: number): void {
    if (!this.shown) return;
    this.upT += dt;
    if (this.reaction >= 0) this.reaction += dt;
    if (this.ringT >= 0) this.ringT = this.ringT > 2 ? -1 : this.ringT + dt;
    if (this.downT >= 0) {
      this.downT += dt;
      if (this.downT >= GATE_POWER.down) this.hide();
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.card.removeFromParent();
    this.frames.geometry.dispose();
    this.frameMaterial.dispose();
    this.frames.dispose();
    this.glow.dispose();
    this.card.geometry.dispose();
    this.cardMaterial.dispose();
  }

  // ---------------------------------------------------------------- visuals

  /** Accent colour of a state (linear). */
  private stateColor(s: GateState): THREE.Color {
    const c = this.colors;
    if (s === 'correct' || s === 'reveal') return this.assist ? c.correctAssist : c.correct;
    if (s === 'wrong') return this.assist ? c.wrongAssist : c.wrong;
    return c.cyan;
  }

  private stateHex(s: GateState): string {
    if (s === 'correct' || s === 'reveal') return this.assist ? STATE_COLORS.correctAssist : STATE_COLORS.correct;
    if (s === 'wrong') return this.assist ? STATE_COLORS.wrongAssist : STATE_COLORS.wrong;
    return CARD_COLORS.bevel;
  }

  /** Card content of gate i for its state, in plate-local metres. */
  private layoutCard(i: number): void {
    const s = this.states[i];
    const out: CardQuad[] = [];
    const border = srgb(this.stateHex(s));
    const plate: CardQuad = {
      x0: -1,
      x1: 1,
      y0: -0.84,
      y1: 0.84,
      u0: -1,
      u1: 1,
      vTop: 0.84,
      vBottom: -0.84,
      mode: s === 'idle' || s === 'dim' ? 0 : 0.5,
      rgb: border,
      alpha: 1,
    };
    out.push(plate);
    if (s === 'correct' || s === 'wrong') {
      const q = layoutIcon(s === 'correct' ? CHECK : CROSS, s === 'correct' ? 0.92 : 0.82);
      out.push({ ...q, mode: 1, rgb: srgb(this.stateHex(s)), alpha: 1 });
    } else {
      const white = srgb(CARD_COLORS.glyph);
      for (const q of layoutNumber(this.texts[i]).quads) out.push({ ...q, mode: 1, rgb: white, alpha: s === 'dim' ? 0.62 : 1 });
    }
    this.cards[i] = out.slice(0, QUADS_PER_CARD);
  }

  /** Per rendered frame (entities/index.ts drives it): instances, glows and cards. */
  render(dt: number, time: number): void {
    void dt;
    const env = this.env;
    if (!this.shown) {
      this.frames.visible = false;
      this.glow.mesh.visible = false;
      this.card.visible = false;
      return;
    }
    this.frames.visible = true;
    this.card.visible = true;
    const D = GATE_DIM;
    const direct = env.pipeline === 'direct';
    const up = Math.min(1, this.upT / GATE_POWER.up);
    const down = this.downT >= 0 ? Math.min(1, this.downT / GATE_POWER.down) : 0;
    const power = smooth(0, 1, up) * (1 - down);
    const grow = 1 - Math.pow(1 - up, 3);
    const cardAlpha = smooth(0.35, 0.9, up) * (1 - smooth(0, 0.6, down));
    const runnerZ = env.runnerZ;
    const ahead = runnerZ - this.z;
    const beaconDist = smooth(BEACON_FADE.to, BEACON_FADE.from, ahead);
    const overhead = env.overheadAt(this.z) !== null ? 0 : 1;
    const reduce = env.reduceMotion;
    const r = this.reaction;
    const probe = env.probeFrame;
    const pulse = 0.5 + 0.5 * Math.sin(time * Math.PI * 2 * 1.2);

    this.glow.begin();
    for (let i = 0; i < LANE_COUNT; i++) {
      const s = this.states[i];
      const x = LANE_X[i];
      const bob = reduce || this.answered ? 0 : Math.sin(time * 2.2 + i * 0.9) * 0.035;
      const y = D.hover + bob + env.bend(this.z);
      let rotZ = 0;
      let pop = 1;
      if (r >= 0 && i === this.chosen) {
        pop = 1 + 0.05 * Math.sin(Math.PI * Math.min(1, r / 0.28));
        if (s === 'wrong' && !reduce) rotZ = 0.075 * Math.sin(Math.PI * 2 * 1.6 * r) * Math.exp(-2.2 * r);
      }
      const sy = Math.max(0.02, grow) * (1 - 0.92 * down);
      const m = this.matrices[i];
      m.compose(this._pos.set(x, y, this.z), this._quat.setFromEuler(this._euler.set(0, 0, rotZ)), this._scale.set(pop, pop * sy, pop));
      this.frames.setMatrixAt(i, m);

      // Glow colour and strength of the state (HDR on the Composer: the strip blooms).
      const base = this.stateColor(s);
      let k: number;
      switch (s) {
        case 'correct':
          k = (direct ? 1.9 : 4.0) * (0.9 + 0.1 * pulse);
          break;
        case 'wrong':
          k = direct ? 1.6 : 3.0;
          break;
        case 'reveal':
          k = (direct ? 1.6 : 3.2) * (0.75 + 0.25 * pulse);
          break;
        case 'dim':
          k = direct ? 0.5 : 0.9;
          break;
        default:
          k = direct ? 1.45 : 3.0;
      }
      const g = this.tmpColor.copy(base).multiplyScalar(k * power);
      this.iGlow.setXYZW(i, g.r, g.g, g.b, 0);
      const dissolve = down > 0 ? down * 0.85 : (1 - up) * 0.5;
      if (probe || this.upT < 0.05) {
        const p = env.probe(x, 1.5, this.z);
        this.sunVis[i] = p.sunVis;
        this.skyVis[i] = p.skyVis;
      }
      this.iProbe.setXYZW(i, this.sunVis[i], this.skyVis[i], s === 'dim' ? 0.45 : 1, dissolve);

      // Ground glow under the gate, beacon above it, strip halos.
      const gy = 0.03 + env.bend(this.z);
      this.glow.ground(x, gy, this.z, 1.15 * pop, 0.85 * pop, base, 1, GLOW_SHAPE.disc, (s === 'dim' ? 0.12 : 0.42) * power);
      let beacon = beaconDist * overhead;
      if (s === 'reveal') beacon = Math.max(beacon, 0.55 * overhead) * (0.6 + 0.4 * pulse);
      if (s === 'dim' || s === 'wrong') beacon *= 0.3;
      if (beacon > 0.01) {
        const hh = 9;
        this.glow.pillar(x, y + (D.height - D.hover) * sy + hh - 0.2, this.z, 0.34, hh, env.camPos, base, 1, GLOW_SHAPE.beam, beacon * power * (direct ? 1.1 : 1.6));
      }
      const halo = (direct ? 0.5 : 0.16) * (s === 'dim' ? 0.4 : 1) * power;
      if (halo > 0.01) {
        for (const [hx, hy, hw, hh] of gateStripRects()) {
          const wy = y + hy * sy * pop;
          this.glow.quad(x + hx * pop, wy, this.z + D.depth / 2 + 0.03, (hw / 2) * pop, 0, 0, 0, (hh / 2) * sy * pop, 0, base, 1, GLOW_SHAPE.bar, halo);
        }
      }
    }
    // The correct answer's light ring sweeps down the lane.
    if (this.ringT >= 0 && this.chosen >= 0) {
      const t = this.ringT;
      const fade = 1 - smooth(0.2, 0.85, t);
      if (fade > 0) {
        const rz = this.z - t * 11;
        const rad = 0.9 + t * 2.2;
        this.glow.ground(LANE_X[this.chosen], 0.05 + env.bend(rz), rz, rad, rad, this.stateColor('correct'), 1, GLOW_SHAPE.ring, (direct ? 1.4 : 2.6) * fade);
      }
    }
    this.glow.end();
    this.frames.instanceMatrix.needsUpdate = true;
    this.iGlow.needsUpdate = true;
    this.iProbe.needsUpdate = true;
    this.writeCards(cardAlpha);
    const u = cardUniformsOf(this.cardMaterial);
    const manual = env.manualCardDepth;
    if (u) u.uManualDepth.value = manual ? 1 : 0;
    this.cardMaterial.depthTest = !manual;
  }

  private writeCards(alpha: number): void {
    const D = GATE_DIM;
    const cosT = Math.cos(D.plateTilt);
    const sinT = Math.sin(D.plateTilt);
    const pos = this.cardPos;
    let q = 0;
    for (let i = 0; i < LANE_COUNT; i++) {
      const e = this.matrices[i].elements;
      // Local plate point (lx, ly) -> gate local (lx, cy + ly cos, pz - ly sin) -> world (matrix).
      const cy = D.plateCentreY - D.hover;
      for (const c of this.cards[i]) {
        const corners: Array<[number, number, number, number]> = [
          [c.x0, c.y0, c.u0, c.vBottom],
          [c.x1, c.y0, c.u1, c.vBottom],
          [c.x1, c.y1, c.u1, c.vTop],
          [c.x0, c.y1, c.u0, c.vTop],
        ];
        // Glyphs sit a hair in front of the plate.
        const lift = c.mode > 0.75 ? 0.004 : 0;
        for (let k = 0; k < 4; k++) {
          const [lx, ly, u, v] = corners[k];
          const gx = lx;
          const gy = cy + ly * cosT;
          const gz = D.plateZ + lift - ly * sinT;
          const o = (q * 4 + k) * 3;
          pos[o] = e[0] * gx + e[4] * gy + e[8] * gz + e[12];
          pos[o + 1] = e[1] * gx + e[5] * gy + e[9] * gz + e[13];
          pos[o + 2] = e[2] * gx + e[6] * gy + e[10] * gz + e[14];
          const uo = (q * 4 + k) * 2;
          // Plates carry plate-local metres for the rounded-rectangle SDF, glyphs atlas UVs.
          this.cardUv[uo] = c.mode > 0.75 ? u : lx;
          this.cardUv[uo + 1] = c.mode > 0.75 ? v : ly;
          const co = (q * 4 + k) * 4;
          this.cardCol[co] = c.rgb[0];
          this.cardCol[co + 1] = c.rgb[1];
          this.cardCol[co + 2] = c.rgb[2];
          this.cardCol[co + 3] = c.alpha * alpha;
          this.cardMode[q * 4 + k] = c.mode;
        }
        q++;
      }
    }
    const g = this.card.geometry;
    g.setDrawRange(0, q * 6);
    for (const name of ['position', 'aUv', 'aColor', 'aMode']) {
      const a = g.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, q * 4 * a.itemSize);
      a.needsUpdate = true;
    }
  }
}
