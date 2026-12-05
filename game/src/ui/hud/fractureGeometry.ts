/** Procedural glass in screen percentages. No canvas bitmap, shader or render target. */
export interface GlassShard { path: string; cx: number; cy: number; delay: number; vx: number; spin: number }
export interface Fracture { center: [number, number]; spokes: string; rings: string; crater: string; facets: string; shards: GlassShard[] }
const n = (x: number): string => x.toFixed(3);
const point = (x: number, y: number): string => `${n(x)} ${n(y)}`;
const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));

export function buildFracture(contactX: number, contactY: number, seed: number): Fracture {
  const cx = clamp(Number.isFinite(contactX) ? contactX : 50, 1, 99);
  const cy = clamp(Number.isFinite(contactY) ? contactY : 55, 1, 99);
  let state = ((Math.trunc(seed) + 1) * 2654435761) >>> 0;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  const rays: Array<Array<[number, number]>> = [];
  let spokes = '', rings = '', crater = '', facets = '';
  const shards: GlassShard[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + (random() - .5) * .16;
    const dx = Math.cos(a), dy = Math.sin(a) * .5;
    const edge = Math.min(Math.abs(dx)<1e-6?Infinity:dx > 0 ? (102 - cx) / dx : (-2 - cx) / dx, Math.abs(dy)<1e-6?Infinity:dy > 0 ? (102 - cy) / dy : (-2 - cy) / dy);
    const points: Array<[number, number]> = [[cx, cy]];
    for (const fraction of [.07, .23, .48, 1]) {
      const radius = edge * fraction;
      const wiggle = fraction === 1 ? 0 : (random() - .5) * radius * .14;
      points.push([cx + dx * radius - dy * wiggle, cy + dy * radius + dx * wiggle * .5]);
    }
    spokes += `M${point(cx, cy)}${points.slice(1).map(p => `L${point(...p)}`).join('')}`;
    rays.push(points);
  }
  for (let ring = 1; ring <= 3; ring++) {
    // Unequal, angular ring cells are the spiderweb; leave a few outer fissures disconnected.
    for (let i = 0; i < rays.length; i++) {
      if (ring === 3 && i % 3 === 1) continue;
      const p = rays[i][ring], q = rays[(i + 1) % rays.length][ring];
      const mid: [number, number] = [(p[0] + q[0]) * .5 + (random() - .5) * ring, (p[1] + q[1]) * .5 + (random() - .5) * ring * .5];
      rings += `M${point(...p)}L${point(...mid)}L${point(...q)}`;
    }
  }
  for (let i = 0; i < 18; i++) {
    const a = i / 18 * Math.PI * 2, radius = 2.5 + random() * 1.6;
    crater += `${i ? 'L' : 'M'}${point(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius * .5)}`;
  }
  crater += 'Z';
  for (let i = 0; i < 12; i += 2) {
    const a = rays[i][1], b = rays[(i + 1) % 12][2], c = rays[(i + 2) % 12][1];
    const path = `M${point(...a)}L${point(...b)}L${point(...c)}Z`;
    facets += path;
    shards.push({path, cx:(a[0]+b[0]+c[0])/3, cy:(a[1]+b[1]+c[1])/3, delay:.12+i*.035, vx:(random()-.5)*9, spin:(random()-.5)*80});
  }
  return {center:[cx,cy],spokes,rings,crater,facets,shards};
}

/** Seconds since lens contact. A repeated timestamp produces exactly the same paused pose. */
export function shardPose(age: number, shard: GlassShard) {
  const t = Math.max(0, age - shard.delay);
  return { x: shard.vx * t, y: 4 * t + 56 * t * t, rotation: shard.spin * t, opacity: clamp(1 - t / 1.25, 0, 1) };
}

/** Wind is confined to the outer 9%; central gate lanes stay untouched at every phase. */
export function windPaths(time: number): [string, string] {
  let white = '', gold = '';
  for (let i = 0; i < 8; i++) {
    const side = i % 2, phase = ((time * 1.8 + i * .137) % 1 + 1) % 1;
    const y = 25 + phase * 80;
    const x = side ? 98 - (i % 4) : 2 + (i % 4);
    const path = `M${point(x, y)}l${side ? 3 : -3} ${n(4 + phase * 9)}`;
    if (i < 4) white += path; else gold += path;
  }
  return [white,gold];
}
