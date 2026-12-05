// The material sets a world can use: public/worlds/<zone>/materials and public/common/materials
// (index.json + each set's material.json), and picking one by its material.json "use" text.
// Cached per zone for the session (the JSON is small; textures load separately per level).
import type { ZoneId } from '../world/pack/types';
import { fetchJson, type MaterialIndexJson, type MaterialJson } from './textures';

export interface CatalogEntry {
  json: MaterialJson;
  /** Folder URL ending in '/'. */
  url: string;
  pack: 'world' | 'common';
}

const cache = new Map<string, Promise<CatalogEntry[]>>();

async function readPack(pack: 'world' | 'common', dir: string): Promise<CatalogEntry[]> {
  try {
    const index = await fetchJson<MaterialIndexJson>(`${dir}index.json`);
    const entries = await Promise.all(
      index.materials.map(async (m) => {
        const url = `${dir}${m.dir}`;
        try {
          return { json: await fetchJson<MaterialJson>(`${url}material.json`), url, pack } as CatalogEntry;
        } catch {
          return null;
        }
      }),
    );
    return entries.filter((e): e is CatalogEntry => e !== null);
  } catch {
    return [];
  }
}

/** World pack first, then common; each by material.json priority (highest first). */
export function materialCatalog(zone: ZoneId, base = './'): Promise<CatalogEntry[]> {
  let p = cache.get(`${base}|${zone}`);
  if (!p) {
    const byPriority = (a: CatalogEntry, b: CatalogEntry): number => (b.json.priority ?? 0) - (a.json.priority ?? 0);
    p = Promise.all([readPack('world', `${base}worlds/${zone}/materials/`), readPack('common', `${base}common/materials/`)]).then(([w, c]) => [
      ...w.sort(byPriority),
      ...c.sort(byPriority),
    ]);
    p.catch(() => cache.delete(`${base}|${zone}`));
    cache.set(`${base}|${zone}`, p);
  }
  return p;
}

/**
 * The first set whose material.json "use" matches `pattern` (world pack first, then common, by
 * priority). terrainOnly: sets with albedo_rough + normal_height (TerrainMaterial layers).
 */
export function pickMaterial(catalog: readonly CatalogEntry[], pattern: RegExp | undefined, terrainOnly = false): CatalogEntry | null {
  if (!pattern) return null;
  for (const e of catalog) {
    if (terrainOnly && !(e.json.maps.albedoRough && e.json.maps.normalHeight)) continue;
    if (pattern.test(e.json.use ?? '')) return e;
  }
  return null;
}

/** A set by id (lookdev, tests). */
export function findMaterial(catalog: readonly CatalogEntry[], id: string): CatalogEntry | null {
  return catalog.find((e) => e.json.id === id) ?? null;
}
