// VFX assets: the atlas (public/common/fx/atlas.ktx2, class 'vfx') and the effect data
// (public/common/fx/<id>.json, merged over the built-in defaults in defs.ts). Both are cached for the
// session; a missing file keeps the defaults (the atlas falls back to transparent: no effect shows,
// nothing breaks).
import type * as THREE from 'three';
import type { RenderHost } from '../gfx/RenderHost';
import { ATLAS_URL } from './atlas';
import { EFFECTS, type FxEffectDef, type FxEmitterDef } from './defs';

let atlasPromise: Promise<THREE.Texture | null> | null = null;
let atlasHost: RenderHost | null = null;
let effectsPromise: Promise<Record<string, FxEffectDef>> | null = null;

/** The VFX atlas for this host (cached; reloaded after a context recreate). */
export function loadFxAtlas(host: RenderHost | null, base = './'): Promise<THREE.Texture | null> {
  if (!host) return Promise.resolve(null);
  if (!atlasPromise || atlasHost !== host) {
    atlasHost = host;
    atlasPromise = host.loaders.loadKTX2(`${base}${ATLAS_URL}`, 'vfx').then(
      (t) => {
        t.name = 'fx atlas';
        return t as THREE.Texture;
      },
      (e: unknown) => {
        console.warn('[fx] atlas failed to load; effects stay invisible', e);
        atlasPromise = null;
        return null;
      },
    );
  }
  return atlasPromise;
}

/** Forget the cached atlas (context recreated: its GPU copy is gone). */
export function resetFxAtlas(): void {
  atlasPromise = null;
  atlasHost = null;
}

/** Merges one effect file over its default (emitters by name). Pure (tests). */
export function mergeEffect(base: FxEffectDef, over: Partial<FxEffectDef> | null | undefined): FxEffectDef {
  if (!over || typeof over !== 'object') return base;
  const emitters: FxEmitterDef[] = base.emitters.map((e) => {
    const o = Array.isArray(over.emitters) ? over.emitters.find((x) => x && x.name === e.name) : undefined;
    return o ? { ...e, ...o } : e;
  });
  if (Array.isArray(over.emitters)) {
    for (const o of over.emitters) if (o && !base.emitters.some((e) => e.name === o.name)) emitters.push(o as FxEmitterDef);
  }
  return { ...base, ...over, format: 'ig_vfx', version: 1, id: base.id, emitters };
}

/** Every effect: defaults merged with public/common/fx/<id>.json where present. */
export function loadFxEffects(base = './'): Promise<Record<string, FxEffectDef>> {
  if (!effectsPromise) {
    effectsPromise = (async () => {
      const out: Record<string, FxEffectDef> = { ...EFFECTS };
      if (typeof fetch !== 'function') return out;
      await Promise.all(
        Object.keys(EFFECTS).map(async (id) => {
          try {
            const res = await fetch(`${base}common/fx/${id}.json`);
            if (!res.ok) return;
            const type = res.headers.get('content-type') ?? '';
            if (!type.includes('json')) return; // the dev server answers index.html for missing files
            out[id] = mergeEffect(EFFECTS[id], (await res.json()) as Partial<FxEffectDef>);
          } catch {
            // keep the default
          }
        }),
      );
      return out;
    })();
  }
  return effectsPromise;
}
