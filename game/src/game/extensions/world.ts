// Every playable zone uses a validated world pack.
import { registerWorldProvider } from '../run/registry';
import { WorldRuntime } from '../world/WorldRuntime';

registerWorldProvider((ctx) => {
  if (!ctx.host) return null;
  return new WorldRuntime(ctx);
});
