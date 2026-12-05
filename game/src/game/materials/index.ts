// Public API of the material system (DESIGN §8; WP05). Other packages import from here.
//   Session      configureMaterialSession(preset | {tier}), getMaterialSession(), sessionDefinesFor()
//   Families     registerMaterialFamily(name, def), createMaterial(family, params),
//                materialForTag(tag, params), precompileFamilies(scene), FAMILY names
//   Uniforms     MaterialUniforms (SH9, env intensity, noise, cloud, horizon...), setSH9()
//   Textures     loadMaterialSet(), loadLutStrip(), lutStripToData3D(), loadHdr(), loadNoiseSet(),
//                pmremFromEquirect(renderer, ibl, preset.iblSize) (the tier's PMREM size)
//   Sky data     parseSkyJson() (G4 defaults), skySlotForLevel(), WORLD_BLOOM, WORLD_WIND
//   Runner       applyCharacterPatch(model, { preset }) -> handle (setProbe, setCinematicFill, setBacklit)
//   Loads        registerSceneLoad(scene, promise): Stage holds a level until its loads settle
export * from './MaterialFactory';
export { FAMILY, registerWp05Families, type FamilyName } from './families';
export { MaterialUniforms, setSH9, sh9Irradiance, whiteTexture, flatNormalTexture, albedoPlaceholder } from './uniforms';
export {
  setWorldMaps,
  setWorldLightmap,
  worldUniformsOf,
  type WorldParams,
  type WorldMaps,
  type LightmapBinding,
  type LightmapMode,
} from './families/World';
export { setTerrainLayer, terrainUniformsOf, type TerrainParams, type TerrainLayer } from './families/Terrain';
export { foliageInstanceAttribute, type FoliageParams, type WindClass } from './families/Foliage';
export { setImpostorRows, impostorQuadGeometry, type ImpostorParams, type ImpostorRow } from './families/Impostor';
export { grassPatchGeometry, grassUniformsOf, type GrassParams } from './families/Grass';
export { backdropCylinderGeometry, type BackdropParams } from './families/Backdrop';
export { spriteGeometry, spriteUniformsOf, type SpriteParams, type SpriteMode } from './families/Sprites';
export { isReservedCyan, type DecalParams, type EmissiveWindowParams, type LaneStripParams, type GlassParams } from './families/Surface';
export type { DepthParams } from './families/Depth';
export { skyUniformsOf, type SkyParams, type SkyUniforms } from './Sky';
export {
  loadMaterialSet,
  loadLutStrip,
  lutStripToData3D,
  lutUrl,
  loadHdr,
  loadNoiseSet,
  loadDataPng,
  fetchJson,
  skipForMap,
  textureClassOf,
  type MaterialJson,
  type MaterialSet,
  type NoiseSet,
} from './textures';
export { parseSkyJson, skySlotForLevel, skyFolderUrl, sunDiscCentre, effectiveMie, WORLD_BLOOM, WORLD_WIND, WORLD_SKIES, type SkyData, type SkySlot } from './skyData';
export { applyCharacterPatch, applyGradeToMaterial, CHARACTER_PATCH_MARKER, type CharacterPatchHandle } from './CharacterPatch';
export { registerSceneLoad, whenSceneLoaded, hasPendingSceneLoads } from './sceneLoads';
export { materialCatalog, pickMaterial, findMaterial, type CatalogEntry } from './catalog';
export { pmremFromEquirect, pmremFaceSize, pmremBytes, pmremSizeHookAvailable } from './pmrem';
export { patchFailures } from './patch';
