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
        onRefreshed: ((RefreshStats) -> Unit)? = null,
    ): Session {
        activeSession?.cancelAllPending()
        val session = SessionImpl(isAccessibilityEnabled, hasNodeProvider, evaluateRefresh, onRefreshed)
        activeSession = session
        session.kick()
        return session
    }

    private inner class SessionImpl(
        private val isAccessibilityEnabled: () -> Boolean,
        private val hasNodeProvider: () -> Boolean,
        private val evaluateRefresh: (Int, (String?) -> Unit) -> Unit,
        private val onRefreshed: ((RefreshStats) -> Unit)?,
    ) : Session {
        private var detached = false
        private var nextEvalToken = 0L
        private var inFlightToken: Long? = null
        private var evalTimeoutTask: Runnable? = null
        private var scheduledPoll: Runnable? = null
        private var waitPhase = WaitPhase.NONE
        private var currentBackoffMs = 0L

        private var trackedGeneration = 0
        private var cycleStartedAtMs = 0L
        private var providerReadyAtMs: Long? = null
        private var providerPolls = 0
        private var evalAttempts = 0

        override fun onAccessibilityStateChanged(enabled: Boolean) {
            if (detached) return
            if (enabled) {
                resetBackoff()
                kick()
            } else {
                cancelAllPending()
            }
        }

        override fun detach() {
            detached = true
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

        fun kick() {
            if (detached || inFlightToken != null || scheduledPoll != null) return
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
                cycleStartedAtMs = nowMs()
                providerReadyAtMs = null
                providerPolls = 0
                evalAttempts = 0
            }
        }

        private fun scheduleNext(phase: WaitPhase) {
            if (detached || scheduledPoll != null || inFlightToken != null) return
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
            if (detached || inFlightToken != null) return
            if (!needsCleanPass()) {
                resetBackoff()
                return
            }
            if (!isAccessibilityEnabled()) {
                cancelAllPending()
                return
            }

            val targetGeneration = completedDestroyGeneration
            ensureCycleTracking(targetGeneration)

            providerPolls++
            if (!hasNodeProvider()) {
                providerReadyAtMs = null
                scheduleNext(WaitPhase.PROVIDER)
                return
            }
            if (providerReadyAtMs == null) {
                providerReadyAtMs = nowMs()
            }

            val token = ++nextEvalToken
            inFlightToken = token
            evalAttempts++

            val timeoutTask = Runnable {
                if (detached || inFlightToken != token) return@Runnable
                evalTimeoutTask = null
                inFlightToken = null
                if (needsCleanPass() && isAccessibilityEnabled()) {
                    scheduleNext(WaitPhase.EVAL_TIMEOUT)
                } else {
                    resetBackoff()
                }
            }
            evalTimeoutTask = timeoutTask
            postDelayed(evalTimeoutMs, timeoutTask)

            evaluateRefresh(targetGeneration) { rawResult ->
                if (detached || inFlightToken != token) return@evaluateRefresh
                cancelEvalTimeout()
                inFlightToken = null
                when (rawResult?.trim()?.removeSurrounding("\"")) {
                    "scheduled", "already-done" -> {
                        resetBackoff()
                        if (targetGeneration > cleanedGeneration) {
                            cleanedGeneration = targetGeneration
                            val finishedAt = nowMs()
                            val pMs = ((providerReadyAtMs ?: finishedAt) - cycleStartedAtMs).coerceAtLeast(0L)
                            val rMs = (finishedAt - cycleStartedAtMs).coerceAtLeast(0L)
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
                        if (needsCleanPass() && isAccessibilityEnabled()) {
                            kick()
                        }
                    }
                    "wait-composing" -> {
                        if (needsCleanPass() && isAccessibilityEnabled()) {
                            scheduleNext(WaitPhase.COMPOSING)
                        }
                    }
                    else -> {
                        if (needsCleanPass() && isAccessibilityEnabled()) {
                            scheduleNext(WaitPhase.DOM)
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
    }
}
