package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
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
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.Executors

private const val MEDIA_PICKER_CLOSED = "Cửa sổ chọn hoặc chụp ảnh đã đóng. Vui lòng thử lại."
internal const val CAMERA_APP_UNAVAILABLE = "Thiết bị không có ứng dụng camera khả dụng."

internal fun cameraLaunchFailureMessage(err: Exception): String? =
    if (err is ActivityNotFoundException) CAMERA_APP_UNAVAILABLE else null

@TauriPlugin
class AshMediaCapturePlugin(activity: Activity) : Plugin(activity) {
    private val mainHandler = Handler(Looper.getMainLooper())

    private fun attachStagedSession(
        host: ComponentActivity,
        kind: SafPickerKind,
    ): Triple<StagedMediaSession, () -> Boolean, () -> Unit> {
        val hostRef = WeakReference(host)
        val session = StagedMediaSession(
            kind = kind,
            isHostAlive = {
                val a = hostRef.get()
                a != null &&
                    !a.isFinishing &&
                    !a.isDestroyed &&
                    a.lifecycle.currentState != Lifecycle.State.DESTROYED
            },
        )
        val observer = object : LifecycleEventObserver {
            override fun onStateChanged(source: LifecycleOwner, event: Lifecycle.Event) {
                if (event == Lifecycle.Event.ON_DESTROY) {
                    session.onHostDestroyed(hostRef.get()?.isChangingConfigurations == true)
                    source.lifecycle.removeObserver(this)
                }
            }
        }
        host.lifecycle.addObserver(observer)
        val hostChangingConfigurations: () -> Boolean = {
            hostRef.get()?.isChangingConfigurations == true
        }
        val onFinished: () -> Unit = {
            if (Looper.myLooper() == Looper.getMainLooper()) {
                hostRef.get()?.lifecycle?.removeObserver(observer)
            } else {
                mainHandler.post { hostRef.get()?.lifecycle?.removeObserver(observer) }
            }
        }
        return Triple(session, hostChangingConfigurations, onFinished)
    }

    @Command
    fun pickImage(invoke: Invoke) {
        val intents = buildPickImageIntents()
        invoke.withRequest(MEDIA_PICKER_CLOSED, closeOnConfigChange = true) { _, pending ->
            val key = "ash_media_${UUID.randomUUID()}"
            pending.launch(
                register = { host, callback ->
                    val launcher = host.activityResultRegistry.register(
                        key,
                        ActivityResultContracts.StartActivityForResult(),
                    ) { callback(it) }
                    RequestLauncher(
                        launch = {
                            (host as? SafPickerHost)?.onSafPickerStarted(
                                key,
                                SafPickerKind.FLASHCARD_IMAGE_PICK,
                            )
                            launchFirstAvailableIntent(intents) { intent ->
                                launcher.launch(intent)
                            }
                        },
                        unregister = { launcher.unregister() },
                    )
                },
                onLaunchFailed = { host ->
                    (host as? SafPickerHost)?.onSafPickerSettled(key)
                },
            ) { host, call, result ->
                // Ranh giới kết quả vừa tới: xóa trạng thái chờ trước khi sao chép nền
                // và theo dõi vòng đời Activity qua StagedMediaSession để dọn tệp mồ côi nếu recreate.
                (host as? SafPickerHost)?.onSafPickerSettled(key)
                if (host.isFinishing ||
                    host.isDestroyed ||
                    host.isChangingConfigurations ||
                    host.lifecycle.currentState == Lifecycle.State.DESTROYED
                ) {
                    if (host.isChangingConfigurations && result.resultCode == Activity.RESULT_OK) {
                        PendingSafNoticeStore.record(SafPickerKind.FLASHCARD_IMAGE_PICK)
                    }
                    call.reject(MEDIA_PICKER_CLOSED)
                } else if (result.resultCode != Activity.RESULT_OK) {
                    call.reject("Người dùng đã hủy chọn ảnh")
                } else {
                    val (session, hostChangingConfigurations, onFinished) =
                        attachStagedSession(host, SafPickerKind.FLASHCARD_IMAGE_PICK)
                    MediaCaptureResultHandler(host.applicationContext).handleImagePicked(
                        invoke = call,
                        result = result,
                        session = session,
                        hostChangingConfigurations = hostChangingConfigurations,
                        onFinished = onFinished,
                    )
                }
            }
        }
    }

