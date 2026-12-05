// WP10: event effects, footsteps, ambient life and Direct-tier glow sprites for every run (fx/Effects).
// Dev / play-test builds: window.__ganithaFx() returns the live counts (particles against the cap,
// footsteps, life, glow sprites, grade pulses, effect counts) for evidence; ?fx=0 runs without it.
import { Effects, activeEffects } from '../fx/Effects';
import { registerFxFamily } from '../fx/Particles';
import { registerRunExtension } from '../run/registry';

function isDevBuild(): boolean {
  try {
    return typeof window !== 'undefined' && !!(import.meta.env?.DEV || import.meta.env?.VITE_PLAYTEST === '1');
  } catch {
    return false;
  }
}

const dev = isDevBuild();
const off = (): boolean => dev && new URLSearchParams(window.location.search).get('fx') === '0';

registerFxFamily();

registerRunExtension((ctx) => (off() ? null : new Effects(ctx)));

if (dev) (window as unknown as { __ganithaFx?: () => unknown }).__ganithaFx = () => activeEffects()?.debug() ?? null;
