// DevicePerf: the in-repo Android Capacitor plugin (android/app/src/main/java/com/ganitha/run/
// DevicePerfPlugin.java), DESIGN §4.2. Every call resolves to null on the web and on iOS (the iOS
// half is a stub in v1: native iOS code cannot be built or tested without a Mac), and to null on
// Android if the native call fails, so callers never need a try/catch.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface DevicePerfInfo {
  /** Build.SOC_MODEL (API 31+), else null. */
  socModel: string | null;
  /** Build.SOC_MANUFACTURER (API 31+), else null. */
  socManufacturer: string | null;
  /** Build.HARDWARE. */
  hardware: string | null;
  /** Build.MODEL and Build.MANUFACTURER (diagnostics). */
  model: string | null;
  manufacturer: string | null;
  /** ActivityManager.MemoryInfo.totalMem in MiB. */
  totalMemMB: number | null;
  isLowRamDevice: boolean | null;
  sdkInt: number | null;
  /** Refresh rates of the display modes with the current resolution (Hz). */
  refreshRates: number[];
  /** Current display refresh rate (Hz). */
  refreshRate: number | null;
}

export interface DevicePerfThermal {
  /** PowerManager.getCurrentThermalStatus (API 29+): 0 none .. 3 severe, 4 critical, 5 emergency, 6 shutdown. */
  status: number | null;
  /** PowerManager.getThermalHeadroom(10) (API 30+): forecast in 10 s, 1.0 = throttling starts. */
  headroom10s: number | null;
}

export interface DevicePerfFrameRate {
  applied: boolean;
  /** 'mode' = preferredDisplayModeId, 'rate' = preferredRefreshRate, 'none' = unsupported. */
  method: 'mode' | 'rate' | 'none';
  modeId: number | null;
  refreshRate: number | null;
}

/** THERMAL_STATUS_SEVERE and THERMAL_STATUS_CRITICAL (android.os.PowerManager). */
export const THERMAL_SEVERE = 3;
export const THERMAL_CRITICAL = 4;

interface DevicePerfNative {
  getInfo(): Promise<Partial<DevicePerfInfo>>;
  setFrameRate(options: { rate: number }): Promise<Partial<DevicePerfFrameRate>>;
  getThermal(): Promise<Partial<DevicePerfThermal>>;
  isPowerSaveMode(): Promise<{ value?: boolean }>;
  addListener(eventName: 'thermalChange', listener: (e: { status?: number }) => void): Promise<PluginListenerHandle>;
}

const Native = registerPlugin<DevicePerfNative>('DevicePerf');

/** True on Android when the native plugin is registered (MainActivity.registerPlugin). */
export function devicePerfAvailable(): boolean {
  try {
    return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('DevicePerf');
  } catch {
    return false;
  }
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

let infoPromise: Promise<DevicePerfInfo | null> | null = null;

/** Device facts for tier detection; cached for the session. */
export function getDevicePerfInfo(): Promise<DevicePerfInfo | null> {
  if (!devicePerfAvailable()) return Promise.resolve(null);
  infoPromise ??= Native.getInfo()
    .then((r) => ({
      socModel: str(r.socModel),
      socManufacturer: str(r.socManufacturer),
      hardware: str(r.hardware),
      model: str(r.model),
      manufacturer: str(r.manufacturer),
      totalMemMB: num(r.totalMemMB),
      isLowRamDevice: typeof r.isLowRamDevice === 'boolean' ? r.isLowRamDevice : null,
      sdkInt: num(r.sdkInt),
      refreshRates: Array.isArray(r.refreshRates) ? r.refreshRates.filter((x): x is number => typeof x === 'number') : [],
      refreshRate: num(r.refreshRate),
    }))
    .catch(() => null);
  return infoPromise;
}

/** Ask the window for a display mode at `rate` Hz (§2.4: 60 on 90/120 Hz panels). */
export async function setDeviceFrameRate(rate = 60): Promise<DevicePerfFrameRate | null> {
  if (!devicePerfAvailable()) return null;
  try {
    const r = await Native.setFrameRate({ rate });
    const method = r.method === 'mode' || r.method === 'rate' ? r.method : 'none';
    return { applied: !!r.applied, method, modeId: num(r.modeId), refreshRate: num(r.refreshRate) };
  } catch {
    return null;
  }
}

export async function getDeviceThermal(): Promise<DevicePerfThermal | null> {
  if (!devicePerfAvailable()) return null;
  try {
    const r = await Native.getThermal();
    return { status: num(r.status), headroom10s: num(r.headroom10s) };
  } catch {
    return null;
  }
}

export async function isDevicePowerSaveMode(): Promise<boolean | null> {
  if (!devicePerfAvailable()) return null;
  try {
    const r = await Native.isPowerSaveMode();
    return typeof r.value === 'boolean' ? r.value : null;
  } catch {
    return null;
  }
}

/** Thermal status changes (API 29+). Returns an unsubscribe function; a no-op off Android. */
export function onDeviceThermalChange(fn: (status: number) => void): () => void {
  if (!devicePerfAvailable()) return () => undefined;
  let handle: PluginListenerHandle | null = null;
  let removed = false;
  Native.addListener('thermalChange', (e) => {
    if (typeof e.status === 'number') fn(e.status);
  })
    .then((h) => {
      if (removed) void h.remove();
      else handle = h;
    })
    .catch(() => undefined);
  return () => {
    removed = true;
    if (handle) void handle.remove();
  };
}
