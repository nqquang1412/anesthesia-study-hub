package app.anesthesiastudyhub.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewAxResetCoordinatorTest {
    private class FakeLooper {
        private val queue = ArrayDeque<Pair<Long, Runnable>>()
        var nowMs = 0L

        fun pendingCount(): Int = queue.size

        fun post(task: Runnable) {
            queue.addLast(nowMs to task)
        }

        fun postDelayed(delayMs: Long, task: Runnable) {
            queue.addLast((nowMs + delayMs) to task)
        }

        fun cancel(task: Runnable) {
            queue.removeAll { it.second === task }
        }

        fun drainReady(): Int {
            var ran = 0
            while (true) {
                val idx = queue.indexOfFirst { it.first <= nowMs }
                if (idx < 0) break
                val (_, task) = queue.removeAt(idx)
                task.run()
                ran++
            }
            return ran
        }

        fun advanceBy(totalMs: Long, stepMs: Long = 16L) {
            var remaining = totalMs
            while (remaining > 0L) {
                val delta = minOf(stepMs, remaining)
                nowMs += delta
                remaining -= delta
                drainReady()
            }
        }
    }

    @Test
    fun coldStartFirstWebViewNeverPollsProviderOrEvaluatesRefresh() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        var providerChecks = 0
        val evaluated = mutableListOf<Int>()

        val session = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { providerChecks++; true },
            evaluateRefresh = { gen, _ -> evaluated.add(gen) },
        )
        looper.advanceBy(200)
        session.onAccessibilityStateChanged(true)
        looper.advanceBy(200)

        assertEquals(0, providerChecks)
        assertTrue(evaluated.isEmpty())
    }

    @Test
    fun lateAccessibilityEnableWaitsUntilBarrierProviderAndDomReadyThenRunsOnce() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        var axEnabled = false
        var providerReady = false
        var domState = "\"wait-ready\""
        val evaluated = mutableListOf<Int>()

        val first = coordinator.attachWebView(
            isAccessibilityEnabled = { axEnabled },
            hasNodeProvider = { providerReady },
            evaluateRefresh = { gen, cb -> evaluated.add(gen); cb(domState) },
        )
        first.detach()
        coordinator.onWebViewDestroyed()

        val second = coordinator.attachWebView(
            isAccessibilityEnabled = { axEnabled },
            hasNodeProvider = { providerReady },
            evaluateRefresh = { gen, cb -> evaluated.add(gen); cb(domState) },
        )

        looper.drainReady()
        looper.advanceBy(5_000, stepMs = 100)
        assertTrue(evaluated.isEmpty())

        axEnabled = true
        second.onAccessibilityStateChanged(true)
        looper.drainReady()
        assertTrue(evaluated.isEmpty())

        providerReady = true
        looper.advanceBy(64)
        assertTrue(evaluated.isNotEmpty())

        val countAfterWaitReady = evaluated.size
        domState = "\"wait-composing\""
        looper.advanceBy(128)
        assertTrue(evaluated.size > countAfterWaitReady)

        domState = "\"scheduled\""
        looper.advanceBy(256)
        val finalCount = evaluated.size

        looper.advanceBy(1_000)
        second.onAccessibilityStateChanged(true)
        looper.advanceBy(500)
        assertEquals(finalCount, evaluated.size)
    }

    @Test
    fun lateOldWebViewDestroyAfterNewWebViewMountedTriggersFreshPassAfterBarrier() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        val evaluatedOnSecond = mutableListOf<Int>()

        val first = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { true },
            evaluateRefresh = { _, cb -> cb("\"scheduled\"") },
        )
        val second = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { true },
            evaluateRefresh = { gen, cb ->
                evaluatedOnSecond.add(gen)
                cb("\"scheduled\"")
            },
        )
        looper.drainReady()
        assertTrue(evaluatedOnSecond.isEmpty())

        first.detach()
        coordinator.onWebViewDestroyed()
        assertFalse(evaluatedOnSecond.isNotEmpty())

        looper.drainReady()
        assertEquals(listOf(1), evaluatedOnSecond)

        coordinator.onWebViewDestroyed()
        looper.drainReady()
        assertEquals(listOf(1, 2), evaluatedOnSecond)

        second.detach()
        coordinator.onWebViewDestroyed()
        looper.advanceBy(200)
        assertEquals(listOf(1, 2), evaluatedOnSecond)
    }

    @Test
    fun providerReadyAfter2500msAndAfter60SecondsStillRefreshesWithBackoff() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        val completed = mutableListOf<Int>()

        // Thế hệ 1: provider chỉ khác null sau 2,5 giây (> 1,92 giây của bản cũ).
        coordinator.onWebViewDestroyed()
        looper.drainReady()
        var provider1Ready = false
        val s1 = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { provider1Ready },
            evaluateRefresh = { gen, cb ->
                completed.add(gen)
                cb("\"scheduled\"")
            },
        )
        looper.advanceBy(2_500)
        assertTrue(completed.isEmpty())
        provider1Ready = true
        looper.advanceBy(600)
        assertEquals(listOf(1), completed)
        s1.detach()

        // Thế hệ 2: provider chỉ khác null sau 60 giây trên máy quá tải.
        coordinator.onWebViewDestroyed()
        looper.drainReady()
        var provider2Ready = false
        var provider2Polls = 0
        val s2 = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = {
                provider2Polls++
                provider2Ready
            },
            evaluateRefresh = { gen, cb ->
                completed.add(gen)
                cb("\"scheduled\"")
            },
        )
        looper.advanceBy(60_000, stepMs = 16)
        assertEquals(listOf(1), completed)
        // Backoff tới ~500 ms giữ tổng số lần hỏi trong 60 giây ở mức tiết kiệm (< 200 lần).
        assertTrue("Expected backoff to cap provider polls, got $provider2Polls", provider2Polls in 50..200)

        provider2Ready = true
        looper.advanceBy(600, stepMs = 16)
        assertEquals(listOf(1, 2), completed)
        s2.detach()
    }

    @Test
    fun providerNullOneTickAfterHundredsOfWaitReadyStillRecovers() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        coordinator.onWebViewDestroyed()
        looper.drainReady()

        var evalCalls = 0
        var transientNullProvider = false
        var domReady = false
        var completed = false

        coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = {
                if (transientNullProvider) {
                    transientNullProvider = false
                    false
                } else {
                    true
                }
            },
            evaluateRefresh = { _, cb ->
                evalCalls++
                if (evalCalls == 250) {
                    // Sau 250 lượt wait-ready, provider hụt về null đúng 1 nhịp rồi có lại.
                    transientNullProvider = true
                    domReady = true
                    cb("\"wait-ready\"")
                } else if (domReady) {
                    completed = true
                    cb("\"scheduled\"")
                } else {
                    cb("\"wait-ready\"")
                }
            },
        )

        looper.advanceBy(150_000, stepMs = 16)
        assertTrue("Expected >= 251 eval calls, got $evalCalls", evalCalls >= 251)
        assertTrue("Expected refresh to complete after transient null provider", completed)
    }

    @Test
    fun composingFor60SecondsNeverGivesUpAndRefreshesWhenCompositionEnds() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        coordinator.onWebViewDestroyed()
        looper.drainReady()

        var composing = true
        var scheduledCount = 0
        coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { true },
            evaluateRefresh = { _, cb ->
                if (composing) {
                    cb("\"wait-composing\"")
                } else {
                    scheduledCount++
                    cb("\"scheduled\"")
                }
            },
        )

        looper.advanceBy(60_000, stepMs = 16)
        assertEquals(0, scheduledCount)

        composing = false
        looper.advanceBy(600, stepMs = 16)
        assertEquals(1, scheduledCount)
    }

    @Test
    fun missingEvaluateCallbackTimesOutRetriesAndIgnoresLateStaleCallback() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        coordinator.onWebViewDestroyed()
        looper.drainReady()

        val callbacks = mutableListOf<(String?) -> Unit>()
        coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { true },
            evaluateRefresh = { _, cb -> callbacks.add(cb) },
        )

        looper.drainReady()
        assertEquals("Initial evaluateRefresh call expected", 1, callbacks.size)

        // Lượt 1 không trả callback (ví dụ WebView bận/đứt frame): sau hạn chờ phải tự thử lại lượt 2.
        looper.advanceBy(3_000, stepMs = 16)
        assertTrue("Expected retry after eval timeout, got ${callbacks.size} call(s)", callbacks.size >= 2)

        val staleFirstCallback = callbacks.first()
        val activeLatestCallback = callbacks.last()

        // Callback muộn của lượt 1 về sau khi đã hết hạn: phải bị bỏ qua, không được chốt nhầm thế hệ!
        staleFirstCallback("\"scheduled\"")
        // Lượt hiện hành trả wait-ready -> vẫn phải tiếp tục hỏi lượt kế tiếp vì thế hệ 1 chưa thực sự xong.
        val countBeforeWaitReady = callbacks.size
        activeLatestCallback("\"wait-ready\"")
        looper.advanceBy(600, stepMs = 16)
        assertTrue("Expected coordinator to keep polling after stale callback was ignored", callbacks.size > countBeforeWaitReady)

        // Khi lượt mới thực sự trả scheduled thì mới hoàn tất và dừng hỏi.
        callbacks.last().invoke("\"scheduled\"")
        val countAtFinish = callbacks.size
        looper.advanceBy(2_000, stepMs = 16)
        assertEquals(countAtFinish, callbacks.size)
    }

    @Test
    fun detachMidFlightCancelsPendingTimersAndIgnoresLateCallbacks() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(looper::post, looper::postDelayed, looper::cancel)
        coordinator.onWebViewDestroyed()
        looper.drainReady()

        var lateCallback: ((String?) -> Unit)? = null
        var firstSessionProviderPolls = 0
        val firstSession = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = {
                firstSessionProviderPolls++
                true
            },
            evaluateRefresh = { _, cb -> lateCallback = cb },
        )
        looper.drainReady()
        assertEquals(1, firstSessionProviderPolls)
        assertEquals("Expected in-flight eval timeout timer before detach", 1, looper.pendingCount())

        // Detach khi callback đang treo: phải xóa toàn bộ timer chờ và bỏ qua callback về muộn.
        firstSession.detach()
        assertEquals(0, looper.pendingCount())
        lateCallback?.invoke("\"scheduled\"")
        looper.advanceBy(5_000, stepMs = 50)
        assertEquals(1, firstSessionProviderPolls)

        // Vì phiên 1 đã detach trước khi hoàn tất, thế hệ 1 vẫn chưa làm mới; phiên 2 gắn vào phải được làm mới.
        var secondSessionRefreshed = 0
        val secondSession = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { true },
            evaluateRefresh = { gen, cb ->
                assertEquals(1, gen)
                secondSessionRefreshed++
                cb("\"scheduled\"")
            },
        )
        looper.drainReady()
        assertEquals(1, secondSessionRefreshed)
        secondSession.detach()
    }

    @Test
    fun pausesPollingOnHostStoppedWithZeroTimersResumesOnHostStartedAndLogsOncePast10s() {
        val looper = FakeLooper()
        val coordinator = WebViewAxResetCoordinator(
            post = looper::post,
            postDelayed = looper::postDelayed,
            cancel = looper::cancel,
            nowMs = { looper.nowMs },
        )
        coordinator.onWebViewDestroyed()
        looper.drainReady()

        var evalCalls = 0
        var domReady = false
        val slowLogs = mutableListOf<Triple<Int, String, Long>>()

        val session = coordinator.attachWebView(
            isAccessibilityEnabled = { true },
            hasNodeProvider = { true },
            evaluateRefresh = { _, cb ->
                evalCalls++
                cb(if (domReady) "\"scheduled\"" else "\"wait-ready\"")
            },
            onSlowWait = { gen, phase, elapsedMs ->
                slowLogs.add(Triple(gen, phase, elapsedMs))
            },
        )

        // Chờ 12 giây ở foreground khi trang chưa sẵn sàng -> ghi đúng 1 cảnh báo > 10 giây cho thế hệ 1.
        looper.advanceBy(12_000, stepMs = 32)
        assertEquals("Expected exactly 1 slow-wait log past 10s", 1, slowLogs.size)
        assertEquals(1, slowLogs.single().first)
        assertTrue(slowLogs.single().third >= 10_000L)

        // Đưa app xuống nền (onStop): phải hủy sạch mọi hẹn giờ và ngừng hỏi hoàn toàn trong 60 giây ở nền.
        val callsAtStop = evalCalls
        session.onHostStopped()
        assertEquals("Expected 0 pending timers while stopped in background", 0, looper.pendingCount())
        looper.advanceBy(60_000, stepMs = 50)
        assertEquals("Expected 0 polling while stopped in background", callsAtStop, evalCalls)
        assertEquals(1, slowLogs.size)

        // Đưa app trở lại foreground (onStart): tự chạy tiếp và hoàn tất ngay khi trang sẵn sàng.
        domReady = true
        session.onHostStarted()
        looper.advanceBy(100, stepMs = 16)
        assertEquals(callsAtStop + 1, evalCalls)
        assertEquals(0, looper.pendingCount())
    }
}
