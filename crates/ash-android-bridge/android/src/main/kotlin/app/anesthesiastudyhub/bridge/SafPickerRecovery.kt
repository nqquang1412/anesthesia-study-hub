package app.anesthesiastudyhub.bridge

import android.app.Activity
import java.util.concurrent.atomic.AtomicReference

enum class SafPickerKind(val wireId: String) {
    BACKUP_RESTORE("backup_restore"),
    PDF_IMPORT("pdf_import"),
    QBANK_IMPORT("qbank_import"),
    SYNC_IMPORT("sync_import"),
    BACKUP_EXPORT("backup_export"),
    SYNC_EXPORT("sync_export");

    companion object {
        fun fromWireId(raw: String?): SafPickerKind? =
            entries.firstOrNull { it.wireId == raw }
    }
}

interface SafPickerHost {
    fun onSafPickerStarted(requestKey: String, kind: SafPickerKind)
    fun onSafPickerSettled(requestKey: String)
}

object PendingSafNoticeStore {
    private val pending = AtomicReference<SafPickerKind?>(null)

    fun record(kind: SafPickerKind) {
        pending.set(kind)
    }

    fun take(): SafPickerKind? = pending.getAndSet(null)

    fun clear() {
        pending.set(null)
    }
}

/**
 * Theo dõi duy nhất phiên đang chờ cửa sổ SAF trên Activity hiện hành để nhận diện
 * trường hợp hệ thống hủy & tạo lại Activity trong lúc cửa sổ chọn/lưu tệp đang mở.
 *
 * Chỉ lưu {requestKey, kind.wireId} vào savedInstanceState; không bao giờ lưu hay đọc
 * đường dẫn, tên tệp hoặc URI.
 */
class SafPickerTracker {
    private data class ActivePicker(
        val requestKey: String,
        val kind: SafPickerKind,
    )

    private data class RestoredPicker(
        val requestKey: String,
        val kind: SafPickerKind,
        val cancel: () -> Unit,
        val unregister: () -> Unit,
    )

    private var activeWait: ActivePicker? = null
    private var restoredWait: RestoredPicker? = null

    fun onStarted(
        requestKey: String,
        kind: SafPickerKind,
        clearPendingNotice: () -> Unit = {},
    ) {
        clearRestored()
        clearPendingNotice()
        activeWait = ActivePicker(requestKey, kind)
    }

    fun onSettled(requestKey: String) {
        if (activeWait?.requestKey == requestKey) {
            activeWait = null
        }
    }

    fun restore(
        requestKey: String?,
        kindWireId: String?,
        register: (key: String, onResultCode: (Int) -> Unit) -> (() -> Unit),
        onRecoveredOk: (SafPickerKind) -> Unit,
        okResultCode: Int = Activity.RESULT_OK,
    ) {
        clearRestored()
        val key = requestKey?.takeIf { it.isNotBlank() } ?: return
        val kind = SafPickerKind.fromWireId(kindWireId) ?: return

        var delivered = false
        var cancelled = false
        var unregisterFn: (() -> Unit)? = null
        val registeredUnregister = register(key) { resultCode ->
            if (delivered || cancelled) return@register
            delivered = true
            val current = restoredWait
            restoredWait = null
            try {
                (current?.unregister ?: unregisterFn)?.invoke()
            } catch (_: Exception) {
                // Launcher có thể đã được gỡ trước đó.
            }
            if (resultCode == okResultCode) {
                onRecoveredOk(kind)
            }
        }
        unregisterFn = registeredUnregister
        if (delivered) {
            try {
                registeredUnregister()
            } catch (_: Exception) {
                // Đã gỡ trong callback hoặc không còn đăng ký.
            }
        } else {
            restoredWait = RestoredPicker(key, kind, { cancelled = true }, registeredUnregister)
        }
    }

    fun stateToSave(): Pair<String, String>? {
        val active = activeWait
        if (active != null) return active.requestKey to active.kind.wireId
        val restored = restoredWait
        if (restored != null) return restored.requestKey to restored.kind.wireId
        return null
    }

    fun onDestroy() {
        activeWait = null
        clearRestored()
    }

    private fun clearRestored() {
        val current = restoredWait ?: return
        restoredWait = null
        current.cancel()
        try {
            current.unregister()
        } catch (_: Exception) {
            // Bỏ qua lỗi khi gỡ launcher cũ.
        }
    }
}
