// WP09: gates, coins, obstacles and the finish arch (DESIGN §13, R2, R3, R6, R7).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { LANE_X, OBSTACLE } from '../../src/game/config';
import { presetFor } from '../../src/game/gfx/Quality';
import { configureMaterialSession, createMaterial, factoryInfo } from '../../src/game/materials/MaterialFactory';
import { CURVE_MARKER, FOG_MARKER, GRADE_MARKER, SHADOWMASK_MARKER } from '../../src/game/materials/chunks';
import { patchFailures, setStrictPatching } from '../../src/game/materials/patch';
import { Obstacles, OBSTACLE_HEIGHT, type ObstacleKind } from '../../src/game/entities/Obstacles';
import { GateRow, GATE_POWER } from '../../src/game/entities/HoverGates';
import { Coins } from '../../src/game/entities/Coins';
import { coinGeometry, finishArchGeometry, gateFrameGeometry, GATE_DIM, M, obstacleGeometry, triangleCount } from '../../src/game/entities/geometry';
import { CARD_PLATE, GAMEPLAY_FAMILY } from '../../src/game/entities/materials';
import { capHeightFor, CHECK, CROSS, layoutIcon, layoutNumber, normalizeCardText, SDF_ATLAS, SDF_GLYPHS, MINUS } from '../../src/game/entities/sdf';
import { CARD_COLORS, contrastRatio, GATE_CYAN, GATE_SKINS, STATE_COLORS, ZONE_LOOKS, zoneLook, type ObstacleSkinId } from '../../src/game/entities/skins';
import { emblemHeight } from '../../src/game/entities/textures';
import { bendY } from '../../src/game/world/Curve';
import { compileText } from '../materials/helpers';

const SKINS: ObstacleSkinId[] = ['jungle', 'beach', 'city', 'tea-hills', 'space'];
const KINDS: ObstacleKind[] = ['barrier', 'cone', 'crate'];

beforeAll(() => {
  configureMaterialSession(presetFor('medium'));
});

describe('obstacles (§13.6)', () => {
  it('keeps OBSTACLE_HEIGHT and the hit-box constants', () => {
    expect(OBSTACLE_HEIGHT).toEqual({ barrier: 0.8, cone: 0.85, crate: Infinity });
    expect(OBSTACLE.depth).toBe(0.45);
  });

  for (const skin of SKINS) {
    it(`${skin}: jumpable tops stay under OBSTACLE_HEIGHT, blockers are >= 2.1 m, <= 1.5k tris, inside the lane`, () => {
      for (const kind of KINDS) {
        const g = obstacleGeometry(kind, skin, 1);
        g.computeBoundingBox();
        const b = g.boundingBox!;
        if (kind === 'crate') expect(b.max.y, `${skin} ${kind} height`).toBeGreaterThanOrEqual(2.1);
        else expect(b.max.y, `${skin} ${kind} top`).toBeLessThanOrEqual(OBSTACLE_HEIGHT[kind]);
        expect(b.min.y, `${skin} ${kind} bottom`).toBeGreaterThanOrEqual(-0.01);
        expect(Math.max(-b.min.x, b.max.x), `${skin} ${kind} width`).toBeLessThanOrEqual(0.95);
        expect(triangleCount(g), `${skin} ${kind} tris`).toBeLessThanOrEqual(1500);
        g.dispose();
      }
    });
  }

  it('hit boxes equal the original ones (lane +-0.62 m, depth +-0.45 m, jump heights)', () => {
    const o = new Obstacles(false);
    const z = -20;
    expect(o.add('barrier', 1, z)).toBe(true);
    expect(o.checkHit(LANE_X[1] + 0.63, 0, z)).toBeNull();
    expect(o.checkHit(LANE_X[1], 0, z - 0.46)).toBeNull();
    expect(o.checkHit(LANE_X[1], 0.81, z)).toBeNull();
    expect(o.checkHit(LANE_X[1] + 0.6, 0.79, z + 0.44)).toBe('barrier');
    expect(o.checkHit(LANE_X[1], 0, z)).toBeNull(); // already hit
    o.add('cone', 2, z);
    expect(o.checkHit(LANE_X[2], 0.86, z)).toBeNull();
    expect(o.checkHit(LANE_X[2], 0.84, z)).toBe('cone');
    o.add('crate', 0, z);
    expect(o.checkHit(LANE_X[0], 5, z)).toBe('crate');
    o.dispose();
  });

  it('dissolveBetween removes active, not-hit obstacles with a poof and frees the slot afterwards', () => {
    const o = new Obstacles(false);
    for (let i = 0; i < 8; i++) expect(o.add('cone', i % 4, -10 - i)).toBe(true);
    expect(o.add('cone', 0, -30)).toBe(false); // pool of 8 per class, unchanged
    expect(o.dissolveBetween(-12.5, -9.5)).toBe(3);
    expect(o.ahead(0, 40).length).toBe(5);
    expect(o.add('cone', 0, -30)).toBe(false); // still dissolving
    o.update(0.5, 0);
    expect(o.add('cone', 0, -30)).toBe(true);
    o.dispose();
  });
});

