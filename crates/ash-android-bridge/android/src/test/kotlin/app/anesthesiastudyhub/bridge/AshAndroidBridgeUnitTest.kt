package app.anesthesiastudyhub.bridge

import android.app.UiModeManager
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AshAndroidBridgeUnitTest {
    @Test
    fun systemBarTone_uses_surface_and_preserves_legacy_theme_calls() {
        assertEquals("light", systemBarTone("light", null))
        assertEquals("dark", systemBarTone("dark", null))
        assertEquals("dark", systemBarTone("light", "dark"))
        assertEquals("light", systemBarTone("dark", "light"))
        assertEquals(null, systemBarTone("light", "unknown"))
        assertEquals(null, systemBarTone(null, "dark"))
        assertEquals(0xFFFBFCFD.toInt(), systemBarBackgroundColor("light"))
        assertEquals(0xFF10151C.toInt(), systemBarBackgroundColor("dark"))
        assertEquals(0xFF10151C.toInt(), systemBarBackgroundColor(null))
        assertEquals(UiModeManager.MODE_NIGHT_NO, applicationNightModeForTheme("light"))
        assertEquals(UiModeManager.MODE_NIGHT_YES, applicationNightModeForTheme("dark"))
        assertEquals(UiModeManager.MODE_NIGHT_YES, applicationNightModeForTheme(null))
        assertEquals(UiModeManager.MODE_NIGHT_YES, applicationNightModeForTheme("system"))
    }

    @Test
    fun uiPrefsStartup_matchesRustParityForValidMissingAndCorruptFiles() {
        assertEquals("light", parseStartupThemeFromPrefsJson("""{"version":1,"colorScheme":"light"}"""))
        assertEquals(
            "light",
            parseStartupThemeFromPrefsJson(
                """{"version":1,"colorScheme":"light","surfaceMode":"hybrid","readingSerif":true,"singleKeyShortcuts":false,"dailyReviewGoal":20,"pdfReadingTone":"sepia","osceViewMode":"rubric","other":"ignored","customStudyPresets":[{"id":"p1","category":"custom","name":"Mẫu 1","subtitle":"","badge":"5c","mode":"tutor","pool":"dueSrs","moduleExternalIds":["M1"],"lessonExternalIds":null,"difficulties":[1,5],"questionLimit":null,"examMinutes":30,"keepCaseOrder":true,"shuffle":false}]}""",
            ),
        )
        assertEquals("dark", parseStartupThemeFromPrefsJson("""{"version":1,"colorScheme":"dark"}"""))
        assertEquals("dark", parseStartupThemeFromPrefsJson("""{"version":1,"surfaceMode":"hybrid"}"""))

        for (corrupt in listOf(
            "",
            "{",
            "{}",
            """{"version":2,"colorScheme":"light"}""",
            """{"version":1.0,"colorScheme":"light"}""",
            """{"version":1,"colorScheme":"system"}""",
            """{"version":1,"colorScheme":null}""",
            """{"version":1,"colorScheme":"light","surfaceMode":"bad"}""",
            """{"version":1,"colorScheme":"light","readingSerif":"true"}""",
            """{"version":1,"colorScheme":"light","singleKeyShortcuts":null}""",
            """{"version":1,"colorScheme":"light","dailyReviewGoal":0}""",
            """{"version":1,"colorScheme":"light","dailyReviewGoal":null}""",
            """{"version":1,"colorScheme":"light","dailyReviewGoal":2.5}""",
            """{"version":1,"colorScheme":"light","pdfReadingTone":"black"}""",
            """{"version":1,"colorScheme":"light","osceViewMode":"invalid"}""",
            """{"version":1,"colorScheme":"light","customStudyPresets":[{}]}""",
            """{"version":1,"colorScheme":"light","customStudyPresets":[{"id":"p1","category":"custom","name":"A","subtitle":"","badge":"1","mode":"tutor","pool":"all","moduleExternalIds":[],"difficulties":[1],"questionLimit":0,"examMinutes":15,"keepCaseOrder":false,"shuffle":false}]}""",
            """{"version":1,"colorScheme":"light","customStudyPresets":[{"id":"p1","category":"custom","name":"A","subtitle":"","badge":"1","mode":"tutor","pool":"all","moduleExternalIds":[],"difficulties":[1],"examMinutes":15,"keepCaseOrder":false,"shuffle":false,"answers":[]}]}""",
            """{"version":1,"colorScheme":"light"} trailing""",
        )) {
            assertEquals("expected dark fallback for $corrupt", "dark", parseStartupThemeFromPrefsJson(corrupt))
        }

        val tmpDir = java.nio.file.Files.createTempDirectory("ash_ui_prefs_startup").toFile()
        try {
            val prefsFile = java.io.File(tmpDir, "ui-prefs.json")
            assertEquals("dark", readStartupThemeFromPrefsFile(prefsFile))
            prefsFile.writeText("""{"version":1,"colorScheme":"light"}""")
            assertEquals("light", readStartupThemeFromPrefsFile(prefsFile))
            prefsFile.writeText("{")
            assertEquals("dark", readStartupThemeFromPrefsFile(prefsFile))
            prefsFile.writeBytes(byteArrayOf(0xFF.toByte(), 0xFE.toByte(), 0x00))
            assertEquals("dark", readStartupThemeFromPrefsFile(prefsFile))
        } finally {
            tmpDir.deleteRecursively()
        }
    }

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
    fun safValidators_t14_backup_zip_allows_16gib_checks_reserve_and_cleans_tmp() {
        assertEquals(16L * 1024L * 1024L * 1024L, SafValidators.MAX_BACKUP_IMPORT_ZIP_BYTES)
        assertEquals(128L * 1024L * 1024L, SafValidators.SAF_BACKUP_RESERVE_BYTES)
        assertEquals(16L * 1024L * 1024L, SafValidators.SAF_STATFS_CHECK_INTERVAL_BYTES)

        assertTrue(SafValidators.isWithinBackupZipSizeLimit(100L * 1024L * 1024L))
        assertTrue(SafValidators.isWithinBackupZipSizeLimit(SafValidators.MAX_BACKUP_IMPORT_ZIP_BYTES))
        assertFalse(SafValidators.isWithinBackupZipSizeLimit(-1L))
        assertFalse(SafValidators.isWithinBackupZipSizeLimit(SafValidators.MAX_BACKUP_IMPORT_ZIP_BYTES + 1L))
        assertEquals(null, SafValidators.sanitizeDisplayName(null))

        val tmpDir = java.nio.file.Files.createTempDirectory("ash_saf_t14").toFile()
        try {
            // 1. Declared size unknown (null), valid stream succeeds with adequate headroom
            val payload = ByteArray(128 * 1024) { 0x42 }
            val (okFile, okBytes) = SafValidators.copyBackupStreamToTempAndPublish(
                openInput = { java.io.ByteArrayInputStream(payload) },
                declaredSize = null,
                targetDir = tmpDir,
                finalFileName = "backup_saf_ok.zip",
                availableBytesProvider = { SafValidators.SAF_BACKUP_RESERVE_BYTES + 64L * 1024L * 1024L },
                syncFd = false,
            )
            assertEquals(payload.size.toLong(), okBytes)
            assertTrue(okFile.isFile)
            assertFalse(java.io.File(tmpDir, "backup_saf_ok.zip.tmp").exists())

            // 2. Provider > 16 GiB rejected upfront without leaving .tmp
            var rejectedHuge = false
            try {
                SafValidators.copyBackupStreamToTempAndPublish(
                    openInput = { java.io.ByteArrayInputStream(ByteArray(10)) },
                    declaredSize = SafValidators.MAX_BACKUP_IMPORT_ZIP_BYTES + 1L,
                    targetDir = tmpDir,
                    finalFileName = "backup_saf_huge.zip",
                    availableBytesProvider = { 64L * 1024L * 1024L * 1024L },
                    syncFd = false,
                )
            } catch (_: IllegalStateException) {
                rejectedHuge = true
            }
            assertTrue(rejectedHuge)
            assertFalse(java.io.File(tmpDir, "backup_saf_huge.zip").exists())
            assertFalse(java.io.File(tmpDir, "backup_saf_huge.zip.tmp").exists())

            // 3. Unknown SIZE (null) + provider exhaustion below 128 MiB reserve mid-stream cleans .tmp
            var reads = 0
            val streamExceedsReserve = object : java.io.InputStream() {
                override fun read(): Int = 1
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    reads += 1
                    java.util.Arrays.fill(b, off, off + len, 0x55.toByte())
                    return len
                }
            }
            var calls = 0
            var abortedReserve = false
            try {
                SafValidators.copyBackupStreamToTempAndPublish(
                    openInput = { streamExceedsReserve },
                    declaredSize = null,
                    targetDir = tmpDir,
                    finalFileName = "backup_saf_exhausted.zip",
                    availableBytesProvider = {
                        calls += 1
                        when {
                            calls <= 2 -> SafValidators.SAF_BACKUP_RESERVE_BYTES + 128L * 1024L
                            else -> SafValidators.SAF_BACKUP_RESERVE_BYTES - 1L
                        }
                    },
                    checkIntervalBytes = 64L * 1024L,
                    syncFd = false,
                )
            } catch (_: java.io.IOException) {
                abortedReserve = true
            }
            assertTrue(abortedReserve)
            assertFalse(java.io.File(tmpDir, "backup_saf_exhausted.zip").exists())
            assertFalse(java.io.File(tmpDir, "backup_saf_exhausted.zip.tmp").exists())

            // 4. Provider lied (declared 128 bytes, actual stream exceeds custom cap 1 KiB) -> aborts & cleans .tmp
            var abortedLiedCap = false
            try {
                SafValidators.copyBackupStreamToTempAndPublish(
                    openInput = { java.io.ByteArrayInputStream(ByteArray(2048)) },
                    declaredSize = 128L,
                    targetDir = tmpDir,
                    finalFileName = "backup_saf_lied.zip",
                    availableBytesProvider = { SafValidators.SAF_BACKUP_RESERVE_BYTES + 10L * 1024L * 1024L },
                    maxBytes = 1024L,
                    syncFd = false,
                )
            } catch (_: IllegalStateException) {
                abortedLiedCap = true
            }
            assertTrue(abortedLiedCap)
            assertFalse(java.io.File(tmpDir, "backup_saf_lied.zip").exists())
            assertFalse(java.io.File(tmpDir, "backup_saf_lied.zip.tmp").exists())
        } finally {
            tmpDir.deleteRecursively()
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
