package app.anesthesiastudyhub.bridge

import java.io.File
import java.io.IOException

object GoogleAuthValidators {
    const val DRIVE_FILE_SCOPE: String = "https://www.googleapis.com/auth/drive.file"
    const val MAX_HTTP_RESPONSE_BYTES: Long = 32L * 1024L * 1024L

    val ALLOWED_GOOGLE_HOSTS: Set<String> = setOf(
        "oauth2.googleapis.com",
        "www.googleapis.com",
    )

    val ALLOWED_HTTP_METHODS: Set<String> = setOf(
        "GET",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
    )

    fun validateGoogleHttpsUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty() ||
            trimmed.any { it.isISOControl() || it.isWhitespace() } ||
            trimmed.contains('\\') ||
            trimmed.contains('@') ||
            trimmed.contains('#')
        ) {
            throw IllegalArgumentException("Unsafe or malformed sync URL rejected")
        }

        if (!trimmed.startsWith("https://")) {
            throw IllegalArgumentException("Only HTTPS URLs on allowlisted Google hosts are permitted")
        }

        val rest = trimmed.substring("https://".length)
        var splitIdx = rest.length
        for (i in rest.indices) {
            val ch = rest[i]
            if (ch == '/' || ch == '?') {
                splitIdx = i
                break
            }
        }
        val authority = rest.substring(0, splitIdx)
        val tail = rest.substring(splitIdx)

        if (authority.isEmpty() || authority.contains(':')) {
            throw IllegalArgumentException("Invalid Google API host authority")
        }

        val hostLower = authority.lowercase()
        if (hostLower !in ALLOWED_GOOGLE_HOSTS) {
            throw IllegalArgumentException("Disallowed sync host: $hostLower")
        }

        val normalizedTail = when {
            tail.isEmpty() -> "/"
            tail.startsWith('?') -> "/$tail"
            else -> tail
        }
        return "https://$hostLower$normalizedTail"
    }

    fun normalizeHttpMethod(rawMethod: String?): String {
        val clean = rawMethod?.trim()?.uppercase()
            ?: throw IllegalArgumentException("Missing HTTP method")
        if (clean !in ALLOWED_HTTP_METHODS) {
            throw IllegalArgumentException("Unsupported HTTP method: $clean")
        }
        return clean
    }

    fun resolveSafeInternalFile(
        filesDir: File,
        rawPath: String,
        requiredRelativeSubdir: String = "ash_data",
    ): File {
        val trimmed = rawPath.trim()
        if (trimmed.isEmpty() || trimmed.contains('\u0000')) {
            throw IllegalArgumentException("Invalid empty internal file path")
        }

        val allowedBase = File(filesDir, requiredRelativeSubdir).canonicalFile
        val candidate = File(trimmed).canonicalFile
        val basePath = allowedBase.toPath()
        val candidatePath = candidate.toPath()
        if (!candidatePath.startsWith(basePath) || candidatePath == basePath) {
            throw SecurityException("Path escapes allowed internal directory: $requiredRelativeSubdir")
        }
        return candidate
    }

    fun sanitizeZipExportFilename(rawName: String?): String {
        val trimmed = rawName?.trim().orEmpty()
        val base = trimmed
            .replace('/', '_')
            .replace('\\', '_')
            .replace('\u0000', '_')
            .trim('.')
        val stem = if (base.isEmpty()) "anesthesia_study_hub" else base
        val ensured = if (stem.lowercase().endsWith(".zip")) stem else "$stem.zip"
        if (ensured.length > 180) {
            throw IOException("Suggested ZIP filename too long")
        }
        return ensured
    }
}
