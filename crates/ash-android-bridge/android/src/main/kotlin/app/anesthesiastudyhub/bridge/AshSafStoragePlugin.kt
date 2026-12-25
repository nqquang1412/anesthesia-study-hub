package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.app.UiModeManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResult
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors

// Một ViewModel cho mỗi Activity, kể cả khi PluginManager đã thay plugin theo tên.
// Mọi chuyển trạng thái và callback ActivityResult/Task đều chạy trên luồng chính.
class ActivityRequests : RequestViewModel<ComponentActivity, Invoke>()

internal typealias AndroidRequest = PendingRequest<ComponentActivity, Invoke>
private const val PICKER_CLOSED = "Cửa sổ chọn tệp đã đóng. Vui lòng thử lại."

// Tauri 2.13 điều phối lệnh có WebView trên luồng UI. Không dùng Activity
// của plugin hiện hành khi nguồn đã mất hoặc IPC thiếu ngữ cảnh.
internal fun Invoke.withRequest(
    closed: String,
    closeOnConfigChange: Boolean = false,
    start: (ComponentActivity, AndroidRequest) -> Unit,
) {
    val origin = activity as? ComponentActivity
    val request = beginRequest(
        origin, this, closed,
        available = {
            !it.isFinishing && !it.isDestroyed && it.lifecycle.currentState != Lifecycle.State.DESTROYED
        },
        reject = { call, message ->
            if (message == closed) call.reject(message, "ORIGIN_UNAVAILABLE")
            else call.reject(message)
        },
        requests = { ViewModelProvider(it)[ActivityRequests::class.java].pending },
        closeOnConfigChange = closeOnConfigChange,
    ) ?: return
    try {
        start(requireNotNull(origin), request)
    } catch (_: Exception) {
        request.reject(closed)
    }
}

internal fun <I> AndroidRequest.launch(
    contract: ActivityResultContract<I, ActivityResult>,
    input: I,
    key: String = "ash_request_${UUID.randomUUID()}",
    onBeforeLaunch: ((ComponentActivity) -> Unit)? = null,
    onLaunchFailed: ((ComponentActivity) -> Unit)? = null,
    launchFailureMessage: ((Exception) -> String?)? = null,
    result: (ComponentActivity, Invoke, ActivityResult) -> Unit,
) {
    launch(
        register = { host, callback ->
            val launcher = host.activityResultRegistry.register(key, contract) { callback(it) }
            RequestLauncher(
                launch = {
                    onBeforeLaunch?.invoke(host)
                    launcher.launch(input)
                },
                unregister = { launcher.unregister() },
            )
        },
        onLaunchFailed = onLaunchFailed,
        launchFailureMessage = launchFailureMessage,
        result = result,
    )
}

@InvokeArg
internal class PickZipArgs {
    var purpose: String? = null
}

@InvokeArg
internal class ExportZipArgs {
    var sourcePath: String? = null
    var suggestedFilename: String? = null
    var purpose: String? = null
}

@InvokeArg
internal class OpenExternalUrlArgs {
    var url: String? = null
}

@InvokeArg
internal class SystemBarThemeArgs {
    var theme: String? = null
    var surfaceTone: String? = null
}

interface SystemBarHost {
    fun updateSystemBars(theme: String, surfaceTone: String?)
}

internal fun systemBarTone(theme: String?, surfaceTone: String?): String? {
    if (theme != "light" && theme != "dark") return null
    return when (surfaceTone) {
        null -> theme
        "light", "dark" -> surfaceTone
        else -> null
    }
}

const val SYSTEM_BAR_BG_LIGHT: Int = 0xFFFBFCFD.toInt()
const val SYSTEM_BAR_BG_DARK: Int = 0xFF10151C.toInt()

fun normalizeDisplayTheme(raw: String?): String =
    if (raw == "light") "light" else "dark"

fun applicationNightModeForTheme(theme: String?): Int =
    if (theme == "light") UiModeManager.MODE_NIGHT_NO else UiModeManager.MODE_NIGHT_YES

fun systemBarBackgroundColor(surfaceTone: String?): Int =
    if (surfaceTone == "light") SYSTEM_BAR_BG_LIGHT else SYSTEM_BAR_BG_DARK

private object ApplicationNightModeSync {
    @Volatile
    var lastAppliedMode: Int? = null
}

