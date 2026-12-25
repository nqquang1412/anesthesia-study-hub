package app.anesthesiastudyhub.bridge

import android.app.Activity
import org.junit.Assert.assertEquals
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
}
