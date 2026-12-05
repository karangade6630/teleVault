import { Linking, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type OptionalExpoBatteryModule = {
  getBatteryLevelAsync?: () => Promise<number>;
  isLowPowerModeEnabledAsync?: () => Promise<boolean>;
  getPowerStateAsync?: () => Promise<{
    batteryLevel?: number;
    batteryState?: number;
    lowPowerMode?: boolean;
  }>;
};

type OptionalIntentLauncherModule = {
  startActivityAsync?: (
    activityAction: string,
    params?: { data?: string }
  ) => Promise<unknown>;
};

export type PowerPosture = 'optimal' | 'warm_throttle' | 'cooldown_pause';

export interface PowerGuardResult {
  posture: PowerPosture;
  batteryPercent: number | null;
  lowPowerMode: boolean;
  isCharging: boolean;
  pauseReason: string | null;
  interFileDelayMs: number;
  /** How many files may upload at the same time. */
  maxConcurrentUploads: number;
  /** Parallel 512 KiB part streams per file. */
  partConcurrency: number;
  paceLabel: string;
}

export interface PlatformBackgroundGuidance {
  title: string;
  badgeText: string;
  tone: 'info' | 'warning';
  instructions: string;
  buttonLabel: string;
}

const BATTERY_STATE_CHARGING = 2;
const BATTERY_STATE_FULL = 3;

export async function evaluatePowerGuard(
  pauseOnLowBattery: boolean
): Promise<PowerGuardResult> {
  let batteryPercent: number | null = null;
  let lowPowerMode = false;
  let isCharging = false;

  try {
    const batteryMod = requireOptionalNativeModule<OptionalExpoBatteryModule>('ExpoBattery');
    if (batteryMod?.getPowerStateAsync) {
      const state = await batteryMod.getPowerStateAsync();
      if (typeof state.batteryLevel === 'number' && state.batteryLevel >= 0 && state.batteryLevel <= 1) {
        batteryPercent = Math.round(state.batteryLevel * 100);
      }
      lowPowerMode = Boolean(state.lowPowerMode);
      isCharging =
        state.batteryState === BATTERY_STATE_CHARGING ||
        state.batteryState === BATTERY_STATE_FULL;
    } else if (batteryMod?.isLowPowerModeEnabledAsync) {
      lowPowerMode = await batteryMod.isLowPowerModeEnabledAsync();
      if (batteryMod.getBatteryLevelAsync) {
        const lvl = await batteryMod.getBatteryLevelAsync();
        if (typeof lvl === 'number' && lvl >= 0 && lvl <= 1) {
          batteryPercent = Math.round(lvl * 100);
        }
      }
    }
  } catch {
    // Native ExpoBattery module optional; fall back cleanly without blocking
  }

  if (pauseOnLowBattery && !isCharging) {
    if (lowPowerMode) {
      return {
        posture: 'cooldown_pause',
        batteryPercent,
        lowPowerMode,
        isCharging,
        pauseReason: 'Low Power Mode is enabled — backup paused safely to conserve battery.',
        interFileDelayMs: 2500,
        maxConcurrentUploads: 0,
        partConcurrency: 1,
        paceLabel: 'Low Power Paused',
      };
    }
    if (batteryPercent !== null && batteryPercent < 15) {
      return {
        posture: 'cooldown_pause',
        batteryPercent,
        lowPowerMode,
        isCharging,
        pauseReason: `Battery at ${batteryPercent}% — backup paused safely until charging.`,
        interFileDelayMs: 2500,
        maxConcurrentUploads: 0,
        partConcurrency: 1,
        paceLabel: 'Low Battery Paused',
      };
    }
  }

  if (!isCharging && batteryPercent !== null && batteryPercent < 30) {
    return {
      posture: 'warm_throttle',
      batteryPercent,
      lowPowerMode,
      isCharging,
      pauseReason: null,
      // Low battery: one file at a time, fewer streams, short breathing room between files.
      interFileDelayMs: 1000,
      maxConcurrentUploads: 1,
      partConcurrency: 2,
      paceLabel: 'Eco Pace · Low Battery',
    };
  }

  return {
    posture: 'optimal',
    batteryPercent,
    lowPowerMode,
    isCharging,
    pauseReason: null,
    // Finishing sooner keeps the radio on for less total time, which is usually kinder to the battery
    // than a slow trickle. So: full speed while charging, balanced speed on battery.
    interFileDelayMs: isCharging ? 0 : 80,
    maxConcurrentUploads: isCharging ? 3 : 2,
    partConcurrency: isCharging ? 4 : 3,
    paceLabel: isCharging ? 'Plugged In · Fast' : 'Balanced Pace',
  };
}

export function getPlatformBackgroundGuidance(): PlatformBackgroundGuidance {
  if (Platform.OS === 'ios') {
    return {
      title: 'iOS Background App Refresh & BGTaskScheduler',
      badgeText: 'iOS Managed',
      tone: 'info',
      instructions:
        'Ensure Background App Refresh is enabled and avoid force-swiping TeleVault from the App Switcher so iOS BGProcessingTask windows can finish queued folder backups cleanly.',
      buttonLabel: 'Open iOS App Settings',
    };
  }

  const constants = (Platform.constants ?? {}) as { Manufacturer?: string; Brand?: string };
  const brand = `${constants.Manufacturer ?? ''} ${constants.Brand ?? ''}`.toLowerCase();

  if (brand.includes('xiaomi') || brand.includes('redmi') || brand.includes('poco')) {
    return {
      title: 'Xiaomi / HyperOS Power Saver',
      badgeText: 'OEM Guard',
      tone: 'warning',
      instructions:
        'In App Info > Battery saver, choose "No restrictions" and allow Autostart so closed-app folder backups keep uploading.',
      buttonLabel: 'Open Battery Settings',
    };
  }
  if (brand.includes('samsung')) {
    return {
      title: 'Samsung One UI Battery Optimization',
      badgeText: 'OEM Guard',
      tone: 'warning',
      instructions:
        'Open App Info > Battery > select "Unrestricted" and keep TeleVault Cloud out of Sleeping apps.',
      buttonLabel: 'Open Battery Settings',
    };
  }
  if (brand.includes('vivo') || brand.includes('iqoo')) {
    return {
      title: 'Vivo / iQOO Background Power',
      badgeText: 'OEM Guard',
      tone: 'warning',
      instructions:
        'Enable "Allow high background power consumption" so background transfers are not suspended.',
      buttonLabel: 'Open Battery Settings',
    };
  }
  if (brand.includes('oppo') || brand.includes('oneplus') || brand.includes('realme')) {
    return {
      title: 'OPPO / OnePlus / Realme Battery Usage',
      badgeText: 'OEM Guard',
      tone: 'warning',
      instructions:
        'Enable "Allow background activity" under Battery usage so closed-app uploads complete uninterrupted.',
      buttonLabel: 'Open Battery Settings',
    };
  }

  return {
    title: 'Android Background Battery Optimization',
    badgeText: 'Recommended',
    tone: 'warning',
    instructions:
      'Set App battery usage to "Unrestricted" so background folder backup workers are not paused after closing the app.',
    buttonLabel: 'Open Battery Settings',
  };
}

export async function openDeviceBackgroundSettings(): Promise<boolean> {
  if (Platform.OS === 'android') {
    try {
      const launcher = requireOptionalNativeModule<OptionalIntentLauncherModule>('ExpoIntentLauncher');
      if (launcher?.startActivityAsync) {
        await launcher.startActivityAsync('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS');
        return true;
      }
    } catch {
      // Fallback cleanly to Linking.openSettings()
    }
  }

  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}