fun Activity.syncApplicationNightMode(theme: String?) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val desired = applicationNightModeForTheme(theme)
    if (ApplicationNightModeSync.lastAppliedMode == desired) return
    val uiModeManager = getSystemService(UiModeManager::class.java) ?: return
    uiModeManager.setApplicationNightMode(desired)
    ApplicationNightModeSync.lastAppliedMode = desired
}

fun Activity.applySystemBarTone(surfaceTone: String?) {
    window.decorView.setBackgroundColor(systemBarBackgroundColor(surfaceTone))
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.isAppearanceLightStatusBars = surfaceTone == "light"
    controller.isAppearanceLightNavigationBars = surfaceTone == "light"
}

@TauriPlugin
class AshSafStoragePlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun setSystemBarTheme(invoke: Invoke) {
        val args = invoke.parseArgs(SystemBarThemeArgs::class.java)
        val tone = systemBarTone(args.theme, args.surfaceTone)
        if (tone == null) {
            invoke.reject("Invalid theme")
            return
        }
        activity.runOnUiThread {
            activity.getSharedPreferences("ash-display", Activity.MODE_PRIVATE)
                .edit().putString("theme", args.theme).apply()
            activity.syncApplicationNightMode(args.theme)
            if (activity is SystemBarHost) {
                activity.updateSystemBars(requireNotNull(args.theme), args.surfaceTone)
            } else {
                activity.applySystemBarTone(tone)
            }
            invoke.resolve(JSObject())
        }
    }

    private fun launchPicker(
        invoke: Invoke,
        intent: Intent,
        kind: SafPickerKind,
        handleResult: SafResultHandler.(Invoke, ActivityResult) -> Unit,
    ) {
        invoke.withRequest(PICKER_CLOSED, closeOnConfigChange = true) { _, pending ->
            pending.openDocument(intent, kind, handleResult)
        }
    }

    private fun AndroidRequest.openDocument(
        intent: Intent,
        kind: SafPickerKind,
        handleResult: SafResultHandler.(Invoke, ActivityResult) -> Unit,
    ) {
        val key = "ash_saf_${UUID.randomUUID()}"
        launch(
            contract = ActivityResultContracts.StartActivityForResult(),
            input = intent,
            key = key,
            onBeforeLaunch = { host ->
                (host as? SafPickerHost)?.onSafPickerStarted(key, kind)
            },
            onLaunchFailed = { host ->
                (host as? SafPickerHost)?.onSafPickerSettled(key)
            },
        ) { host, call, result ->
            // Ranh giới kết quả vừa tới: xóa trạng thái chờ picker trước khi bắt đầu chép/xuất
            // để việc tạo lại Activity trong lúc đang xử lý không cắt ngang thao tác đã nhận URI.
            (host as? SafPickerHost)?.onSafPickerSettled(key)
            if (host.isFinishing || host.isDestroyed) call.reject(PICKER_CLOSED)
            else SafResultHandler(host.applicationContext).handleResult(call, result)
        }
    }

    @Command
    fun takePendingPickerNotice(invoke: Invoke) {
        val kind = PendingSafNoticeStore.take()
        val ret = JSObject().apply {
            if (kind != null) {
                put("kind", kind.wireId)
            }
        }
        invoke.resolve(ret)
    }

    @Command
    fun pickAndImportPdf(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/pdf"
        }
        launchPicker(invoke, intent, SafPickerKind.PDF_IMPORT, SafResultHandler::handlePdfPicked)
    }

    @Command
    fun pickAndImportPdfs(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/pdf"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        launchPicker(invoke, intent, SafPickerKind.PDF_IMPORT, SafResultHandler::handlePdfsPicked)
    }

    @Command
    fun openExternalUrl(invoke: Invoke) {
        val args = invoke.parseArgs(OpenExternalUrlArgs::class.java)
        val rawUrl = args.url?.trim().orEmpty()
        if (!SafValidators.isAllowedExternalUrl(rawUrl)) {
            invoke.reject("Liên kết ngoài không hợp lệ hoặc không được phép mở.")
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            invoke.resolve(JSObject())
        } catch (_: ActivityNotFoundException) {
            invoke.reject("Không tìm thấy ứng dụng hỗ trợ mở liên kết ngoài trên thiết bị.")
        } catch (err: Exception) {
            invoke.reject("Không thể mở liên kết ngoài: ${err.message ?: err.javaClass.simpleName}")
        }
    }

    @Command
    fun pickAndImportZip(invoke: Invoke) {
        val args = invoke.parseArgs(PickZipArgs::class.java)
        val kind = when (args.purpose) {
            SafPickerKind.SYNC_IMPORT.wireId -> SafPickerKind.SYNC_IMPORT
            else -> SafPickerKind.QBANK_IMPORT
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, SafValidators.ZIP_IMPORT_MIME_TYPES.toTypedArray())
        }
        launchPicker(invoke, intent, kind, SafResultHandler::handleZipPicked)
    }

    @Command
    fun pickAndImportBackupZip(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, SafValidators.ZIP_IMPORT_MIME_TYPES.toTypedArray())
        }
        launchPicker(invoke, intent, SafPickerKind.BACKUP_RESTORE, SafResultHandler::handleBackupZipPicked)
    }

    @Command
    fun exportZipToSaf(invoke: Invoke) {
        invoke.withRequest(PICKER_CLOSED, closeOnConfigChange = true) { origin, pending ->
            pending.createZip(origin, invoke.parseArgs(ExportZipArgs::class.java))
        }
    }

    private fun AndroidRequest.createZip(origin: Activity, args: ExportZipArgs) {
        val rawPath = args.sourcePath
        if (rawPath.isNullOrBlank()) {
            reject("Thiếu đường dẫn tệp ZIP nguồn để xuất qua SAF")
            return
        }

        val sourceFile = try {
            GoogleAuthValidators.resolveSafeInternalFile(origin.filesDir, rawPath, "ash_data")
        } catch (err: Exception) {
            reject("Đường dẫn xuất ZIP không hợp lệ: ${err.message ?: err.javaClass.simpleName}")
            return
        }
        if (!sourceFile.isFile) {
            reject("Tệp ZIP nguồn không tồn tại trong kho nội bộ")
            return
        }

        val suggestedName = try {
            GoogleAuthValidators.sanitizeZipExportFilename(args.suggestedFilename)
        } catch (err: Exception) {
            reject("Tên tệp ZIP không hợp lệ: ${err.message ?: err.javaClass.simpleName}")
            return
        }

        val kind = when (args.purpose) {
            SafPickerKind.SYNC_EXPORT.wireId -> SafPickerKind.SYNC_EXPORT
            else -> SafPickerKind.BACKUP_EXPORT
        }

        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/zip"
            putExtra(Intent.EXTRA_TITLE, suggestedName)
        }
        openDocument(intent, kind) { call, result -> handleZipExported(call, result, sourceFile) }
    }
}

