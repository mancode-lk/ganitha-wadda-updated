// src/game/extensions/: one module per wave-3 system that plugs into a run. Every *.ts file here is
// imported once, eagerly, by src/game/run/registry.ts (import.meta.glob), so a module only has to
// register itself:
//
//   // src/game/extensions/world.ts (WP08)
//   import { registerWorldProvider } from '../run/registry';
//   registerWorldProvider((ctx) => (hasPack(ctx.zoneId) ? new WorldRuntime(ctx) : null));
//
//   // src/game/extensions/fx.ts (WP10)
//   import { registerRunExtension } from '../run/registry';
//   registerRunExtension((ctx) => new Effects(ctx)); // listens on ctx.bus, update(frame) per frame
//
// A provider returning null leaves the run to the next one (the legacy World is the last resort).
// Run extensions are created after the world, the runner and the entities, before the warm-up, so
// every material they make is compiled behind the loading card; dispose() releases everything.
// Keep module top levels free of side effects other than registering.
export {};
