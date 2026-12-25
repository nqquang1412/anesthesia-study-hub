package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.content.ActivityNotFoundException
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicReference

enum class SafPickerKind(val wireId: String) {
    BACKUP_RESTORE("backup_restore"),
    PDF_IMPORT("pdf_import"),
    QBANK_IMPORT("qbank_import"),
    SYNC_IMPORT("sync_import"),
    BACKUP_EXPORT("backup_export"),
    SYNC_EXPORT("sync_export"),
    FLASHCARD_IMAGE_PICK("flashcard_image_pick"),
    FLASHCARD_IMAGE_CAPTURE("flashcard_image_capture");

    companion object {
        fun fromWireId(raw: String?): SafPickerKind? =
            entries.firstOrNull { it.wireId == raw }
    }
}

/**
 * Dọn tệp tạm camera (`ash_cam_*.jpg`) do chính ứng dụng tạo trong `cacheDir`,
 * bảo vệ các tệp đang được xử lý nền sau khi camera đã trả kết quả và tuyệt đối
 * không chạm tệp khác hay ảnh của người dùng.
 */
object CameraTempFiles {
    const val PREFIX = "ash_cam_"
    const val SUFFIX = ".jpg"

    private val inFlightNames = ConcurrentHashMap.newKeySet<String>()

    fun markInFlight(fileName: String) {
        inFlightNames.add(fileName)
    }

    fun unmarkInFlight(fileName: String) {
        inFlightNames.remove(fileName)
    }

    fun cleanupStale(cacheDir: File, excludeFileName: String? = null) {
        val children = cacheDir.listFiles() ?: return
        for (file in children) {
            if (!file.isFile) continue
            val name = file.name
            if (!name.startsWith(PREFIX) || !name.endsWith(SUFFIX)) continue
            if (name == excludeFileName || inFlightNames.contains(name)) continue
            try {
                file.delete()
            } catch (_: Exception) {
                // Bỏ qua nếu hệ thống chưa nhả tệp tạm; lần dọn kế tiếp sẽ xử lý.
            }
        }
    }
}

internal fun <T> launchFirstAvailableIntent(
    candidates: List<T>,
    launch: (T) -> Unit,
) {
    var lastError: ActivityNotFoundException? = null
    for (candidate in candidates) {
        try {
            launch(candidate)
            return
        } catch (err: ActivityNotFoundException) {
            lastError = err
        }
    }
    throw lastError ?: ActivityNotFoundException("Không tìm thấy trình chọn ảnh phù hợp")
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

    fun hasPending(): Boolean = pending.get() != null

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
        onRecoveredSettled: (SafPickerKind, Int) -> Unit = { _, _ -> },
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
            onRecoveredSettled(kind, resultCode)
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
