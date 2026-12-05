// Registers WP05's material families with the factory (DESIGN §8.2). Importing this module (or
// materials/index.ts) is enough; registration is idempotent. Gameplay families (WP09) and water
// (WP10: water_ocean, water_river, waterfall, puddle) register their own with
// registerMaterialFamily(); materialForTag() resolves them by tag once registered.
import { registerMaterialFamily } from '../MaterialFactory';
import { SkyMaterialFamily } from '../Sky';
import { BackdropMaterialFamily } from './Backdrop';
import { DepthMaterialFamily } from './Depth';
import { FoliageMaterialFamily } from './Foliage';
import { GrassMaterialFamily } from './Grass';
import { ImpostorMaterialFamily } from './Impostor';
import { FlareSpriteFamily, GlowSpriteFamily, MistFamily, ParticleBaseFamily, ShaftFamily } from './Sprites';
import { DecalMaterialFamily, EmissiveWindowMaterialFamily, GlassMaterialFamily, LaneStripMaterialFamily } from './Surface';
import { TerrainMaterialFamily } from './Terrain';
import { WorldMaterialFamily } from './World';

/** Family names (the strings createMaterial takes). */
export const FAMILY = {
  World: 'WorldMaterial',
  Terrain: 'TerrainMaterial',
  Foliage: 'FoliageMaterial',
  Impostor: 'ImpostorMaterial',
  Grass: 'GrassMaterial',
  Sky: 'SkyMaterial',
  Backdrop: 'BackdropMaterial',
  Decal: 'DecalMaterial',
  EmissiveWindow: 'EmissiveWindowMaterial',
  LaneStrip: 'LaneStripMaterial',
  Glass: 'GlassMaterial',
  Mist: 'MistMaterial',
  Shaft: 'ShaftMaterial',
  GlowSprite: 'GlowSpriteMaterial',
  ParticleBase: 'ParticleBaseMaterial',
  Flare: 'FlareSpriteMaterial',
  Depth: 'DepthMaterial',
} as const;

export type FamilyName = (typeof FAMILY)[keyof typeof FAMILY];

let registered = false;

export function registerWp05Families(): void {
  if (registered) return;
  registered = true;
  registerMaterialFamily(FAMILY.World, WorldMaterialFamily);
  registerMaterialFamily(FAMILY.Terrain, TerrainMaterialFamily);
  registerMaterialFamily(FAMILY.Foliage, FoliageMaterialFamily);
  registerMaterialFamily(FAMILY.Impostor, ImpostorMaterialFamily);
  registerMaterialFamily(FAMILY.Grass, GrassMaterialFamily);
  registerMaterialFamily(FAMILY.Sky, SkyMaterialFamily);
  registerMaterialFamily(FAMILY.Backdrop, BackdropMaterialFamily);
  registerMaterialFamily(FAMILY.Decal, DecalMaterialFamily);
  registerMaterialFamily(FAMILY.EmissiveWindow, EmissiveWindowMaterialFamily);
  registerMaterialFamily(FAMILY.LaneStrip, LaneStripMaterialFamily);
  registerMaterialFamily(FAMILY.Glass, GlassMaterialFamily);
  registerMaterialFamily(FAMILY.Mist, MistFamily);
  registerMaterialFamily(FAMILY.Shaft, ShaftFamily);
  registerMaterialFamily(FAMILY.GlowSprite, GlowSpriteFamily);
  registerMaterialFamily(FAMILY.ParticleBase, ParticleBaseFamily);
  registerMaterialFamily(FAMILY.Flare, FlareSpriteFamily);
  registerMaterialFamily(FAMILY.Depth, DepthMaterialFamily);
}

registerWp05Families();
