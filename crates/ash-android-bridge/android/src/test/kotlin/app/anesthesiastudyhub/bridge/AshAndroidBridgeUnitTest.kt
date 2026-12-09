package app.anesthesiastudyhub.bridge

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AshAndroidBridgeUnitTest {
    @Test
    fun isLocalDocumentAuthority_accepts_local_and_rejects_cloud_providers() {
        assertTrue(SafValidators.isLocalDocumentAuthority("com.android.externalstorage.documents"))
        assertTrue(SafValidators.isLocalDocumentAuthority("com.android.providers.downloads.documents"))
        assertTrue(SafValidators.isLocalDocumentAuthority("com.android.providers.media.documents"))

        assertFalse(SafValidators.isLocalDocumentAuthority("com.google.android.apps.docs.storage"))
        assertFalse(SafValidators.isLocalDocumentAuthority("com.microsoft.skydrive.content.StorageAccessProvider"))
        assertFalse(SafValidators.isLocalDocumentAuthority("com.dropbox.android.FileCache"))
        assertFalse(SafValidators.isLocalDocumentAuthority(""))
    }

    @Test
    fun safValidators_enforces_zip_import_size_cap_and_mime_list() {
        assertEquals(64L * 1024L * 1024L, SafValidators.MAX_IMPORT_ZIP_BYTES)
        assertTrue(SafValidators.ZIP_IMPORT_MIME_TYPES.contains("application/zip"))
        assertTrue(SafValidators.ZIP_IMPORT_MIME_TYPES.contains("application/x-zip-compressed"))

        assertTrue(SafValidators.isWithinZipSizeLimit(0L))
        assertTrue(SafValidators.isWithinZipSizeLimit(1024L))
        assertTrue(SafValidators.isWithinZipSizeLimit(SafValidators.MAX_IMPORT_ZIP_BYTES))

        assertFalse(SafValidators.isWithinZipSizeLimit(-1L))
        assertFalse(SafValidators.isWithinZipSizeLimit(SafValidators.MAX_IMPORT_ZIP_BYTES + 1L))
    }

    @Test
    fun sealedEnvelopeCodec_roundTrips_and_rejects_corrupted_prefix() {
        val iv = ByteArray(12) { idx -> (idx + 1).toByte() }
        val ciphertext = byteArrayOf(10, 20, 30, 40, 50, 60)
        val packed = SealedEnvelopeCodec.pack(iv, ciphertext)
        assertTrue(packed.startsWith("v1:"))

        val (unpackedIv, unpackedCipher) = SealedEnvelopeCodec.unpack(packed)
        assertArrayEquals(iv, unpackedIv)
        assertArrayEquals(ciphertext, unpackedCipher)

        var threwOnMissingPrefix = false
        try {
            SealedEnvelopeCodec.unpack("v0:AAAA")
        } catch (_: IllegalArgumentException) {
            threwOnMissingPrefix = true
        }
        assertTrue(threwOnMissingPrefix)

        var threwOnTruncated = false
        try {
            SealedEnvelopeCodec.unpack("v1:AQID")
        } catch (_: IllegalArgumentException) {
            threwOnTruncated = true
        }
        assertTrue(threwOnTruncated)
    }
}
