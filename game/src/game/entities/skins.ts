// Per-world looks of the gameplay entities (DESIGN §13.3, §13.6, §13.7). The silhouettes, hit boxes
// and the reserved colours (R3) are the same in every world; only these materials change.
//   gate frame skins   world.json gateSkin      (teak-brass, driftwood-rope, aluminium,
//                                                mossy-stone-brass, chrome-hologram)
//   obstacle skins     world.json obstacleSkin  (jungle, beach, city, tea-hills, space)
//   accent             the finish arch's flags and light garland
// The entities read the zone's defaults below; a pack's world.json values win when WP08 passes them.
import type { ZoneId } from '../world/pack/types';

export type GateSkinId = 'teak-brass' | 'driftwood-rope' | 'aluminium' | 'mossy-stone-brass' | 'chrome-hologram';
export type ObstacleSkinId = 'jungle' | 'beach' | 'city' | 'tea-hills' | 'space';

/** sRGB hex colours and PBR values of a gate frame skin (parts of the frame mesh). */
export interface GateSkin {
  id: GateSkinId;
  /** The bevelled bar of the frame. */
  bar: { color: string; roughness: number; metalness: number; detail: number };
  /** Corner caps, foot bands and pad rims. */
  trim: { color: string; roughness: number; metalness: number };
  /** The light-pad housings. */
  pad: { color: string; roughness: number; metalness: number };
}

export const GATE_SKINS: Readonly<Record<GateSkinId, GateSkin>> = {
  'teak-brass': {
    id: 'teak-brass',
    bar: { color: '#7a4a28', roughness: 0.58, metalness: 0, detail: 0.9 },
    trim: { color: '#d7a64a', roughness: 0.3, metalness: 1 },
    pad: { color: '#2a2622', roughness: 0.45, metalness: 0.6 },
  },
  'driftwood-rope': {
    id: 'driftwood-rope',
    bar: { color: '#d9d2c3', roughness: 0.82, metalness: 0, detail: 1 },
    trim: { color: '#b89566', roughness: 0.9, metalness: 0 },
    pad: { color: '#3b3a36', roughness: 0.6, metalness: 0.3 },
  },
  aluminium: {
    id: 'aluminium',
    bar: { color: '#c4c9cf', roughness: 0.36, metalness: 1, detail: 0.35 },
    trim: { color: '#3a3f47', roughness: 0.4, metalness: 0.8 },
    pad: { color: '#24272c', roughness: 0.4, metalness: 0.7 },
  },
  'mossy-stone-brass': {
    id: 'mossy-stone-brass',
    bar: { color: '#7d8270', roughness: 0.86, metalness: 0, detail: 1 },
    trim: { color: '#c99a45', roughness: 0.34, metalness: 1 },
    pad: { color: '#33352f', roughness: 0.7, metalness: 0.2 },
  },
  'chrome-hologram': {
    id: 'chrome-hologram',
    bar: { color: '#e4e8f0', roughness: 0.12, metalness: 1, detail: 0.2 },
    trim: { color: '#8f7bff', roughness: 0.2, metalness: 0.9 },
    pad: { color: '#1c1d26', roughness: 0.25, metalness: 0.9 },
  },
};

export interface ZoneLook {
  gateSkin: GateSkinId;
  obstacleSkin: ObstacleSkinId;
  /** Finish-arch flags and garland (sRGB). Never cyan, mint or coral (R3). */
  accent: string;
  /** A second flag colour. */
  accent2: string;
}

export const ZONE_LOOKS: Readonly<Record<ZoneId, ZoneLook>> = {
  jungle: { gateSkin: 'teak-brass', obstacleSkin: 'jungle', accent: '#ffb347', accent2: '#c45ce0' },
  beach: { gateSkin: 'driftwood-rope', obstacleSkin: 'beach', accent: '#ffd166', accent2: '#8b5cf6' },
  city: { gateSkin: 'aluminium', obstacleSkin: 'city', accent: '#ffcf3f', accent2: '#b65cff' },
  'tea-hills': { gateSkin: 'mossy-stone-brass', obstacleSkin: 'tea-hills', accent: '#ffc857', accent2: '#c86bfa' },
  space: { gateSkin: 'chrome-hologram', obstacleSkin: 'space', accent: '#b98cff', accent2: '#ff8fd8' },
};

const GATE_IDS = Object.keys(GATE_SKINS) as GateSkinId[];
const OBSTACLE_IDS: readonly ObstacleSkinId[] = ['jungle', 'beach', 'city', 'tea-hills', 'space'];

/** The look of a zone, with optional world.json overrides (unknown skin names fall back). */
export function zoneLook(zone: ZoneId | string | null | undefined, overrides: { gateSkin?: string; obstacleSkin?: string } = {}): ZoneLook {
  const base = ZONE_LOOKS[(zone as ZoneId) in ZONE_LOOKS ? (zone as ZoneId) : 'jungle'];
  const gate = GATE_IDS.includes(overrides.gateSkin as GateSkinId) ? (overrides.gateSkin as GateSkinId) : base.gateSkin;
  const obs = OBSTACLE_IDS.includes(overrides.obstacleSkin as ObstacleSkinId) ? (overrides.obstacleSkin as ObstacleSkinId) : base.obstacleSkin;
  return { ...base, gateSkin: gate, obstacleSkin: obs };
}

// ---- reserved colours (R3) and the card palette (R2) ---------------------------------------------

/** Gate cyan: idle frames, strips and beacons. */
export const GATE_CYAN = '#5AD7FF';
export const STATE_COLORS = {
  correct: '#3EE6A0',
  wrong: '#FF6B5A',
  /** Colour assist (settings.colorAssist): blue for correct, orange for wrong; icons unchanged. */
  correctAssist: '#4DA3FF',
  wrongAssist: '#FF9F1C',
  amber: '#FFB21E',
  coin: '#FFC93A',
} as const;

/**
 * Card colours as written by the card shader (sRGB, no tone mapping, no grade). Contrast of the
 * glyph against the lightest plate pixel must stay >= 12:1 (R2; tests/entities checks it).
 */
export const CARD_COLORS = {
  plate: '#0A1628',
  /** Top sheen of the dark glass (the lightest plate pixel). */
  plateTop: '#11223A',
  glyph: '#FFFFFF',
  outline: '#020812',
  bevel: GATE_CYAN,
} as const;

/** WCAG relative luminance of an sRGB hex colour. */
export function relativeLuminance(hex: string): number {
  const n = parseInt(hex.replace('#', ''), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
