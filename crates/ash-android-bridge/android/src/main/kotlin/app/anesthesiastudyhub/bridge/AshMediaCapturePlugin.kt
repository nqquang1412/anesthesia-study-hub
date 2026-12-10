package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.Executors

@TauriPlugin
class AshMediaCapturePlugin(private val activity: Activity) : Plugin(activity) {
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val captureLock = Any()

    @Volatile
    private var pendingCaptureFile: File? = null

    @Command
    fun pickImage(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val photoPickerIntent = Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                type = "image/*"
            }
            try {
                startActivityForResult(invoke, photoPickerIntent, "handleImagePicked")
                return
            } catch (_: ActivityNotFoundException) {
                // Fallback to SAF document picker on ROMs without Photo Picker activity
            }
        }

        val docIntent = buildOpenDocumentImageIntent()
        try {
            startActivityForResult(invoke, docIntent, "handleImagePicked")
        } catch (err: ActivityNotFoundException) {
            invoke.reject("Không tìm thấy trình chọn ảnh trên thiết bị: ${err.message ?: err.javaClass.simpleName}")
        }
    }

    @Command
    fun captureImage(invoke: Invoke) {
        val cacheDir = activity.cacheDir
        if (!cacheDir.exists() && !cacheDir.mkdirs()) {
            invoke.reject("Không thể tạo thư mục bộ nhớ đệm tạm cho camera")
            return
        }

        val captureFile = File(cacheDir, "ash_cam_${UUID.randomUUID()}.jpg")
        val photoUri = try {
            FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                captureFile,
            )
        } catch (err: Exception) {
            captureFile.delete()
            invoke.reject("Không thể tạo FileProvider URI cho camera: ${err.message ?: err.javaClass.simpleName}")
            return
        }

        synchronized(captureLock) {
            pendingCaptureFile?.delete()
            pendingCaptureFile = captureFile
        }

        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
            clipData = ClipData.newRawUri("", photoUri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }

        try {
            startActivityForResult(invoke, intent, "handleImageCaptured")
        } catch (err: ActivityNotFoundException) {
            synchronized(captureLock) {
                if (pendingCaptureFile == captureFile) {
                    pendingCaptureFile = null
                }
            }
            captureFile.delete()
            invoke.reject("Thiết bị không có ứng dụng camera khả dụng: ${err.message ?: err.javaClass.simpleName}")
        }
    }

    private fun buildOpenDocumentImageIntent(): Intent {
        return Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/png", "image/jpeg", "image/webp"))
        }
    }

    private fun ensureTmpDir(): File {
        val targetDir = File(activity.filesDir, "ash_data/tmp")
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw IOException("Không thể tạo thư mục tạm ash_data/tmp")
        }
        return targetDir
    }

    private fun stageStreamToTmpImage(input: InputStream): Triple<File, String, Long> {
        val targetDir = ensureTmpDir()
        val stagingId = UUID.randomUUID().toString()
        var partFile: File? = File(targetDir, "$stagingId.part")
        try {
            var totalBytes = 0L
            val headerBuf = ByteArray(16)
            var headerLen = 0

            FileOutputStream(partFile).use { output ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read <= 0) break

                    val overflow = read.toLong() > Long.MAX_VALUE - totalBytes
                    val nextTotal = if (overflow) Long.MAX_VALUE else totalBytes + read
                    if (overflow || nextTotal > MediaCaptureValidators.MAX_FLASHCARD_IMAGE_BYTES) {
                        throw IllegalStateException("Ảnh vượt quá giới hạn tối đa 5 MiB")
                    }

                    if (headerLen < headerBuf.size) {
                        val copyLen = minOf(read, headerBuf.size - headerLen)
                        System.arraycopy(buffer, 0, headerBuf, headerLen, copyLen)
                        headerLen += copyLen
                    }

                    output.write(buffer, 0, read)
                    totalBytes = nextTotal
                }
                output.fd.sync()
            }

            if (totalBytes <= 0L) {
                throw IllegalArgumentException("Tệp ảnh rỗng")
            }

            val ext = MediaCaptureValidators.detectImageExtension(headerBuf.copyOf(headerLen))
                ?: throw IllegalArgumentException("Định dạng ảnh không hợp lệ (chỉ hỗ trợ PNG, JPEG, WebP)")
            val mimeType = MediaCaptureValidators.mimeTypeForExtension(ext)
                ?: throw IllegalArgumentException("Không xác định được MIME ảnh")

            val destFile = File(targetDir, "$stagingId.$ext")
            if (partFile?.renameTo(destFile) != true) {
                throw IOException("Không thể lưu ảnh tạm vào ash_data/tmp")
            }
            partFile = null
            return Triple(destFile, mimeType, totalBytes)
        } finally {
            partFile?.delete()
        }
    }

    private fun recompressCapturedImageToTmpJpeg(
        sourceFile: File,
        sampleSize: Int,
    ): Triple<File, String, Long> {
        val exifOrientation = try {
            ExifInterface(sourceFile.absolutePath).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL,
            )
        } catch (_: IOException) {
            ExifInterface.ORIENTATION_NORMAL
        }
        val exifTransform = MediaCaptureValidators.resolveExifTransform(exifOrientation)

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = sampleSize
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        val decoded = BitmapFactory.decodeFile(sourceFile.absolutePath, decodeOpts)
            ?: throw IllegalArgumentException("Không thể giải mã ảnh chụp từ camera")

        var bitmap: Bitmap = decoded
        if (exifTransform.rotationDegrees != 0 || exifTransform.mirrorHorizontal) {
            val matrix = Matrix()
            if (exifTransform.mirrorHorizontal) {
                matrix.postScale(-1f, 1f)
            }
            if (exifTransform.rotationDegrees != 0) {
                matrix.postRotate(exifTransform.rotationDegrees.toFloat())
            }
            val rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
            if (rotated !== decoded) {
                decoded.recycle()
                bitmap = rotated
            }
        }

        try {
            val qualities = intArrayOf(85, 75, 70)
            var encodedBytes: ByteArray? = null
            for (quality in qualities) {
                val out = ByteArrayOutputStream()
                val ok = bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
                if (!ok) {
                    throw IOException("Nén JPEG thất bại")
                }
                val candidate = out.toByteArray()
                if (MediaCaptureValidators.isWithinImageSizeLimit(candidate.size.toLong())) {
                    encodedBytes = candidate
                    break
                }
            }

            val finalBytes = encodedBytes
                ?: throw IllegalStateException("Ảnh camera sau khi giảm cỡ vẫn vượt quá 5 MiB")

            val targetDir = ensureTmpDir()
            val stagingId = UUID.randomUUID().toString()
            var partFile: File? = File(targetDir, "$stagingId.jpg.part")
            val destFile = File(targetDir, "$stagingId.jpg")
            try {
                FileOutputStream(partFile).use { output ->
                    output.write(finalBytes)
                    output.fd.sync()
                }
                if (partFile?.renameTo(destFile) != true) {
                    throw IOException("Không thể lưu ảnh camera JPEG vào ash_data/tmp")
                }
                partFile = null
                return Triple(destFile, "image/jpeg", finalBytes.size.toLong())
            } finally {
                partFile?.delete()
            }
        } finally {
            bitmap.recycle()
        }
    }

    private fun resolvePickedImageResult(
        invoke: Invoke,
        destFile: File,
        mimeType: String,
        byteLength: Long,
    ) {
        val ret = JSObject().apply {
            put("destPath", destFile.absolutePath)
            put("mimeType", mimeType)
            put("byteLength", byteLength)
        }
        invoke.resolve(ret)
    }

    @ActivityCallback
    fun handleImagePicked(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.reject("Người dùng đã hủy chọn ảnh")
            return
        }

        val uri: Uri? = result.data?.data
        if (uri == null) {
            invoke.reject("Không nhận được URI ảnh từ hệ thống")
            return
        }

        val scheme = uri.scheme
        if (!MediaCaptureValidators.isSupportedImageUriScheme(scheme)) {
            invoke.reject("Chỉ hỗ trợ URI ảnh content:// cục bộ (từ chối nguồn: ${scheme ?: "null"})")
            return
        }

        ioExecutor.execute {
            try {
                val input = activity.contentResolver.openInputStream(uri)
                    ?: throw IOException("Không thể mở luồng đọc ảnh đã chọn")
                val (destFile, mimeType, totalBytes) = input.use { stream ->
                    stageStreamToTmpImage(stream)
                }
                resolvePickedImageResult(invoke, destFile, mimeType, totalBytes)
            } catch (err: Exception) {
                invoke.reject("Lỗi nhập ảnh từ Photo Picker: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }

    @ActivityCallback
    fun handleImageCaptured(invoke: Invoke, result: ActivityResult) {
        val captureFile = synchronized(captureLock) {
            pendingCaptureFile.also { pendingCaptureFile = null }
        }
        if (captureFile == null) {
            invoke.reject("Không tìm thấy tệp ảnh tạm từ camera")
            return
        }

        ioExecutor.execute {
            try {
                if (result.resultCode != Activity.RESULT_OK) {
                    invoke.reject("Người dùng đã hủy chụp ảnh")
                    return@execute
                }
                if (!captureFile.isFile || captureFile.length() <= 0L) {
                    invoke.reject("Camera không ghi được dữ liệu ảnh")
                    return@execute
                }

                val header = ByteArray(16)
                val headerLen = FileInputStream(captureFile).use { it.read(header) }
                if (headerLen <= 0 ||
                    MediaCaptureValidators.detectImageExtension(header.copyOf(headerLen)) == null
                ) {
                    invoke.reject("Ảnh chụp không đúng định dạng PNG/JPEG/WebP")
                    return@execute
                }

                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(captureFile.absolutePath, bounds)
                val width = bounds.outWidth
                val height = bounds.outHeight
                if (width <= 0 || height <= 0) {
                    invoke.reject("Không đọc được kích thước ảnh từ camera")
                    return@execute
                }

                val fileLen = captureFile.length()
                val needsResizeOrCompress =
                    fileLen > MediaCaptureValidators.MAX_FLASHCARD_IMAGE_BYTES ||
                        width > MediaCaptureValidators.MAX_IMAGE_DIMENSION ||
                        height > MediaCaptureValidators.MAX_IMAGE_DIMENSION

                val (destFile, mimeType, finalLen) = if (needsResizeOrCompress) {
                    val sampleSize = MediaCaptureValidators.computeSampleSize(
                        width,
                        height,
                        MediaCaptureValidators.MAX_CAMERA_LONG_EDGE_PX,
                    )
                    recompressCapturedImageToTmpJpeg(captureFile, sampleSize)
                } else {
                    FileInputStream(captureFile).use { stream ->
                        stageStreamToTmpImage(stream)
                    }
                }

                resolvePickedImageResult(invoke, destFile, mimeType, finalLen)
            } catch (err: Exception) {
                invoke.reject("Lỗi xử lý ảnh camera: ${err.message ?: err.javaClass.simpleName}")
            } finally {
                captureFile.delete()
            }
        }
    }
}
