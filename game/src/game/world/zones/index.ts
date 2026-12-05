// Zone modules (world/pack/zone.ts): src/game/world/zones/<zone>/index.ts default-exports a
// ZoneModuleFactory for behaviour the generic pack data cannot express. Collected eagerly here;
// WorldRuntime creates one per level (init after the pack loads, update every frame, dispose at exit).
import { emptyZoneModule, type ZoneModule, type ZoneModuleFactory } from '../pack/zone';

const modules = import.meta.glob<{ default?: ZoneModuleFactory }>('./*/index.ts', { eager: true });

/** Zone id -> factory, from the folder names ('./jungle/index.ts' -> 'jungle'). */
export const ZONE_MODULES: Readonly<Record<string, ZoneModuleFactory>> = Object.fromEntries(
  Object.entries(modules)
    .map(([path, mod]) => [path.split('/')[1], mod.default] as const)
    .filter((e): e is readonly [string, ZoneModuleFactory] => typeof e[1] === 'function'),
);

/** A new zone module for a zone id (an empty one when the zone has none). */
export function createZoneModule(zoneId: string): ZoneModule {
  const f = ZONE_MODULES[zoneId];
  try {
    return f ? f() : emptyZoneModule();
  } catch (e) {
    console.warn('[world] zone module failed', zoneId, e);
    return emptyZoneModule();
  }
}
