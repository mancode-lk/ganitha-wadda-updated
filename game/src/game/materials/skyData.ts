// sky.json (schema ganitha.sky/1, written by scripts/assets/sky.mjs and scripts/blender/nebula.py)
// as typed data with every field the runtime reads defaulted (WAVE1 gap G4: fog.horizonColor may be
// [null, null, null], Space has fog.baseY = null, some skies have sun.glow.fitRelErr = null).
// Pure: no DOM, no three state (tests import it in Node).
import type { ZoneId } from '../world/pack/types';

export type SkySlot = 'main' | 'finale';

export interface SkyData {
  zone: string;
  slot: SkySlot;
  levels: [number, number];
  timeOfDay: { id: string; label: string };
  gradeId: string;
  sun: {
    /** Unit vector toward the sun (three.js world: +x right, +y up, -z run direction). */
    dir: [number, number, number];
    color: [number, number, number];
    intensity: number;
    disc: { visible: boolean; radiusDeg: number; limbU: number; radianceMean: [number, number, number] };
    glow: { power: number; intensity: number };
  };
  exposure: { ev: number; multiplier: number; tunnelDeltaEV: number; tunnelEnter: number; tunnelExit: number };
  environment: { file: string; intensity: number };
  sh9: number[][];
  irradianceUp: [number, number, number];
  lightmapFallbackRgb: [number, number, number];
  fog: {
    file: string;
    start: number;
    density: number;
    falloff: number;
    baseY: number;
    mieStrength: number;
    miePower: number;
    skyExposure: number;
    world: { scale: number; clamp: number };
    gameplay: { scale: number; clamp: number };
    horizonColor: [number, number, number];
  };
  band: {
    file: string;
    width: number;
    height: number;
    azimuthDeg: [number, number];
    elevationDeg: [number, number];
    featherDeg: number;
    skipLevels: Record<'low' | 'medium' | 'high' | 'ultra', number>;
  };
  pano: { file: string; width: number; height: number; elevationDeg: [number, number]; skipLevels: Record<'low' | 'medium' | 'high' | 'ultra', number> };
  encoding: { exposure: number };
}

/** Glow and bloom strength per world and sky (DESIGN §10 "Light"; City main and the rest: 0.6). */
export const WORLD_BLOOM: Record<ZoneId, Record<SkySlot, number>> = {
  jungle: { main: 0.6, finale: 0.6 },
  beach: { main: 0.8, finale: 0.8 },
  city: { main: 0.6, finale: 1.0 },
  'tea-hills': { main: 0.7, finale: 0.7 },
  space: { main: 1.2, finale: 1.2 },
};

/** Wind strength per world (DESIGN §11.4). */
export const WORLD_WIND: Record<ZoneId, number> = { jungle: 0.25, beach: 0.7, city: 0.3, 'tea-hills': 0.4, space: 0 };

/** Skies each world ships (Space has no finale: world.json reuses main). */
export const WORLD_SKIES: Record<ZoneId, SkySlot[]> = {
  jungle: ['main', 'finale'],
  beach: ['main', 'finale'],
  city: ['main', 'finale'],
  'tea-hills': ['main', 'finale'],
  space: ['main'],
};

/** Levels 1-7 of a world use its main sky, 8-10 its finale (DESIGN §6.4). */
export function skySlotForLevel(levelNumber: number): SkySlot {
  const inWorld = ((Math.max(1, Math.floor(levelNumber)) - 1) % 10) + 1;
  return inWorld >= 8 ? 'finale' : 'main';
}

/** The sky folder URL of a world slot (Space falls back to main). */
export function skyFolderUrl(zone: ZoneId, slot: SkySlot, base = './'): string {
  const s = WORLD_SKIES[zone].includes(slot) ? slot : 'main';
  return `${base}worlds/${zone}/sky/${s}/`;
}

type Raw = Record<string, unknown>;

function obj(v: unknown): Raw {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {};
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v ? v : fallback;
}

function vec3(v: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(v) || v.length < 3) return [...fallback];
  const out = v.slice(0, 3).map((x, i) => num(x, fallback[i]));
  return [out[0], out[1], out[2]];
}

function pair(v: unknown, fallback: [number, number]): [number, number] {
  if (!Array.isArray(v) || v.length < 2) return [...fallback];
  return [num(v[0], fallback[0]), num(v[1], fallback[1])];
}

function skips(v: unknown, fallback: Record<'low' | 'medium' | 'high' | 'ultra', number>): Record<'low' | 'medium' | 'high' | 'ultra', number> {
  const o = obj(v);
  return {
    low: Math.max(0, Math.round(num(o.low, fallback.low))),
    medium: Math.max(0, Math.round(num(o.medium, fallback.medium))),
    high: Math.max(0, Math.round(num(o.high, fallback.high))),
    ultra: Math.max(0, Math.round(num(o.ultra, fallback.ultra))),
  };
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 1, 0];
}

/**
 * Parses a sky.json, defaulting every null or missing field the runtime needs (G4):
 *   fog.horizonColor null -> the horizon mean irradiance / pi (or a neutral haze), fog.baseY null -> 0,
 *   sun.glow null fields -> no glow, disc radius 0.27 deg, limb u 0.6, encoding.exposure ->
 *   exposure.multiplier, band/pano geometry and skip levels -> the WP01 defaults.
 */
