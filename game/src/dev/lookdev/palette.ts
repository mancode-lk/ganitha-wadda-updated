// Material swatches for the development gallery only. Production scenery comes from world packs.
import type { ZoneId } from '../../game/world/pack/types';

interface Palette {
  ground: string;
  groundAlt: string;
  look: { materials: { trackBed: RegExp; ground: RegExp[] }; groundWeights: { scale: number; bias: [number, number] }; teaRows?: number };
}
export const PALETTES: Record<ZoneId, Palette> = {
  jungle: { ground: '#6fae3e', groundAlt: '#4f8f33', look: { materials: { trackBed: /track bed|ballast/i, ground: [/forest floor/i, /leaf litter/i, /jungle mossy ground/i] }, groundWeights: { scale: 1 / 23, bias: [0.02, 0] } } },
  beach: { ground: '#f1d9a0', groundAlt: '#d5bc85', look: { materials: { trackBed: /dry sand/i, ground: [/dry sand/i, /wet sand/i, /dry sand/i] }, groundWeights: { scale: 1 / 31, bias: [-0.06, -0.2] } } },
  city: { ground: '#cfc6b4', groundAlt: '#aaa493', look: { materials: { trackBed: /track layer: road/i, ground: [/sidewalks/i, /track layer: road/i, /sidewalks/i] }, groundWeights: { scale: 1 / 41, bias: [-0.12, -0.3] } } },
  'tea-hills': { ground: '#5f9e3c', groundAlt: '#467c2c', look: { materials: { trackBed: /tea hills moss/i, ground: [/tea hills moss/i, /estate paths/i, /tea hills estate paths/i] }, groundWeights: { scale: 1 / 27, bias: [-0.08, -0.15] }, teaRows: 0.65 } },
  space: { ground: '#3b2f6b', groundAlt: '#574984', look: { materials: { trackBed: /maglev deck panels/i, ground: [/: regolith$/i, /craters/i, /rocky regolith/i] }, groundWeights: { scale: 1 / 35, bias: [-0.05, -0.1] } } },
};
