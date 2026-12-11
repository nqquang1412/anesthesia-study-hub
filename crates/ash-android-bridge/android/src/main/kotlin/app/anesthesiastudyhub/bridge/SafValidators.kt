package app.anesthesiastudyhub.bridge

object SafValidators {
    const val MAX_IMPORT_ZIP_BYTES: Long = 64L * 1024L * 1024L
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
