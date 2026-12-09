package app.anesthesiastudyhub.bridge

object SafValidators {
    const val MAX_IMPORT_ZIP_BYTES: Long = 64L * 1024L * 1024L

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
}
