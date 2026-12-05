// Durable key-value storage. On phones it uses Capacitor Preferences (native storage that
// survives WebView cache clearing); on the web it falls back to localStorage.
import { Preferences } from '@capacitor/preferences';
import { isNative } from './native';

export async function loadJSON<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = isNative ? (await Preferences.get({ key })).value : localStorage.getItem(key);
    if (raw == null) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as T) };
  } catch {
    return fallback;
  }
}

export async function saveJSON(key: string, value: unknown): Promise<void> {
  const raw = JSON.stringify(value);
  try {
    if (isNative) await Preferences.set({ key, value: raw });
    else localStorage.setItem(key, raw);
  } catch {
    // Storage full or blocked: the game keeps running with in-memory progress.
  }
}
