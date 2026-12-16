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
    fun isSupportedDocumentUri_requires_content_scheme_and_local_authority() {
        assertTrue(SafValidators.isSupportedDocumentUri("content", "com.android.externalstorage.documents"))
        assertTrue(SafValidators.isSupportedDocumentUri("content", "com.android.providers.downloads.documents"))
        assertTrue(SafValidators.isSupportedDocumentUri("content", "com.android.providers.media.documents"))

        assertFalse(SafValidators.isSupportedDocumentUri("file", "com.android.externalstorage.documents"))
        assertFalse(SafValidators.isSupportedDocumentUri("http", "com.android.externalstorage.documents"))
        assertFalse(SafValidators.isSupportedDocumentUri(null, "com.android.externalstorage.documents"))
        assertFalse(SafValidators.isSupportedDocumentUri("", "com.android.externalstorage.documents"))
        assertFalse(SafValidators.isSupportedDocumentUri("content", "com.google.android.apps.docs.storage"))
        assertFalse(SafValidators.isSupportedDocumentUri("content", null))
        assertFalse(SafValidators.isSupportedDocumentUri("content", ""))
    }

    @Test
    fun safValidators_enforces_zip_import_size_cap_and_mime_list() {
        assertEquals(64L * 1024L * 1024L, SafValidators.MAX_IMPORT_ZIP_BYTES)
        assertTrue(SafValidators.ZIP_IMPORT_MIME_TYPES.contains("application/zip"))
        assertTrue(SafValidators.ZIP_IMPORT_MIME_TYPES.contains("application/x-zip-compressed"))

        assertTrue(SafValidators.isWithinZipSizeLimit(0L))
        assertTrue(SafValidators.isWithinZipSizeLimit(1024L))
        assertTrue(SafValidators.isWithinZipSizeLimit(SafValidators.MAX_IMPORT_ZIP_BYTES))
        assertTrue(SafValidators.isWithinSizeLimit(512L, 1024L))
        assertTrue(SafValidators.isWithinSizeLimit(1024L, 1024L))

        assertFalse(SafValidators.isWithinZipSizeLimit(-1L))
        assertFalse(SafValidators.isWithinZipSizeLimit(SafValidators.MAX_IMPORT_ZIP_BYTES + 1L))
        assertFalse(SafValidators.isWithinSizeLimit(1025L, 1024L))
        assertFalse(SafValidators.isWithinSizeLimit(0L, -1L))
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

    @Test
    fun mediaCaptureValidators_checks_size_magic_and_camera_sample_size() {
        assertEquals(5L * 1024L * 1024L, MediaCaptureValidators.MAX_FLASHCARD_IMAGE_BYTES)
        assertEquals(2048, MediaCaptureValidators.MAX_CAMERA_LONG_EDGE_PX)

        // Magic byte detection for PNG, JPEG, WebP
        val pngHeader = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00)
        assertEquals("png", MediaCaptureValidators.detectImageExtension(pngHeader))

        val jpegHeader = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte())
        assertEquals("jpg", MediaCaptureValidators.detectImageExtension(jpegHeader))

        val webpHeader = "RIFF\u0010\u0000\u0000\u0000WEBP".toByteArray(Charsets.ISO_8859_1)
        assertEquals("webp", MediaCaptureValidators.detectImageExtension(webpHeader))

        // Reject fake or truncated headers
        assertEquals(null, MediaCaptureValidators.detectImageExtension(byteArrayOf()))
        assertEquals(null, MediaCaptureValidators.detectImageExtension("NOT_AN_IMAGE".toByteArray()))
        assertEquals(null, MediaCaptureValidators.detectImageExtension(byteArrayOf(0xFF.toByte(), 0xD8.toByte())))
        assertEquals(null, MediaCaptureValidators.detectImageExtension("RIFF1234WAVE".toByteArray()))

        // Camera sample size scales down large edges to <= 2048
        assertEquals(1, MediaCaptureValidators.computeSampleSize(1200, 900, 2048))
        assertEquals(1, MediaCaptureValidators.computeSampleSize(2048, 1536, 2048))
        assertEquals(2, MediaCaptureValidators.computeSampleSize(4000, 3000, 2048))
        assertEquals(2, MediaCaptureValidators.computeSampleSize(4096, 2048, 2048))
        assertEquals(4, MediaCaptureValidators.computeSampleSize(4097, 3072, 2048))
        assertEquals(4, MediaCaptureValidators.computeSampleSize(8000, 6000, 2048))
        assertEquals(1, MediaCaptureValidators.computeSampleSize(0, 100, 2048))

        // URI scheme and size limits
        assertTrue(MediaCaptureValidators.isSupportedImageUriScheme("content"))
        assertFalse(MediaCaptureValidators.isSupportedImageUriScheme("file"))
        assertFalse(MediaCaptureValidators.isSupportedImageUriScheme("http"))
        assertFalse(MediaCaptureValidators.isSupportedImageUriScheme("https"))
        assertFalse(MediaCaptureValidators.isSupportedImageUriScheme(null))

        assertTrue(MediaCaptureValidators.isWithinImageSizeLimit(1L))
        assertTrue(MediaCaptureValidators.isWithinImageSizeLimit(MediaCaptureValidators.MAX_FLASHCARD_IMAGE_BYTES))
        assertFalse(MediaCaptureValidators.isWithinImageSizeLimit(0L))
        assertFalse(MediaCaptureValidators.isWithinImageSizeLimit(-1L))
        assertFalse(MediaCaptureValidators.isWithinImageSizeLimit(MediaCaptureValidators.MAX_FLASHCARD_IMAGE_BYTES + 1L))
    }

    @Test
    fun resolveExifTransform_mapsAllStandardExifOrientations() {
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(0, false),
            MediaCaptureValidators.resolveExifTransform(0),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(0, false),
            MediaCaptureValidators.resolveExifTransform(1),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(0, true),
            MediaCaptureValidators.resolveExifTransform(2),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(180, false),
            MediaCaptureValidators.resolveExifTransform(3),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(180, true),
            MediaCaptureValidators.resolveExifTransform(4),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(270, true),
            MediaCaptureValidators.resolveExifTransform(5),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(90, false),
            MediaCaptureValidators.resolveExifTransform(6),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(90, true),
            MediaCaptureValidators.resolveExifTransform(7),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(270, false),
            MediaCaptureValidators.resolveExifTransform(8),
        )
        assertEquals(
            MediaCaptureValidators.ExifOrientationTransform(0, false),
            MediaCaptureValidators.resolveExifTransform(99),
        )
    }

    @Test
    fun googleAuthValidators_enforces_strict_google_hosts_methods_and_internal_paths() {
        assertEquals(
            "https://oauth2.googleapis.com/token",
            GoogleAuthValidators.validateGoogleHttpsUrl("https://oauth2.googleapis.com/token"),
        )
        assertEquals(
            "https://www.googleapis.com/drive/v3/files?fields=id",
            GoogleAuthValidators.validateGoogleHttpsUrl("https://WWW.GOOGLEAPIS.COM/drive/v3/files?fields=id"),
        )

        for (bad in listOf(
            "",
            "http://oauth2.googleapis.com/token",
            "https://evil.example.com/drive/v3/files",
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://www.googleapis.com:8443/drive/v3/files",
            "https://user@www.googleapis.com/drive/v3/files",
            "https://www.googleapis.com/drive/v3/files#frag",
            "https://www.googleapis.com\\bad",
        )) {
            var rejected = false
            try {
                GoogleAuthValidators.validateGoogleHttpsUrl(bad)
            } catch (_: IllegalArgumentException) {
                rejected = true
            }
            assertTrue("expected rejection for $bad", rejected)
        }

        assertEquals("PATCH", GoogleAuthValidators.normalizeHttpMethod("patch"))
        var badMethodRejected = false
        try {
            GoogleAuthValidators.normalizeHttpMethod("TRACE")
        } catch (_: IllegalArgumentException) {
            badMethodRejected = true
        }
        assertTrue(badMethodRejected)

        val tmpFilesDir = java.nio.file.Files.createTempDirectory("ash_bridge_test").toFile()
        try {
            val ashData = java.io.File(tmpFilesDir, "ash_data").apply { mkdirs() }
            val validFile = java.io.File(ashData, "tmp/test.zip")
            val resolved = GoogleAuthValidators.resolveSafeInternalFile(tmpFilesDir, validFile.absolutePath)
            assertEquals(validFile.canonicalFile, resolved)

            var escaped = false
            try {
                GoogleAuthValidators.resolveSafeInternalFile(
                    tmpFilesDir,
                    java.io.File(tmpFilesDir, "outside.zip").absolutePath,
                )
            } catch (_: SecurityException) {
                escaped = true
            }
            assertTrue(escaped)
        } finally {
            tmpFilesDir.deleteRecursively()
        }

        assertEquals("a_b_backup_demo.zip", GoogleAuthValidators.sanitizeZipExportFilename("a/b\\backup_demo"))
    }

    @Test
    fun safValidators_isAllowedExternalUrl_matchesRustAllowlistAndBlocksUnsafeSchemes() {
        assertEquals(2048, SafValidators.MAX_EXTERNAL_URL_BYTES)

        assertTrue(SafValidators.isAllowedExternalUrl("https://example.org/ref?id=1"))
        assertTrue(SafValidators.isAllowedExternalUrl("HTTP://pubmed.ncbi.nlm.nih.gov/123"))
        assertTrue(SafValidators.isAllowedExternalUrl("mailto:doctor@example.org"))
        assertTrue(SafValidators.isAllowedExternalUrl("  https://asa.org/guidelines  "))

        for (bad in listOf(
            null,
            "",
            "   ",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "content://com.android.externalstorage.documents/1",
            "intent:#Intent;end",
            "https://example.org/with space",
            "https://example.org/\nline",
            "https://example.org/\rline",
            "https://example.org/\"quote",
            "https://example.org/'sq",
            "https://example.org/<tag>",
            "https:///relative",
            "https://?query",
            "https://#frag",
            "mailto:no-at-sign",
            "mailto:@domain.com",
            "mailto:user@a@b.com",
            "https://example.org/" + "a".repeat(2040),
        )) {
            assertFalse("expected rejection for $bad", SafValidators.isAllowedExternalUrl(bad))
        }
    }

    @Test
    fun safValidators_sanitizeDisplayName_stripsPathsAndBlankValues() {
        assertEquals("Miller 9e.pdf", SafValidators.sanitizeDisplayName("Miller 9e.pdf"))
        assertEquals("Barash.pdf", SafValidators.sanitizeDisplayName("folder/sub\\Barash.pdf"))
        assertEquals("Barash 8e.pdf", SafValidators.sanitizeDisplayName("  Barash 8e.pdf  "))

        for (blank in listOf(null, "", "   ", ".", "..", "dir/")) {
            assertEquals(null, SafValidators.sanitizeDisplayName(blank))
        }
    }

    @Test
    fun googleAuthPlugin_downloadProgressThrottleEmitsAt256KiBAndCompletion() {
        assertFalse(AshGoogleAuthPlugin.shouldEmitDownloadProgress(0L, 0L, false))
        assertFalse(AshGoogleAuthPlugin.shouldEmitDownloadProgress(0L, 0L, true))
        assertFalse(AshGoogleAuthPlugin.shouldEmitDownloadProgress(64L * 1024L, 0L, false))
        assertTrue(AshGoogleAuthPlugin.shouldEmitDownloadProgress(64L * 1024L, 0L, true))
        assertFalse(AshGoogleAuthPlugin.shouldEmitDownloadProgress(262_143L, 0L, false))
        assertTrue(AshGoogleAuthPlugin.shouldEmitDownloadProgress(262_144L, 0L, false))
        assertFalse(AshGoogleAuthPlugin.shouldEmitDownloadProgress(262_144L, 262_144L, true))
        assertTrue(AshGoogleAuthPlugin.shouldEmitDownloadProgress(300_000L, 262_144L, true))
    }
}