private class SafResultHandler(private val appContext: Context) {
    private companion object {
        val copyExecutor = Executors.newSingleThreadExecutor()
    }

    private fun extractValidatedLocalUri(
        invoke: Invoke,
        result: ActivityResult,
        fileKindLabel: String,
    ): Uri? {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.reject("Người dùng đã hủy chọn tệp $fileKindLabel")
            return null
        }

        val uri = result.data?.data
        if (uri == null) {
            invoke.reject("Không nhận được URI tệp $fileKindLabel từ hệ thống")
            return null
        }

        val scheme = uri.scheme
        if (!SafValidators.isSupportedDocumentUri(scheme, uri.authority)) {
            invoke.reject("Hãy tải tệp $fileKindLabel về máy, rồi chọn Bộ nhớ trong → Tải xuống trong trình chọn tệp Android.")
            return null
        }

        return uri
    }

    private fun copyUriStreamToPrivateFile(
        uri: Uri,
        relativeDir: String,
        fileName: String,
        maxBytes: Long?,
        fileKindLabel: String,
        sizeLimitCheck: ((Long) -> Boolean)? = null,
    ): Pair<File, Long> {
        val targetDir = File(appContext.filesDir, relativeDir)
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw IOException("Không thể tạo thư mục lưu $fileKindLabel nội bộ")
        }

        val destFile = File(targetDir, fileName)
        var tmpFile: File? = File(targetDir, "$fileName.tmp")
        try {
            var totalBytes = 0L
            val inputStream = appContext.contentResolver.openInputStream(uri)
                ?: throw IOException("Không thể đọc luồng dữ liệu $fileKindLabel đã chọn")

            inputStream.use { input ->
                FileOutputStream(tmpFile).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        val overflow = read.toLong() > Long.MAX_VALUE - totalBytes
                        val nextTotal = if (overflow) Long.MAX_VALUE else totalBytes + read
                        val withinLimit = !overflow &&
                            (maxBytes == null || SafValidators.isWithinSizeLimit(nextTotal, maxBytes)) &&
                            (sizeLimitCheck == null || sizeLimitCheck(nextTotal))
                        if (!withinLimit) {
                            val limitMiB = (maxBytes ?: SafValidators.MAX_IMPORT_ZIP_BYTES) / (1024L * 1024L)
                            throw IllegalStateException(
                                "Tệp $fileKindLabel vượt quá giới hạn tối đa $limitMiB MiB",
                            )
                        }
                        output.write(buffer, 0, read)
                        totalBytes = nextTotal
                    }
                    output.fd.sync()
                }
            }

            if (tmpFile?.renameTo(destFile) != true) {
                throw IOException("Không thể hoàn tất lưu tệp $fileKindLabel vào kho nội bộ")
            }
            tmpFile = null
            return destFile to totalBytes
        } finally {
            tmpFile?.delete()
        }
    }

    private fun queryFileSize(uri: Uri): Long? {
        return try {
            appContext.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.SIZE),
                null,
                null,
                null,
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (idx >= 0 && !cursor.isNull(idx)) cursor.getLong(idx).takeIf { it >= 0L } else null
                } else {
                    null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return try {
            appContext.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME),
                null,
                null,
                null,
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) SafValidators.sanitizeDisplayName(cursor.getString(idx)) else null
                } else {
                    null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    fun handlePdfPicked(invoke: Invoke, result: ActivityResult) {
        val uri = extractValidatedLocalUri(invoke, result, "PDF") ?: return
        copyExecutor.execute {
            try {
                val bookId = UUID.randomUUID().toString()
                val displayName = queryDisplayName(uri)
                val (destFile, totalBytes) = copyUriStreamToPrivateFile(
                    uri = uri,
                    relativeDir = "ash_data/library/books",
                    fileName = "$bookId.pdf",
                    maxBytes = null,
                    fileKindLabel = "PDF",
                )

                val ret = JSObject().apply {
                    put("bookId", bookId)
                    put("destPath", destFile.absolutePath)
                    put("byteLength", totalBytes)
                    if (displayName != null) {
                        put("displayName", displayName)
                    }
                }
                invoke.resolve(ret)
            } catch (err: Exception) {
                invoke.reject("Lỗi sao chép PDF qua SAF: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }

    fun handlePdfsPicked(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.reject("Người dùng đã hủy chọn tệp PDF")
            return
        }
        val data = result.data
        val uris = mutableListOf<Uri>()
        val clipData = data?.clipData
        if (clipData != null && clipData.itemCount > 0) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data?.data?.let { uris.add(it) }
        }
        if (uris.isEmpty()) {
            invoke.reject("Không nhận được URI tệp PDF từ hệ thống")
            return
        }

        copyExecutor.execute {
            val itemsArr = JSArray()
            val errorsArr = JSArray()
            for (uri in uris) {
                val displayName = queryDisplayName(uri)
                val scheme = uri.scheme
                if (!SafValidators.isSupportedDocumentUri(scheme, uri.authority)) {
                    errorsArr.put(
                        JSObject().apply {
                            if (displayName != null) {
                                put("displayName", displayName)
                            }
                            put(
                                "reason",
                                "Hãy tải tệp PDF về máy, rồi chọn Bộ nhớ trong → Tải xuống trong trình chọn tệp Android.",
                            )
                        },
                    )
                    continue
                }
                try {
                    val bookId = UUID.randomUUID().toString()
                    val (destFile, totalBytes) = copyUriStreamToPrivateFile(
                        uri = uri,
                        relativeDir = "ash_data/library/books",
                        fileName = "$bookId.pdf",
                        maxBytes = null,
                        fileKindLabel = "PDF",
                    )
                    itemsArr.put(
                        JSObject().apply {
                            put("bookId", bookId)
                            put("destPath", destFile.absolutePath)
                            put("byteLength", totalBytes)
                            if (displayName != null) {
                                put("displayName", displayName)
                            }
                        },
                    )
                } catch (err: Exception) {
                    errorsArr.put(
                        JSObject().apply {
                            if (displayName != null) {
                                put("displayName", displayName)
                            }
                            put(
                                "reason",
                                "Lỗi sao chép PDF qua SAF: ${err.message ?: err.javaClass.simpleName}",
                            )
                        },
                    )
                }
            }
            val ret = JSObject().apply {
                put("items", itemsArr)
                put("errors", errorsArr)
            }
            invoke.resolve(ret)
        }
    }

    fun handleZipPicked(invoke: Invoke, result: ActivityResult) {
        val uri = extractValidatedLocalUri(invoke, result, "ZIP") ?: return
        copyExecutor.execute {
            try {
                val zipId = UUID.randomUUID().toString()
                val (destFile, totalBytes) = copyUriStreamToPrivateFile(
                    uri = uri,
                    relativeDir = "ash_data/tmp",
                    fileName = "$zipId.zip",
                    maxBytes = SafValidators.MAX_IMPORT_ZIP_BYTES,
                    fileKindLabel = "ZIP",
                    sizeLimitCheck = SafValidators::isWithinZipSizeLimit,
                )

                val ret = JSObject().apply {
                    put("destPath", destFile.absolutePath)
                    put("byteLength", totalBytes)
                }
                invoke.resolve(ret)
            } catch (err: Exception) {
                invoke.reject("Lỗi sao chép ZIP qua SAF: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }

    fun handleBackupZipPicked(invoke: Invoke, result: ActivityResult) {
        val uri = extractValidatedLocalUri(invoke, result, "ZIP sao lưu") ?: return
        copyExecutor.execute {
            try {
                val zipId = UUID.randomUUID().toString()
                val displayName = queryDisplayName(uri)
                val declaredSize = queryFileSize(uri)
                val tmpDir = File(appContext.filesDir, "ash_data/tmp")
                if (!tmpDir.exists() && !tmpDir.mkdirs()) {
                    throw IOException("Không thể tạo thư mục tạm để tiếp nhận tệp sao lưu")
                }
                val (destFile, totalBytes) = SafValidators.copyBackupStreamToTempAndPublish(
                    openInput = {
                        appContext.contentResolver.openInputStream(uri)
                            ?: throw IOException("Không thể đọc luồng dữ liệu ZIP sao lưu đã chọn")
                    },
                    declaredSize = declaredSize,
                    targetDir = tmpDir,
                    finalFileName = "backup_saf_$zipId.zip",
                    availableBytesProvider = { StatFs(tmpDir.absolutePath).availableBytes },
                )

                val ret = JSObject().apply {
                    put("destPath", destFile.absolutePath)
                    put("byteLength", totalBytes)
                    if (displayName != null) {
                        put("displayName", displayName)
                    }
                }
                invoke.resolve(ret)
            } catch (err: Exception) {
                invoke.reject("Lỗi tiếp nhận ZIP sao lưu qua SAF: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }

    fun handleZipExported(invoke: Invoke, result: ActivityResult, sourceFile: File) {
        if (!sourceFile.isFile) {
            invoke.reject("Tệp ZIP nguồn không còn sẵn sàng để xuất")
            return
        }

        val uri = extractValidatedLocalUri(invoke, result, "ZIP") ?: return
        copyExecutor.execute {
            try {
                var totalBytes = 0L
                val outputStream = appContext.contentResolver.openOutputStream(uri, "w")
                    ?: throw IOException("Không thể mở đích lưu ZIP qua SAF")
                outputStream.use { output ->
                    FileInputStream(sourceFile).use { input ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            totalBytes += read.toLong()
                        }
                        output.flush()
                    }
                }
                val displayName = try {
                    appContext.contentResolver.query(
                        uri,
                        arrayOf(OpenableColumns.DISPLAY_NAME),
                        null,
                        null,
                        null,
                    )?.use { cursor ->
                        if (cursor.moveToFirst()) {
                            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            val rawName = if (idx >= 0) cursor.getString(idx) else null
                            if (rawName == null || rawName.contains("://")) {
                                null
                            } else {
                                SafValidators.sanitizeDisplayName(rawName)
                            }
                        } else {
                            null
                        }
                    }
                } catch (_: Exception) {
                    null
                }
                val ret = JSObject().apply {
                    put("byteLength", totalBytes)
                    if (displayName != null) {
                        put("displayName", displayName)
                    }
                }
                invoke.resolve(ret)
            } catch (err: Exception) {
                invoke.reject("Lỗi ghi tệp ZIP qua SAF: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }
}