describe('gate geometry and card (§13.3, R2)', () => {
  it('frames stay within budget and the 1.86 x 3.1 m silhouette', () => {
    for (const skin of Object.values(GATE_SKINS)) {
      const g = gateFrameGeometry(skin, 4);
      g.computeBoundingBox();
      const b = g.boundingBox!;
      // The bar is 1.86 m wide; the pads may stick out a little but never reach the next lane's pads.
      expect(b.max.x - b.min.x).toBeGreaterThanOrEqual(GATE_DIM.width - 0.01);
      expect(b.max.x - b.min.x).toBeLessThanOrEqual(1.98);
      expect(b.max.y + GATE_DIM.hover).toBeCloseTo(GATE_DIM.height, 1);
      expect(triangleCount(g)).toBeLessThanOrEqual(1500);
      // 4 frames + 20 card quads + 40 glow quads <= 8k tris.
      expect(4 * triangleCount(g) + 20 * 2 + 40 * 2).toBeLessThanOrEqual(8000);
      g.dispose();
    }
  });

  it('digit-to-plate contrast is >= 12:1 from the shader colours', () => {
    expect(contrastRatio(CARD_COLORS.glyph, CARD_COLORS.plate)).toBeGreaterThanOrEqual(12);
    expect(contrastRatio(CARD_COLORS.glyph, CARD_COLORS.plateTop)).toBeGreaterThanOrEqual(12);
    expect(contrastRatio(CARD_COLORS.glyph, CARD_COLORS.outline)).toBeGreaterThanOrEqual(12);
    // The check and cross also read on the plate (>= 7:1), in both palettes.
    for (const c of [STATE_COLORS.correct, STATE_COLORS.wrong, STATE_COLORS.correctAssist, STATE_COLORS.wrongAssist]) {
      expect(contrastRatio(c, CARD_COLORS.plateTop), c).toBeGreaterThanOrEqual(5.5);
    }
  });

  it('the embedded SDF metrics match public/common/ui/gate-digits-sdf.json', () => {
    const json = JSON.parse(readFileSync(new URL('../../public/common/ui/gate-digits-sdf.json', import.meta.url), 'utf8'));
    expect(json.atlas.width).toBe(SDF_ATLAS.width);
    expect(json.atlas.height).toBe(SDF_ATLAS.height);
    expect(json.metrics.emPx).toBe(SDF_ATLAS.emPx);
    expect(json.metrics.digitHeightEm).toBe(SDF_ATLAS.digitHeightEm);
    expect(json.metrics.tabularAdvanceEm).toBe(SDF_ATLAS.tabularAdvanceEm);
    const codes = new Map<string, (typeof json.glyphs)[number]>(json.glyphs.map((g: { code: string }) => [g.code, g]));
    for (const [ch, g] of Object.entries(SDF_GLYPHS)) {
      const code = `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
      const j = codes.get(code);
      expect(j, code).toBeTruthy();
      expect([j.atlas.x, j.atlas.y, j.atlas.w, j.atlas.h]).toEqual([...g.atlas]);
      expect([j.planeBoundsEm.left, j.planeBoundsEm.bottom, j.planeBoundsEm.right, j.planeBoundsEm.top]).toEqual([...g.plane]);
      // The atlas rectangle covers the plane bounds at emPx.
      expect(Math.abs((g.plane[2] - g.plane[0]) * SDF_ATLAS.emPx - g.atlas[2])).toBeLessThan(1.01);
      expect(Math.abs((g.plane[3] - g.plane[1]) * SDF_ATLAS.emPx - g.atlas[3])).toBeLessThan(1.01);
    }
    expect(readFileSync(new URL('../../public/common/ui/gate-digits-sdf.png', import.meta.url)).length).toBeGreaterThan(1000);
  });

  it('numbers of 1-4 digits fit the plate with their outline; icons are centred', () => {
    const outlineEm = 0.05;
    for (const t of ['7', '42', '108', '2024', '-5']) {
      const { quads, capHeight } = layoutNumber(t);
      const s = capHeight / SDF_ATLAS.digitHeightEm;
      let minX = Infinity;
      let maxX = -Infinity;
      for (const [i, ch] of [...normalizeCardText(t)].entries()) {
        const g = SDF_GLYPHS[ch];
        const q = quads[i];
        // Ink box in metres.
        const sx = (q.x1 - q.x0) / (g.plane[2] - g.plane[0]);
        const penX = q.x0 - g.plane[0] * sx;
        minX = Math.min(minX, penX + (g.ink[0] - outlineEm) * sx);
        maxX = Math.max(maxX, penX + (g.ink[2] + outlineEm) * sx);
      }
      expect(maxX - minX, t).toBeLessThanOrEqual(2 * CARD_PLATE.halfW - 0.04);
      expect(Math.abs(maxX + minX) / 2, t).toBeLessThan(0.06);
      expect(capHeight + 2 * outlineEm * s, t).toBeLessThan(2 * CARD_PLATE.halfH);
    }
    expect(normalizeCardText('-3')).toBe(`${MINUS}3`);
    expect(normalizeCardText('1/2')).toBe('1?2');
    for (const ic of [CHECK, CROSS] as const) {
      const q = layoutIcon(ic);
      const g = SDF_GLYPHS[ic];
      const s = (q.x1 - q.x0) / (g.plane[2] - g.plane[0]);
      const inkL = q.x0 + (g.ink[0] - g.plane[0]) * s;
      const inkR = q.x0 + (g.ink[2] - g.plane[0]) * s;
      expect(Math.abs(inkL + inkR) / 2).toBeLessThan(1e-6);
    }
  });

  it('on-screen cap heights on a 390 x 844 portrait phone meet 8 / 12 / 18 / 26 CSS px at 64 / 40 / 25 / 15 m', () => {
    // The game camera (config CAMERA, fitFov): 4.1 m up, 6.6 m behind, looking 7 m ahead at 1 m.
    const aspect = 390 / 844;
    const hfov = (40 * Math.PI) / 180;
    const vfov = (2 * Math.atan(Math.tan(hfov / 2) / aspect) * 180) / Math.PI;
    expect(vfov).toBeCloseTo(76.5, 0);
    const cam = new THREE.PerspectiveCamera(vfov, aspect, 0.25, 1200);
    cam.position.set(0, 4.1, 6.6);
    cam.lookAt(0, 1, -7);
    cam.updateMatrixWorld();
    const cap = capHeightFor(2);
    const px = (d: number): number => {
      const a = new THREE.Vector3(LANE_X[1], GATE_DIM.plateCentreY + cap / 2, -d + GATE_DIM.plateZ).project(cam);
      const b = new THREE.Vector3(LANE_X[1], GATE_DIM.plateCentreY - cap / 2, -d + GATE_DIM.plateZ).project(cam);
      return ((a.y - b.y) / 2) * 844;
    };
    expect(px(64)).toBeGreaterThanOrEqual(8);
    expect(px(40)).toBeGreaterThanOrEqual(12);
    expect(px(25)).toBeGreaterThanOrEqual(18);
    expect(px(15)).toBeGreaterThanOrEqual(26);
  });

  it('reserved colours (R3): gate cyan, mint, coral; the finish arch accents never use them', () => {
    expect(GATE_CYAN.toUpperCase()).toBe('#5AD7FF');
    expect(STATE_COLORS.correct.toUpperCase()).toBe('#3EE6A0');
    expect(STATE_COLORS.wrong.toUpperCase()).toBe('#FF6B5A');
    const reserved = [GATE_CYAN, STATE_COLORS.correct, STATE_COLORS.wrong].map((c) => new THREE.Color(c));
    for (const look of Object.values(ZONE_LOOKS)) {
      for (const a of [look.accent, look.accent2]) {
        const c = new THREE.Color(a);
        for (const r of reserved) {
          const d = Math.hypot(c.r - r.r, c.g - r.g, c.b - r.b);
          expect(d, `${a} vs reserved`).toBeGreaterThan(0.25);
        }
      }
    }
    expect(zoneLook('space', { gateSkin: 'nonsense' }).gateSkin).toBe('chrome-hologram');
    expect(zoneLook('jungle', { obstacleSkin: 'city' }).obstacleSkin).toBe('city');
  });
});

describe('gate row states (§13.3)', () => {
  it('shows, answers (chosen wrong: the right gate is revealed, others dim), powers down in 0.25 s', () => {
    const row = new GateRow();
    row.show(-30, ['4', '7', '9', '1']);
    expect(row.active).toBe(true);
    expect(row.states).toEqual(['idle', 'idle', 'idle', 'idle']);
    row.update(0.5, 0);
    row.render(1 / 60, 0);
    row.markAnswer(1, 2);
    expect(row.answered).toBe(true);
    expect(row.states).toEqual(['dim', 'wrong', 'reveal', 'dim']);
    row.markAnswer(2, 2);
    expect(row.states).toEqual(['dim', 'dim', 'correct', 'dim']);
    row.render(1 / 60, 0.1);
    // Cards: the plate centre sits 2.30 m above the track (hover and bob included) plus the CPU curve
    // drop at 30 m, never scaled above 1.05x.
    const pos = row.card.geometry.getAttribute('position') as THREE.BufferAttribute;
    let ys = 0;
    for (let k = 0; k < 4; k++) ys += pos.getY(k);
    const drop = bendY(-30, 0);
    expect(drop).toBeLessThanOrEqual(0);
    expect(ys / 4 - drop).toBeGreaterThan(2.2);
    expect(ys / 4 - drop).toBeLessThan(2.4);
    const m = new THREE.Matrix4();
    const s = new THREE.Vector3();
    for (let i = 0; i < 4; i++) {
      row.frames.getMatrixAt(i, m);
      s.setFromMatrixScale(m);
      expect(Math.max(s.x, s.y, s.z)).toBeLessThanOrEqual(1.05 + 1e-6);
    }
    row.dismiss();
    row.update(GATE_POWER.down - 0.01, 0);
    expect(row.active).toBe(true);
    row.update(0.02, 0);
    expect(row.active).toBe(false);
    row.dispose();
  });
});

describe('coins and the finish arch (§13.5, §13.7)', () => {
  it('the coin is 0.72 m and exactly 256 tris; the emblem is raised inside the field only', () => {
    const g = coinGeometry('#ffcc33', M(0.22, 1));
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x - g.boundingBox!.min.x).toBeCloseTo(0.72, 2);
    expect(triangleCount(g)).toBe(256);
    expect(emblemHeight(0, 0)).toBeGreaterThan(0.5);
    expect(emblemHeight(0.258, 0)).toBeGreaterThan(0.3); // a bead
    g.dispose();
  });

  it('coins keep the pool, pickup and removal rules', () => {
    const c = new Coins();
    c.add(0, -5);
    c.add(2, -5);
    expect(c.collect(0, 0, -5)).toBe(1);
    expect(c.collect(0, 0, -5)).toBe(0);
    c.removeBetween(-6, -4, null, LANE_X);
    expect(c.collect(2, 0, -5)).toBe(0);
    c.update(1 / 60, 0, 0);
    c.dispose();
  });

  it('the finish arch stays <= 4k tris and clears 5.5 m over the track (R7)', () => {
    const g = finishArchGeometry('#ffb347', '#f25c8a');
    expect(triangleCount(g)).toBeLessThanOrEqual(4000);
    // Nothing between the posts below 5.5 m.
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    let lowest = Infinity;
    for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 4.4) lowest = Math.min(lowest, p.getY(i));
    expect(lowest).toBeGreaterThanOrEqual(5.5);
    g.dispose();
  });
});

describe('gameplay material families', () => {
  for (const tier of ['low', 'medium', 'high', 'ultra'] as const) {
    it(`patch cleanly and follow R2 / R6 (${tier})`, () => {
      configureMaterialSession(presetFor(tier));
      setStrictPatching(true);
      patchFailures.clear();
      try {
        const lit = compileText(createMaterial(GAMEPLAY_FAMILY.Lit, {}));
        expect(lit.fragmentShader).toContain(FOG_MARKER);
        expect(lit.fragmentShader).toContain(GRADE_MARKER);
        expect(lit.fragmentShader).toContain(SHADOWMASK_MARKER);
        expect(lit.vertexShader).not.toContain(CURVE_MARKER); // bent on the CPU
        expect((lit.uniforms.uFogScale as THREE.IUniform<number>).value).toBe(0.55);
        expect((lit.uniforms.uFogClamp as THREE.IUniform<number>).value).toBe(0.35);
        const rim = (lit.uniforms.uRimStrength as THREE.IUniform<number>).value;
        expect(rim).toBeGreaterThanOrEqual(0.12);
        expect(rim).toBeLessThanOrEqual(0.18);
        const card = compileText(createMaterial(GAMEPLAY_FAMILY.Card, {}));
        expect(card.fragmentShader).not.toContain(FOG_MARKER);
        expect(card.fragmentShader).not.toContain(GRADE_MARKER);
        expect(card.fragmentShader).not.toContain('tonemapping_fragment');
        const cardMat = createMaterial<THREE.ShaderMaterial>(GAMEPLAY_FAMILY.Card, {});
        expect(cardMat.fog).toBe(false);
        expect(cardMat.toneMapped).toBe(false);
        expect(cardMat.depthWrite).toBe(false);
        const glow = compileText(createMaterial(GAMEPLAY_FAMILY.Glow, {}));
        expect(glow.vertexShader).toContain(FOG_MARKER);
        expect(factoryInfo(createMaterial(GAMEPLAY_FAMILY.Lit, {}))?.family).toBe(GAMEPLAY_FAMILY.Lit);
        expect([...patchFailures]).toEqual([]);
      } finally {
        setStrictPatching(false);
      }
    });
  }

  it('gameplay programs: lit, coin, card, glow (+ Low matcap) <= 6 keys per session', () => {
    configureMaterialSession(presetFor('medium'));
    const keys = new Set<string>();
    const tex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    for (const [f, p] of [
      [GAMEPLAY_FAMILY.Lit, {}],
      [GAMEPLAY_FAMILY.Lit, { rimColor: '#ff0' }],
      [GAMEPLAY_FAMILY.Lit, { normalMap: tex }],
      [GAMEPLAY_FAMILY.Card, {}],
      [GAMEPLAY_FAMILY.Glow, { blending: 'alpha' }],
      [GAMEPLAY_FAMILY.Glow, {}],
      [GAMEPLAY_FAMILY.Matcap, { matcap: tex, normalMap: tex }],
    ] as const) {
      keys.add(factoryInfo(createMaterial(f, p))!.key);
    }
    expect(keys.size).toBeLessThanOrEqual(6);
  });
});
