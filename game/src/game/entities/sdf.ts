// SDF digits for the gate cards (DESIGN §13.3). The atlas is public/common/ui/gate-digits-sdf.png
// (1024 x 128, one channel, value = 0.5 + d / 24, built by scripts/assets/sdf-digits.mjs); its
// metrics are embedded here (they match gate-digits-sdf.json), so only the PNG is fetched.
// If the PNG fails, a canvas atlas of the same layout is drawn at runtime (anti-aliased coverage
// blurred into a soft edge), so the cards never go blank.
import * as THREE from 'three';

export interface SdfGlyph {
  /** Advance in em. */
  adv: number;
  /** Atlas rectangle x, y, w, h in pixels (top-left origin). */
  atlas: readonly [number, number, number, number];
  /** Plane bounds left, bottom, right, top in em (pen origin on the baseline, y up). */
  plane: readonly [number, number, number, number];
  /** Ink box left, bottom, right, top in em. */
  ink: readonly [number, number, number, number];
}

export const SDF_ATLAS = {
  url: 'common/ui/gate-digits-sdf.png',
  width: 1024,
  height: 128,
  emPx: 88.32,
  digitHeightEm: 0.7031,
  tabularAdvanceEm: 0.566,
} as const;

export const MINUS = '−';
export const CHECK = '✓';
export const CROSS = '✗';

export const SDF_GLYPHS: Readonly<Record<string, SdfGlyph>> = {
  '0': { adv: 0.565, atlas: [2, 20, 72, 90], plane: [-0.1255, -0.1698, 0.6898, 0.8492], ink: [0.0104, -0.026, 0.5521, 0.7083] },
  '1': { adv: 0.379, atlas: [76, 21, 55, 88], plane: [-0.1307, -0.1585, 0.4921, 0.8379], ink: [0.0052, -0.0156, 0.3542, 0.6927] },
  '2': { adv: 0.566, atlas: [133, 20, 73, 89], plane: [-0.1255, -0.1585, 0.7011, 0.8492], ink: [0.0104, -0.0156, 0.5625, 0.7083] },
  '3': { adv: 0.565, atlas: [208, 20, 72, 90], plane: [-0.1255, -0.1698, 0.6898, 0.8492], ink: [0.0104, -0.026, 0.5521, 0.7083] },
  '4': { adv: 0.551, atlas: [282, 20, 71, 88], plane: [-0.1359, -0.1472, 0.668, 0.8492], ink: [0, -0.0104, 0.526, 0.7031] },
  '5': { adv: 0.493, atlas: [355, 21, 67, 89], plane: [-0.1359, -0.1698, 0.6227, 0.8379], ink: [0, -0.026, 0.4844, 0.6979] },
  '6': { adv: 0.521, atlas: [424, 21, 69, 89], plane: [-0.1255, -0.1698, 0.6558, 0.8379], ink: [0.0104, -0.026, 0.5104, 0.6927] },
  '7': { adv: 0.522, atlas: [495, 21, 70, 88], plane: [-0.1359, -0.1585, 0.6567, 0.8379], ink: [0, -0.0156, 0.5208, 0.6927] },
  '8': { adv: 0.541, atlas: [567, 20, 70, 90], plane: [-0.1255, -0.1698, 0.6671, 0.8492], ink: [0.0104, -0.026, 0.5312, 0.7083] },
  '9': { adv: 0.521, atlas: [639, 20, 69, 89], plane: [-0.1255, -0.1585, 0.6558, 0.8492], ink: [0.0104, -0.0156, 0.5104, 0.7083] },
  [MINUS]: { adv: 0.54, atlas: [710, 52, 70, 41], plane: [-0.1255, 0.0226, 0.6671, 0.4869], ink: [0.0104, 0.1615, 0.5312, 0.3438] },
  '?': { adv: 0.476, atlas: [782, 19, 65, 90], plane: [-0.1307, -0.1585, 0.6053, 0.8605], ink: [0.0052, -0.0156, 0.4687, 0.7135] },
  [CHECK]: { adv: 0.86, atlas: [849, 20, 90, 87], plane: [-0.0786, -0.1359, 0.9404, 0.8492], ink: [0.0573, 0, 0.8021, 0.7031] },
  [CROSS]: { adv: 0.74, atlas: [941, 26, 80, 76], plane: [-0.0786, -0.0793, 0.8272, 0.7813], ink: [0.0573, 0.0625, 0.6823, 0.6406] },
};

/** Keep the full cap height for every supported answer at the farthest reading distance. */
export function capHeightFor(chars: number): number {
  return chars <= 4 ? 1.32 : 1.32 * (4 / chars);
}

/** Tracking (em) taken off the tabular advance of numbers with two or more digits. */
export const CARD_TRACKING_EM = 0.03;

/** Card text: ASCII minus to U+2212, anything the atlas lacks to '?'. */
export function normalizeCardText(text: string): string {
  let out = '';
  for (const ch of text.trim()) {
    const c = ch === '-' ? MINUS : ch;
    out += c in SDF_GLYPHS ? c : '?';
  }
  return out || '?';
}

export interface GlyphQuad {
  /** Plate-local metres, y up, origin at the plate centre. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Atlas UV (v = 0 at the atlas top row). */
  u0: number;
  vTop: number;
  u1: number;
  vBottom: number;
}

