package dev.wengu

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.net.URI
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class Head(val space: String, val rev: Long, val tip: String)

suspend fun MobileEngine.checkHead(body: String, previous: Head?): Head {
    val command = org.json.JSONObject().put("op", "head").put("body", body)
    if (previous != null) command.put("previous", org.json.JSONObject(wire.encodeToString(previous)))
    return try { decode(request(command)) }
    catch (e: IllegalStateException) { throw ProbeError(e.message ?: "无法检查资料库版本") }
}

class ProbeError(val description: String) : Exception()

fun origin(input: String): URI {
    val uri = runCatching { URI(input.trim()) }.getOrNull()
    if (uri == null || !uri.scheme.equals("https", true) || uri.host.isNullOrEmpty() ||
        uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null ||
        uri.rawPath !in listOf("", "/") || (uri.port != -1 && uri.port !in 1..65535)) {
        throw ProbeError("请填写 HTTPS 根地址。")
    }
    return uri
}

@Serializable
class Connection(val address: String, val token: String, val head: Head)

suspend fun MobileEngine.verify(address: String, token: String, previous: Head?): Connection {
    val root = origin(address)
    val key = token.trim()
    if (key.isEmpty() || key.any { it.code !in 33..126 }) throw ProbeError("请检查访问密钥。")
    val http = root.resolve("/api/v1/head").toURL().openConnection() as HttpsURLConnection
    try {
        http.instanceFollowRedirects = false
        http.useCaches = false
        http.connectTimeout = 12000
        http.readTimeout = 12000
        http.setRequestProperty("Authorization", "Bearer $key")
        when (val code = http.responseCode) {
            200 -> Unit
            401, 403 -> throw ProbeError("请检查访问密钥。")
            else -> throw ProbeError("服务器返回 HTTP $code，请检查地址。")
        }
        val bytes = ByteArray(4097)
        var size = 0
        http.inputStream.use { stream ->
            while (size < bytes.size) {
                val n = stream.read(bytes, size, bytes.size - size)
                if (n == -1) break
                size += n
            }
        }
        if (size > 4096) throw ProbeError("未收到有效的温故资料库信息。")
        val body = try { bytes.decodeToString(0, size, throwOnInvalidSequence = true) }
            catch (_: java.nio.charset.CharacterCodingException) { throw ProbeError("资料库版本编码无效。") }
        val head = checkHead(body, previous)
        return Connection(root.toString().trimEnd('/'), key, head)
    } finally {
        http.disconnect()
    }
}

// Only the ciphertext leaves the Keystore-backed encryption boundary.
class Vault(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "connection.bin"))
    private val alias = "dev.wengu.connection"
    private fun key(): SecretKey {
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keys.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }

    fun save(connection: Connection) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        require(cipher.iv.size == 12)
        val encrypted = cipher.iv + cipher.doFinal(Json.encodeToString(connection).encodeToByteArray())
        val stream = file.startWrite()
        try {
            stream.write(encrypted)
            file.finishWrite(stream)
        } catch (e: Exception) {
            file.failWrite(stream)
            throw e
        }
    }

    fun load(): Connection? {
        if (!file.baseFile.exists()) return null
        val bytes = file.readFully()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        return Json.decodeFromString<Connection>(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString())
    }

    fun clear() {
        file.delete()
        check(!file.baseFile.exists())
    }
}
