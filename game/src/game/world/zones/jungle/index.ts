// Jungle zone module (WP07; DESIGN §10.1 "Kelani Valley morning railway", §20).
//
// Everything the Jungle needs is data in public/worlds/jungle/world.json, so this module does nothing:
// - the blue passenger train is a pack mover (movers[], asset 'jungle_train', models/jungle_train.glb) on the
//   parallel line at x = -27 in chunk j_r2_clearing, period 40 s (WP08 Movers.ts);
// - the river, waterfall and puddles are water[] tags for WP10; the tunnel's exposure dip and the bridge
//   bracing are overhead[] ranges (dipExposure on the tunnel) for WP08 / Atmosphere;
// - parrots, hornbills, butterflies, motes, leaves, dragonflies and the light shafts are the opaque life block
//   for WP10; the landmarks (monolith, stupa) are landmarks[] with model URLs for WP08 Backdrop.ts.
// The world runtime (WP08) collects zones with import.meta.glob('./*/index.ts') and calls the default factory.
import { emptyZoneModule, type ZoneModuleFactory } from '../../pack/zone';

/** Id of the Jungle pack folder (public/worlds/jungle/). */
export const JUNGLE_ZONE_ID = 'jungle';

/** The Jungle has no behaviour beyond its pack data. */
const createJungleZone: ZoneModuleFactory = () => emptyZoneModule();

export default createJungleZone;
