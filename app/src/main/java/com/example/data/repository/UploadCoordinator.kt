package com.example.data.repository

import android.content.Context
import android.os.SystemClock
import com.example.data.model.BackupItemStatus
import com.example.data.model.LiveBackupItem
import com.example.data.model.UploadBatchItemState
import com.example.data.model.UploadBatchKind
import com.example.data.model.UploadBatchSummary
import com.example.util.BackupNotificationHelper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * UI-independent coordinator that tracks single-file, multi-file, and folder backup batches,
 * computes accurate aggregate progress without fake percentages, and dispatches throttled
 * consolidated notification updates via [BackupNotificationHelper].
 */
class UploadCoordinator(private val context: Context) {
    private val stateLock = Any()

    private val _uploadBatchSummary = MutableStateFlow(UploadBatchSummary())
    val uploadBatchSummaryFlow: StateFlow<UploadBatchSummary> = _uploadBatchSummary.asStateFlow()

    private val _liveBackupItems = MutableStateFlow<List<LiveBackupItem>>(emptyList())
    val liveBackupItemsFlow: StateFlow<List<LiveBackupItem>> = _liveBackupItems.asStateFlow()

    private var batchId: String = ""
    private var batchKind: UploadBatchKind = UploadBatchKind.SINGLE_FILE
    private var folderLabel: String? = null
    private val batchItems = LinkedHashMap<String, UploadBatchItemState>()
    private val folderItems = LinkedHashMap<String, LiveBackupItem>()
    private var lastNotifyElapsedMs: Long = 0L

    fun startBatch(
        batchId: String,
        kind: UploadBatchKind,
        folderName: String?,
        initialItems: List<UploadBatchItemState>,
        liveFolderItems: List<LiveBackupItem> = emptyList(),
        notify: Boolean = true
    ) {
        val snapshot = synchronized(stateLock) {
            this.batchId = batchId
            this.batchKind = kind
            this.folderLabel = folderName
            batchItems.clear()
            initialItems.forEach { batchItems[it.itemId] = it }
            if (liveFolderItems.isNotEmpty()) {
                folderItems.clear()
                liveFolderItems.forEach { folderItems[it.id] = it }
                _liveBackupItems.value = folderItems.values.toList()
            }
            buildSummaryLocked(active = initialItems.isNotEmpty(), pausedReason = null).also {
                _uploadBatchSummary.value = it
            }
        }
        if (notify && snapshot.totalCount > 0) {
            lastNotifyElapsedMs = SystemClock.elapsedRealtime()
            BackupNotificationHelper.clearPreviousSummary(context)
            BackupNotificationHelper.notifyUploadBatchState(context, snapshot)
        }
    }

    fun appendOrStartManualBatch(
        batchId: String,
        folderName: String?,
        items: List<UploadBatchItemState>,
        notify: Boolean = true
    ) {
        if (items.isEmpty()) return
        val snapshot = synchronized(stateLock) {
            val canAppend = this.batchKind != UploadBatchKind.FOLDER_BACKUP &&
                _uploadBatchSummary.value.active &&
                batchItems.isNotEmpty()
            if (!canAppend) {
                this.batchId = batchId
                this.batchKind = if (items.size == 1) UploadBatchKind.SINGLE_FILE else UploadBatchKind.MULTIPLE_FILES
                this.folderLabel = folderName
                batchItems.clear()
                items.forEach { batchItems[it.itemId] = it }
            } else {
                items.forEach { batchItems[it.itemId] = it }
                this.batchKind = if (batchItems.size <= 1) UploadBatchKind.SINGLE_FILE else UploadBatchKind.MULTIPLE_FILES
            }
            buildSummaryLocked(active = hasRemainingActiveLocked(), pausedReason = null).also {
                _uploadBatchSummary.value = it
            }
        }
        if (notify && snapshot.totalCount > 0) {
            lastNotifyElapsedMs = SystemClock.elapsedRealtime()
            BackupNotificationHelper.clearPreviousSummary(context)
            BackupNotificationHelper.notifyUploadBatchState(context, snapshot)
        }
    }

