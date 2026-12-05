import type { RunnerId } from '../game/characters';
import type { Zone } from './levels';

export const RUNNERS: Array<{ id: RunnerId; name: string; detail: string; color: string }> = [
  { id: 'navi', name: 'Navi', detail: 'Always up for adventure', color: '#ffc52e' },
  { id: 'tharu', name: 'Tharu', detail: 'Brave, bright & curious', color: '#ff8065' },
  { id: 'kavi', name: 'Kavi', detail: 'A wonderfully clever friend', color: '#27c5ba' },
];

export function runnerInfo(id: RunnerId) {
  return RUNNERS.find((r) => r.id === id) ?? RUNNERS[0];
}

/** Glass & Gold world accents (DESIGN §17.1): menus, the map and the level intro only, never the run HUD. */
export const ZONE_ACCENTS: Record<Zone, string> = {
  Jungle: '#46d27a',
  Beach: '#36c6f0',
  City: '#ff8a4c',
  'Tea Hills': '#7fd36b',
  Space: '#a884ff',
};

/** Each world's two skies as the level intro names them (levels 1-7: main, 8-10: finale; DESIGN §6.1). */
export const ZONE_TIME_OF_DAY: Record<Zone, { main: string; finale: string }> = {
  Jungle: { main: 'Misty morning', finale: 'Golden evening' },
  Beach: { main: 'Sunny afternoon', finale: 'Sunset glitter' },
  City: { main: 'Warm morning', finale: 'Neon dusk' },
  'Tea Hills': { main: 'Highland mist', finale: 'Sunrise rays' },
  Space: { main: 'Starry night', finale: 'Starry night' },
};

/** Zone colours from the original UI (map signs, chips). */
export const ZONE_COLORS: Record<Zone, string> = {
  Jungle: '#217d4b',
  Beach: '#168bb2',
  City: '#e47a52',
  'Tea Hills': '#528747',
  Space: '#7957ad',
};
