package app.anesthesiastudyhub.bridge

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream

object SafValidators {
    const val MAX_IMPORT_ZIP_BYTES: Long = 64L * 1024L * 1024L
    const val MAX_BACKUP_IMPORT_ZIP_BYTES: Long = 16L * 1024L * 1024L * 1024L
    const val SAF_BACKUP_RESERVE_BYTES: Long = 128L * 1024L * 1024L
    const val SAF_STATFS_CHECK_INTERVAL_BYTES: Long = 16L * 1024L * 1024L
    const val MAX_EXTERNAL_URL_BYTES: Int = 2048

    val ZIP_IMPORT_MIME_TYPES: List<String> = listOf(
        "application/zip",
        "application/x-zip-compressed",
    )

    private val LOCAL_AUTHORITIES = setOf(
        "com.android.externalstorage.documents",
        "com.android.providers.downloads.documents",
        "com.android.providers.media.documents",
    )

    fun isLocalDocumentAuthority(authority: String): Boolean {
        return authority in LOCAL_AUTHORITIES
    }

    fun isSupportedDocumentUri(scheme: String?, authority: String?): Boolean {
        return scheme == "content" && isLocalDocumentAuthority(authority ?: "")
    }

    fun isWithinSizeLimit(byteLength: Long, maxBytes: Long): Boolean {
        return maxBytes >= 0L && byteLength in 0L..maxBytes
    }

    fun isWithinZipSizeLimit(byteLength: Long): Boolean {
        return isWithinSizeLimit(byteLength, MAX_IMPORT_ZIP_BYTES)
    }

    fun isWithinBackupZipSizeLimit(byteLength: Long): Boolean {
        return isWithinSizeLimit(byteLength, MAX_BACKUP_IMPORT_ZIP_BYTES)
    }

    /**
     * Streams a backup `.zip` from SAF into `<targetDir>/<finalFileName>.tmp`, enforcing a hard
     * [maxBytes] cap with `Long` arithmetic and checking free disk headroom before start and at
     * least every [checkIntervalBytes] so [reserveBytes] (`128 MiB`) is never consumed (`5.8`, `T14`).
     * Deletes `.tmp` in `finally` on any failure before publishing atomically.
     */
    fun copyBackupStreamToTempAndPublish(
        openInput: () -> InputStream,
        declaredSize: Long?,
        targetDir: File,
        finalFileName: String,
        availableBytesProvider: () -> Long,
        maxBytes: Long = MAX_BACKUP_IMPORT_ZIP_BYTES,
        reserveBytes: Long = SAF_BACKUP_RESERVE_BYTES,
        checkIntervalBytes: Long = SAF_STATFS_CHECK_INTERVAL_BYTES,
        syncFd: Boolean = true,
    ): Pair<File, Long> {
        require(maxBytes >= 0L) { "maxBytes must be non-negative" }
        require(reserveBytes >= 0L) { "reserveBytes must be non-negative" }
        require(checkIntervalBytes > 0L) { "checkIntervalBytes must be positive" }
        require(
            finalFileName.isNotEmpty() &&
                !finalFileName.contains('/') &&
                !finalFileName.contains('\\') &&
                finalFileName != "." &&
                finalFileName != "..",
        ) {
            "finalFileName must be a single path segment"
        }

        val normalizedDeclaredSize = declaredSize?.takeIf { it >= 0L }
        if (normalizedDeclaredSize != null) {
            if (!isWithinSizeLimit(normalizedDeclaredSize, maxBytes)) {
                val limitGiB = maxBytes / (1024L * 1024L * 1024L)
                throw IllegalStateException("Tệp sao lưu vượt quá giới hạn tối đa ${limitGiB} GiB")
            }
            val initialAvail = availableBytesProvider()
            if (normalizedDeclaredSize > Long.MAX_VALUE - reserveBytes ||
                initialAvail < normalizedDeclaredSize + reserveBytes
            ) {
                throw IOException("Không đủ dung lượng trống để chép tệp sao lưu (cần giữ dự phòng 128 MiB)")
            }
        } else {
            val initialAvail = availableBytesProvider()
            if (initialAvail < reserveBytes) {
                throw IOException("Không đủ dung lượng trống để chép tệp sao lưu (cần giữ dự phòng 128 MiB)")
            }
        }

        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw IOException("Không thể tạo thư mục tạm để tiếp nhận tệp sao lưu")
        }

