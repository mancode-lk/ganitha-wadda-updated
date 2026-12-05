// Seeded randomness for gameplay content (WP06). The question order, the lane order of the
// answers and the obstacle/coin patterns draw from a run's own Rng, so a fixed seed replays the
// same level exactly (the bot comparison and the fixed-step determinism test rely on this).
// Visual randomness (idle glances, scatter, particles) keeps using Math.random.
//
//   createRunRng(seed?)  explicit seed > ?seed=N (DEV and VITE_PLAYTEST builds only) > Math.random
//   mulberry32(seed)     the generator (32-bit state, period 2^32, good enough for content)
//   shuffled(items, rng) a Fisher-Yates copy

export type Rng = () => number;

/** mulberry32: small, fast and well distributed for game content. Returns floats in [0, 1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function devBuild(): boolean {
  try {
    return !!import.meta.env?.DEV || import.meta.env?.VITE_PLAYTEST === '1';
  } catch {
    return false;
  }
}

/** ?seed=N from the page URL in dev and play-test builds; null otherwise (or when absent/invalid). */
export function urlSeed(search: string | null = typeof location !== 'undefined' ? location.search : null): number | null {
  if (!search || !devBuild()) return null;
  const raw = new URLSearchParams(search).get('seed');
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** The Rng for one run: an explicit seed, else the dev ?seed=N, else Math.random. */
export function createRunRng(seed?: number | null): Rng {
  const s = seed ?? urlSeed();
  return s === null ? Math.random : mulberry32(s);
}

/** A shuffled copy (Fisher-Yates). */
export function shuffled<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}
