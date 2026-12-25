package app.anesthesiastudyhub.bridge

/**
 * Điều phối làm mới có kiểm soát cây trợ năng của WebView mới sau khi một WebView cũ
 * trong cùng tiến trình đã bị hủy (`BrowserAccessibilityAndroid::g_leaf_map` và `mNodeInfoCache`).
 *
 * Mọi lời gọi đều thực thi trên luồng UI chính (Looper.getMainLooper()).
 */
class WebViewAxResetCoordinator(
    private val post: (Runnable) -> Unit,
    private val postDelayed: (Long, Runnable) -> Unit,
    private val cancel: (Runnable) -> Unit,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
    private val evalTimeoutMs: Long = DEFAULT_EVAL_TIMEOUT_MS,
) {
    data class RefreshStats(
        val generation: Int,
        val providerReadyMs: Long,
        val refreshScheduledMs: Long,
        val providerPolls: Int,
        val evalAttempts: Int,
    )

    interface Session {
        fun onAccessibilityStateChanged(enabled: Boolean)
        fun onHostStarted()
        fun onHostStopped()
        fun detach()
    }

    private enum class WaitPhase(val initialDelayMs: Long) {
        NONE(0L),
        PROVIDER(INITIAL_PROVIDER_POLL_MS),
        DOM(INITIAL_DOM_POLL_MS),
        COMPOSING(INITIAL_COMPOSING_POLL_MS),
        EVAL_TIMEOUT(INITIAL_EVAL_RETRY_MS),
    }

    private var pendingDestroyGeneration = 0
    private var completedDestroyGeneration = 0
    private var cleanedGeneration = 0
    private var activeSession: SessionImpl? = null

    fun onWebViewDestroyed() {
        val generation = ++pendingDestroyGeneration
        // AwContents.destroy() xếp destroyNatives() lên hàng đợi luồng UI ngay trong thân destroy().
        // Rào chắn 2 nhịp post đảm bảo các nút C++ cũ đã giải phóng xong trước khi kích hoạt làm mới.
        post(
            Runnable {
                post(
                    Runnable {
                        if (generation > completedDestroyGeneration) {
                            completedDestroyGeneration = generation
                        }
                        activeSession?.onBarrierCompleted()
                    },
                )
            },
        )
    }

    fun attachWebView(
        isAccessibilityEnabled: () -> Boolean,
        hasNodeProvider: () -> Boolean,
        evaluateRefresh: (Int, (String?) -> Unit) -> Unit,
        initiallyStarted: Boolean = true,
        onRefreshed: ((RefreshStats) -> Unit)? = null,
        onSlowWait: ((Int, String, Long) -> Unit)? = null,
    ): Session {
        activeSession?.cancelAllPending()
        val session = SessionImpl(
            isAccessibilityEnabled = isAccessibilityEnabled,
            hasNodeProvider = hasNodeProvider,
            evaluateRefresh = evaluateRefresh,
            initiallyStarted = initiallyStarted,
            onRefreshed = onRefreshed,
            onSlowWait = onSlowWait,
        )
        activeSession = session
        session.kick()
        return session
    }

    private inner class SessionImpl(
        private val isAccessibilityEnabled: () -> Boolean,
        private val hasNodeProvider: () -> Boolean,
        private val evaluateRefresh: (Int, (String?) -> Unit) -> Unit,
        initiallyStarted: Boolean,
        private val onRefreshed: ((RefreshStats) -> Unit)?,
        private val onSlowWait: ((Int, String, Long) -> Unit)?,
    ) : Session {
        private var detached = false
        private var hostStarted = initiallyStarted
        private var nextEvalToken = 0L
        private var inFlightToken: Long? = null
        private var evalTimeoutTask: Runnable? = null
        private var scheduledPoll: Runnable? = null
        private var waitPhase = WaitPhase.NONE
        private var currentBackoffMs = 0L

        private var trackedGeneration = 0
        private var accumulatedActiveMs = 0L
        private var activeSegmentStartMs: Long? = null
        private var providerReadyActiveMs: Long? = null
        private var slowWaitLoggedGeneration = 0
        private var providerPolls = 0
        private var evalAttempts = 0

        override fun onAccessibilityStateChanged(enabled: Boolean) {
            if (detached) return
            if (enabled) {
                resetBackoff()
                kick()
            } else {
                pauseActiveSegment()
                cancelAllPending()
            }
        }

        override fun onHostStarted() {
            if (detached || hostStarted) return
            hostStarted = true
            resetBackoff()
            kick()
        }

        override fun onHostStopped() {
            if (detached || !hostStarted) return
            pauseActiveSegment()
            hostStarted = false
            cancelAllPending()
        }

        override fun detach() {
            detached = true
            pauseActiveSegment()
            cancelAllPending()
            if (activeSession === this) {
                activeSession = null
            }
        }

        fun onBarrierCompleted() {
            if (detached) return
            resetBackoff()
            kick()
        }

        fun cancelAllPending() {
            cancelPendingPoll()
            cancelInFlightEval()
            resetBackoff()
        }

        private fun resetBackoff() {
            waitPhase = WaitPhase.NONE
            currentBackoffMs = 0L
        }

        private fun cancelPendingPoll() {
            val task = scheduledPoll ?: return
            scheduledPoll = null
            cancel(task)
        }

        private fun cancelEvalTimeout() {
            val task = evalTimeoutTask ?: return
            evalTimeoutTask = null
            cancel(task)
        }

        private fun cancelInFlightEval() {
            inFlightToken = null
            nextEvalToken++
            cancelEvalTimeout()
        }

        private fun pauseActiveSegment() {
            val segStart = activeSegmentStartMs ?: return
            accumulatedActiveMs += (nowMs() - segStart).coerceAtLeast(0L)
            activeSegmentStartMs = null
        }

        private fun currentActiveElapsedMs(): Long {
            val live = activeSegmentStartMs?.let { (nowMs() - it).coerceAtLeast(0L) } ?: 0L
            return accumulatedActiveMs + live
        }

        fun kick() {
            if (detached || !hostStarted || inFlightToken != null || scheduledPoll != null) return
            if (!needsCleanPass()) return
            if (!isAccessibilityEnabled()) return
            step()
        }

        private fun needsCleanPass(): Boolean =
            completedDestroyGeneration > cleanedGeneration &&
                completedDestroyGeneration == pendingDestroyGeneration

        private fun ensureCycleTracking(targetGeneration: Int) {
            if (trackedGeneration != targetGeneration) {
                trackedGeneration = targetGeneration
                accumulatedActiveMs = 0L
                activeSegmentStartMs = nowMs()
                providerReadyActiveMs = null
                providerPolls = 0
                evalAttempts = 0
            } else if (activeSegmentStartMs == null) {
                activeSegmentStartMs = nowMs()
            }
        }

        private fun maybeReportSlowWait(targetGeneration: Int, phase: WaitPhase) {
            if (slowWaitLoggedGeneration >= targetGeneration) return
            val elapsed = currentActiveElapsedMs()
            if (elapsed >= SLOW_WAIT_LOG_MS) {
                slowWaitLoggedGeneration = targetGeneration
                onSlowWait?.invoke(targetGeneration, phase.name, elapsed)
            }
        }

        private fun scheduleNext(targetGeneration: Int, phase: WaitPhase) {
            if (detached || !hostStarted || scheduledPoll != null || inFlightToken != null) return
            maybeReportSlowWait(targetGeneration, phase)
            val delayMs = if (waitPhase == phase && currentBackoffMs > 0L) {
                (currentBackoffMs * 2L).coerceAtMost(MAX_BACKOFF_MS)
            } else {
                phase.initialDelayMs
            }
            waitPhase = phase
            currentBackoffMs = delayMs
            val task = Runnable {
                scheduledPoll = null
                step()
            }
            scheduledPoll = task
            postDelayed(delayMs, task)
        }

        private fun step() {
            if (detached || !hostStarted || inFlightToken != null) return
            if (!needsCleanPass()) {
                pauseActiveSegment()
                resetBackoff()
                return
            }
            if (!isAccessibilityEnabled()) {
                pauseActiveSegment()
                cancelAllPending()
                return
            }

            val targetGeneration = completedDestroyGeneration
            ensureCycleTracking(targetGeneration)

            providerPolls++
            if (!hasNodeProvider()) {
                providerReadyActiveMs = null
                scheduleNext(targetGeneration, WaitPhase.PROVIDER)
                return
            }
            if (providerReadyActiveMs == null) {
                providerReadyActiveMs = currentActiveElapsedMs()
            }

            val token = ++nextEvalToken
            inFlightToken = token
            evalAttempts++

            val timeoutTask = Runnable {
                if (detached || !hostStarted || inFlightToken != token) return@Runnable
                evalTimeoutTask = null
                inFlightToken = null
                if (needsCleanPass() && isAccessibilityEnabled()) {
                    scheduleNext(targetGeneration, WaitPhase.EVAL_TIMEOUT)
                } else {
                    pauseActiveSegment()
                    resetBackoff()
                }
            }
            evalTimeoutTask = timeoutTask
            postDelayed(evalTimeoutMs, timeoutTask)

            evaluateRefresh(targetGeneration) { rawResult ->
                if (detached || !hostStarted || inFlightToken != token) return@evaluateRefresh
                cancelEvalTimeout()
                inFlightToken = null
                when (rawResult?.trim()?.removeSurrounding("\"")) {
                    "scheduled", "already-done" -> {
                        val rMs = currentActiveElapsedMs()
                        val pMs = providerReadyActiveMs ?: rMs
                        pauseActiveSegment()
                        resetBackoff()
                        if (targetGeneration > cleanedGeneration) {
                            cleanedGeneration = targetGeneration
                            onRefreshed?.invoke(
                                RefreshStats(
                                    generation = targetGeneration,
                                    providerReadyMs = pMs,
                                    refreshScheduledMs = rMs,
                                    providerPolls = providerPolls,
                                    evalAttempts = evalAttempts,
                                ),
                            )
                        }
                        if (needsCleanPass() && hostStarted && isAccessibilityEnabled()) {
                            kick()
                        }
                    }
                    "wait-composing" -> {
                        if (needsCleanPass() && hostStarted && isAccessibilityEnabled()) {
                            scheduleNext(targetGeneration, WaitPhase.COMPOSING)
                        }
                    }
                    else -> {
                        if (needsCleanPass() && hostStarted && isAccessibilityEnabled()) {
                            scheduleNext(targetGeneration, WaitPhase.DOM)
                        }
                    }
                }
            }
        }
    }

    private companion object {
        const val INITIAL_PROVIDER_POLL_MS = 16L
        const val INITIAL_DOM_POLL_MS = 32L
        const val INITIAL_COMPOSING_POLL_MS = 48L
        const val INITIAL_EVAL_RETRY_MS = 64L
        const val MAX_BACKOFF_MS = 500L
        const val DEFAULT_EVAL_TIMEOUT_MS = 1_500L
        const val SLOW_WAIT_LOG_MS = 10_000L
    }
}