        val destFile = File(targetDir, finalFileName)
        var tmpFile: File? = File(targetDir, "$finalFileName.tmp")
        try {
            var totalBytes = 0L
            var availAtLastCheck = availableBytesProvider()
            var bytesSinceCheck = 0L
            val buffer = ByteArray(64 * 1024)

            openInput().use { input ->
                FileOutputStream(tmpFile).use { output ->
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        val chunk = read.toLong()
                        if (chunk > Long.MAX_VALUE - totalBytes ||
                            !isWithinSizeLimit(totalBytes + chunk, maxBytes)
                        ) {
                            val limitGiB = maxBytes / (1024L * 1024L * 1024L)
                            throw IllegalStateException("Tệp sao lưu vượt quá giới hạn tối đa ${limitGiB} GiB")
                        }

                        if (bytesSinceCheck + chunk >= checkIntervalBytes ||
                            bytesSinceCheck + chunk > availAtLastCheck - reserveBytes
                        ) {
                            availAtLastCheck = availableBytesProvider()
                            bytesSinceCheck = 0L
                        }
                        if (availAtLastCheck < reserveBytes ||
                            bytesSinceCheck + chunk > availAtLastCheck - reserveBytes
                        ) {
                            throw IOException("Hết dung lượng trống trong lúc sao chép tệp sao lưu (bảo vệ 128 MiB dự phòng)")
                        }

                        output.write(buffer, 0, read)
                        totalBytes += chunk
                        bytesSinceCheck += chunk
                    }
                    output.flush()
                    if (syncFd) {
                        output.fd.sync()
                    }
                }
            }

            if (destFile.exists()) {
                throw IOException("Tệp đích tạm đã tồn tại")
            }
            if (tmpFile?.renameTo(destFile) != true) {
                throw IOException("Không thể hoàn tất lưu tệp sao lưu vào kho tạm nội bộ")
            }
            tmpFile = null
            return destFile to totalBytes
        } finally {
            tmpFile?.delete()
        }
    }

    fun isAllowedExternalUrl(rawUrl: String?): Boolean {
        val trimmed = rawUrl?.trim() ?: return false
        if (trimmed.isEmpty() || trimmed.toByteArray(Charsets.UTF_8).size > MAX_EXTERNAL_URL_BYTES) {
            return false
        }
        for (ch in trimmed) {
            val code = ch.code
            if (code < 0x20 || code == 0x7F || ch.isWhitespace() || ch == '"' || ch == '\'' || ch == '<' || ch == '>') {
                return false
            }
        }

        val lower = trimmed.lowercase()
        val httpRest = when {
            lower.startsWith("https://") -> lower.removePrefix("https://")
            lower.startsWith("http://") -> lower.removePrefix("http://")
            else -> null
        }
        if (httpRest != null) {
            val first = httpRest.firstOrNull() ?: return false
            return first != '/' && first != '?' && first != '#'
        }

        if (lower.startsWith("mailto:")) {
            val addrPart = lower.removePrefix("mailto:").substringBefore('?')
            val atIdx = addrPart.indexOf('@')
            if (atIdx <= 0) {
                return false
            }
            val domain = addrPart.substring(atIdx + 1)
            return domain.isNotEmpty() && !domain.contains('@')
        }

        return false
    }

    fun sanitizeDisplayName(rawName: String?): String? {
        val raw = rawName ?: return null
        val trimmed = raw.replace('\u0000', ' ').trim()
        if (trimmed.isEmpty() || trimmed.endsWith('/') || trimmed.endsWith('\\')) {
            return null
        }
        val lastSep = maxOf(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
        val base = (if (lastSep >= 0) trimmed.substring(lastSep + 1) else trimmed).trim()
        if (base.isEmpty() || base == "." || base == ".." || base.any { it.code < 0x20 || it.code == 0x7F }) {
            return null
        }
        return base
    }
}