    @Command
    fun captureImage(invoke: Invoke) {
        invoke.withRequest(MEDIA_PICKER_CLOSED, closeOnConfigChange = true) { origin, pending ->
            val cacheDir = origin.cacheDir
            if (!cacheDir.exists() && !cacheDir.mkdirs()) {
                pending.reject("Không thể tạo thư mục bộ nhớ đệm tạm cho camera")
                return@withRequest
            }

            val captureFile = File(cacheDir, "${CameraTempFiles.PREFIX}${UUID.randomUUID()}${CameraTempFiles.SUFFIX}")
            CameraTempFiles.cleanupStale(cacheDir, excludeFileName = captureFile.name)

            val photoUri = try {
                FileProvider.getUriForFile(
                    origin,
                    "${origin.packageName}.fileprovider",
                    captureFile,
                )
            } catch (err: Exception) {
                captureFile.delete()
                pending.reject("Không thể tạo FileProvider URI cho camera: ${err.message ?: err.javaClass.simpleName}")
                return@withRequest
            }

            val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
                clipData = ClipData.newRawUri("", photoUri)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            val key = "ash_media_${UUID.randomUUID()}"
            pending.launch(
                contract = ActivityResultContracts.StartActivityForResult(),
                input = intent,
                key = key,
                onBeforeLaunch = { host ->
                    (host as? SafPickerHost)?.onSafPickerStarted(
                        key,
                        SafPickerKind.FLASHCARD_IMAGE_CAPTURE,
                    )
                },
                onLaunchFailed = { host ->
                    (host as? SafPickerHost)?.onSafPickerSettled(key)
                    captureFile.delete()
                },
                launchFailureMessage = ::cameraLaunchFailureMessage,
            ) { host, call, result ->
                (host as? SafPickerHost)?.onSafPickerSettled(key)
                if (host.isFinishing ||
                    host.isDestroyed ||
                    host.isChangingConfigurations ||
                    host.lifecycle.currentState == Lifecycle.State.DESTROYED
                ) {
                    if (host.isChangingConfigurations && result.resultCode == Activity.RESULT_OK) {
                        PendingSafNoticeStore.record(SafPickerKind.FLASHCARD_IMAGE_CAPTURE)
                    }
                    captureFile.delete()
                    call.reject(MEDIA_PICKER_CLOSED)
                } else if (result.resultCode != Activity.RESULT_OK) {
                    captureFile.delete()
                    call.reject("Người dùng đã hủy chụp ảnh")
                } else {
                    val (session, hostChangingConfigurations, onFinished) =
                        attachStagedSession(host, SafPickerKind.FLASHCARD_IMAGE_CAPTURE)
                    MediaCaptureResultHandler(host.applicationContext).handleImageCaptured(
                        invoke = call,
                        result = result,
                        captureFile = captureFile,
                        session = session,
                        hostChangingConfigurations = hostChangingConfigurations,
                        onFinished = onFinished,
                    )
                }
            }
        }
    }

    private fun buildPickImageIntents(): List<Intent> {
        val docIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/png", "image/jpeg", "image/webp"))
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val photoPickerIntent = Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                type = "image/*"
            }
            listOf(photoPickerIntent, docIntent)
        } else {
            listOf(docIntent)
        }
    }
}

private class MediaCaptureResultHandler(private val appContext: Context) {
    private companion object {
        val ioExecutor = Executors.newSingleThreadExecutor()
    }

