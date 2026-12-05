// WP10: water. Registers the water families at start-up (so WP08's pack meshes resolve through
// materialForTag('water_river' | 'waterfall' | 'puddle' | 'water_ocean')), and creates the run's water
// system: the ocean when the world has a sea, waterfall mist and splash, puddles, City-dusk streaks.
// Dev / play-test builds: window.__ganithaWater() -> ocean tris and probe time, waterfalls, puddles;
// ?water=0 runs without the per-run system (the families stay registered).
import { registerRunExtension } from '../run/registry';
import { WaterRun, activeWater, registerWaterFamilies } from '../world/water';

function isDevBuild(): boolean {
  try {
    return typeof window !== 'undefined' && !!(import.meta.env?.DEV || import.meta.env?.VITE_PLAYTEST === '1');
  } catch {
    return false;
  }
}

const dev = isDevBuild();
const off = (): boolean => dev && new URLSearchParams(window.location.search).get('water') === '0';

registerWaterFamilies();

registerRunExtension((ctx) => (off() ? null : new WaterRun(ctx)));

if (dev) (window as unknown as { __ganithaWater?: () => unknown }).__ganithaWater = () => activeWater()?.debug() ?? null;
