// Visual settings the game reads while it runs (WP06; WP11's Settings screen and App.tsx write them
// from the saved progress). A tiny store with get/set/subscribe, no React dependency.
//   reduceMotion   no camera cuts, letterbox, shake, speed FOV or lean (default: the OS
//                  prefers-reduced-motion setting; dev and play-test builds: ?reduceMotion=1|0)
//   colorAssist    gate states in blue/orange instead of mint/coral (WP09)
//   answerHelper   answer chips: 'auto' (levels 1-20 and Explorer pace), 'on', 'off' (§13.4)
//
//   import { settings } from './settings';
//   settings.get().reduceMotion;  settings.set({ colorAssist: true });  const off = settings.subscribe(fn);

export type AnswerHelper = 'auto' | 'on' | 'off';

export interface VisualSettings {
  reduceMotion: boolean;
  colorAssist: boolean;
  answerHelper: AnswerHelper;
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function devOverride(name: string): string | null {
  try {
    const dev = !!import.meta.env?.DEV || import.meta.env?.VITE_PLAYTEST === '1';
    if (!dev || typeof location === 'undefined') return null;
    return new URLSearchParams(location.search).get(name);
  } catch {
    return null;
  }
}

function initial(): VisualSettings {
  const rm = devOverride('reduceMotion');
  const helper = devOverride('answerHelper');
  return {
    reduceMotion: rm === '1' || rm === 'true' ? true : rm === '0' || rm === 'false' ? false : prefersReducedMotion(),
    colorAssist: devOverride('colorAssist') === '1',
    answerHelper: helper === 'on' || helper === 'off' || helper === 'auto' ? helper : 'auto',
  };
}

type Listener = (s: Readonly<VisualSettings>) => void;

export class SettingsStore {
  private value: VisualSettings;
  private readonly listeners = new Set<Listener>();

  constructor(start: VisualSettings = initial()) {
    this.value = { ...start };
  }

  get(): Readonly<VisualSettings> {
    return this.value;
  }

  set(patch: Partial<VisualSettings>): void {
    let changed = false;
    for (const k of Object.keys(patch) as (keyof VisualSettings)[]) {
      if (patch[k] !== undefined && patch[k] !== this.value[k]) changed = true;
    }
    if (!changed) return;
    this.value = { ...this.value, ...patch };
    for (const fn of [...this.listeners]) fn(this.value);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/** The app's settings (one per page). */
export const settings = new SettingsStore();

/** §13.4: should the answer chips show for this level and pace? */
export function answerHelperOn(helper: AnswerHelper, levelNumber: number, explorer: boolean): boolean {
  if (helper === 'on') return true;
  if (helper === 'off') return false;
  return levelNumber <= 20 || explorer;
}
