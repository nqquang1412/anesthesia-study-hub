package app.anesthesiastudyhub.bridge

import android.app.Activity
import java.io.File
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SafPickerRecoveryTest {
    @Before
    fun setUp() {
        PendingSafNoticeStore.clear()
    }

    @Test
    fun resultOkAfterRecreateRecordsOnceAndTakeClearsAtomically() {
        val first = SafPickerTracker()
        first.onStarted("ash_saf_1", SafPickerKind.BACKUP_RESTORE)
        val saved = first.stateToSave()
        assertEquals("ash_saf_1" to "backup_restore", saved)
        first.onDestroy()

        val recreated = SafPickerTracker()
        var unregisters = 0
        var callback: ((Int) -> Unit)? = null
        recreated.restore(
            requestKey = saved!!.first,
            kindWireId = saved.second,
            register = { key, onResultCode ->
                assertEquals("ash_saf_1", key)
                callback = onResultCode
                { unregisters++ }
            },
            onRecoveredOk = { PendingSafNoticeStore.record(it) },
            okResultCode = Activity.RESULT_OK,
        )
        assertNull(PendingSafNoticeStore.take())
        callback!!.invoke(Activity.RESULT_OK)
        // Gọi lại lần hai phải bị bỏ qua hoàn toàn.
        callback!!.invoke(Activity.RESULT_OK)
        assertEquals(1, unregisters)
        assertNull(recreated.stateToSave())
        assertEquals(SafPickerKind.BACKUP_RESTORE, PendingSafNoticeStore.take())
        assertNull(PendingSafNoticeStore.take())
    }

    @Test
    fun synchronousDeliveryDuringRegisterRecordsOnceAndUnregistersImmediately() {
        val recreated = SafPickerTracker()
        var unregisters = 0
        var recorded = 0
        recreated.restore(
            requestKey = "ash_saf_sync",
            kindWireId = SafPickerKind.BACKUP_EXPORT.wireId,
            register = { _, onResultCode ->
                onResultCode(Activity.RESULT_OK)
                val unregister: () -> Unit = { unregisters++ }
                unregister
            },
            onRecoveredOk = {
                recorded++
                PendingSafNoticeStore.record(it)
            },
            okResultCode = Activity.RESULT_OK,
        )
        assertEquals(1, recorded)
        assertEquals(1, unregisters)
        assertNull(recreated.stateToSave())
        assertEquals(SafPickerKind.BACKUP_EXPORT, PendingSafNoticeStore.take())
        assertNull(PendingSafNoticeStore.take())
    }

    @Test
    fun resultCanceledAfterRecreateRemainsSilent() {
        val recreated = SafPickerTracker()
        var unregisters = 0
        var callback: ((Int) -> Unit)? = null
        recreated.restore(
            requestKey = "ash_saf_cancel",
            kindWireId = SafPickerKind.PDF_IMPORT.wireId,
            register = { _, onResultCode ->
                callback = onResultCode
                { unregisters++ }
            },
            onRecoveredOk = { PendingSafNoticeStore.record(it) },
            okResultCode = Activity.RESULT_OK,
        )
        callback!!.invoke(Activity.RESULT_CANCELED)
        assertEquals(1, unregisters)
        assertNull(recreated.stateToSave())
        assertNull(PendingSafNoticeStore.take())
    }

    @Test
    fun settledBeforeSaveDoesNotSaveKeyOrEmitFalseNotice() {
        val tracker = SafPickerTracker()
        tracker.onStarted("ash_saf_running", SafPickerKind.BACKUP_EXPORT)
        // Kết quả vừa tới: đánh dấu đã nhận trước khi bắt đầu ghi/nhập.
        tracker.onSettled("ash_saf_running")
        assertNull(tracker.stateToSave())
        tracker.onDestroy()
        assertNull(PendingSafNoticeStore.take())
    }

    @Test
    fun settledWithDifferentKeyDoesNotClearCurrentActiveWait() {
        val tracker = SafPickerTracker()
        tracker.onStarted("ash_saf_new", SafPickerKind.QBANK_IMPORT)
        tracker.onSettled("ash_saf_old")
        assertEquals("ash_saf_new" to "qbank_import", tracker.stateToSave())
    }

    @Test
    fun multipleRecreatesBeforeResultPreserveSavedKeyAndDeliverOnce() {
        val first = SafPickerTracker()
        first.onStarted("ash_saf_multi", SafPickerKind.SYNC_IMPORT)
        val saved1 = first.stateToSave()!!
        first.onDestroy()

        val second = SafPickerTracker()
        var secondUnregisters = 0
        var secondCallback: ((Int) -> Unit)? = null
        second.restore(
            requestKey = saved1.first,
            kindWireId = saved1.second,
            register = { _, onResultCode ->
                secondCallback = onResultCode
                { secondUnregisters++ }
            },
            onRecoveredOk = { PendingSafNoticeStore.record(it) },
            okResultCode = Activity.RESULT_OK,
        )
        val saved2 = second.stateToSave()!!
        assertEquals(saved1, saved2)
        second.onDestroy()
        assertEquals(1, secondUnregisters)
        assertNull(PendingSafNoticeStore.take())

        val third = SafPickerTracker()
        var thirdUnregisters = 0
        var thirdCallback: ((Int) -> Unit)? = null
        third.restore(
            requestKey = saved2.first,
            kindWireId = saved2.second,
            register = { _, onResultCode ->
                thirdCallback = onResultCode
                { thirdUnregisters++ }
            },
            onRecoveredOk = { PendingSafNoticeStore.record(it) },
            okResultCode = Activity.RESULT_OK,
        )
        thirdCallback!!.invoke(Activity.RESULT_OK)
        assertEquals(1, thirdUnregisters)
        assertEquals(SafPickerKind.SYNC_IMPORT, PendingSafNoticeStore.take())
        assertNull(PendingSafNoticeStore.take())
        // Callback muộn trên Activity cũ không ghi đè hoặc kích hoạt lại.
        secondCallback!!.invoke(Activity.RESULT_OK)
        assertNull(PendingSafNoticeStore.take())
    }

    @Test
    fun startingNewPickerClearsStaleRestoredWaitAndOldNotice() {
        PendingSafNoticeStore.record(SafPickerKind.BACKUP_RESTORE)
        val tracker = SafPickerTracker()
        var staleUnregisters = 0
        tracker.restore(
            requestKey = "ash_saf_stale",
            kindWireId = SafPickerKind.SYNC_EXPORT.wireId,
            register = { _, _ -> { staleUnregisters++ } },
            onRecoveredOk = { PendingSafNoticeStore.record(it) },
            okResultCode = Activity.RESULT_OK,
        )
        tracker.onStarted("ash_saf_fresh", SafPickerKind.PDF_IMPORT) {
            PendingSafNoticeStore.clear()
        }
        assertEquals(1, staleUnregisters)
        assertNull(PendingSafNoticeStore.take())
        assertEquals("ash_saf_fresh" to "pdf_import", tracker.stateToSave())
    }

    @Test
    fun invalidOrMissingSavedStateIsIgnored() {
        val tracker = SafPickerTracker()
        var registerCalls = 0
        for ((key, kind) in listOf(
            null to "backup_restore",
            "" to "backup_restore",
            "   " to "backup_restore",
            "ash_saf_1" to null,
            "ash_saf_1" to "unknown_kind",
        )) {
            tracker.restore(
                requestKey = key,
                kindWireId = kind,
                register = { _, _ ->
                    registerCalls++
                    {}
                },
                onRecoveredOk = { PendingSafNoticeStore.record(it) },
                okResultCode = Activity.RESULT_OK,
            )
        }
        assertEquals(0, registerCalls)
        assertNull(tracker.stateToSave())
        assertNull(PendingSafNoticeStore.take())
        assertTrue(SafPickerKind.entries.size == 8)
    }

    @Test
    fun flashcardPickAndCaptureRecoverOnceOnOkAndRunSettledCallbackOnCancel() {
        for (kind in listOf(SafPickerKind.FLASHCARD_IMAGE_PICK, SafPickerKind.FLASHCARD_IMAGE_CAPTURE)) {
            PendingSafNoticeStore.clear()
            val tracker = SafPickerTracker()
            var callback: ((Int) -> Unit)? = null
            var settledCalls = 0
            tracker.restore(
                requestKey = "ash_media_${kind.wireId}_ok",
                kindWireId = kind.wireId,
                register = { _, onResultCode ->
                    callback = onResultCode
                    {}
                },
                onRecoveredOk = { PendingSafNoticeStore.record(it) },
                onRecoveredSettled = { settledKind, _ ->
                    assertEquals(kind, settledKind)
                    settledCalls++
                },
                okResultCode = Activity.RESULT_OK,
            )
            callback!!.invoke(Activity.RESULT_OK)
            assertEquals(1, settledCalls)
            assertEquals(kind, PendingSafNoticeStore.take())
            assertNull(PendingSafNoticeStore.take())

            // Hủy chọn/chụp: im lặng nhưng vẫn gọi onRecoveredSettled để dọn tệp tạm camera.
            var cancelCb: ((Int) -> Unit)? = null
            var cancelSettled = 0
            tracker.restore(
                requestKey = "ash_media_${kind.wireId}_cancel",
                kindWireId = kind.wireId,
                register = { _, onResultCode ->
                    cancelCb = onResultCode
                    {}
                },
                onRecoveredOk = { PendingSafNoticeStore.record(it) },
                onRecoveredSettled = { settledKind, code ->
                    assertEquals(kind, settledKind)
                    assertEquals(Activity.RESULT_CANCELED, code)
                    cancelSettled++
                },
                okResultCode = Activity.RESULT_OK,
            )
            cancelCb!!.invoke(Activity.RESULT_CANCELED)
            assertEquals(1, cancelSettled)
            assertNull(PendingSafNoticeStore.take())
        }
    }

    @Test
    fun cameraTempFilesCleansOnlyStaleAppTempFilesAndProtectsInFlight() {
        val tempDir = java.nio.file.Files.createTempDirectory("ash_cam_test").toFile()
        try {
            val stale1 = java.io.File(tempDir, "ash_cam_stale1.jpg").apply { writeBytes(byteArrayOf(1, 2, 3)) }
            val stale2 = java.io.File(tempDir, "ash_cam_stale2.jpg").apply { writeBytes(byteArrayOf(4, 5)) }
            val inFlight = java.io.File(tempDir, "ash_cam_inflight.jpg").apply { writeBytes(byteArrayOf(6, 7)) }
            val currentNew = java.io.File(tempDir, "ash_cam_current.jpg").apply { writeBytes(byteArrayOf(8, 9)) }
            val unrelated = java.io.File(tempDir, "user_photo.jpg").apply { writeBytes(byteArrayOf(10, 11)) }

            CameraTempFiles.markInFlight(inFlight.name)
            try {
                CameraTempFiles.cleanupStale(tempDir, excludeFileName = currentNew.name)
                assertTrue(!stale1.exists())
                assertTrue(!stale2.exists())
                assertTrue(inFlight.exists())
                assertTrue(currentNew.exists())
                assertTrue(unrelated.exists())
            } finally {
                CameraTempFiles.unmarkInFlight(inFlight.name)
            }

            CameraTempFiles.cleanupStale(tempDir)
            assertTrue(!inFlight.exists())
            assertTrue(!currentNew.exists())
            assertTrue(unrelated.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun launchFirstAvailableIntentFallsBackOnActivityNotFound() {
        val attempts = mutableListOf<String>()
        launchFirstAvailableIntent(listOf("photo_picker", "open_document")) { candidate ->
            attempts.add(candidate)
            if (candidate == "photo_picker") {
                throw android.content.ActivityNotFoundException("no photo picker")
            }
        }
        assertEquals(listOf("photo_picker", "open_document"), attempts)
    }

    @Test
    fun pendingSafNoticeStoreTracksHasPendingAcrossRecordTakeAndClear() {
        PendingSafNoticeStore.clear()
        assertTrue(!PendingSafNoticeStore.hasPending())
        PendingSafNoticeStore.record(SafPickerKind.FLASHCARD_IMAGE_PICK)
        assertTrue(PendingSafNoticeStore.hasPending())
        assertEquals(SafPickerKind.FLASHCARD_IMAGE_PICK, PendingSafNoticeStore.take())
        assertTrue(!PendingSafNoticeStore.hasPending())
    }

    @Test
    fun stagedMediaSessionRecreateMidStagingDeletesFileRejectsAndRecordsNoticeOnce() {
        val tempDir = java.nio.file.Files.createTempDirectory("ash_stage_recreate").toFile()
        try {
            val destFile = File(tempDir, "${StagedMediaTempFiles.PREFIX}${UUID.randomUUID()}.jpg")
                .apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
            val notices = mutableListOf<SafPickerKind>()
            var delivered = 0
            var rejected = 0

            val session = StagedMediaSession(
                kind = SafPickerKind.FLASHCARD_IMAGE_PICK,
                isHostAlive = { true },
                onRecordNotice = {
                    notices.add(it)
                    PendingSafNoticeStore.record(it)
                },
            )
            assertFalse(session.isClosed)

            session.onHostDestroyed(changingConfigurations = true)
            assertTrue(session.isClosed)
            assertEquals(listOf(SafPickerKind.FLASHCARD_IMAGE_PICK), notices)

            val ok = session.completeOrCleanup(
                destFile = destFile,
                hostChangingConfigurations = { true },
                deliver = { delivered++ },
                rejectClosed = { rejected++ },
            )
            assertFalse(ok)
            assertFalse(destFile.exists())
            assertEquals(0, delivered)
            assertEquals(1, rejected)
            assertEquals(1, notices.size)
            assertEquals(SafPickerKind.FLASHCARD_IMAGE_PICK, PendingSafNoticeStore.take())
            assertNull(PendingSafNoticeStore.take())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun stagedMediaSessionChangingConfigurationsAtCompleteDeletesFileAndRecordsNoticeOnce() {
        val tempDir = java.nio.file.Files.createTempDirectory("ash_stage_config").toFile()
        try {
            val destFile = File(tempDir, "${StagedMediaTempFiles.PREFIX}${UUID.randomUUID()}.jpg")
                .apply { writeBytes(byteArrayOf(5, 6, 7)) }
            val notices = mutableListOf<SafPickerKind>()
            var delivered = 0
            var rejected = 0

            val session = StagedMediaSession(
                kind = SafPickerKind.FLASHCARD_IMAGE_CAPTURE,
                isHostAlive = { true },
                onRecordNotice = {
                    notices.add(it)
                    PendingSafNoticeStore.record(it)
                },
            )

            val ok = session.completeOrCleanup(
                destFile = destFile,
                hostChangingConfigurations = { true },
                deliver = { delivered++ },
                rejectClosed = { rejected++ },
            )
            assertFalse(ok)
            assertTrue(session.isClosed)
            assertFalse(destFile.exists())
            assertEquals(0, delivered)
            assertEquals(1, rejected)
            assertEquals(listOf(SafPickerKind.FLASHCARD_IMAGE_CAPTURE), notices)

            // ON_DESTROY đến muộn sau completeOrCleanup không được ghi notice lần thứ hai.
            session.onHostDestroyed(changingConfigurations = true)
            assertEquals(1, notices.size)
            assertEquals(SafPickerKind.FLASHCARD_IMAGE_CAPTURE, PendingSafNoticeStore.take())
            assertNull(PendingSafNoticeStore.take())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun stagedMediaSessionHostClosedTrulyDeletesFileWithoutNotice() {
        val tempDir = java.nio.file.Files.createTempDirectory("ash_stage_closed").toFile()
        try {
            val destA = File(tempDir, "${StagedMediaTempFiles.PREFIX}${UUID.randomUUID()}.png")
                .apply { writeBytes(byteArrayOf(9, 10)) }
            val notices = mutableListOf<SafPickerKind>()
            var delivered = 0
            var rejected = 0

            val sessionA = StagedMediaSession(
                kind = SafPickerKind.FLASHCARD_IMAGE_PICK,
                isHostAlive = { false },
                onRecordNotice = {
                    notices.add(it)
                    PendingSafNoticeStore.record(it)
                },
            )
            sessionA.onHostDestroyed(changingConfigurations = false)
            assertTrue(sessionA.isClosed)
            val okA = sessionA.completeOrCleanup(
                destFile = destA,
                hostChangingConfigurations = { false },
                deliver = { delivered++ },
                rejectClosed = { rejected++ },
            )
            assertFalse(okA)
            assertFalse(destA.exists())
            assertEquals(0, delivered)
            assertEquals(1, rejected)
            assertTrue(notices.isEmpty())
            assertNull(PendingSafNoticeStore.take())

            val destB = File(tempDir, "${StagedMediaTempFiles.PREFIX}${UUID.randomUUID()}.webp")
                .apply { writeBytes(byteArrayOf(11, 12)) }
            val sessionB = StagedMediaSession(
                kind = SafPickerKind.FLASHCARD_IMAGE_CAPTURE,
                isHostAlive = { false },
                onRecordNotice = {
                    notices.add(it)
                    PendingSafNoticeStore.record(it)
                },
            )
            val okB = sessionB.completeOrCleanup(
                destFile = destB,
                hostChangingConfigurations = { false },
                deliver = { delivered++ },
                rejectClosed = { rejected++ },
            )
            assertFalse(okB)
            assertFalse(destB.exists())
            assertEquals(0, delivered)
            assertEquals(2, rejected)
            assertTrue(notices.isEmpty())
            assertNull(PendingSafNoticeStore.take())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun stagedMediaSessionAliveDeliversKeepsFileAndSubsequentDestroyEmitsNoFalseNotice() {
        val tempDir = java.nio.file.Files.createTempDirectory("ash_stage_alive").toFile()
        try {
            val destFile = File(tempDir, "${StagedMediaTempFiles.PREFIX}${UUID.randomUUID()}.jpg")
                .apply { writeBytes(byteArrayOf(13, 14, 15)) }
            val notices = mutableListOf<SafPickerKind>()
            var delivered = 0
            var rejected = 0

            val session = StagedMediaSession(
                kind = SafPickerKind.FLASHCARD_IMAGE_PICK,
                isHostAlive = { true },
                onRecordNotice = {
                    notices.add(it)
                    PendingSafNoticeStore.record(it)
                },
            )

            val ok = session.completeOrCleanup(
                destFile = destFile,
                hostChangingConfigurations = { false },
                deliver = { delivered++ },
                rejectClosed = { rejected++ },
            )
            assertTrue(ok)
            assertTrue(destFile.exists())
            assertEquals(1, delivered)
            assertEquals(0, rejected)
            assertTrue(notices.isEmpty())

            // Activity xoay/tạo lại sau khi đã bàn giao không được ghi notice giả.
            session.onHostDestroyed(changingConfigurations = true)
            assertFalse(session.isClosed)
            assertTrue(notices.isEmpty())
            assertNull(PendingSafNoticeStore.take())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun stagedMediaTempFilesCleansOnlyStaleOwnedFilesAndProtectsRestoreAndInFlight() {
        val parentDir = java.nio.file.Files.createTempDirectory("ash_media_tmp_test").toFile()
        try {
            val missingDir = File(parentDir, "missing_tmp")
            StagedMediaTempFiles.cleanupStale(missingDir, maxAgeMs = 0L)
            assertFalse(missingDir.exists())

            val u1 = UUID.randomUUID().toString()
            val u2 = UUID.randomUUID().toString()
            val u3 = UUID.randomUUID().toString()
            val u4 = UUID.randomUUID().toString()
            val u5 = UUID.randomUUID().toString()
            val u6 = UUID.randomUUID().toString()
            val u7 = UUID.randomUUID().toString()
            val u8 = UUID.randomUUID().toString()
            val u9 = UUID.randomUUID().toString()

            assertTrue(StagedMediaTempFiles.isOwnedMediaStageFileName("media_stage_$u1.jpg"))
            assertTrue(StagedMediaTempFiles.isOwnedMediaStageFileName("media_stage_$u1.png"))
            assertTrue(StagedMediaTempFiles.isOwnedMediaStageFileName("media_stage_$u1.webp"))
            assertTrue(StagedMediaTempFiles.isOwnedMediaStageFileName("media_stage_$u1.part"))
            assertTrue(StagedMediaTempFiles.isOwnedMediaStageFileName("media_stage_$u1.jpg.part"))
            assertTrue(StagedMediaTempFiles.isOwnedMediaStageFileName("$u1.png"))
            assertTrue(StagedMediaTempFiles.isOwnedMediaStageFileName("$u1.jpg.part"))

            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("pending_restore"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("pending_restore_state.json"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("pending_restore_$u1.jpg"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("backup_saf_$u7.zip"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("pre_restore_rollback_$u9"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("restore_stage_$u1"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("backup_stage_$u1"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("rescue_active"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("recovery_verify_$u1"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("preflight_db_$u1"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("drive_book_$u1.pdf"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("ash_backup_export_$u1.zip"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("ash_sync_export_$u1.zip"))
            assertFalse(StagedMediaTempFiles.isOwnedMediaStageFileName("user_photo.jpg"))

            val tmpDir = File(parentDir, "tmp").apply { mkdirs() }
            val nowMs = 1_700_000_000_000L
            val staleMs = nowMs - StagedMediaTempFiles.DEFAULT_STALE_MAX_AGE_MS - 5_000L
            val freshMs = nowMs - 60_000L

            fun createTimedFile(name: String, modifiedMs: Long): File =
                File(tmpDir, name).apply {
                    writeBytes(byteArrayOf(1, 2, 3))
                    setLastModified(modifiedMs)
                }

            val staleMediaJpg = createTimedFile("media_stage_$u1.jpg", staleMs)
            val staleMediaPart = createTimedFile("media_stage_$u2.jpg.part", staleMs)
            val staleLegacyPng = createTimedFile("$u3.png", staleMs)
            val staleLegacyPart = createTimedFile("$u4.part", staleMs)
            val freshMediaWebp = createTimedFile("media_stage_$u5.webp", freshMs)
            val inFlightStale = createTimedFile("media_stage_$u6.jpg", staleMs)

            val pendingRestore = createTimedFile("pending_restore", staleMs)
            val pendingRestoreJson = createTimedFile("pending_restore_state.json", staleMs)
            val backupSafZip = createTimedFile("backup_saf_$u7.zip", staleMs)
            val userPhoto = createTimedFile("user_photo.jpg", staleMs)
            val rescueActiveDir = File(tmpDir, "rescue_active").apply { mkdirs() }
            val rescueArchiveDir = File(tmpDir, "rescue_archive_$u8").apply { mkdirs() }
            val rollbackDir = File(tmpDir, "pre_restore_rollback_$u9").apply { mkdirs() }

            StagedMediaTempFiles.markInFlight(inFlightStale.name)
            try {
                StagedMediaTempFiles.cleanupStale(
                    tmpDir = tmpDir,
                    nowMs = nowMs,
                    maxAgeMs = StagedMediaTempFiles.DEFAULT_STALE_MAX_AGE_MS,
                )
                assertFalse(staleMediaJpg.exists())
                assertFalse(staleMediaPart.exists())
                assertFalse(staleLegacyPng.exists())
                assertFalse(staleLegacyPart.exists())

                assertTrue(freshMediaWebp.exists())
                assertTrue(inFlightStale.exists())
                assertTrue(pendingRestore.exists())
                assertTrue(pendingRestoreJson.exists())
                assertTrue(backupSafZip.exists())
                assertTrue(userPhoto.exists())
                assertTrue(rescueActiveDir.exists())
                assertTrue(rescueArchiveDir.exists())
                assertTrue(rollbackDir.exists())

                // Khởi động lạnh (maxAgeMs = 0): dọn tệp sở hữu chưa quá hạn nhưng vẫn bảo vệ inFlight và tệp hệ thống.
                StagedMediaTempFiles.cleanupStale(tmpDir = tmpDir, nowMs = nowMs, maxAgeMs = 0L)
                assertFalse(freshMediaWebp.exists())
                assertTrue(inFlightStale.exists())
                assertTrue(pendingRestore.exists())
                assertTrue(pendingRestoreJson.exists())
                assertTrue(backupSafZip.exists())
                assertTrue(userPhoto.exists())
                assertTrue(rescueActiveDir.exists())
                assertTrue(rescueArchiveDir.exists())
                assertTrue(rollbackDir.exists())
            } finally {
                StagedMediaTempFiles.unmarkInFlight(inFlightStale.name)
            }

            StagedMediaTempFiles.cleanupStale(tmpDir = tmpDir, nowMs = nowMs, maxAgeMs = 0L)
            assertFalse(inFlightStale.exists())
            assertTrue(pendingRestore.exists())
            assertTrue(pendingRestoreJson.exists())
            assertTrue(backupSafZip.exists())
            assertTrue(userPhoto.exists())
            assertTrue(rescueActiveDir.exists())
            assertTrue(rescueArchiveDir.exists())
            assertTrue(rollbackDir.exists())
        } finally {
            parentDir.deleteRecursively()
        }
    }
}
