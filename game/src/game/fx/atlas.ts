// The VFX atlas (DESIGN §15): public/common/fx/atlas.ktx2, 1024², 8 x 8 cells of 128 px. The cell map
// lives in defs.ts (CELL) so the self-contained effect data can use it; this module adds the geometry.
export { CELL } from './defs';

export const ATLAS_GRID = 8;
export const ATLAS_URL = 'common/fx/atlas.ktx2';

/** Atlas rect [u0, v0, u1, v1] of a cell (v = 0 at the top), with a half-texel inset. */
export function cellRect(index: number, size = 1024): [number, number, number, number] {
  const col = index % ATLAS_GRID;
  const row = Math.floor(index / ATLAS_GRID);
  const c = 1 / ATLAS_GRID;
  const e = 0.5 / size;
  return [col * c + e, row * c + e, (col + 1) * c - e, (row + 1) * c - e];
}
