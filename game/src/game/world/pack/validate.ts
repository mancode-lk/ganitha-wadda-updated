// Structural check of a world.json against ./types.ts, without touching any file. Used by
// scripts/assets/validate-pack.mjs (which adds the file, GLB, KTX2, PNG and size checks), by the
// tests and by dev builds of the runtime. Only `import type` here: Node runs this file directly
// with type stripping, so it may not import values from other .ts files.
import type { PackChunk, PackSpecies, SkySlot, WorldPack } from './types';

export interface PackCheck {
  errors: string[];
  warnings: string[];
}

/** Mirrors CHUNK_CAPS, CORRIDOR.overheadMin, PROBE_GRID and MASK_GRID (tests keep them equal). */
export const VALIDATE_LIMITS = {
  lod0Tris: 45000,
  lod1Tris: 15000,
  meshes: 3,
  scatter: 400,
  overheadMin: 5.5,
  probe: { width: 9, height: 96 },
  mask: { width: 64, height: 128 },
  loopChunks: 11,
  farStrips: 3,
} as const;

const SLOTS: SkySlot[] = ['main', 'finale'];
const PACK_IDS = ['jungle', 'beach', 'city', 'tea-hills', 'space', 'testbed'];
const WIND = ['none', 'grass', 'shrub', 'tree', 'palm'];
const SHADOW = ['none', 'layer2'];
const WATER_TAGS = ['river', 'waterfall', 'puddle', 'shore'];
const OVERHEAD_KINDS = ['tunnel', 'bridge', 'arch', 'canopy', 'other'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isRGB = (v: unknown, max = 1): boolean =>
  Array.isArray(v) && v.length === 3 && v.every((c) => isNum(c) && c >= 0 && c <= max);
const isVec3 = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && v.every(isNum);

export function validateWorldPack(input: unknown): PackCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (m: string) => errors.push(m);
  const warn = (m: string) => warnings.push(m);
  if (!isObj(input)) return { errors: ['world.json is not an object'], warnings };
  const p = input as Partial<WorldPack> & Obj;

  if (p.version !== 1) err(`version must be 1 (got ${String(p.version)})`);
  if (!isStr(p.zone) || !PACK_IDS.includes(p.zone)) err(`zone must be one of ${PACK_IDS.join(', ')}`);
  const game = p.zone !== 'testbed';
  const neutral = isObj(p.generator) && p.generator.neutral === true;

  for (const key of ['skies', 'lut'] as const) {
    const v = p[key];
    if (!isObj(v)) {
      err(`${key} must be an object with main and finale`);
      continue;
    }
    for (const s of SLOTS) {
      const path = v[s];
      if (key === 'skies' ? !isStr(path) : !(path === null || isStr(path))) err(`${key}.${s} must be a path${key === 'lut' ? ' or null' : ''}`);
      if (isStr(path) && /(^|\/)(sky|lut)\/?$/.test(path)) err(`${key}.${s} must name a file, not a folder`);
    }
  }

  if (!isNum(p.chunkLength) || p.chunkLength <= 0) err('chunkLength must be a positive number');
  const length = isNum(p.chunkLength) ? p.chunkLength : 48;
  if (!Array.isArray(p.loop) || p.loop.length === 0 || !p.loop.every(isStr)) err('loop must be a non-empty array of chunk ids');
  else if (game && p.loop.length !== VALIDATE_LIMITS.loopChunks) err(`loop must have ${VALIDATE_LIMITS.loopChunks} chunks (got ${p.loop.length})`);

  const water = Array.isArray(p.water) ? p.water : [];
  if (!Array.isArray(p.water)) err('water must be an array');
  if (!isObj(p.chunks)) err('chunks must be an object keyed by chunk id');
  else {
    const loop = Array.isArray(p.loop) ? p.loop : [];
    for (const id of loop) if (!(id in p.chunks)) err(`loop chunk '${id}' has no chunks entry`);
    for (const id of Object.keys(p.chunks)) if (!loop.includes(id)) warn(`chunk '${id}' is not in the loop`);
    for (const [id, c] of Object.entries(p.chunks)) checkChunk(id, c as PackChunk, length, water.length, err, warn);
  }

  const materials = isObj(p.materials) ? p.materials : null;
  if (!materials) err('materials must be an object');
  else {
    for (const [id, m] of Object.entries(materials)) {
      if (!isObj(m)) {
        err(`materials.${id} must be an object`);
        continue;
      }
      if (!isRGB(m.color)) err(`materials.${id}.color must be linear RGB in 0..1`);
      if (!isNum(m.roughness) || m.roughness < 0 || m.roughness > 1) err(`materials.${id}.roughness must be 0..1`);
      if (!isNum(m.metalness) || m.metalness < 0 || m.metalness > 1) err(`materials.${id}.metalness must be 0..1`);
      if (!isNum(m.tile) || m.tile <= 0) err(`materials.${id}.tile must be > 0`);
      if (!isObj(m.textures)) err(`materials.${id}.textures must be an object`);
      else for (const [k, v] of Object.entries(m.textures)) if (!isStr(v)) err(`materials.${id}.textures.${k} must be a path`);
      if (!(m.set === null || isStr(m.set))) err(`materials.${id}.set must be a material.json path or null`);
      if (!Array.isArray(m.source) || m.source.length === 0) err(`materials.${id}.source must list ledger ids or 'custom'`);
    }
  }

  const species = Array.isArray(p.species) ? (p.species as PackSpecies[]) : null;
  if (!species) err('species must be an array');
  else {
    const ids = new Set<string>();
    species.forEach((s, i) => {
      const at = `species[${i}]`;
      if (!isObj(s)) return err(`${at} must be an object`);
      if (!isStr(s.id)) err(`${at}.id missing`);
      else if (ids.has(s.id)) err(`${at}.id '${s.id}' is not unique`);
      else ids.add(s.id);
      if (!isStr(s.species)) err(`${at}.species missing`);
      if (!(s.variant === null || isStr(s.variant))) err(`${at}.variant must be a node name or null`);
      if (!Array.isArray(s.lods) || s.lods.length === 0) err(`${at}.lods must not be empty`);
      else s.lods.forEach((l, k) => {
        if (!isObj(l) || !isStr(l.url) || !isNum(l.tris) || l.tris <= 0) err(`${at}.lods[${k}] needs url and tris`);
      });
      if (!(s.impostorFrame === null || (Number.isInteger(s.impostorFrame) && s.impostorFrame >= 0))) err(`${at}.impostorFrame must be a row or null`);
      if (s.impostorFrame !== null && !p.impostors) err(`${at} uses an impostor row but the pack has no impostors`);
      if (!WIND.includes(s.wind)) err(`${at}.wind must be one of ${WIND.join('|')}`);
      if (!SHADOW.includes(s.shadow)) err(`${at}.shadow must be none|layer2`);
      if (!isNum(s.radius) || s.radius <= 0 || !isNum(s.height) || s.height <= 0) err(`${at} needs radius and height > 0`);
      if (typeof s.placeholder !== 'boolean') err(`${at}.placeholder must be a boolean`);
      else if (s.placeholder && game && !neutral) warn(`${at} '${s.id}' is still a placeholder`);
      if (!(s.speciesJson === null || isStr(s.speciesJson))) err(`${at}.speciesJson must be a path or null`);
      if (!isStr(s.source)) err(`${at}.source missing`);
    });
  }

  if (!(p.impostors === null || (isObj(p.impostors) && isStr(p.impostors.albedo) && isStr(p.impostors.normalDepth)))) {
    err('impostors must be null or {albedo, normalDepth, meta}');
  }

  if (!Array.isArray(p.farStrips)) err('farStrips must be an array');
  else {
    if (game && p.farStrips.length !== 0 && p.farStrips.length !== VALIDATE_LIMITS.farStrips) err(`farStrips must hold ${VALIDATE_LIMITS.farStrips} variants`);
    if (game && !neutral && p.farStrips.length !== VALIDATE_LIMITS.farStrips) err('a final (baked) pack needs its 3 far strips');
    if (p.farStrips.length === 0) warn('no far strips yet');
    p.farStrips.forEach((f, i) => {
      if (!isObj(f) || !isStr(f.id) || !isStr(f.glb) || !isStr(f.scatter) || !isNum(f.scatterCount) || !isNum(f.length) || f.length <= 0) {
        err(`farStrips[${i}] needs id, glb, scatter, scatterCount and length`);
      } else if (!isNum(f.xInner) || !isNum(f.xOuter) || f.xInner >= f.xOuter) err(`farStrips[${i}] needs xInner < xOuter`);
    });
  }

  if (p.backdrop === null) {
    if (game && !neutral) err('a final (baked) pack needs backdrops for both skies');
    else warn('no backdrop yet');
  } else if (!isObj(p.backdrop)) err('backdrop must be null or {main, finale}');
  else {
    for (const s of SLOTS) {
      const bd = p.backdrop[s] as unknown;
      if (!isObj(bd) || !Array.isArray(bd.layers) || bd.layers.length === 0) {
        err(`backdrop.${s} needs a non-empty layers array`);
        continue;
      }
      let lastRadius = 0;
      bd.layers.forEach((b: unknown, i: number) => {
        const at = `backdrop.${s}.layers[${i}]`;
        if (!isObj(b) || !isStr(b.url) || !isNum(b.width) || !isNum(b.height)) return err(`${at} needs url, width and height`);
        if (!isNum(b.elMin) || !isNum(b.elMax) || b.elMin >= b.elMax) err(`${at} needs elMin < elMax`);
        else if (b.elMin > -6) err(`${at}.elMin must be at least 6 degrees below the horizon`);
        if (b.hazeBaked !== true) err(`${at}.hazeBaked must be true`);
        if (!isNum(b.radius) || b.radius <= lastRadius) err(`${at}.radius must be > 0 and grow with the layer index`);
        else lastRadius = b.radius;
        if (!isNum(b.azimuthStart) || !isNum(b.cameraY)) err(`${at} needs azimuthStart and cameraY`);
      });
    }
  }

  if (!Array.isArray(p.landmarks)) err('landmarks must be an array');
  if (!Array.isArray(p.movers)) err('movers must be an array');
  else p.movers.forEach((m, i) => {
    if (!isObj(m) || !isStr(m.chunk) || !isStr(m.asset) || !Array.isArray(m.path) || m.path.length < 2 || !m.path.every(isVec3)) {
      err(`movers[${i}] needs chunk, asset and a path of 2+ points`);
    } else if (!isNum(m.period) || m.period <= 0) err(`movers[${i}].period must be > 0`);
  });
  water.forEach((w, i) => {
    if (!isObj(w) || !isStr(w.chunk) || !WATER_TAGS.includes(String(w.tag))) err(`water[${i}] needs chunk and tag ${WATER_TAGS.join('|')}`);
    else if (!Array.isArray(w.outline) || w.outline.length < 2 || !w.outline.every(isVec3)) err(`water[${i}].outline needs 2+ points`);
  });
  if (!('life' in p)) err('life must be present (may be null)');
  if (!isNum(p.windStrength) || p.windStrength < 0 || p.windStrength > 2) err('windStrength must be 0..2');
  if (!isObj(p.grassPalette) || !isRGB(p.grassPalette.base) || !isRGB(p.grassPalette.tip) || !isRGB(p.grassPalette.dry)) {
    err('grassPalette needs base, tip and dry linear RGB');
  }
  if (!isStr(p.gateSkin)) err('gateSkin missing');
  if (!isStr(p.obstacleSkin)) err('obstacleSkin missing');

  const ll = p.lightmapLayout as unknown;
  if (!isObj(ll) || !isObj(ll.planar) || !isNum(ll.width) || !isNum(ll.height)) err('lightmapLayout missing');
  const pg = p.probeGrid as unknown;
  if (!isObj(pg) || pg.width !== VALIDATE_LIMITS.probe.width || pg.height !== VALIDATE_LIMITS.probe.height) err('probeGrid must be 9 x 96');
  const mg = p.maskGrid as unknown;
  if (!isObj(mg) || mg.width !== VALIDATE_LIMITS.mask.width || mg.height !== VALIDATE_LIMITS.mask.height) err('maskGrid must be 64 x 128');
  if (!isObj(p.lightmapOpenSky) || !SLOTS.every((s) => isNum((p.lightmapOpenSky as Obj)[s]) && ((p.lightmapOpenSky as Obj)[s] as number) > 0)) {
    err('lightmapOpenSky needs main and finale > 0');
  }
  if (!isNum(p.probeBounceScale) || p.probeBounceScale <= 0) err('probeBounceScale must be > 0');
  if (!isNum(p.probeLocalScale) || p.probeLocalScale <= 0) err('probeLocalScale must be > 0');

  if (!isObj(p.budgets) || !isNum(p.budgets.limitBytes) || !isNum(p.budgets.totalBytes) || !isObj(p.budgets.items)) err('budgets needs limitBytes, totalBytes and items');
  else if (p.budgets.totalBytes > p.budgets.limitBytes) err(`pack is ${p.budgets.totalBytes} bytes, over its ${p.budgets.limitBytes} byte limit`);
  if (!Array.isArray(p.sources) || !p.sources.every(isStr)) err('sources must be an array of ledger ids');
  if (!isObj(p.generator) || !isStr(p.generator.script)) err('generator missing');
  return { errors, warnings };
}

