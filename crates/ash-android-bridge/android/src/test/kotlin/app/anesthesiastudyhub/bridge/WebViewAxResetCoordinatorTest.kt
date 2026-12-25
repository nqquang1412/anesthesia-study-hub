package app.anesthesiastudyhub.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewAxResetCoordinatorTest {
    private class FakeLooper {
        private val queue = ArrayDeque<Pair<Long, Runnable>>()
        var nowMs = 0L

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

        fun advanceBy(ms: Long) {
            nowMs += ms
            drainReady()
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
        // Ghi nhận hủy WebView đầu tiên, nhưng chưa chạy xong rào chắn 2 nhịp UI Looper (destroyNatives).
        coordinator.onWebViewDestroyed()

        val second = coordinator.attachWebView(
            isAccessibilityEnabled = { axEnabled },
            hasNodeProvider = { providerReady },
            evaluateRefresh = { gen, cb -> evaluated.add(gen); cb(domState) },
        )

        // Khi dịch vụ trợ năng đang tắt, hoàn tất rào chắn hủy cũng không gọi provider hay JS.
        looper.drainReady()
        looper.advanceBy(5_000)
        assertTrue(evaluated.isEmpty())

        // Dịch vụ trợ năng bật muộn sau 5 giây: chờ provider != null, chờ hết wait-ready và wait-composing.
        axEnabled = true
        second.onAccessibilityStateChanged(true)
        looper.drainReady()
        assertTrue(evaluated.isEmpty())

        providerReady = true
        looper.advanceBy(20)
        assertEquals(listOf(1), evaluated)

        domState = "\"wait-composing\""
        looper.advanceBy(40)
        assertEquals(listOf(1, 1), evaluated)

        domState = "\"scheduled\""
        looper.advanceBy(60)
        assertEquals(listOf(1, 1, 1), evaluated)

        // Đã làm mới xong thế hệ 1: không chạy lặp lại khi trạng thái trợ năng báo lại.
        looper.advanceBy(500)
        second.onAccessibilityStateChanged(true)
        looper.advanceBy(200)
        assertEquals(listOf(1, 1, 1), evaluated)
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
        // WebView mới gắn vào TRƯỚC khi Activity cũ kịp gọi onDestroy().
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

        // Activity cũ gọi detach + onWebViewDestroyed muộn: không được xóa session của WebView mới,
        // và chỉ kích hoạt làm mới SAU rào chắn 2 nhịp Looper (destroyNatives xong).
        first.detach()
        coordinator.onWebViewDestroyed()
        assertFalse(evaluatedOnSecond.isNotEmpty())

        looper.drainReady()
        assertEquals(listOf(1), evaluatedOnSecond)

        // Nếu một WebView khác tiếp tục hủy muộn sau khi thế hệ 1 đã xong, thế hệ 2 vẫn được làm mới đúng 1 lần.
        coordinator.onWebViewDestroyed()
        looper.drainReady()
        assertEquals(listOf(1, 2), evaluatedOnSecond)

        // Sau khi WebView thứ hai detach, không còn callback muộn nào được phép chạm vào nó.
        second.detach()
        coordinator.onWebViewDestroyed()
        looper.advanceBy(200)
        assertEquals(listOf(1, 2), evaluatedOnSecond)
    }
}
