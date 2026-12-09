package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors

@TauriPlugin
class AshSafStoragePlugin(private val activity: Activity) : Plugin(activity) {
    private val copyExecutor = Executors.newSingleThreadExecutor()

    @Command
    fun pickAndImportPdf(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/pdf"
        }
        startActivityForResult(invoke, intent, "handlePdfPicked")
    }

    @ActivityCallback
    fun handlePdfPicked(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.reject("Người dùng đã hủy chọn tệp PDF")
            return
        }

        val uri = result.data?.data
        if (uri == null) {
            invoke.reject("Không nhận được URI tệp PDF từ hệ thống")
            return
        }

        val authority = uri.authority ?: ""
        if (!SafValidators.isLocalDocumentAuthority(authority)) {
            invoke.reject("Chỉ cho phép tệp PDF lưu cục bộ trên máy (từ chối nguồn: $authority)")
            return
        }

        copyExecutor.execute {
            var tmpFile: File? = null
            try {
                val booksDir = File(activity.filesDir, "ash_data/library/books")
                if (!booksDir.exists() && !booksDir.mkdirs()) {
                    invoke.reject("Không thể tạo thư mục lưu sách nội bộ")
                    return@execute
                }

                val bookId = UUID.randomUUID().toString()
                val destFile = File(booksDir, "$bookId.pdf")
                tmpFile = File(booksDir, "$bookId.pdf.tmp")

                var totalBytes = 0L
                val inputStream = activity.contentResolver.openInputStream(uri)
                if (inputStream == null) {
                    invoke.reject("Không thể đọc luồng dữ liệu PDF đã chọn")
                    return@execute
                }

                inputStream.use { input ->
                    FileOutputStream(tmpFile).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            totalBytes += read
                        }
                        output.fd.sync()
                    }
                }

                if (!tmpFile.renameTo(destFile)) {
                    invoke.reject("Không thể hoàn tất lưu tệp PDF vào kho nội bộ")
                    tmpFile.delete()
                    return@execute
                }
                tmpFile = null

                val ret = JSObject().apply {
                    put("bookId", bookId)
                    put("destPath", destFile.absolutePath)
                    put("byteLength", totalBytes)
                }
                invoke.resolve(ret)
            } catch (err: Exception) {
                tmpFile?.delete()
                invoke.reject("Lỗi sao chép PDF qua SAF: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }
}