function checkChunk(
  id: string,
  c: PackChunk,
  length: number,
  waterCount: number,
  err: (m: string) => void,
  warn: (m: string) => void,
): void {
  const at = `chunks.${id}`;
  if (!isObj(c)) return err(`${at} must be an object`);
  if (c.id !== id) err(`${at}.id must be '${id}'`);
  if (!isNum(c.length) || Math.abs(c.length - length) > 1e-6) err(`${at}.length must equal chunkLength (${length})`);
  for (const k of ['glb', 'scatter', 'mask'] as const) if (!isStr(c[k])) err(`${at}.${k} missing`);
  if (!Number.isInteger(c.scatterCount) || c.scatterCount < 0) err(`${at}.scatterCount must be an integer`);
  else if (c.scatterCount > VALIDATE_LIMITS.scatter) err(`${at} has ${c.scatterCount} scatter instances (max ${VALIDATE_LIMITS.scatter})`);
  if (!isObj(c.tris) || !isNum(c.tris.lod0) || !isNum(c.tris.lod1)) err(`${at}.tris needs lod0 and lod1`);
  else {
    if (c.tris.lod0 > VALIDATE_LIMITS.lod0Tris) err(`${at} LOD0 has ${c.tris.lod0} tris (max ${VALIDATE_LIMITS.lod0Tris})`);
    if (c.tris.lod1 > VALIDATE_LIMITS.lod1Tris) err(`${at} LOD1 has ${c.tris.lod1} tris (max ${VALIDATE_LIMITS.lod1Tris})`);
  }
  if (!Number.isInteger(c.meshes) || c.meshes < 1 || c.meshes > VALIDATE_LIMITS.meshes) err(`${at}.meshes must be 1..${VALIDATE_LIMITS.meshes}`);
  if (!isObj(c.draws) || !Number.isInteger(c.draws.lod0) || !Number.isInteger(c.draws.lod1)) err(`${at}.draws needs lod0 and lod1`);
  else if (Number.isInteger(c.meshes) && c.draws.lod0 > c.meshes) {
    warn(`${at} draws ${c.draws.lod0} primitives at LOD0 for ${c.meshes} meshes (DESIGN §3.6 target: one material per merged mesh)`);
  }
  for (const s of SLOTS) {
    if (!isObj(c.probes) || !isStr(c.probes[s])) err(`${at}.probes.${s} missing`);
    const lm = isObj(c.lightmaps) ? (c.lightmaps[s] as unknown) : null;
    if (!isObj(lm) || !isStr(lm.url) || !isNum(lm.width) || !isNum(lm.height)) err(`${at}.lightmaps.${s} needs url, width and height`);
    else {
      if (!isNum(lm.scale) || lm.scale <= 0) err(`${at}.lightmaps.${s}.scale must be > 0`);
      if (typeof lm.neutral !== 'boolean') err(`${at}.lightmaps.${s}.neutral must be a boolean`);
      if (lm.codec !== 'uastc' && lm.codec !== 'etc1s') err(`${at}.lightmaps.${s}.codec must be uastc or etc1s`);
      // 4x4 since WP07 (G8: Basis blocks are 4x4, three warns on 1x1); 1x1 packs stay valid
      const neutralSize = (lm.width === 1 && lm.height === 1) || (lm.width === 4 && lm.height === 4);
      if (lm.neutral && !neutralSize) err(`${at}.lightmaps.${s}: a neutral lightmap is 1x1 or 4x4`);
      if (!lm.neutral && (lm.width < 256 || lm.height < 256)) err(`${at}.lightmaps.${s}: a baked lightmap is at least 256 px`);
    }
  }
  const atlas = c.atlas as unknown;
  if (!isObj(atlas) || !isNum(atlas.width) || !isNum(atlas.height) || !isObj(atlas.planar)) err(`${at}.atlas needs width, height and planar`);
  if (!Array.isArray(c.overhead)) err(`${at}.overhead must be an array`);
  else c.overhead.forEach((o, i) => {
    if (!isObj(o) || !isNum(o.d0) || !isNum(o.d1) || o.d0 < 0 || o.d1 > length + 1e-6 || o.d0 >= o.d1) err(`${at}.overhead[${i}] needs 0 <= d0 < d1 <= length`);
    else if (!isNum(o.minHeight) || o.minHeight < VALIDATE_LIMITS.overheadMin) err(`${at}.overhead[${i}].minHeight must be >= ${VALIDATE_LIMITS.overheadMin} m`);
    else if (!OVERHEAD_KINDS.includes(o.kind)) err(`${at}.overhead[${i}].kind invalid`);
  });
  if (!Array.isArray(c.emissive)) err(`${at}.emissive must be an array`);
  if (!Array.isArray(c.water) || !c.water.every((w) => Number.isInteger(w) && w >= 0 && w < waterCount)) err(`${at}.water must index the world water list`);
  if (!isRGB(c.localLight, 64)) err(`${at}.localLight must be linear RGB`);
  if (!isObj(c.bounds) || !isNum(c.bounds.yMin) || !isNum(c.bounds.yMax)) err(`${at}.bounds needs yMin and yMax`);
  if (typeof c.setPiece !== 'boolean') err(`${at}.setPiece must be a boolean`);
  if (!isStr(c.theme)) warn(`${at} has no theme`);
}
