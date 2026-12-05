// WP13: Tea Hills and Space packs. R3 (reserved colours) over the Space materials, R4 for the Tea Hills valley
// mist, R7 overheads in both layouts, and the pack files (when built) against the layouts.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FLAME_COLOR, HOLO_COLORS, LANE_STRIP_COLOR, SPACE_ZONE_EMISSIVES } from '../../src/game/world/zones/space/palette';
import { VALLEY_MIST, mistClearOfGates } from '../../src/game/world/zones/tea-hills/mist';

const MOBILE = path.resolve(__dirname, '../..');
const readJson = (p: string) => JSON.parse(fs.readFileSync(path.join(MOBILE, p), 'utf8'));
const hue = (c: THREE.Color): { h: number; s: number; l: number } => {
  const o = { h: 0, s: 0, l: 0 };
  c.getHSL(o);
  return { h: o.h * 360, s: o.s, l: o.l };
};
const RESERVED = { cyan: new THREE.Color('#5AD7FF'), mint: new THREE.Color('#3EE6A0'), coral: new THREE.Color('#FF6B5A') };
/** A colour reads as a reserved one when its hue is within 18 degrees of it and it is clearly saturated. */
function reservedName(c: THREE.Color): string | null {
  const a = hue(c);
  if (a.s < 0.25) return null;
  for (const [name, r] of Object.entries(RESERVED)) {
    const b = hue(r.clone());
    const d = Math.min(Math.abs(a.h - b.h), 360 - Math.abs(a.h - b.h));
    if (d <= 18) return name;
  }
  return null;
}

describe('WP13 Space: reserved colours (R3)', () => {
  it('lane strips are violet', () => {
    const h = hue(LANE_STRIP_COLOR);
    expect(h.h).toBeGreaterThan(250);
    expect(h.h).toBeLessThan(300);
    expect(h.s).toBeGreaterThan(0.5);
    const lane = readJson('art/layouts/space/world.json').materials.lane_strip;
    const hl = hue(new THREE.Color(...(lane.emissive as [number, number, number])));
    expect(hl.h).toBeGreaterThan(250);
    expect(hl.h).toBeLessThan(300);
  });

  it('the reserved-colour check itself catches the reserved colours', () => {
    expect(reservedName(RESERVED.cyan)).toBe('cyan');
    expect(reservedName(RESERVED.mint)).toBe('mint');
    expect(reservedName(RESERVED.coral)).toBe('coral');
  });

  it('no Space scenery emissive (layout materials, zone module, shader colours) uses cyan, mint or coral', () => {
    const world = readJson('art/layouts/space/world.json');
    const found: string[] = [];
    for (const [id, m] of Object.entries(world.materials as Record<string, { emissive?: [number, number, number] }>)) {
      if (!m.emissive) continue;
      const n = reservedName(new THREE.Color(...m.emissive));
      if (n) found.push(`${id}: ${n}`);
    }
    for (const c of [...SPACE_ZONE_EMISSIVES, HOLO_COLORS.a, HOLO_COLORS.b, FLAME_COLOR]) {
      const n = reservedName(c);
      if (n) found.push(`zone #${c.getHexString()}: ${n}`);
    }
    expect(found).toEqual([]);
  });

  it('the shipped Space world.json (when packed) keeps the same emissives', () => {
    const p = path.join(MOBILE, 'public/worlds/space/world.json');
    if (!fs.existsSync(p)) return;
    const world = JSON.parse(fs.readFileSync(p, 'utf8'));
    for (const [id, m] of Object.entries(world.materials as Record<string, { emissive?: [number, number, number] }>)) {
      if (m.emissive) expect(reservedName(new THREE.Color(...m.emissive)), id).toBeNull();
    }
  });
});

describe('WP13 overheads (R7)', () => {
  const kitOverhead = (world: string, assets: Record<string, [number, number]>) => {
    const w = readJson(`art/layouts/${world}/world.json`);
    for (const id of w.loop as string[]) {
      const c = readJson(`art/layouts/${world}/${id}.json`);
      for (const k of c.kit as Array<{ asset: string; pos: [number, number, number] }>) {
        const span = assets[k.asset];
        if (!span) continue;
        const d0 = k.pos[2] + span[0];
        const d1 = k.pos[2] + span[1];
        const covered = (c.overhead ?? []).some((o: { d: [number, number] }) => o.d[0] <= d0 && o.d[1] >= d1);
        expect(covered, `${id}: ${k.asset} at d ${k.pos[2]} has no overhead range`).toBe(true);
      }
    }
  };

  it('every Space arch, docking ring and canyon arch is declared as an overhead range', () => {
    kitOverhead('space', { st_arch: [-0.75, 0.75], st_arch_holo: [-0.1, 0.1], st_dock_rings: [16.1, 31.9] });
    const s2 = readJson('art/layouts/space/s_s2_canyon.json');
    expect(s2.overhead.length).toBe(2);
  });

  it('the Tea Hills declare no overhead (the viaduct runs beside the track at x = +22)', () => {
    const w = readJson('art/layouts/tea-hills/world.json');
    for (const id of w.loop as string[]) {
      const c = readJson(`art/layouts/tea-hills/${id}.json`);
      expect(c.overhead ?? []).toEqual([]);
      for (const k of c.kit as Array<{ asset: string; pos: [number, number, number] }>) if (k.asset === 'tt_viaduct') expect(k.pos[0]).toBeGreaterThan(14);
    }
  });
});

describe('WP13 Tea Hills valley mist (R4)', () => {
  it('every mist sheet stays below the track and beyond the camera-to-gate volume', () => {
    const hx = (VALLEY_MIST.size[0] * VALLEY_MIST.maxScale) / 2 + 2.5; // + the slow lateral drift
    for (const x of VALLEY_MIST.x) for (const y of VALLEY_MIST.y) expect(mistClearOfGates(VALLEY_MIST.side * x, y + 0.25, hx)).toBe(true);
    expect(mistClearOfGates(3, -6, 1)).toBe(false);
    expect(mistClearOfGates(40, 0.5, 5)).toBe(false);
  });

  it('the valley is below the mist: the join profile falls below the sheets on the valley side', () => {
    const w = readJson('art/layouts/tea-hills/world.json');
    const prof = w.joinProfile as [number, number][];
    const at = (x: number) => {
      for (let i = 1; i < prof.length; i++) if (prof[i][0] >= x) {
        const [x0, y0] = prof[i - 1];
        const [x1, y1] = prof[i];
        return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
      }
      return prof[prof.length - 1][1];
    };
    for (let x = VALLEY_MIST.x[0]; x <= VALLEY_MIST.x[1]; x += 4) expect(at(x)).toBeLessThan(VALLEY_MIST.y[1]);
  });
});
