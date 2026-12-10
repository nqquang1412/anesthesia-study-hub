package app.anesthesiastudyhub.bridge

object MediaCaptureValidators {
    const val MAX_FLASHCARD_IMAGE_BYTES: Long = 5L * 1024L * 1024L
    const val MAX_CAMERA_LONG_EDGE_PX: Int = 2048
    const val MAX_IMAGE_DIMENSION: Int = 8192

    private val PNG_MAGIC = byteArrayOf(
        0x89.toByte(),
        0x50,
        0x4E,
        0x47,
        0x0D,
        0x0A,
        0x1A,
        0x0A,
    )

    fun detectImageExtension(header: ByteArray): String? {
        if (header.size >= PNG_MAGIC.size) {
            var isPng = true
            for (i in PNG_MAGIC.indices) {
                if (header[i] != PNG_MAGIC[i]) {
                    isPng = false
                    break
                }
            }
            if (isPng) {
                return "png"
            }
        }

        if (header.size >= 3 &&
            header[0] == 0xFF.toByte() &&
            header[1] == 0xD8.toByte() &&
            header[2] == 0xFF.toByte()
        ) {
            return "jpg"
        }

        if (header.size >= 12 &&
            header[0] == 'R'.code.toByte() &&
            header[1] == 'I'.code.toByte() &&
            header[2] == 'F'.code.toByte() &&
            header[3] == 'F'.code.toByte() &&
            header[8] == 'W'.code.toByte() &&
            header[9] == 'E'.code.toByte() &&
            header[10] == 'B'.code.toByte() &&
            header[11] == 'P'.code.toByte()
        ) {
            return "webp"
        }

        return null
    }

    fun mimeTypeForExtension(ext: String): String? {
        return when (ext) {
            "png" -> "image/png"
            "jpg" -> "image/jpeg"
            "webp" -> "image/webp"
            else -> null
        }
    }

    fun computeSampleSize(
        width: Int,
        height: Int,
        maxEdge: Int = MAX_CAMERA_LONG_EDGE_PX,
    ): Int {
        if (width <= 0 || height <= 0 || maxEdge <= 0) {
            return 1
        }
        val longEdge = maxOf(width, height).toLong()
        var sampleSize = 1
        while (longEdge > maxEdge.toLong() * sampleSize.toLong() && sampleSize <= Int.MAX_VALUE / 2) {
            sampleSize *= 2
        }
        return sampleSize
    }

    fun isSupportedImageUriScheme(scheme: String?): Boolean {
        return scheme == "content"
    }

    fun isWithinImageSizeLimit(byteLength: Long): Boolean {
        return byteLength in 1L..MAX_FLASHCARD_IMAGE_BYTES
    }

    data class ExifOrientationTransform(
        val rotationDegrees: Int,
        val mirrorHorizontal: Boolean,
    )

    // Maps standard TIFF/EXIF orientation values (1..8) to Matrix ops (mirrorHorizontal first, then rotate CW).
    fun resolveExifTransform(orientation: Int): ExifOrientationTransform {
        return when (orientation) {
            2 -> ExifOrientationTransform(rotationDegrees = 0, mirrorHorizontal = true)
            3 -> ExifOrientationTransform(rotationDegrees = 180, mirrorHorizontal = false)
            4 -> ExifOrientationTransform(rotationDegrees = 180, mirrorHorizontal = true)
            5 -> ExifOrientationTransform(rotationDegrees = 270, mirrorHorizontal = true)
            6 -> ExifOrientationTransform(rotationDegrees = 90, mirrorHorizontal = false)
            7 -> ExifOrientationTransform(rotationDegrees = 90, mirrorHorizontal = true)
            8 -> ExifOrientationTransform(rotationDegrees = 270, mirrorHorizontal = false)
            else -> ExifOrientationTransform(rotationDegrees = 0, mirrorHorizontal = false)
        }
    }
}
