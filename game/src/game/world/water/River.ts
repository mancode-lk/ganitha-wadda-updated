// Rivers (DESIGN §12.2): flow-mapped scrolling normals (two-phase flow mapping of the chop map along
// the pack's flow, varied by noise), deep-to-bank colour, foam on the banks, foam streaks drifting with
// the flow and boils around rocks. Opaque; the surface program is shared with waterfalls and puddles.
//   materialForTag('water_river', { water: pack.water[ex.water] })   (WP08, pack meshes)
import type { MaterialFamilyDef } from '../../materials/MaterialFactory';
import { createSurfaceMaterial, waterTestGeometry, type WaterSurfaceParams } from './surface';

export const RIVER_FAMILY = 'WaterRiverMaterial';

export const RiverFamily: MaterialFamilyDef<WaterSurfaceParams> = {
  tags: ['water_river'],
  worldSpace: true,
  description: 'Rivers: flow-mapped normals, bank foam, rock boils (§12.2)',
  create: (p, ctx) => createSurfaceMaterial('river', p ?? {}, ctx),
  precompile: () => [{ params: {}, geometry: () => waterTestGeometry('river') }],
};
