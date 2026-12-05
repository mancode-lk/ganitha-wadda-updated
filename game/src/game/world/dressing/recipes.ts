// Procedural dressing recipes (WP08 interim, until the chunk packs of WP12/WP13): per world, rules that
// scatter the world's processed species (public/worlds/<zone>/species), the common species and the
// Jungle's custom plants along both sides of the track, plus procedural structures (shophouses and
// towers in the City, tea rows in the Tea Hills, crystals and arches in Space). Following DESIGN §10.2-
// §10.5 with what exists today. Every rule respects the §9.2 corridor (R7): nothing taller than
// 0.35 m inside |x| <= 4.6 m (rules start at |x| >= 5.3 m), nothing taller than 1 m out to 5.2 m,
// overhead structures (the Space arches) >= 5.5 m above |x| <= 5.2 m.
//
// Species references:
//   'zone:<id>'     public/worlds/<zone>/species/<id>/species.json (the current world)
//   'common:<id>'   public/common/species/<id>/species.json
//   'jungle:<id>'   public/worlds/jungle/species/<id>/species.json (shared tropical plants)
//   'model:<id>'    a custom Jungle model by its world.json species id (coconut_palm, areca_palm, ...)
//   'proc:<id>'     procedural geometry (dressing/procgeo.ts) with a material set from the catalog
import type { ZoneId } from '../pack/types';

export interface DressRule {
  /** One of these is picked per instance. */
  use: string[];
  /** Variant names to keep (species with several variants); default all. */
  variants?: string[];
  /** -1 left, 1 right, 0 both sides. */
  side: -1 | 0 | 1;
  /** |x| range (m). */
  x: [number, number];
  /** Mean spacing along the track per side (m). */
  every: number;
  /** Uniform scale range. */
  scale: [number, number];
  /** Height above the ground (floating rocks). */
  y?: [number, number];
  /** Facing: random yaw (default), toward the track, along the track. */
  facing?: 'random' | 'track' | 'along';
  /** x distribution exponent (> 1 favours the inner edge). */
  bias?: number;
  /** Evenly spaced (lamps, poles), alternating sides when side = 0. */
  regular?: boolean;
  /** Undergrowth the vegetation density thins. */
  thin?: boolean;
}

export interface StructureRule {
  kind: 'shophouses' | 'towers' | 'teaRows';
}

export interface DressRecipe {
  rules: DressRule[];
  structures: StructureRule[];
  /** Procedural grass density by side (left, right) 0..1; null = no GPU grass. */
  grass: [number, number] | null;
  grassPalette?: { base: [number, number, number]; tip: [number, number, number]; dry: [number, number, number] };
  /** Keep the legacy distant backdrop (ridges, sea band, planets) of World.ts. */
  legacyBackdrop: boolean;
  /**
   * A flat glossy sea stand-in beyond |x| = xMin on one side (Beach) until WP10's ocean shader
   * (water_ocean) takes over; linear colour.
   */
  sea?: { side: -1 | 1; xMin: number; color: [number, number, number] };
}

const PALMS = ['model:coconut_palm'];

