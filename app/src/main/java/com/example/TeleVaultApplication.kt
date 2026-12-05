package com.example

import com.example.util.runCatchingNonCancel
import android.app.Application
import com.example.data.local.PreferencesRepository
import com.example.data.local.VaultDatabase
import com.example.data.remote.BackendAuthClient
import com.example.data.remote.TelegramMtprotoClient
import com.example.data.repository.VaultRepository
import com.example.data.security.SessionCryptoManager
import com.example.worker.BackupWorkScheduler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class TeleVaultApplication : Application() {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val database: VaultDatabase by lazy { VaultDatabase.getInstance(this) }
    val prefs: PreferencesRepository by lazy { PreferencesRepository(this) }
    val backendAuthClient: BackendAuthClient by lazy { BackendAuthClient() }
    val mtprotoClient: TelegramMtprotoClient by lazy {
        TelegramMtprotoClient(this, SessionCryptoManager())
    }
    val repository: VaultRepository by lazy {
        VaultRepository(
            context = this,
            dao = database.vaultDao(),
            prefs = prefs,
            backendAuthClient = backendAuthClient,
            mtprotoClient = mtprotoClient
        )
    }

    override fun onCreate() {
        super.onCreate()
        appScope.launch {
            runCatchingNonCancel {
                repository.ensureRootFolder()
                val cfg = repository.getCurrentBackupConfig()
                BackupWorkScheduler.syncPeriodicSchedule(this@TeleVaultApplication, cfg)
            }
        }
    }
}
