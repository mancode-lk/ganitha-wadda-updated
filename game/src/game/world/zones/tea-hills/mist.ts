// Tea Hills valley mist layout (WP13): pure data shared by the zone module and the R4 test.

/** Valley mist sheets: below the track on the valley side (+x). Sizes are [across x, along z] in metres. */
export const VALLEY_MIST = {
  /** Centre heights of the sheets (m, relative to the track at y = 0). */
  y: [-6.4, -5.0] as const,
  /** Centre x range on the valley side and the sheet size [across x, along z]. */
  x: [36, 46] as const,
  size: [20, 52] as const,
  /** Sheets are scaled by up to this factor (random 0.8-1.2). */
  maxScale: 1.2,
  side: 1 as const,
  opacity: 0.34,
  span: 330,
};

/** True when a sheet centred at (x, y) with half width hx never reaches the camera-to-gate volume (R4). */
export function mistClearOfGates(x: number, y: number, hx: number): boolean {
  return y < 0 && Math.abs(x) - hx > 5.2;
}
