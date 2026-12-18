package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.URL
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray

@InvokeArg
internal class AuthorizeDriveArgs {
    var interactive: Boolean = true
}

@InvokeArg
internal class GoogleApiRequestArgs {
    var method: String? = null
    var url: String? = null
    var headersJson: String? = null
    var bodyBase64: String? = null
    var bodyFilePath: String? = null
    var bodyOffset: Long? = null
    var bodyLength: Long? = null
    var destFilePath: String? = null
    var maxBytes: Long? = null
    var progressRequestId: String? = null
}

@InvokeArg
internal class DriveProgressListener {
    lateinit var handler: Channel
}

@TauriPlugin
class AshGoogleAuthPlugin(private val activity: Activity) : Plugin(activity) {
    companion object {
        private val httpExecutor = Executors.newCachedThreadPool()
        private val launcherSeq = AtomicLong(0L)
        // Rust chỉ đăng ký kênh này một lần cho cả tiến trình. Channel không giữ Activity.
        private val progressChannels = CopyOnWriteArrayList<Channel>()

        private fun emitProgress(payload: JSObject) {
            progressChannels.forEach { it.send(payload) }
        }

        internal const val PROGRESS_EMIT_INTERVAL_BYTES: Long = 262_144L

        internal fun shouldEmitDownloadProgress(
            totalBytesWritten: Long,
            lastEmittedBytes: Long,
            completed: Boolean,
        ): Boolean {
            if (totalBytesWritten <= 0L) return false
            return if (completed) {
                totalBytesWritten > lastEmittedBytes
            } else {
                (totalBytesWritten - lastEmittedBytes) >= PROGRESS_EMIT_INTERVAL_BYTES
            }
        }
    }

    @Command
    override fun registerListener(invoke: Invoke) {
        if (invoke.getArgs().getString("event") != "driveDownloadProgress") {
            return super.registerListener(invoke)
        }
        progressChannels.add(invoke.parseArgs(DriveProgressListener::class.java).handler)
        invoke.resolve()
    }

    @Command
    override fun removeListener(invoke: Invoke) {
        val args = invoke.getArgs()
        if (args.getString("event") != "driveDownloadProgress") {
            return super.removeListener(invoke)
        }
        val id = args.getLong("channelId")
        progressChannels.removeIf { it.id == id }
        invoke.resolve()
    }

    @Command
    fun authorizeDrive(invoke: Invoke) {
        val args = invoke.parseArgs(AuthorizeDriveArgs::class.java)
        val request = AuthorizationRequest.Builder()
            .setRequestedScopes(listOf(Scope(GoogleAuthValidators.DRIVE_FILE_SCOPE)))
            .build()

        Identity.getAuthorizationClient(activity)
            .authorize(request)
            .addOnSuccessListener(activity) { result ->
                if (result.hasResolution()) {
                    if (!args.interactive) {
                        invoke.reject("AUTH_REQUIRED")
                        return@addOnSuccessListener
                    }
                    val pendingIntent = result.pendingIntent
                    if (pendingIntent == null) {
                        invoke.reject("OAUTH_FAILED: missing resolution intent")
                        return@addOnSuccessListener
                    }
                    val componentActivity = activity as? ComponentActivity
                    if (componentActivity == null) {
                        invoke.reject("OAUTH_FAILED: host activity does not support ActivityResultRegistry")
                        return@addOnSuccessListener
                    }

                    val key = "ash_google_auth_${launcherSeq.incrementAndGet()}"
                    var launcher: ActivityResultLauncher<IntentSenderRequest>? = null
                    launcher = componentActivity.activityResultRegistry.register(
                        key,
                        ActivityResultContracts.StartIntentSenderForResult(),
                    ) { activityResult ->
                        launcher?.unregister()
                        if (activityResult.resultCode != Activity.RESULT_OK) {
                            invoke.reject("OAUTH_CANCELLED")
                            return@register
                        }
                        try {
                            val resolved = Identity.getAuthorizationClient(activity)
                                .getAuthorizationResultFromIntent(activityResult.data)
                            resolveAuthorizationResult(invoke, resolved)
                        } catch (err: Exception) {
                            invoke.reject(
                                "OAUTH_FAILED: ${err.message ?: err.javaClass.simpleName}",
                            )
                        }
                    }

                    try {
                        val req = IntentSenderRequest.Builder(pendingIntent.intentSender).build()
                        launcher.launch(req)
                    } catch (err: Exception) {
                        launcher.unregister()
                        invoke.reject("OAUTH_FAILED: ${err.message ?: err.javaClass.simpleName}")
                    }
                } else {
                    resolveAuthorizationResult(invoke, result)
                }
            }
            .addOnFailureListener(activity) { err ->
                invoke.reject("OAUTH_FAILED: ${err.message ?: err.javaClass.simpleName}")
            }
    }

