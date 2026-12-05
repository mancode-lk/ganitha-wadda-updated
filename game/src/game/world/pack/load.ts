// Fetch and check a world pack's world.json. The runtime (WP08) loads the files it points to.
import { packUrl } from './decoders';
import type { PackId, WorldPack } from './types';
import { validateWorldPack } from './validate';

export interface LoadedWorldPack {
  pack: WorldPack;
  /** Folder URL ending in '/': resolve every pack path against it. */
  baseUrl: string;
  warnings: string[];
}

/**
 * Loads public/worlds/<id>/world.json (or any folder URL ending in '/'). Throws when the pack does
 * not match the format, so a stale pack fails at load instead of drawing garbage.
 */
export async function loadWorldPack(
  idOrUrl: PackId | string,
  fetchFn: (url: string) => Promise<Response> = (u) => fetch(u),
): Promise<LoadedWorldPack> {
  const baseUrl = idOrUrl.endsWith('/') ? idOrUrl : packUrl(idOrUrl as PackId);
  const res = await fetchFn(`${baseUrl}world.json`);
  if (!res.ok) throw new Error(`World pack ${baseUrl}world.json: HTTP ${res.status}`);
  const json: unknown = await res.json();
  const check = validateWorldPack(json);
  if (check.errors.length) throw new Error(`World pack ${baseUrl} is invalid: ${check.errors.slice(0, 5).join('; ')}`);
  return { pack: json as WorldPack, baseUrl, warnings: check.warnings };
}

/** Absolute URL of a pack-relative path ('../jungle/sky/main/sky.json' works too). */
export function resolvePackPath(baseUrl: string, path: string): string {
  const base = new URL(baseUrl, 'http://pack.invalid/');
  const url = new URL(path, base);
  return url.origin === 'http://pack.invalid' ? `.${url.pathname}${url.search}` : url.href;
}
