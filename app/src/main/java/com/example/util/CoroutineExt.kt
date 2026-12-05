package com.example.util

import kotlinx.coroutines.CancellationException

/**
 * Drop-in replacement for [runCatching] that never swallows coroutine cancellation.
 * The stdlib version catches CancellationException too, which makes cancelled backups keep
 * running, hides WorkManager stop requests and leaves "Backing up..." stuck on screen.
 */
inline fun <T> runCatchingNonCancel(block: () -> T): Result<T> =
    try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        Result.failure(e)
    }
