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

/**
 * Dọn tệp ảnh tạm (`media_stage_<uuid>.*` và dạng cũ `<uuid>.*`) do chính ứng dụng
 * tạo trong `ash_data/tmp`, bảo vệ các tệp đang xử lý nền (`inFlightNames`) và tuyệt
 * đối không chạm tệp khôi phục/sao lưu hay tạo mới thư mục `tmp` khi chưa tồn tại.
 */
object StagedMediaTempFiles {
    const val PREFIX = "media_stage_"
    const val DEFAULT_STALE_MAX_AGE_MS = 15L * 60L * 1000L

    private val RESERVED_PREFIXES = arrayOf(
        "pending_restore",
        "backup_saf_",
        "pre_restore_",
        "restore_stage_",
        "backup_stage_",
        "rescue_",
        "recovery_verify_",
        "preflight_db_",
        "drive_book_",
        "ash_backup_",
        "ash_sync_",
    )

    private val OWNED_MEDIA_STAGE_REGEX = Regex(
        "^(?:media_stage_)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\.(?:png|jpg|webp|part|jpg\\.part)$",
    )

    private val inFlightNames = ConcurrentHashMap.newKeySet<String>()

    fun markInFlight(fileName: String) {
        inFlightNames.add(fileName)
    }

    fun unmarkInFlight(fileName: String) {
        inFlightNames.remove(fileName)
    }

    fun isOwnedMediaStageFileName(name: String): Boolean {
        if (RESERVED_PREFIXES.any { name.startsWith(it) }) return false
        return OWNED_MEDIA_STAGE_REGEX.matches(name)
    }

    fun cleanupStale(
        tmpDir: File,
        nowMs: Long = System.currentTimeMillis(),
        maxAgeMs: Long = DEFAULT_STALE_MAX_AGE_MS,
    ) {
        if (!tmpDir.exists() || !tmpDir.isDirectory) return
        val canonicalTmpDir = try {
            tmpDir.canonicalFile
        } catch (_: Exception) {
            return
        }
        val children = tmpDir.listFiles() ?: return
        for (file in children) {
            if (!file.isFile) continue
            val name = file.name
            if (!isOwnedMediaStageFileName(name)) continue
            if (inFlightNames.contains(name)) continue
            val isRegularChild = try {
                val canonicalFile = file.canonicalFile
                canonicalFile.parentFile == canonicalTmpDir && canonicalFile.name == name
            } catch (_: Exception) {
                false
            }
            if (!isRegularChild) continue
            if (maxAgeMs > 0L) {
                val lm = file.lastModified()
                if (lm <= 0L || nowMs - lm < maxAgeMs) continue
            }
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
 * Phiên đồng bộ vòng đời giữa luồng chính (Activity lifecycle) và luồng nền (`ioExecutor`)
 * khi stage ảnh chọn/chụp vào `ash_data/tmp`. Bảo đảm xóa tệp tạm mồ côi, chặn bàn giao
 * kết quả về Rust khi Activity đã đóng/tạo lại, và ghi `PendingSafNoticeStore` tối đa 1 lần.
 */
class StagedMediaSession(
    val kind: SafPickerKind,
    private val isHostAlive: () -> Boolean,
    private val onRecordNotice: (SafPickerKind) -> Unit = PendingSafNoticeStore::record,
) {
    private val lock = Any()
    private var closed = false
    private var recreated = false
    private var completed = false
    private var noticeRecorded = false

    val isClosed: Boolean
        get() = synchronized(lock) { closed }

    fun onHostDestroyed(changingConfigurations: Boolean) {
        synchronized(lock) {
            if (completed) return
            closed = true
            if (changingConfigurations) {
                recreated = true
                if (!noticeRecorded) {
                    noticeRecorded = true
                    onRecordNotice(kind)
                }
            }
        }
    }

    fun completeOrCleanup(
        destFile: File,
        hostChangingConfigurations: () -> Boolean = { false },
        deliver: () -> Unit,
        rejectClosed: () -> Unit,
    ): Boolean {
        val alive = synchronized(lock) {
            val changing = hostChangingConfigurations()
            val hostAlive = !closed && !changing && isHostAlive()
            if (!hostAlive) {
                closed = true
                if ((recreated || changing) && !noticeRecorded) {
                    noticeRecorded = true
                    onRecordNotice(kind)
                }
                false
            } else {
                completed = true
                true
            }
        }
        if (!alive) {
            try {
                destFile.delete()
            } catch (_: Exception) {
                // Lần dọn ash_data/tmp kế tiếp sẽ thu hồi nếu hệ thống chưa nhả tệp.
            }
            rejectClosed()
            return false
        }
        deliver()
        return true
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