    private fun resolveAuthorizationResult(invoke: Invoke, result: AuthorizationResult) {
        val accessToken = result.accessToken
        if (accessToken.isNullOrBlank()) {
            invoke.reject("AUTH_REQUIRED")
            return
        }
        val nowMs = System.currentTimeMillis()
        // Play Services AuthorizationResult tokens are short-lived (~60m); refresh proactively at 50m.
        val expiresAtMs = nowMs + 50L * 60L * 1000L
        val email = result.toGoogleSignInAccount()?.email

        val ret = JSObject().apply {
            put("accessToken", accessToken)
            put("expiresAtMs", expiresAtMs)
            put("scope", GoogleAuthValidators.DRIVE_FILE_SCOPE)
            if (!email.isNullOrBlank()) {
                put("accountEmail", email)
            }
        }
        invoke.resolve(ret)
    }

    @Command
    fun googleApiRequest(invoke: Invoke) {
        val args = invoke.parseArgs(GoogleApiRequestArgs::class.java)
        val filesDir = activity.filesDir
        httpExecutor.execute {
            try {
                val method = GoogleAuthValidators.normalizeHttpMethod(args.method)
                val safeUrl = GoogleAuthValidators.validateGoogleHttpsUrl(args.url ?: "")
                val conn = (URL(safeUrl).openConnection() as? HttpsURLConnection)
                    ?: throw IllegalStateException("Expected HttpsURLConnection for Google API URL")

                conn.instanceFollowRedirects = false
                conn.connectTimeout = 30_000
                conn.readTimeout = 120_000
                conn.useCaches = false

                // Google REST APIs support POST + X-HTTP-Method-Override: PATCH uniformly across OEM stacks.
                if (method == "PATCH") {
                    conn.requestMethod = "POST"
                    conn.setRequestProperty("X-HTTP-Method-Override", "PATCH")
                } else {
                    conn.requestMethod = method
                }

                args.headersJson?.takeIf { it.isNotBlank() }?.let { rawHeaders ->
                    val arr = JSONArray(rawHeaders)
                    for (i in 0 until arr.length()) {
                        val obj = arr.getJSONObject(i)
                        val k = obj.optString("name", "")
                        val v = obj.optString("value", "")
                        if (k.isNotEmpty() && !k.contains('\r') && !k.contains('\n') && !v.contains('\r') && !v.contains('\n')) {
                            conn.setRequestProperty(k, v)
                        }
                    }
                }

                val bodyFile = args.bodyFilePath?.takeIf { it.isNotBlank() }?.let { raw ->
                    GoogleAuthValidators.resolveSafeInternalFile(filesDir, raw, "ash_data")
                }
                val bodyBytes = args.bodyBase64?.takeIf { it.isNotEmpty() }?.let { b64 ->
                    Base64.decode(b64, Base64.DEFAULT)
                }

                if (bodyFile != null) {
                    if (!bodyFile.isFile) {
                        throw IOException("Upload file does not exist")
                    }
                    val offset = requireNotNull(args.bodyOffset)
                    val len = requireNotNull(args.bodyLength)
                    require(offset >= 0 && len > 0 && offset <= bodyFile.length() - len)
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(len)
                    conn.outputStream.use { out ->
                        FileInputStream(bodyFile).use { input ->
                            val buf = ByteArray(64 * 1024)
                            input.channel.position(offset)
                            var remaining = len
                            while (remaining > 0) {
                                val read = input.read(buf, 0, minOf(remaining, buf.size.toLong()).toInt())
                                if (read <= 0) throw IOException("Unexpected EOF reading PDF")
                                out.write(buf, 0, read)
                                remaining -= read
                            }
                            out.flush()
                        }
                    }
                } else if (bodyBytes != null) {
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(bodyBytes.size)
                    conn.outputStream.use { out ->
                        out.write(bodyBytes)
                        out.flush()
                    }
                } else if (conn.requestMethod == "PUT") {
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(0)
                    conn.outputStream.close()
                }

                val status = conn.responseCode
                val responseStream = if (status in 200..299) {
                    conn.inputStream
                } else {
                    conn.errorStream
                }

                val headersArr = JSArray()
                for ((k, values) in conn.headerFields) {
                    if (k != null && values != null) {
                        for (v in values) {
                            headersArr.put(
                                JSObject().apply {
                                    put("name", k)
                                    put("value", v)
                                },
                            )
                        }
                    }
                }

                val destPathRaw = args.destFilePath?.takeIf { it.isNotBlank() }
                val bodyOutBase64 = if (destPathRaw != null && status in 200..299) {
                    val destFile = GoogleAuthValidators.resolveSafeInternalFile(
                        filesDir,
                        destPathRaw,
                        "ash_data/tmp",
                    )
                    val parentDir = destFile.parentFile
                    if (parentDir != null && !parentDir.exists() && !parentDir.mkdirs()) {
                        throw IOException("Cannot create download tmp directory")
                    }
                    val maxBytes = args.maxBytes?.coerceAtLeast(1L) ?: (2L * 1024L * 1024L * 1024L)
                    val reqId = args.progressRequestId?.takeIf { it.isNotBlank() }
                    val contentLen = conn.contentLengthLong.takeIf { it > 0L }
                    var partFile: File? = File(destFile.parentFile, ".part_${UUID.randomUUID()}")
                    try {
                        var total = 0L
                        var lastEmittedBytes = 0L
                        responseStream?.use { input ->
                            FileOutputStream(partFile).use { output ->
                                val buf = ByteArray(64 * 1024)
                                while (true) {
                                    val read = input.read(buf)
                                    if (read <= 0) break
                                    total += read.toLong()
                                    if (total > maxBytes) {
                                        throw IOException("HTTP download exceeded maxBytes limit")
                                    }
                                    output.write(buf, 0, read)
                                    if (reqId != null && shouldEmitDownloadProgress(total, lastEmittedBytes, false)) {
                                        lastEmittedBytes = total
                                        emitProgress(
                                            JSObject().apply {
                                                put("requestId", reqId)
                                                put("bytes", total)
                                                if (contentLen != null) {
                                                    put("totalBytes", contentLen)
                                                }
                                            },
                                        )
                                    }
                                }
                                output.fd.sync()
                            }
                        }
                        if (reqId != null && shouldEmitDownloadProgress(total, lastEmittedBytes, true)) {
                            emitProgress(
                                JSObject().apply {
                                    put("requestId", reqId)
                                    put("bytes", total)
                                    if (contentLen != null) {
                                        put("totalBytes", contentLen)
                                    }
                                },
                            )
                        }
                        if (destFile.exists()) {
                            destFile.delete()
                        }
                        if (partFile?.renameTo(destFile) != true) {
                            throw IOException("Cannot finalize downloaded file")
                        }
                        partFile = null
                    } finally {
                        partFile?.delete()
                    }
                    ""
                } else {
                    val cap = (args.maxBytes ?: GoogleAuthValidators.MAX_HTTP_RESPONSE_BYTES)
                        .coerceIn(1L, GoogleAuthValidators.MAX_HTTP_RESPONSE_BYTES)
                    val baos = ByteArrayOutputStream()
                    responseStream?.use { input ->
                        val buf = ByteArray(16 * 1024)
                        var total = 0L
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            total += read.toLong()
                            if (total > cap) {
                                throw IOException("HTTP response exceeded max memory budget")
                            }
                            baos.write(buf, 0, read)
                        }
                    }
                    Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                }

                conn.disconnect()

                val ret = JSObject().apply {
                    put("status", status)
                    put("headers", headersArr)
                    put("bodyBase64", bodyOutBase64)
                }
                invoke.resolve(ret)
            } catch (err: Exception) {
                invoke.reject("HTTP_ERROR: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }
}
