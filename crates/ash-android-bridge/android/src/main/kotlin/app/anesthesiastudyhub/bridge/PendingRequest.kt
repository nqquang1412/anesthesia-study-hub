package app.anesthesiastudyhub.bridge

import androidx.lifecycle.ViewModel

open class RequestViewModel<Host : Any, Call : Any> : ViewModel() {
    internal val pending = mutableSetOf<PendingRequest<Host, Call>>()

    fun attach(activity: Host) {
        pending.toList().forEach { it.attach(activity) }
    }

    fun detach(activity: Host, changingConfigurations: Boolean) {
        pending.toList().forEach { it.detach(activity, changingConfigurations) }
    }

    // AndroidX có thể xóa ViewModelStore trước khi Activity.onDestroy chạy.
    override fun onCleared() {
        for (request in pending.toList()) {
            try {
                request.close()
            } catch (_: Exception) {
                // finish đã tách yêu cầu này. Lỗi hủy launcher không được giữ các IPC còn lại.
            }
        }
    }
}

// Chạy trên luồng UI. Chỉ lấy danh sách yêu cầu sau khi xác nhận nguồn IPC còn sống.
internal fun <Host : Any, Call : Any> beginRequest(
    origin: Host?,
    call: Call,
    closed: String,
    available: (Host) -> Boolean,
    reject: (Call, String) -> Unit,
    requests: (Host) -> MutableSet<PendingRequest<Host, Call>>,
    closeOnConfigChange: Boolean = false,
): PendingRequest<Host, Call>? {
    if (origin == null || !available(origin)) {
        reject(call, closed)
        return null
    }
    val pending = requests(origin)
    return PendingRequest(origin, call, closed, reject, closeOnConfigChange) {
        pending.remove(it)
    }.also { pending.add(it) }
}

internal class RequestLauncher(val launch: () -> Unit, val unregister: () -> Unit)

internal class PendingRequest<Host : Any, Call : Any>(
    private var owner: Host?,
    private var call: Call?,
    private val closed: String,
    private val rejectCall: (Call, String) -> Unit,
    private val closeOnConfigChange: Boolean = false,
    private val remove: (PendingRequest<Host, Call>) -> Unit,
) {
    private var launcher: RequestLauncher? = null
    private var resume: ((Host) -> Unit)? = null
    val isPending: Boolean get() = call != null

    fun attach(activity: Host) {
        if (!isPending) return
        owner = activity
        resume?.invoke(activity)
    }

    fun detach(activity: Host, changingConfigurations: Boolean) {
        if (owner !== activity) return
        if (!changingConfigurations || closeOnConfigChange) {
            close()
            return
        }
        owner = null
        launcher?.unregister()
        launcher = null
    }

    fun finish(deliver: (Call) -> Unit) {
        val invoke = call ?: return
        call = null
        owner = null
        resume = null
        remove(this)
        try {
            launcher?.unregister()
        } finally {
            launcher = null
            deliver(invoke)
        }
    }

    fun reject(message: String) = finish { rejectCall(it, message) }
    fun close() = reject(closed)

    fun <Result> launch(
        register: (Host, (Result) -> Unit) -> RequestLauncher,
        onLaunchFailed: ((Host) -> Unit)? = null,
        launchFailureMessage: ((Exception) -> String?)? = null,
        result: (Host, Call, Result) -> Unit,
    ) {
        if (!isPending) return
        var launched = false
        val bind = { activity: Host ->
            try {
                val next = register(activity) { value ->
                    if (owner === activity) finish { result(activity, it, value) }
                }
                // register có thể trả ngay kết quả được giữ qua đổi cấu hình.
                if (!isPending) next.unregister() else {
                    launcher = next
                    if (!launched) {
                        launched = true
                        next.launch()
                    }
                }
            } catch (err: Exception) {
                onLaunchFailed?.invoke(activity)
                reject(
                    launchFailureMessage?.invoke(err)
                        ?: "Không thể mở cửa sổ hệ thống. Vui lòng thử lại.",
                )
            }
        }
        resume = bind
        owner?.let(bind)
    }
}
