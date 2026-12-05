// Thin wrapper around the Capacitor plugins the game uses. Every call is safe on the web
// (it becomes a no-op), so the same code runs in a desktop browser during development.
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { StatusBar } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { embeddedHost } from './hostBridge';

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform(); // 'ios' | 'android' | 'web'

let hapticsEnabled = true;

export function setHapticsEnabled(on: boolean): void {
  hapticsEnabled = on;
}

function quietly(promise: Promise<unknown>): void {
  promise.catch(() => undefined);
}

export const haptic = {
  tap(): void {
    if (isNative && hapticsEnabled) quietly(Haptics.impact({ style: ImpactStyle.Light }));
    else if (hapticsEnabled) embeddedHost()?.haptic('tap');
  },
  bump(): void {
    if (isNative && hapticsEnabled) quietly(Haptics.impact({ style: ImpactStyle.Heavy }));
    else if (hapticsEnabled) embeddedHost()?.haptic('error');
  },
  success(): void {
    if (isNative && hapticsEnabled) quietly(Haptics.notification({ type: NotificationType.Success }));
    else if (hapticsEnabled) embeddedHost()?.haptic('success');
  },
  error(): void {
    if (isNative && hapticsEnabled) quietly(Haptics.notification({ type: NotificationType.Error }));
    else if (hapticsEnabled) embeddedHost()?.haptic('error');
  },
};

/** Called once at start-up: full-screen layout, locked orientation, splash hidden when ready. */
export async function initNative(): Promise<void> {
  if (!isNative) return;
  await Promise.allSettled([
    StatusBar.setOverlaysWebView({ overlay: true }),
    StatusBar.hide(),
    ScreenOrientation.lock({ orientation: 'portrait' }),
  ]);
}

export function hideSplash(): void {
  if (isNative) quietly(SplashScreen.hide({ fadeOutDuration: 250 }));
}

/** Pause the game when the app goes to the background (call, home button, lock screen). */
export function onAppPause(handler: () => void): () => void {
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') handler();
  };
  document.addEventListener('visibilitychange', onVisibility);
  let remove: (() => void) | undefined;
  if (isNative) {
    App.addListener('pause', handler).then((h) => (remove = () => void h.remove()));
  }
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    remove?.();
  };
}

/**
 * Android hardware back button. Handlers form a stack: the most recently registered one
 * runs. If none is registered the app is minimised rather than closed.
 */
const backHandlers: Array<() => void> = [];
if (isNative && platform === 'android') {
  quietly(
    App.addListener('backButton', () => {
      const top = backHandlers[backHandlers.length - 1];
      if (top) top();
      else quietly(App.minimizeApp());
    }),
  );
}

export function pushBackHandler(handler: () => void): () => void {
  backHandlers.push(handler);
  return () => {
    const i = backHandlers.lastIndexOf(handler);
    if (i >= 0) backHandlers.splice(i, 1);
  };
}
