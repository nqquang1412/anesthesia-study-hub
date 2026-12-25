package app.anesthesiastudyhub.bridge

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingRequestTest {
    internal class Requests : RequestViewModel<Host, MutableList<String>>()

    internal class Host {
        var destroyed = false
        var launches = 0
        var unregisters = 0
        lateinit var callback: (String) -> Unit
        val pending = mutableSetOf<PendingRequest<Host, MutableList<String>>>()

        fun destroy() {
            destroyed = true
            pending.toList().forEach { it.detach(this, changingConfigurations = false) }
        }
    }

    private fun dispatch(origin: Host?, replies: MutableList<String>) = beginRequest(
        origin, replies, "closed",
        available = { !it.destroyed },
        reject = { call, message -> call.add(message) },
        requests = { host -> host.pending },
    )

    private fun pick(request: PendingRequest<Host, MutableList<String>>) {
        request.launch<String>({ host, callback ->
            host.callback = callback
            RequestLauncher({ host.launches++ }, { host.unregisters++ })
        }) { _, call, result -> call.add(result) }
    }

    @Test
    fun onDestroyEventClearsStoreBeforeActivityCallbackAndClosesAllRequestsOnce() {
        val host = Host()
        val owner = object : LifecycleOwner {
            override val lifecycle = LifecycleRegistry.createUnsafe(this)
        }
        val store = ViewModelStore()
        val provider = ViewModelProvider(store, ViewModelProvider.NewInstanceFactory())
        val requests = provider[Requests::class.java]
        owner.lifecycle.addObserver(LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_DESTROY) store.clear()
        })
        owner.lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
        requests.attach(host)
        fun start(replies: MutableList<String>) = beginRequest(
            host, replies, "closed",
            available = { owner.lifecycle.currentState != Lifecycle.State.DESTROYED },
            reject = { call, message -> call.add(message) },
            requests = { provider[Requests::class.java].pending },
        )
        val picker = mutableListOf<String>()
        val auth = mutableListOf<String>()
        start(picker)!!.launch<String>({ activity, callback ->
            activity.callback = callback
            RequestLauncher({}, { activity.unregisters++; error("launcher already removed") })
        }) { _, call, value -> call.add(value) }
        val waiting = start(auth)!!
        owner.lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_DESTROY)
        assertTrue(requests.pending.isEmpty())
        assertEquals(listOf("closed"), picker)
        assertEquals(listOf("closed"), auth)
        assertNull(start(mutableListOf()))
        // onDestroy của Activity và kết quả hệ thống đều đến sau clear().
        requests.detach(host, changingConfigurations = false)
        host.callback("late")
        waiting.finish { it.add("late") }
        assertEquals(1, host.unregisters)
        assertEquals(listOf("closed"), picker)
        assertEquals(listOf("closed"), auth)
    }

    @Test
    fun destroyedBeforeDispatchDoesNotOpenPickerOrAuthOnB() {
        val a = Host()
        a.destroy()
        val b = Host()
        val other = mutableListOf<String>()
        pick(dispatch(b, other)!!)
        for (origin in listOf(a, null)) {
            val replies = mutableListOf<String>()
            assertNull(dispatch(origin, replies))
            assertEquals(listOf("closed"), replies)
        }
        assertTrue(a.pending.isEmpty())
        assertEquals(0, a.launches)
        assertEquals(1, b.pending.size)
        assertEquals(1, b.launches)
        b.callback("ok")
        assertEquals(listOf("ok"), other)
    }

    @Test
    fun destroyWhilePickingRejectsOnceAndIgnoresLateResults() {
        val a = Host()
        val b = Host()
        val replies = mutableListOf<String>()
        val request = dispatch(a, replies)!!
        pick(request)
        val other = mutableListOf<String>()
        pick(dispatch(b, other)!!)
        a.destroy()
        a.callback("late")
        request.reject("late")
        assertEquals(listOf("closed"), replies)
        assertEquals(1, a.launches)
        assertEquals(1, a.unregisters)
        assertTrue(a.pending.isEmpty())
        assertTrue(other.isEmpty())
        b.callback("ok")
        assertEquals(listOf("ok"), other)
        assertTrue(b.pending.isEmpty())
    }

    @Test
    fun destroyDuringAuthorizationIgnoresLateTaskAndResolution() {
        val a = Host()
        val replies = mutableListOf<String>()
        val auth = dispatch(a, replies)!!
        a.destroy()
        auth.finish { it.add("late") }
        pick(auth)
        assertEquals(listOf("closed"), replies)
        assertEquals(0, a.launches)
        assertTrue(a.pending.isEmpty())
    }

    @Test
    fun launchFailureUnregistersAndRejectsOnlyOnce() {
        val a = Host()
        val replies = mutableListOf<String>()
        val request = dispatch(a, replies)!!
        request.launch<String>({ host, callback ->
            host.callback = callback
            RequestLauncher({ error("launch failed") }, { host.unregisters++ })
        }) { _, call, result -> call.add(result) }
        a.destroy()
        a.callback("late")
        assertEquals(1, replies.size)
        assertTrue(replies.single().contains("Không thể mở"))
        assertEquals(1, a.unregisters)
        assertTrue(a.pending.isEmpty())
    }

    @Test
    fun configurationChangeRebindsWithoutRelaunching() {
        val a = Host()
        val replacement = Host()
        val replies = mutableListOf<String>()
        val request = dispatch(a, replies)!!
        pick(request)
        request.detach(a, changingConfigurations = true)
        request.attach(replacement)
        a.callback("late")
        assertTrue(replies.isEmpty())
        assertEquals(0, replacement.launches)
        replacement.callback("ok")
        assertEquals(listOf("ok"), replies)
        assertEquals(1, a.unregisters)
        assertEquals(1, replacement.unregisters)
    }

    @Test
    fun safPickerClosesOnConfigChangeOnlyWhileWaitingAndNotAfterResultArrived() {
        // Đang chờ cửa sổ chọn tệp: đổi cấu hình đóng yêu cầu cũ đúng một lần.
        val waitingHost = Host()
        val waitingReplies = mutableListOf<String>()
        val waitingReq = beginRequest(
            waitingHost, waitingReplies, "closed",
            available = { !it.destroyed },
            reject = { call, message -> call.add(message) },
            requests = { it.pending },
            closeOnConfigChange = true,
        )!!
        pick(waitingReq)
        waitingReq.detach(waitingHost, changingConfigurations = true)
        assertEquals(listOf("closed"), waitingReplies)
        assertEquals(1, waitingHost.unregisters)
        assertTrue(waitingHost.pending.isEmpty())
        waitingHost.callback("late")
        assertEquals(listOf("closed"), waitingReplies)

        // Kết quả vừa tới trước khi Activity đổi cấu hình/hủy: thao tác đang chạy không bị cắt ngang.
        val runningHost = Host()
        val runningReplies = mutableListOf<String>()
        var deferredDeliver: (() -> Unit)? = null
        val runningReq = beginRequest(
            runningHost, runningReplies, "closed",
            available = { !it.destroyed },
            reject = { call, message -> call.add(message) },
            requests = { it.pending },
            closeOnConfigChange = true,
        )!!
        runningReq.launch<String>({ host, callback ->
            host.callback = callback
            RequestLauncher({ host.launches++ }, { host.unregisters++ })
        }) { _, call, result ->
            // Giả lập công việc nền trên copyExecutor vẫn chạy tiếp sau khi callback đã trả.
            deferredDeliver = { call.add("completed:$result") }
        }
        runningHost.callback("uri_ok")
        assertTrue(runningHost.pending.isEmpty())
        // Đổi cấu hình hoặc hủy Activity ngay lúc kết quả vừa tới không reject call.
        runningReq.detach(runningHost, changingConfigurations = true)
        runningReq.detach(runningHost, changingConfigurations = false)
        assertTrue(runningReplies.isEmpty())
        deferredDeliver!!.invoke()
        assertEquals(listOf("completed:uri_ok"), runningReplies)
        assertEquals(1, runningHost.unregisters)
    }

    @Test
    fun launchFailureUsesCameraUnavailableMessageOnActivityNotFoundAndCleansUpOnce() {
        val a = Host()
        val replies = mutableListOf<String>()
        var onFailedCount = 0
        val request = dispatch(a, replies)!!
        request.launch<String>(
            register = { host, callback ->
                host.callback = callback
                RequestLauncher(
                    launch = { throw android.content.ActivityNotFoundException("no camera") },
                    unregister = { host.unregisters++ },
                )
            },
            onLaunchFailed = { onFailedCount++ },
            launchFailureMessage = ::cameraLaunchFailureMessage,
        ) { _, call, result -> call.add(result) }
        a.destroy()
        a.callback("late")
        assertEquals(listOf(CAMERA_APP_UNAVAILABLE), replies)
        assertEquals("Thiết bị không có ứng dụng camera khả dụng.", replies.single())
        assertEquals(1, onFailedCount)
        assertEquals(1, a.unregisters)
        assertTrue(a.pending.isEmpty())
    }

    @Test
    fun launchFailureKeepsGenericMessageForOtherErrorsAndSafDefaults() {
        // Lỗi khác (không phải ActivityNotFoundException) trên đường camera vẫn giữ câu chung.
        val camHost = Host()
        val camReplies = mutableListOf<String>()
        dispatch(camHost, camReplies)!!.launch<String>(
            register = { host, callback ->
                host.callback = callback
                RequestLauncher(
                    launch = { throw SecurityException("camera denied") },
                    unregister = { host.unregisters++ },
                )
            },
            launchFailureMessage = ::cameraLaunchFailureMessage,
        ) { _, call, result -> call.add(result) }
        assertEquals(listOf("Không thể mở cửa sổ hệ thống. Vui lòng thử lại."), camReplies)

        // Các đường SAF mặc định (không truyền launchFailureMessage) vẫn giữ câu chung ngay cả khi ActivityNotFoundException.
        val safHost = Host()
        val safReplies = mutableListOf<String>()
        dispatch(safHost, safReplies)!!.launch<String>(
            register = { host, callback ->
                host.callback = callback
                RequestLauncher(
                    launch = { throw android.content.ActivityNotFoundException("no picker") },
                    unregister = { host.unregisters++ },
                )
            },
        ) { _, call, result -> call.add(result) }
        assertEquals(listOf("Không thể mở cửa sổ hệ thống. Vui lòng thử lại."), safReplies)
    }
}