function quadFor(g: SdfGlyph, penX: number, baseline: number, s: number): GlyphQuad {
  const [ax, ay, aw, ah] = g.atlas;
  return {
    x0: penX + g.plane[0] * s,
    x1: penX + g.plane[2] * s,
    y0: baseline + g.plane[1] * s,
    y1: baseline + g.plane[3] * s,
    u0: ax / SDF_ATLAS.width,
    u1: (ax + aw) / SDF_ATLAS.width,
    vTop: ay / SDF_ATLAS.height,
    vBottom: (ay + ah) / SDF_ATLAS.height,
  };
}

/** Tabular layout of a number, centred on the plate (digits' cap height centred vertically). */
export function layoutNumber(text: string): { quads: GlyphQuad[]; capHeight: number; width: number } {
  const t = normalizeCardText(text);
  const chars = [...t];
  const cap = capHeightFor(chars.length);
  const s = cap / SDF_ATLAS.digitHeightEm;
  // A little negative tracking keeps two digits plus their outline clear of the plate's corners.
  const tabEm = SDF_ATLAS.tabularAdvanceEm - (chars.length > 1 ? CARD_TRACKING_EM : 0);
  const tab = tabEm * s;
  const naturalWidth = chars.length * tab;
  const fitX = Math.min(1, 1.62 / naturalWidth);
  const baseline = -cap / 2;
  const quads = chars.map((ch, i) => {
    const g = SDF_GLYPHS[ch];
    const pen = -naturalWidth / 2 + i * tab + ((tabEm - g.adv) / 2) * s;
    const quad = quadFor(g, pen, baseline, s);
    quad.x0 *= fitX;
    quad.x1 *= fitX;
    return quad;
  });
  return { quads, capHeight: cap, width: naturalWidth * fitX };
}

/** A feedback icon (check or cross), ink box centred on the plate, `height` m tall. */
export function layoutIcon(ch: typeof CHECK | typeof CROSS, height = 0.92): GlyphQuad {
  const g = SDF_GLYPHS[ch];
  const s = height / (g.ink[3] - g.ink[1]);
  const inkCx = ((g.ink[0] + g.ink[2]) / 2) * s;
  const inkCy = ((g.ink[1] + g.ink[3]) / 2) * s;
  return quadFor(g, -inkCx, -inkCy, s);
}

// ---------------------------------------------------------------- atlas texture

function r8Texture(data: Uint8Array, name: string): THREE.DataTexture {
  const t = new THREE.DataTexture(data, SDF_ATLAS.width, SDF_ATLAS.height, THREE.RedFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.unpackAlignment = 1;
  t.flipY = false;
  t.name = name;
  t.needsUpdate = true;
  return t;
}

function redChannel(img: ImageData): Uint8Array {
  const out = new Uint8Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) out[i] = img.data[i * 4];
  return out;
}

function canvas2d(w: number, h: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true });
}

/** The fallback atlas: the same glyph rectangles drawn with canvas text, softened into an edge ramp. */
export function drawFallbackAtlas(): THREE.DataTexture | null {
  const W = SDF_ATLAS.width;
  const H = SDF_ATLAS.height;
  const ctx = canvas2d(W, H);
  if (!ctx) return null;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.filter = 'blur(2.5px)';
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const em = SDF_ATLAS.emPx;
  ctx.font = `700 ${em}px Fredoka, "Arial Rounded MT Bold", Arial, sans-serif`;
  ctx.textBaseline = 'alphabetic';
  for (const [ch, g] of Object.entries(SDF_GLYPHS)) {
    const [ax, ay] = g.atlas;
    const penX = ax - g.plane[0] * em;
    const base = ay + g.plane[3] * em;
    const X = (u: number) => penX + u * em;
    const Y = (v: number) => base - v * em;
    if (ch === CHECK || ch === CROSS) {
      ctx.lineWidth = 0.1875 * em;
      ctx.beginPath();
      if (ch === CHECK) {
        ctx.moveTo(X(0.15), Y(0.36));
        ctx.lineTo(X(0.36), Y(0.1));
        ctx.lineTo(X(0.71), Y(0.6));
      } else {
        ctx.moveTo(X(0.15), Y(0.16));
        ctx.lineTo(X(0.59), Y(0.55));
        ctx.moveTo(X(0.59), Y(0.16));
        ctx.lineTo(X(0.15), Y(0.55));
      }
      ctx.stroke();
    } else {
      ctx.fillText(ch, penX, base);
    }
  }
  const data = redChannel(ctx.getImageData(0, 0, W, H));
  return r8Texture(data, 'gate digits (canvas fallback)');
}

let atlasPromise: Promise<{ texture: THREE.Texture; fallback: boolean }> | null = null;

/**
 * Loads the SDF atlas once per session as an R8 texture with mipmaps (128 KB on the GPU), or the
 * canvas fallback when the PNG fails. Resolves with null texture only without a DOM (tests).
 */
export function loadDigitAtlas(base = './'): Promise<{ texture: THREE.Texture; fallback: boolean }> {
  atlasPromise ??= (async () => {
    try {
      const img = await new THREE.ImageLoader().loadAsync(`${base}${SDF_ATLAS.url}`);
      const ctx = canvas2d(SDF_ATLAS.width, SDF_ATLAS.height);
      if (!ctx) throw new Error('no canvas');
      ctx.drawImage(img, 0, 0, SDF_ATLAS.width, SDF_ATLAS.height);
      return { texture: r8Texture(redChannel(ctx.getImageData(0, 0, SDF_ATLAS.width, SDF_ATLAS.height)), 'gate digits SDF'), fallback: false };
    } catch (e) {
      console.warn('[gates] SDF digit atlas failed, using the canvas fallback', e);
      const t = drawFallbackAtlas();
      if (!t) throw e;
      return { texture: t, fallback: true };
    }
  })();
  return atlasPromise;
}
