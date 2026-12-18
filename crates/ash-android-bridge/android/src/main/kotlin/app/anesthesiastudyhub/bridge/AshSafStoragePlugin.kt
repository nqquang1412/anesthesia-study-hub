package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.StatFs
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.lifecycle.ViewModel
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
class ActivityRequests : ViewModel() {
    private val pending = mutableSetOf<PendingRequest>()

    fun attach(activity: ComponentActivity) {
        pending.toList().forEach { it.attach(activity) }
    }

    fun detach(activity: ComponentActivity) {
        pending.toList().forEach { it.detach(activity) }
    }

    internal fun begin(activity: ComponentActivity, invoke: Invoke, closed: String): PendingRequest {
        return PendingRequest(activity, invoke, closed) { pending.remove(it) }.also { pending.add(it) }
    }
}

internal class PendingRequest(
    private var owner: ComponentActivity?,
    private var call: Invoke?,
    private val closed: String,
    private val remove: (PendingRequest) -> Unit,
) {
    private val key = "ash_request_${UUID.randomUUID()}"
    private var launcher: ActivityResultLauncher<*>? = null
    private var resume: ((ComponentActivity) -> Unit)? = null
    val isPending: Boolean get() = call != null

    fun attach(activity: ComponentActivity) {
        owner = activity
        resume?.invoke(activity)
    }

    fun detach(activity: ComponentActivity) {
        if (owner !== activity) return
        if (!activity.isChangingConfigurations) {
            reject(closed)
            return
        }
        owner = null
        launcher?.unregister()
        launcher = null
    }

    fun finish(deliver: (Invoke) -> Unit) {
        val invoke = call ?: return
        call = null
        owner = null
        resume = null
        remove(this)
        launcher?.unregister()
        launcher = null
        deliver(invoke)
    }

    fun reject(message: String) = finish { it.reject(message) }

    fun <I> launch(
        contract: ActivityResultContract<I, ActivityResult>,
        input: I,
        result: (ComponentActivity, Invoke, ActivityResult) -> Unit,
    ) {
        if (call == null) return
        var launched = false
        val register = { activity: ComponentActivity ->
            try {
                val next = activity.activityResultRegistry.register(key, contract) { value ->
                    if (owner === activity) finish { result(activity, it, value) }
                }
                // register có thể trả ngay kết quả được giữ qua đổi cấu hình.
                if (call == null) next.unregister() else {
                    launcher = next
                    if (!launched) {
                        launched = true
                        next.launch(input)
                    }
                }
            } catch (_: Exception) {
                reject("Không thể mở cửa sổ hệ thống. Vui lòng thử lại.")
            }
        }
        resume = register
        owner?.let(register)
    }
}

internal fun Activity.beginRequest(invoke: Invoke, closed: String): PendingRequest? {
    if (this !is ComponentActivity || isFinishing || isDestroyed) {
        invoke.reject(closed)
        return null
    }
    return ViewModelProvider(this)[ActivityRequests::class.java].begin(this, invoke, closed)
}

@InvokeArg
internal class ExportZipArgs {
    var sourcePath: String? = null
    var suggestedFilename: String? = null
}

@InvokeArg
internal class OpenExternalUrlArgs {
    var url: String? = null
}

@InvokeArg
internal class SystemBarThemeArgs {
    var theme: String? = null
}