export function parseSkyJson(input: unknown, where = 'sky.json'): SkyData {
  const j = obj(input);
  const sun = obj(j.sun);
  const disc = obj(sun.disc);
  const glow = obj(sun.glow);
  const exposure = obj(j.exposure);
  const tunnel = obj(exposure.tunnel);
  const env = obj(j.environment);
  const sh = obj(j.sh9);
  const irr = obj(j.irradiance);
  const lmf = obj(j.lightmapFallback);
  const fog = obj(j.fog);
  const band = obj(j.band);
  const pano = obj(j.pano);
  const enc = obj(j.encoding);
  const grade = obj(j.grade);
  const tod = obj(j.timeOfDay);
  const multiplier = num(exposure.multiplier, Math.pow(2, num(exposure.ev, 0)));
  const coeffs = Array.isArray(sh.coefficients) ? (sh.coefficients as unknown[]) : [];
  const sh9: number[][] = [];
  for (let i = 0; i < 9; i++) sh9.push(vec3(coeffs[i], i === 0 ? [0.5, 0.55, 0.6] : [0, 0, 0]));
  const horizonMean = vec3(irr.horizonMean, [0.35, 0.37, 0.4]);
  const horizonFallback: [number, number, number] = [horizonMean[0], horizonMean[1], horizonMean[2]];
  const levels = pair(j.levels, [1, 10]);
  const discVisible = disc.visible === true;
  const sunIntensity = Math.max(0, num(sun.intensity, 0));
  const data: SkyData = {
    zone: str(j.zone, 'unknown'),
    slot: j.slot === 'finale' ? 'finale' : 'main',
    levels,
    timeOfDay: { id: str(tod.id, 'day'), label: str(tod.label, 'Day') },
    gradeId: str(grade.id, 'neutral'),
    sun: {
      dir: normalize3(vec3(sun.dir, [-0.5, 0.6, -0.4])),
      color: vec3(sun.color, [1, 0.96, 0.9]),
      intensity: sunIntensity,
      disc: {
        visible: discVisible,
        radiusDeg: num(disc.radiusDeg, 0.27),
        limbU: num(disc.limbDarkeningU, 0.6),
        radianceMean: discVisible ? vec3(disc.radianceMean, [0, 0, 0]) : [0, 0, 0],
      },
      glow: { power: Math.max(1, num(glow.power, 512)), intensity: Math.max(0, num(glow.intensity, 0)) },
    },
    exposure: {
      ev: num(exposure.ev, 0),
      multiplier,
      tunnelDeltaEV: num(tunnel.deltaEV, -0.7),
      tunnelEnter: num(tunnel.enterSeconds, 0.3),
      tunnelExit: num(tunnel.exitSeconds, 0.6),
    },
    environment: { file: str(env.file, 'ibl.hdr'), intensity: num(env.intensity, 1) },
    sh9,
    irradianceUp: vec3(irr.up, [1, 1.05, 1.15]),
    lightmapFallbackRgb: vec3(lmf.rgb, [0.72, 0.74, 0.78]),
    fog: {
      file: str(fog.file, 'fogsky.hdr'),
      start: num(fog.start, 8),
      density: num(fog.density, 0.005),
      falloff: num(fog.falloff, 0),
      baseY: num(fog.baseY, 0),
      mieStrength: num(fog.mieStrength, 0.3),
      miePower: num(fog.miePower, 8),
      skyExposure: num(fog.skyExposure, 1),
      world: { scale: num(obj(fog.world).scale, 1), clamp: num(obj(fog.world).clamp, 1) },
      gameplay: { scale: num(obj(fog.gameplay).scale, 0.55), clamp: num(obj(fog.gameplay).clamp, 0.35) },
      horizonColor: vec3(fog.horizonColor, horizonFallback),
    },
    band: {
      file: str(band.file, 'band.ktx2'),
      width: num(band.width, 4096),
      height: num(band.height, 1280),
      azimuthDeg: pair(band.azimuthDeg, [-60, 60]),
      elevationDeg: pair(band.elevationDeg, [-6, 31.5]),
      featherDeg: num(band.featherDeg, 3),
      skipLevels: skips(band.skipLevels, { low: 1, medium: 0, high: 0, ultra: 0 }),
    },
    pano: {
      file: str(pano.file, 'pano.ktx2'),
      width: num(pano.width, 3072),
      height: num(pano.height, 1024),
      elevationDeg: pair(pano.elevationDeg, [-10, 80]),
      skipLevels: skips(pano.skipLevels, { low: 1, medium: 1, high: 0, ultra: 0 }),
    },
    encoding: { exposure: num(enc.exposure, multiplier) },
  };
  if (data.encoding.exposure <= 0) data.encoding.exposure = 1;
  void where;
  return data;
}

/** Centre radiance of the sun disc: mean / (1 - u/3) (limb darkening I(mu) = 1 - u (1 - mu)). */
export function sunDiscCentre(d: SkyData): [number, number, number] {
  const k = 1 / Math.max(0.1, 1 - d.sun.disc.limbU / 3);
  const m = d.sun.disc.radianceMean;
  return [m[0] * k, m[1] * k, m[2] * k];
}

/** Mie strength scaled by the sun's presence (dusk skies without a sun get no Mie lobe). */
export function effectiveMie(d: SkyData): number {
  return d.fog.mieStrength * Math.min(1, d.sun.intensity / 0.4);
}