export const DRESS_RECIPES: Record<ZoneId, DressRecipe> = {
  // Beach (§10.2): leaning coconut palms and dune grass on the land side (left), granite boulders,
  // shells and driftwood on the sea side (right); far palm groves as impostors.
  beach: {
    rules: [
      { use: PALMS, side: -1, x: [7, 24], every: 7, scale: [0.72, 1.02], bias: 1.4 },
      { use: PALMS, side: 1, x: [8, 16], every: 26, scale: [0.7, 0.95] },
      { use: PALMS, side: 0, x: [32, 95], every: 7, scale: [0.75, 1.05] },
      { use: ['common:shrub_02', 'common:shrub_04'], side: -1, x: [6, 20], every: 5, scale: [1.2, 1.8], bias: 1.3 },
      { use: ['zone:grass_bermuda_01', 'common:grass_medium_02'], side: 0, x: [5.4, 16], every: 0.9, scale: [1.4, 2.4], bias: 1.6, thin: true },
      { use: ['zone:namaqualand_boulder_04', 'zone:namaqualand_boulder_05', 'common:boulder_01'], side: 1, x: [8, 30], every: 12, scale: [1.3, 3.2], bias: 1.2 },
      { use: ['zone:namaqualand_boulder_05', 'common:boulder_01'], side: -1, x: [10, 30], every: 30, scale: [1.3, 2.2] },
      { use: ['zone:lambis_shell'], side: 0, x: [5.4, 11], every: 5, scale: [1.6, 2.4], thin: true },
      { use: ['jungle:dry_branches_medium_01', 'jungle:dead_tree_trunk'], side: 1, x: [6, 14], every: 28, scale: [1.2, 1.4] },
      { use: ['common:barrel_02', 'common:wooden_crate_01'], side: -1, x: [6, 10], every: 36, scale: [1.3, 1.3] },
      // Headlands behind the palm groves (the old cone ridges are gone).
      { use: ['common:mountainside'], side: -1, x: [95, 170], every: 30, scale: [5, 9] },
      { use: ['common:mountainside'], side: 1, x: [190, 230], every: 70, scale: [4, 7] },
    ],
    structures: [],
    grass: [0.55, 0.15],
    grassPalette: { base: [0.08, 0.1, 0.03], tip: [0.42, 0.42, 0.16], dry: [0.55, 0.46, 0.22] },
    legacyBackdrop: false,
    // No `sea` stand-in: WP10's water_ocean (WaterRun, shoreX 34 on +x) draws the sea now; the flat
    // stand-in sat 2 cm under it (a hidden extra draw and far z-fighting near the shore).
  },
  // City (§10.3): colonial shophouses with roller shutters and awnings behind the sidewalks, lamps
  // every 16 m alternating sides, benches, bins, utility boxes, planters with flowers, parked cars,
  // street trees, power poles; modern towers as the L3 skyline.
  city: {
    rules: [
      { use: ['zone:street_lamp_01'], side: 0, x: [7, 7], every: 16, scale: [1.3, 1.3], regular: true, facing: 'track' },
      { use: ['zone:painted_wooden_bench'], side: 0, x: [6.6, 7.4], every: 26, scale: [1.3, 1.3], facing: 'track' },
      { use: ['zone:metal_trash_can'], side: 0, x: [6.2, 7.2], every: 30, scale: [1.3, 1.3] },
      { use: ['zone:utility_box_01', 'zone:utility_box_02'], side: 0, x: [7.6, 8.4], every: 40, scale: [1.3, 1.3], facing: 'track' },
      { use: ['zone:planter_box_02'], side: 0, x: [6.4, 7.6], every: 22, scale: [1.3, 1.3], facing: 'along' },
      { use: ['zone:flower_gazania'], side: 0, x: [5.6, 8.6], every: 3, scale: [1.3, 1.6], thin: true },
      { use: ['zone:covered_car'], side: 0, x: [7.4, 7.8], every: 44, scale: [1.3, 1.3], facing: 'along' },
      { use: ['jungle:island_tree_02'], side: 0, x: [7.8, 8.6], every: 24, scale: [1.7, 2.1] },
      { use: ['common:modular_electricity_poles'], variants: ['modular_electricity_poles_preset_02'], side: 0, x: [8.8, 8.8], every: 42, scale: [1.3, 1.3], regular: true, facing: 'track' },
      { use: ['common:shrub_04'], side: 0, x: [6, 8.5], every: 7, scale: [2, 3], thin: true },
    ],
    structures: [{ kind: 'shophouses' }, { kind: 'towers' }],
    grass: null,
    legacyBackdrop: false,
  },
  // Tea Hills (§10.4): tea-row modules following the slope on both sides, shade trees, ferns and
  // shrubs at the wall foot, tea baskets and chests, rock outcrops, power poles, misty mountainsides.
  'tea-hills': {
    rules: [
      { use: ['jungle:island_tree_02'], side: 0, x: [12, 44], every: 15, scale: [1.8, 2.5], bias: 1.2 },
      { use: ['jungle:fern_02'], side: 0, x: [5.4, 8], every: 2.2, scale: [1.2, 1.6], thin: true },
      { use: ['common:shrub_02'], side: 0, x: [5.6, 10], every: 9, scale: [1.2, 1.6] },
      { use: ['common:grass_medium_02'], side: 0, x: [5.3, 9], every: 1.1, scale: [1.4, 2.2], thin: true },
      { use: ['zone:wicker_basket_01'], side: 0, x: [5.8, 7], every: 34, scale: [2.6, 3.2] },
      { use: ['common:wooden_crate_01'], side: 0, x: [6, 8.5], every: 44, scale: [1.3, 1.3] },
      { use: ['common:rock_face_01', 'common:rock_face_02', 'common:boulder_01'], side: 0, x: [16, 44], every: 26, scale: [1.5, 3] },
      { use: ['common:mountainside'], side: 0, x: [105, 180], every: 24, scale: [4.5, 8] },
      { use: ['common:modular_electricity_poles'], variants: ['modular_electricity_poles_preset_01'], side: -1, x: [9.5, 9.5], every: 45, scale: [1.3, 1.3], regular: true, facing: 'track' },
    ],
    structures: [{ kind: 'teaRows' }],
    grass: [0.8, 0.8],
    grassPalette: { base: [0.03, 0.08, 0.02], tip: [0.16, 0.3, 0.06], dry: [0.26, 0.24, 0.1] },
    legacyBackdrop: false,
  },
  // Space (§10.5): moon rocks scaled 10-60x on the regolith and floating above it, crystal clusters
  // beside the deck, holographic violet arches every 48 m (>= 5.5 m over the corridor), a far
  // asteroid belt.
  space: {
    rules: [
      { use: ['zone:moon_rock_02', 'zone:moon_rock_04', 'zone:moon_rock_06', 'zone:moon_rock_07'], side: 0, x: [8, 60], every: 5, scale: [8, 30], bias: 1.4 },
      { use: ['zone:moon_rock_02', 'zone:moon_rock_04', 'zone:moon_rock_06', 'zone:moon_rock_07'], side: 0, x: [16, 90], every: 18, scale: [12, 40], y: [12, 45] },
      { use: ['zone:moon_rock_04', 'zone:moon_rock_07'], side: 0, x: [110, 210], every: 9, scale: [40, 120], y: [30, 120] },
      { use: ['proc:crystal'], side: 0, x: [6.2, 22], every: 8, scale: [0.9, 2.2], bias: 1.5 },
      { use: ['proc:arch'], side: 0, x: [0, 0], every: 48, scale: [1, 1], regular: true, facing: 'along' },
    ],
    structures: [],
    grass: null,
    legacyBackdrop: true,
  },
  // Jungle without its pack (fallback only): the same species the pack scatters.
  jungle: {
    rules: [
      { use: ['model:coconut_palm', 'model:areca_palm', 'model:kitul_palm'], side: 0, x: [8, 30], every: 9, scale: [0.8, 1.05] },
      { use: ['model:canopy_giant'], side: 0, x: [22, 60], every: 40, scale: [0.9, 1.1] },
      { use: ['jungle:island_tree_02'], side: 0, x: [10, 40], every: 8, scale: [1.8, 2.4] },
      { use: ['model:banana', 'model:colocasia'], side: 0, x: [6, 14], every: 5, scale: [0.9, 1.2] },
      { use: ['jungle:fern_02', 'jungle:calathea_orbifolia_01', 'jungle:anthurium_botany_01'], side: 0, x: [5.4, 12], every: 1.6, scale: [1.2, 1.6], thin: true },
      { use: ['jungle:rock_moss_set_01', 'jungle:rock_moss_set_02'], side: 0, x: [6, 20], every: 12, scale: [1.2, 1.6] },
    ],
    structures: [],
    grass: [0.8, 0.8],
    legacyBackdrop: true,
  },
};
