package app.anesthesiastudyhub.bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingRequestTest {
    private class Host {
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
}
