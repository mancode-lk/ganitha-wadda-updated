// Run seams registry (WP06): world providers (WP08) and run extensions (WP10, and anything else
// that lives for one run). Modules in src/game/extensions/*.ts register themselves; this module
// imports all of them eagerly (import.meta.glob), so adding a file is enough.
//
//   registerWorldProvider(fn)   fn(ctx) -> WorldAdapter | null; the first non-null one wins,
//                               in registration order; the app reports a load error if none is available.
//   registerRunExtension(fn)    fn(ctx) -> RunExtension | null; all of them run, in order.
//
// The registry state hangs off a function object rather than a module-level const: extension modules
// import this module while it is still evaluating its eager glob (a module cycle), and a const would
// still be in its temporal dead zone then.
import type { RunContext, RunExtension, RunExtensionFactory, WorldAdapter, WorldProvider } from './types';

interface RegistryState {
  worlds: WorldProvider[];
  extensions: RunExtensionFactory[];
}

function state(): RegistryState {
  const holder = state as unknown as { s?: RegistryState };
  holder.s ??= { worlds: [], extensions: [] };
  return holder.s;
}

/** Registers a world provider; returns an unregister function. */
export function registerWorldProvider(fn: WorldProvider): () => void {
  state().worlds.push(fn);
  return () => {
    const list = state().worlds;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  };
}

/** Registers a per-run extension factory; returns an unregister function. */
export function registerRunExtension(fn: RunExtensionFactory): () => void {
  state().extensions.push(fn);
  return () => {
    const list = state().extensions;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  };
}

/** The first registered provider's world for this run, or null (the caller uses the legacy World). */
export function createRegisteredWorld(ctx: RunContext): WorldAdapter | null {
  for (const fn of state().worlds) {
    try {
      const w = fn(ctx);
      if (w) return w;
    } catch (e) {
      console.warn('[run] world provider failed; trying the next one', e);
    }
  }
  return null;
}

/** Every registered extension for this run (factories that throw or return null are skipped). */
export function createRunExtensions(ctx: RunContext): RunExtension[] {
  const out: RunExtension[] = [];
  for (const fn of state().extensions) {
    try {
      const ext = fn(ctx);
      if (ext) out.push(ext);
    } catch (e) {
      console.warn('[run] run extension failed to start', e);
    }
  }
  return out;
}

/** Counts of registered providers (tests, debug). */
export function registryCounts(): { worlds: number; extensions: number } {
  return { worlds: state().worlds.length, extensions: state().extensions.length };
}

// Every module in src/game/extensions/ registers itself when imported.
export const extensionModules = import.meta.glob('../extensions/*.ts', { eager: true });
