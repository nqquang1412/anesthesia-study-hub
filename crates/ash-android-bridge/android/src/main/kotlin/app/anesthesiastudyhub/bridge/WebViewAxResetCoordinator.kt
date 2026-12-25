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
) {
    interface Session {
        fun onAccessibilityStateChanged(enabled: Boolean)
        fun detach()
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
                        activeSession?.kick()
                    },
                )
            },
        )
    }

    fun attachWebView(
        isAccessibilityEnabled: () -> Boolean,
        hasNodeProvider: () -> Boolean,
        evaluateRefresh: (Int, (String?) -> Unit) -> Unit,
    ): Session {
        activeSession?.cancelPendingPoll()
        val session = SessionImpl(isAccessibilityEnabled, hasNodeProvider, evaluateRefresh)
        activeSession = session
        session.kick()
        return session
    }

    private inner class SessionImpl(
        private val isAccessibilityEnabled: () -> Boolean,
        private val hasNodeProvider: () -> Boolean,
        private val evaluateRefresh: (Int, (String?) -> Unit) -> Unit,
    ) : Session {
        private var detached = false
        private var inFlightEval = false
        private var scheduledPoll: Runnable? = null

        override fun onAccessibilityStateChanged(enabled: Boolean) {
            if (detached) return
            if (enabled) {
                kick()
            } else {
                cancelPendingPoll()
            }
        }

        override fun detach() {
            detached = true
            cancelPendingPoll()
            if (activeSession === this) {
                activeSession = null
            }
        }

        fun cancelPendingPoll() {
            val task = scheduledPoll ?: return
            scheduledPoll = null
            cancel(task)
        }

        fun kick() {
            if (detached || inFlightEval || scheduledPoll != null) return
            if (!needsCleanPass()) return
            if (!isAccessibilityEnabled()) return
            step(attempt = 0)
        }

        private fun needsCleanPass(): Boolean =
            completedDestroyGeneration > cleanedGeneration &&
                completedDestroyGeneration == pendingDestroyGeneration

        private fun scheduleNext(delayMs: Long, nextAttempt: Int) {
            if (detached || scheduledPoll != null) return
            val task = Runnable {
                scheduledPoll = null
                step(nextAttempt)
            }
            scheduledPoll = task
            postDelayed(delayMs, task)
        }

        private fun step(attempt: Int) {
            if (detached || inFlightEval) return
            if (!needsCleanPass()) return
            if (!isAccessibilityEnabled()) return

            if (!hasNodeProvider()) {
                if (attempt < MAX_PROVIDER_POLLS) {
                    scheduleNext(PROVIDER_POLL_MS, attempt + 1)
                }
                return
            }

            val targetGeneration = completedDestroyGeneration
            inFlightEval = true
            evaluateRefresh(targetGeneration) { rawResult ->
                inFlightEval = false
                if (detached) return@evaluateRefresh
                when (rawResult?.trim()?.removeSurrounding("\"")) {
                    "scheduled", "already-done" -> {
                        if (targetGeneration > cleanedGeneration) {
                            cleanedGeneration = targetGeneration
                        }
                        if (needsCleanPass() && isAccessibilityEnabled()) {
                            kick()
                        }
                    }
                    "wait-composing" -> {
                        if (attempt < MAX_DOM_WAIT_POLLS && isAccessibilityEnabled()) {
                            scheduleNext(COMPOSING_POLL_MS, attempt + 1)
                        }
                    }
                    else -> {
                        if (attempt < MAX_DOM_WAIT_POLLS && isAccessibilityEnabled()) {
                            scheduleNext(DOM_READY_POLL_MS, attempt + 1)
                        }
                    }
                }
            }
        }
    }

    private companion object {
        const val PROVIDER_POLL_MS = 16L
        const val DOM_READY_POLL_MS = 32L
        const val COMPOSING_POLL_MS = 48L
        const val MAX_PROVIDER_POLLS = 120
        const val MAX_DOM_WAIT_POLLS = 600
    }
}
