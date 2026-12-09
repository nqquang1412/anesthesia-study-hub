package app.anesthesiastudyhub.bridge

object SafValidators {
    private val LOCAL_AUTHORITIES = setOf(
        "com.android.externalstorage.documents",
        "com.android.providers.downloads.documents",
        "com.android.providers.media.documents",
    )

    fun isLocalDocumentAuthority(authority: String): Boolean {
        return authority in LOCAL_AUTHORITIES
    }
}