    private fun ensureTmpDir(): File {
        val targetDir = File(appContext.filesDir, "ash_data/tmp")
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw IOException("Không thể tạo thư mục tạm ash_data/tmp")
        }
        return targetDir
    }

    private fun stageStreamToTmpImage(input: InputStream): Triple<File, String, Long> {
        val targetDir = ensureTmpDir()
        val stagingId = "${StagedMediaTempFiles.PREFIX}${UUID.randomUUID()}"
        val partName = "$stagingId.part"
        StagedMediaTempFiles.markInFlight(partName)
        var partFile: File? = File(targetDir, partName)
        var destName: String? = null
        var succeeded = false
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
            destName = destFile.name
            StagedMediaTempFiles.markInFlight(destFile.name)
            if (partFile?.renameTo(destFile) != true) {
                throw IOException("Không thể lưu ảnh tạm vào ash_data/tmp")
            }
            partFile = null
            succeeded = true
            return Triple(destFile, mimeType, totalBytes)
        } finally {
            partFile?.delete()
            StagedMediaTempFiles.unmarkInFlight(partName)
            if (!succeeded) {
                destName?.let(StagedMediaTempFiles::unmarkInFlight)
            }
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
            val stagingId = "${StagedMediaTempFiles.PREFIX}${UUID.randomUUID()}"
            val partName = "$stagingId.jpg.part"
            val destFile = File(targetDir, "$stagingId.jpg")
            StagedMediaTempFiles.markInFlight(partName)
            var partFile: File? = File(targetDir, partName)
            var destMarked = false
            var succeeded = false
            try {
                FileOutputStream(partFile).use { output ->
                    output.write(finalBytes)
                    output.fd.sync()
                }
                StagedMediaTempFiles.markInFlight(destFile.name)
                destMarked = true
                if (partFile?.renameTo(destFile) != true) {
                    throw IOException("Không thể lưu ảnh camera JPEG vào ash_data/tmp")
                }
                partFile = null
                succeeded = true
                return Triple(destFile, "image/jpeg", finalBytes.size.toLong())
            } finally {
                partFile?.delete()
                StagedMediaTempFiles.unmarkInFlight(partName)
                if (!succeeded && destMarked) {
                    StagedMediaTempFiles.unmarkInFlight(destFile.name)
                }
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

    fun handleImagePicked(
        invoke: Invoke,
        result: ActivityResult,
        session: StagedMediaSession,
        hostChangingConfigurations: () -> Boolean,
        onFinished: () -> Unit,
    ) {
        if (result.resultCode != Activity.RESULT_OK) {
            onFinished()
            invoke.reject("Người dùng đã hủy chọn ảnh")
            return
        }

        val uri: Uri? = result.data?.data
        if (uri == null) {
            onFinished()
            invoke.reject("Không nhận được URI ảnh từ hệ thống")
            return
        }

        val scheme = uri.scheme
        if (!MediaCaptureValidators.isSupportedImageUriScheme(scheme)) {
            onFinished()
            invoke.reject("Chỉ hỗ trợ URI ảnh content:// cục bộ (từ chối nguồn: ${scheme ?: "null"})")
            return
        }

        ioExecutor.execute {
            var stagedFileName: String? = null
            try {
                if (session.isClosed) {
                    invoke.reject(MEDIA_PICKER_CLOSED)
                    return@execute
                }
                val input = appContext.contentResolver.openInputStream(uri)
                    ?: throw IOException("Không thể mở luồng đọc ảnh đã chọn")
                val (destFile, mimeType, totalBytes) = input.use { stream ->
                    stageStreamToTmpImage(stream)
                }
                stagedFileName = destFile.name
                session.completeOrCleanup(
                    destFile = destFile,
                    hostChangingConfigurations = hostChangingConfigurations,
                    deliver = { resolvePickedImageResult(invoke, destFile, mimeType, totalBytes) },
                    rejectClosed = { invoke.reject(MEDIA_PICKER_CLOSED) },
                )
            } catch (err: Exception) {
                if (session.isClosed) {
                    invoke.reject(MEDIA_PICKER_CLOSED)
                } else {
                    invoke.reject("Lỗi nhập ảnh từ Photo Picker: ${err.message ?: err.javaClass.simpleName}")
                }
            } finally {
                stagedFileName?.let(StagedMediaTempFiles::unmarkInFlight)
                onFinished()
            }
        }
    }

    fun handleImageCaptured(
        invoke: Invoke,
        result: ActivityResult,
        captureFile: File,
        session: StagedMediaSession,
        hostChangingConfigurations: () -> Boolean,
        onFinished: () -> Unit,
    ) {
        CameraTempFiles.markInFlight(captureFile.name)
        ioExecutor.execute {
            var stagedFileName: String? = null
            try {
                if (session.isClosed) {
                    invoke.reject(MEDIA_PICKER_CLOSED)
                    return@execute
                }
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

                stagedFileName = destFile.name
                session.completeOrCleanup(
                    destFile = destFile,
                    hostChangingConfigurations = hostChangingConfigurations,
                    deliver = { resolvePickedImageResult(invoke, destFile, mimeType, finalLen) },
                    rejectClosed = { invoke.reject(MEDIA_PICKER_CLOSED) },
                )
            } catch (err: Exception) {
                if (session.isClosed) {
                    invoke.reject(MEDIA_PICKER_CLOSED)
                } else {
                    invoke.reject("Lỗi xử lý ảnh camera: ${err.message ?: err.javaClass.simpleName}")
                }
            } finally {
                stagedFileName?.let(StagedMediaTempFiles::unmarkInFlight)
                captureFile.delete()
                CameraTempFiles.unmarkInFlight(captureFile.name)
                onFinished()
            }
        }
    }
}