    fun removeItem(itemId: String, notify: Boolean = true) {
        val (snapshot, isEmpty) = synchronized(stateLock) {
            batchItems.remove(itemId)
            folderItems.remove(itemId)?.let {
                _liveBackupItems.value = folderItems.values.toList()
            }
            if (batchItems.isEmpty()) {
                val emptySummary = UploadBatchSummary()
                _uploadBatchSummary.value = emptySummary
                emptySummary to true
            } else {
                if (batchKind == UploadBatchKind.MULTIPLE_FILES && batchItems.size == 1) {
                    batchKind = UploadBatchKind.SINGLE_FILE
                }
                val stillActive = hasRemainingActiveLocked()
                buildSummaryLocked(active = stillActive, pausedReason = null).also {
                    _uploadBatchSummary.value = it
                } to false
            }
        }
        if (notify) {
            if (isEmpty) {
                BackupNotificationHelper.clearAllBackupNotifications(context)
            } else {
                lastNotifyElapsedMs = SystemClock.elapsedRealtime()
                BackupNotificationHelper.notifyUploadBatchState(context, snapshot)
            }
        }
    }

    fun clearBatch(notify: Boolean = true) {
        synchronized(stateLock) {
            batchItems.clear()
            folderItems.clear()
            _liveBackupItems.value = emptyList()
            _uploadBatchSummary.value = UploadBatchSummary()
        }
        if (notify) {
            BackupNotificationHelper.clearAllBackupNotifications(context)
        }
    }

    fun updateItemProgress(
        itemId: String,
        progress: Float,
        status: BackupItemStatus = BackupItemStatus.UPLOADING,
        notify: Boolean = true
    ) {
        val clamped = progress.coerceIn(0f, 0.99f)
        var shouldSend = false
        val snapshot = synchronized(stateLock) {
            val current = batchItems[itemId] ?: return
            val statusChanged = current.status != status
            batchItems[itemId] = current.copy(
                status = status,
                progress = if (status == BackupItemStatus.PENDING) 0f else clamped,
                errorReason = if (status == BackupItemStatus.FAILED) current.errorReason else null
            )
            folderItems[itemId]?.let { live ->
                folderItems[itemId] = live.copy(
                    status = status,
                    progress = if (status == BackupItemStatus.PENDING) 0f else clamped,
                    updatedAt = System.currentTimeMillis()
                )
                _liveBackupItems.value = folderItems.values.toList()
            }
            val next = buildSummaryLocked(active = true, pausedReason = null)
            _uploadBatchSummary.value = next
            val nowMs = SystemClock.elapsedRealtime()
            if (notify && (statusChanged || nowMs - lastNotifyElapsedMs >= 420L)) {
                lastNotifyElapsedMs = nowMs
                shouldSend = true
            }
            next
        }
        if (shouldSend && snapshot.totalCount > 0) {
            BackupNotificationHelper.notifyUploadBatchState(context, snapshot)
        }
    }

    fun markItemCompleted(itemId: String, isUpdate: Boolean, notify: Boolean = true) {
        val finalStatus = if (isUpdate) BackupItemStatus.UPDATED else BackupItemStatus.COMPLETED
        val snapshot = synchronized(stateLock) {
            val current = batchItems[itemId] ?: return
            batchItems[itemId] = current.copy(
                status = finalStatus,
                progress = 1f,
                isUpdate = isUpdate,
                errorReason = null
            )
            folderItems[itemId]?.let { live ->
                folderItems[itemId] = live.copy(
                    status = finalStatus,
                    progress = 1f,
                    isUpdate = isUpdate,
                    errorReason = null,
                    updatedAt = System.currentTimeMillis()
                )
                _liveBackupItems.value = folderItems.values.toList()
            }
            buildSummaryLocked(active = hasRemainingActiveLocked(), pausedReason = null).also {
                _uploadBatchSummary.value = it
            }
        }
        if (notify && snapshot.totalCount > 0) {
            val nowMs = SystemClock.elapsedRealtime()
            if (!snapshot.active || nowMs - lastNotifyElapsedMs >= 250L) {
                lastNotifyElapsedMs = nowMs
                BackupNotificationHelper.notifyUploadBatchState(context, snapshot)
            }
        }
    }

