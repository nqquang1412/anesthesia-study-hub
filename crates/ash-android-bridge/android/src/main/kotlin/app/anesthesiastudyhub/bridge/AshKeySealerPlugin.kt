package app.anesthesiastudyhub.bridge

import android.app.Activity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
internal class SealSecretArgs {
    var alias: String? = null
    var plaintext: String? = null
}

@InvokeArg
internal class UnsealSecretArgs {
    var alias: String? = null
    var envelope: String? = null
}

@TauriPlugin
class AshKeySealerPlugin(private val activity: Activity) : Plugin(activity) {
    private fun getOrCreateKey(alias: String): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keyStore.getKey(alias, null) as? SecretKey
        if (existing != null) {
            return existing
        }
        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    @Command
    fun sealSecret(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SealSecretArgs::class.java)
            val alias = args.alias?.trim()
            val plaintext = args.plaintext
            if (alias.isNullOrEmpty() || plaintext == null) {
                invoke.reject("Thiếu alias hoặc plaintext để niêm phong")
                return
            }

            val secretKey = getOrCreateKey(alias)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
            val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
            val envelope = SealedEnvelopeCodec.pack(cipher.iv, ciphertext)

            val ret = JSObject().apply {
                put("envelope", envelope)
            }
            invoke.resolve(ret)
        } catch (err: Exception) {
            invoke.reject("Lỗi niêm phong AndroidKeyStore: ${err.message ?: err.javaClass.simpleName}")
        }
    }

    @Command
    fun unsealSecret(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(UnsealSecretArgs::class.java)
            val alias = args.alias?.trim()
            val envelope = args.envelope
            if (alias.isNullOrEmpty() || envelope.isNullOrEmpty()) {
                invoke.reject("Thiếu alias hoặc envelope để giải niêm phong")
                return
            }

            val (iv, ciphertext) = try { SealedEnvelopeCodec.unpack(envelope) } catch (_: IllegalArgumentException) {
                return invoke.reject("Tệp niêm phong không hợp lệ.", "SECRET_INVALID")
            }
            val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val secretKey = keyStore.getKey(alias, null) as? SecretKey
            if (secretKey == null) {
                invoke.reject("Không tìm thấy khóa niêm phong.", "SECRET_INVALID")
                return
            }

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
            val plaintext = String(cipher.doFinal(ciphertext), Charsets.UTF_8)

            val ret = JSObject().apply {
                put("plaintext", plaintext)
            }
            invoke.resolve(ret)
        } catch (err: Exception) {
            if (err is javax.crypto.AEADBadTagException || err is android.security.keystore.KeyPermanentlyInvalidatedException) {
                return invoke.reject("Tệp hoặc khóa niêm phong không hợp lệ.", "SECRET_INVALID")
            }
            invoke.reject("Chưa thể giải niêm phong. Vui lòng thử lại.")
        }
    }
}