@TauriPlugin
class AshSafStoragePlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun setSystemBarTheme(invoke: Invoke) {
        val args = invoke.parseArgs(SystemBarThemeArgs::class.java)
        if (args.theme != "light" && args.theme != "dark") {
            invoke.reject("Invalid theme")
            return
        }
        activity.runOnUiThread {
            activity.getSharedPreferences("ash-display", Activity.MODE_PRIVATE)
                .edit().putString("theme", args.theme).apply()
            val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
            controller.isAppearanceLightStatusBars = args.theme == "light"
            controller.isAppearanceLightNavigationBars = args.theme == "light"
            invoke.resolve(JSObject())
        }
    }

    private fun launchPicker(
        invoke: Invoke,
        intent: Intent,
        handleResult: SafResultHandler.(Invoke, ActivityResult) -> Unit,
    ) {
        activity.runOnUiThread {
            val closed = "Cửa sổ chọn tệp đã đóng. Vui lòng thử lại."
            val origin = presentingActivity(invoke) ?: return@runOnUiThread invoke.reject(closed)
            val pending = origin.beginRequest(invoke, closed) ?: return@runOnUiThread
            pending.launch(ActivityResultContracts.StartActivityForResult(), intent) { host, call, result ->
                // Sau khi nhận URI, tác vụ sao chép tự hoàn tất và giữ lease đến khi ghi xong.
                if (host.isFinishing || host.isDestroyed) call.reject(closed)
                else SafResultHandler(host).handleResult(call, result)
            }
        }
    }

    @Command
    fun pickAndImportPdf(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/pdf"
        }
        launchPicker(invoke, intent, SafResultHandler::handlePdfPicked)
    }

    @Command
    fun pickAndImportPdfs(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/pdf"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        launchPicker(invoke, intent, SafResultHandler::handlePdfsPicked)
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
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, SafValidators.ZIP_IMPORT_MIME_TYPES.toTypedArray())
        }
        launchPicker(invoke, intent, SafResultHandler::handleZipPicked)
    }

    @Command
    fun pickAndImportBackupZip(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, SafValidators.ZIP_IMPORT_MIME_TYPES.toTypedArray())
        }
        launchPicker(invoke, intent, SafResultHandler::handleBackupZipPicked)
    }

    @Command
    fun exportZipToSaf(invoke: Invoke) {
        val args = invoke.parseArgs(ExportZipArgs::class.java)
        val rawPath = args.sourcePath
        if (rawPath.isNullOrBlank()) {
            invoke.reject("Thiếu đường dẫn tệp ZIP nguồn để xuất qua SAF")
            return
        }

        val sourceFile = try {
            GoogleAuthValidators.resolveSafeInternalFile(activity.filesDir, rawPath, "ash_data")
        } catch (err: Exception) {
            invoke.reject("Đường dẫn xuất ZIP không hợp lệ: ${err.message ?: err.javaClass.simpleName}")
            return
        }
        if (!sourceFile.isFile) {
            invoke.reject("Tệp ZIP nguồn không tồn tại trong kho nội bộ")
            return
        }

        val suggestedName = try {
            GoogleAuthValidators.sanitizeZipExportFilename(args.suggestedFilename)
        } catch (err: Exception) {
            invoke.reject("Tên tệp ZIP không hợp lệ: ${err.message ?: err.javaClass.simpleName}")
            return
        }

        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/zip"
            putExtra(Intent.EXTRA_TITLE, suggestedName)
        }
        launchPicker(invoke, intent) { call, result -> handleZipExported(call, result, sourceFile) }
    }
}

private class SafResultHandler(private val activity: Activity) {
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
        val targetDir = File(activity.filesDir, relativeDir)
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw IOException("Không thể tạo thư mục lưu $fileKindLabel nội bộ")
        }

        val destFile = File(targetDir, fileName)
        var tmpFile: File? = File(targetDir, "$fileName.tmp")
        try {
            var totalBytes = 0L
            val inputStream = activity.contentResolver.openInputStream(uri)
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
            activity.contentResolver.query(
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
            activity.contentResolver.query(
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
                val tmpDir = File(activity.filesDir, "ash_data/tmp")
                if (!tmpDir.exists() && !tmpDir.mkdirs()) {
                    throw IOException("Không thể tạo thư mục tạm để tiếp nhận tệp sao lưu")
                }
                val (destFile, totalBytes) = SafValidators.copyBackupStreamToTempAndPublish(
                    openInput = {
                        activity.contentResolver.openInputStream(uri)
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
                val outputStream = activity.contentResolver.openOutputStream(uri, "w")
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
                val ret = JSObject().apply {
                    put("byteLength", totalBytes)
                }
                invoke.resolve(ret)
            } catch (err: Exception) {
                invoke.reject("Lỗi ghi tệp ZIP qua SAF: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }
}
