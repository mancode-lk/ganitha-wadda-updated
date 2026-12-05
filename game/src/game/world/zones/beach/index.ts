// Beach zone module (WP12; DESIGN §10.2 "Golden coast", §20).
//
// Everything the Beach needs is data in public/worlds/beach/world.json, so this module does nothing:
// - the boardwalk, oruwa canoes, cabanas, king-coconut stall, lifeguard tower, nets, stilt fishermen, the S1 pier,
//   the S2 fort gate (declared overhead) and the S3 lagoon bridge are chunk geometry with baked lightmaps;
// - the sea is WP10's ocean, placed by the world.json 'ocean' block ({shoreX: 24, side: 1, level: [0.05, 0.55]},
//   plus the baked shoreline per chunk in ocean.shore), the S3 lagoon is a 'river' water entry;
// - the sailboat and the oruwa under sail are pack movers far offshore (x 74 and 112);
// - the lighthouse is a landmark (models/beach_lighthouse.glb) that approaches through the level;
// - gulls, crabs, kites, spray and footprints are the opaque life block for WP10.
import { emptyZoneModule, type ZoneModuleFactory } from '../../pack/zone';

/** Id of the Beach pack folder (public/worlds/beach/). */
export const BEACH_ZONE_ID = 'beach';

/** The Beach has no behaviour beyond its pack data. */
const createBeachZone: ZoneModuleFactory = () => emptyZoneModule();

export default createBeachZone;