    fun markItemFailed(itemId: String, reason: String, notify: Boolean = true) {
        val snapshot = synchronized(stateLock) {
            val current = batchItems[itemId] ?: return
            batchItems[itemId] = current.copy(
                status = BackupItemStatus.FAILED,
                progress = 0f,
                errorReason = reason
            )
            folderItems[itemId]?.let { live ->
                folderItems[itemId] = live.copy(
                    status = BackupItemStatus.FAILED,
                    progress = 0f,
                    errorReason = reason,
                    updatedAt = System.currentTimeMillis()
                )
                _liveBackupItems.value = folderItems.values.toList()
            }
            buildSummaryLocked(active = hasRemainingActiveLocked(), pausedReason = null).also {
                _uploadBatchSummary.value = it
            }
        }
        if (notify && snapshot.totalCount > 0) {
            lastNotifyElapsedMs = SystemClock.elapsedRealtime()
            BackupNotificationHelper.notifyUploadBatchState(context, snapshot)
        }
    }

    fun finishBatch(pausedReason: String? = null, notify: Boolean = true) {
        val snapshot = synchronized(stateLock) {
            if (!pausedReason.isNullOrBlank()) {
                for ((id, item) in batchItems) {
                    if (item.status == BackupItemStatus.UPLOADING) {
                        batchItems[id] = item.copy(status = BackupItemStatus.PENDING, progress = 0f)
                        folderItems[id]?.let { live ->
                            folderItems[id] = live.copy(
                                status = BackupItemStatus.PENDING,
                                progress = 0f,
                                updatedAt = System.currentTimeMillis()
                            )
                        }
                    }
                }
                if (folderItems.isNotEmpty()) {
                    _liveBackupItems.value = folderItems.values.toList()
                }
            }
            buildSummaryLocked(active = false, pausedReason = pausedReason).also {
                _uploadBatchSummary.value = it
            }
        }
        if (notify && snapshot.totalCount > 0) {
            lastNotifyElapsedMs = SystemClock.elapsedRealtime()
            BackupNotificationHelper.notifyUploadBatchState(context, snapshot)
        }
    }

    private fun hasRemainingActiveLocked(): Boolean {
        return batchItems.values.any {
            it.status == BackupItemStatus.UPLOADING || it.status == BackupItemStatus.PENDING
        }
    }

    private fun buildSummaryLocked(active: Boolean, pausedReason: String?): UploadBatchSummary {
        val all = batchItems.values.toList()
        if (all.isEmpty()) return UploadBatchSummary(batchId = batchId, kind = batchKind, folderName = folderLabel)

        var completed = 0
        var updated = 0
        var uploading = 0
        var pending = 0
        var failed = 0
        var totalProgressSum = 0f
        var currentUploadingName: String? = null

        for (item in all) {
            when (item.status) {
                BackupItemStatus.COMPLETED -> {
                    completed++
                    totalProgressSum += 1f
                }
                BackupItemStatus.UPDATED -> {
                    updated++
                    totalProgressSum += 1f
                }
                BackupItemStatus.UPLOADING -> {
                    uploading++
                    totalProgressSum += item.progress.coerceIn(0f, 0.99f)
                    if (currentUploadingName == null) currentUploadingName = item.fileName
                }
                BackupItemStatus.PENDING -> {
                    pending++
                }
                BackupItemStatus.FAILED -> {
                    failed++
                }
            }
        }

        val overall = (totalProgressSum / all.size.toFloat()).coerceIn(0f, 1f)
        return UploadBatchSummary(
            batchId = batchId,
            kind = batchKind,
            folderName = folderLabel,
            active = active && (uploading > 0 || pending > 0),
            pausedReason = pausedReason,
            totalCount = all.size,
            completedCount = completed,
            updatedCount = updated,
            uploadingCount = uploading,
            pendingCount = pending,
            failedCount = failed,
            overallProgress = overall,
            currentFileName = currentUploadingName,
            items = all
        )
    }
}
