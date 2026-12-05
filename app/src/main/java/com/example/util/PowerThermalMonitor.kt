package com.example.util

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import java.util.Locale

enum class ThermalPosture(val label: String) {
    OPTIMAL("Optimal"),
    WARM_THROTTLE("Warm Pace"),
    COOLDOWN_PAUSE("Cooling Pause")
}

data class DevicePowerSnapshot(
    val thermalPosture: ThermalPosture = ThermalPosture.OPTIMAL,
    val batteryPercent: Int = 100,
    val isCharging: Boolean = false,
    val isPowerSaveMode: Boolean = false,
    val isBatteryOptimizationIgnored: Boolean = false,
    val oemName: String = "Android",
    val oemSteps: String = ""
)

object PowerThermalMonitor {

    fun snapshot(context: Context): DevicePowerSnapshot {
        val appCtx = context.applicationContext
        val powerManager = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val batteryManager = appCtx.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager

        val thermalPosture = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && powerManager != null) {
            when (powerManager.currentThermalStatus) {
                PowerManager.THERMAL_STATUS_NONE,
                PowerManager.THERMAL_STATUS_LIGHT -> ThermalPosture.OPTIMAL
                PowerManager.THERMAL_STATUS_MODERATE -> ThermalPosture.WARM_THROTTLE
                else -> ThermalPosture.COOLDOWN_PAUSE
            }
        } else {
            ThermalPosture.OPTIMAL
        }

        val batteryPercent = batteryManager
            ?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
            ?.takeIf { it in 0..100 }
            ?: readBatteryPercentFromStickyIntent(appCtx)

        val isCharging = readIsCharging(appCtx)
        val isPowerSaveMode = powerManager?.isPowerSaveMode == true
        val isIgnoringBatteryOpt = powerManager?.isIgnoringBatteryOptimizations(appCtx.packageName) == true
        val (oemName, oemSteps) = resolveOemGuidance()

        return DevicePowerSnapshot(
            thermalPosture = thermalPosture,
            batteryPercent = batteryPercent,
            isCharging = isCharging,
            isPowerSaveMode = isPowerSaveMode,
            isBatteryOptimizationIgnored = isIgnoringBatteryOpt,
            oemName = oemName,
            oemSteps = oemSteps
        )
    }

    fun shouldPauseForPowerOrHeat(context: Context, pauseOnLowBattery: Boolean): String? {
        val snap = snapshot(context)
        if (snap.thermalPosture == ThermalPosture.COOLDOWN_PAUSE) {
            return "Device temperature is high — paused briefly to protect battery and CPU. Resuming automatically."
        }
        if (pauseOnLowBattery && !snap.isCharging) {
            if (snap.isPowerSaveMode) {
                return "Battery Saver is active — background backup paused until charging or turned off."
            }
            if (snap.batteryPercent in 1..14) {
                return "Battery is at ${snap.batteryPercent}% — background backup paused to avoid battery drain."
            }
        }
        return null
    }

    fun interFileCooldownMs(context: Context): Long {
        return when (snapshot(context).thermalPosture) {
            ThermalPosture.OPTIMAL -> 150L
            ThermalPosture.WARM_THROTTLE -> 2500L
            ThermalPosture.COOLDOWN_PAUSE -> 5000L
        }
    }

    fun recommendedBackupConcurrency(context: Context): Int {
        val snap = snapshot(context)
        return when {
            snap.thermalPosture == ThermalPosture.COOLDOWN_PAUSE -> 0
            snap.thermalPosture == ThermalPosture.WARM_THROTTLE -> 1
            snap.isPowerSaveMode && !snap.isCharging -> 1
            snap.isCharging -> 3
            snap.batteryPercent in 1..24 -> 1
            else -> 2
        }
    }

    fun openBatteryOptimizationSettings(context: Context): Boolean {
        val intents = listOf(
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null)
            )
        )
        for (intent in intents) {
            if (context !is Activity) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val launched = runCatchingNonCancel {
                context.startActivity(intent)
                true
            }.getOrDefault(false)
            if (launched) return true
        }
        return false
    }

    private fun readBatteryPercentFromStickyIntent(context: Context): Int {
        val batteryIntent = runCatchingNonCancel {
            context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }.getOrNull() ?: return 100
        val level = batteryIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = batteryIntent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        return if (level >= 0 && scale > 0) {
            ((level * 100f) / scale).toInt().coerceIn(0, 100)
        } else {
            100
        }
    }

    private fun readIsCharging(context: Context): Boolean {
        val batteryIntent = runCatchingNonCancel {
            context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }.getOrNull() ?: return false
        val status = batteryIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        return status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
    }

    private fun resolveOemGuidance(): Pair<String, String> {
        val brand = "${Build.MANUFACTURER} ${Build.BRAND}".lowercase(Locale.US)
        return when {
            brand.contains("xiaomi") || brand.contains("redmi") || brand.contains("poco") -> {
                "Xiaomi / HyperOS" to
                    "Set TeleVault Cloud to \"No restrictions\" in Battery settings and allow Autostart so MIUI/HyperOS does not kill closed-app uploads."
            }
            brand.contains("samsung") -> {
                "Samsung One UI" to
                    "Open Battery > TeleVault Cloud > select \"Unrestricted\" and keep it out of Sleeping or Deep Sleeping apps."
            }
            brand.contains("vivo") || brand.contains("iqoo") -> {
                "Vivo / iQOO" to
                    "Open Battery > Background power consumption and choose \"High background power consumption\" for TeleVault Cloud."
            }
            brand.contains("oppo") || brand.contains("oneplus") || brand.contains("realme") -> {
                "OPPO / OnePlus / Realme" to
                    "In App info > Battery usage, enable \"Allow background activity\" and turn off Pause app activity if unused."
            }
            brand.contains("huawei") || brand.contains("honor") -> {
                "Huawei / Honor" to
                    "In Battery > App launch, switch TeleVault Cloud to \"Manage manually\" with Auto-launch & Run in background enabled."
            }
            else -> {
                "Android Battery Saver" to
                    "Choose \"Unrestricted\" (or \"Don't optimize\") for TeleVault Cloud so scheduled and active backups finish cleanly after closing the app."
            }
        }
    }
}
