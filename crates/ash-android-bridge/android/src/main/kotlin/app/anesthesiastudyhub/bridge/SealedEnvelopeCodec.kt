package app.anesthesiastudyhub.bridge

import java.util.Base64

object SealedEnvelopeCodec {
    private const val PREFIX = "v1:"
    private const val IV_LEN = 12

    fun pack(iv: ByteArray, ciphertext: ByteArray): String {
        require(iv.size == IV_LEN) { "IV must be exactly $IV_LEN bytes" }
        require(ciphertext.isNotEmpty()) { "Ciphertext must not be empty" }
        val combined = ByteArray(IV_LEN + ciphertext.size)
        System.arraycopy(iv, 0, combined, 0, IV_LEN)
        System.arraycopy(ciphertext, 0, combined, IV_LEN, ciphertext.size)
        val encoded = Base64.getEncoder().encodeToString(combined)
        return "$PREFIX$encoded"
    }

    fun unpack(payload: String): Pair<ByteArray, ByteArray> {
        require(payload.startsWith(PREFIX)) { "Missing envelope version prefix" }
        val encoded = payload.substring(PREFIX.length)
        require(encoded.isNotEmpty()) { "Empty envelope payload" }
        val combined = Base64.getDecoder().decode(encoded)
        require(combined.size > IV_LEN) { "Truncated envelope payload" }
        val iv = combined.copyOfRange(0, IV_LEN)
        val ciphertext = combined.copyOfRange(IV_LEN, combined.size)
        return iv to ciphertext
    }
}
