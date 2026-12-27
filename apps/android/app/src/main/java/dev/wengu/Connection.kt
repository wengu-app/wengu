package dev.wengu

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import org.json.JSONObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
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
data class Head(val space: String, val rev: Long, val tip: String, val mediaBytes: Long? = null, val capabilities: List<String> = emptyList())

suspend fun MobileEngine.checkHead(body: String, previous: Head?): Head {
    val command = org.json.JSONObject().put("op", "head").put("body", body)
    if (previous != null) command.put("previous", org.json.JSONObject(wire.encodeToString(previous)))
    return try { decode(request(command)) }
    catch (e: IllegalStateException) { throw ProbeError(e.message ?: "无法检查资料库版本") }
}

class ProbeError(val description: String) : Exception(description)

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
data class Connection(val address: String, val token: String, val head: Head, val email: String? = null, val enabled: Boolean = false) {
    val database: String get() {
        if (email == null) return "library.sqlite"
        check(head.space.matches(Regex("[a-f0-9]{32}")))
        return "account-${head.space}.sqlite"
    }
}

private const val official = "https://app.wengu.dev"

private fun exchangeHttp(server: String, method: String, path: String, data: String?, account: Connection?, files: BlobFiles? = null): Pair<JSONObject, String?> {
    val blob = Regex("blobs/[a-f0-9]{64}").matches(path)
    val auth = path in listOf("auth/register", "auth/login", "auth/logout")
    require(blob || auth || path == "blobs/batch" || path == "head" || path == "commits" || Regex("commits/[1-9][0-9]*").matches(path))
    val http = origin(server).resolve("/api/v1/$path").toURL().openConnection() as HttpsURLConnection
    try {
        http.instanceFollowRedirects = false
        http.useCaches = false
        http.connectTimeout = 15000
        http.readTimeout = 120000
        http.requestMethod = method
        http.setRequestProperty("Content-Type", if (blob) "application/octet-stream" else "application/json")
        if (auth || account?.email != null) {
            require(server == official)
            http.setRequestProperty("Origin", official)
            if (account != null) {
                http.setRequestProperty("Cookie", "__Host-wengu=${account.token}")
                http.setRequestProperty("X-Wengu-Space", account.head.space)
            }
        } else http.setRequestProperty("Authorization", "Bearer ${requireNotNull(account).token}")
        val hash = path.substringAfter('/')
        if (blob && method == "PUT") {
            val source = requireNotNull(files).file(hash)
            files.verify(source, hash)
            http.doOutput = true
            http.setFixedLengthStreamingMode(source.length())
            source.inputStream().use { input -> http.outputStream.use { input.copyTo(it, 65536) } }
        } else if (data != null) {
            val bytes = data.encodeToByteArray()
            http.doOutput = true
            http.setFixedLengthStreamingMode(bytes.size)
            http.outputStream.use { it.write(bytes) }
        }
        val code = http.responseCode
        val payload = when {
            code == 507 -> http.errorStream?.bufferedReader()?.use { it.readLine() }.orEmpty()
            method == "HEAD" || code !in 200..299 || code == 204 -> ""
            blob -> { http.inputStream.use { requireNotNull(files).download(it, hash) }; "" }
            else -> http.inputStream.use { it.readBytes() }.decodeToString(throwOnInvalidSequence = true)
        }
        return JSONObject().put("status", code).put("body", payload) to http.getHeaderField("Set-Cookie")
    } finally { http.disconnect() }
}

suspend fun authenticate(email: String, password: String, register: Boolean): Connection = withContext(Dispatchers.IO) {
    val path = if (register) "auth/register" else "auth/login"
    val (response, cookie) = exchangeHttp(official, "POST", path,
        JSONObject().put("email", email.trim()).put("password", password).toString(), null)
    when (response.getInt("status")) {
        200 -> Unit
        409 -> error("邮箱已注册")
        429 -> error("请求过于频繁，请稍后再试")
        400 -> error("请检查邮箱和密码，密码至少 10 个字符")
        else -> error("登录失败，请检查邮箱和密码")
    }
    val profile = JSONObject(response.getString("body"))
    val space = profile.getString("space")
    val session = cookie?.substringBefore(';')?.substringAfter("__Host-wengu=", "") ?: ""
    require(space.matches(Regex("[a-f0-9]{32}")) && session.startsWith("$space."))
    Connection(official, session, Head(space, 0, ""), profile.getString("email"), true)
}

suspend fun logout(connection: Connection) = withContext(Dispatchers.IO) {
    if (connection.email != null) {
        val response = exchangeHttp(official, "POST", "auth/logout", "{}", connection).first
        check(response.getInt("status") in listOf(204, 401)) { "退出失败，请检查网络" }
    }
}

suspend fun MobileEngine.synchronize(connection: Connection): Connection {
    val step = exchange(connection, false)
    return connection.copy(head = decode(step.getJSONObject("head").toString()), enabled = true)
}

suspend fun MobileEngine.exchange(connection: Connection, hydration: Boolean) = withContext(Dispatchers.IO) {
    val initial = if (hydration) JSONObject().put("op", "hydrate").put("batch", "blobs-batch" in connection.head.capabilities)
        else JSONObject().put("op", "sync").put("space", connection.head.space)
    var step = JSONObject(request(initial))
    while (step.has("request")) {
        val command = step.getJSONObject("request")
        val path = command.getString("path")
        val response = exchangeHttp(connection.address, command.getString("method"), path,
            if (command.has("body")) command.getString("body") else null, connection, files).first
        step = JSONObject(request(JSONObject().put("op", if (hydration) "resumeHydration" else "resume").put("response", response)))
    }
    step
}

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

// A revision is a notification only. The engine verifies history via GET head.
fun Connection.revisions() = callbackFlow<Long> {
    val http = origin(address).resolve("/api/v1/events").toURL().openConnection() as HttpsURLConnection
    val reader = launch(Dispatchers.IO) {
        try {
            http.instanceFollowRedirects = false
            http.useCaches = false
            http.connectTimeout = 15000
            http.readTimeout = 45000
            http.setRequestProperty("Accept", "text/event-stream")
            if (email == null) http.setRequestProperty("Authorization", "Bearer $token")
            else {
                require(address == official)
                http.setRequestProperty("Origin", official)
                http.setRequestProperty("Cookie", "__Host-wengu=$token")
                http.setRequestProperty("X-Wengu-Space", head.space)
            }
            if (http.responseCode == 200) http.inputStream.bufferedReader().use { stream ->
                while (true) {
                    val line = stream.readLine() ?: break
                    if (line.startsWith("data: ")) line.drop(6).toLongOrNull()?.let { trySend(it) }
                }
            }
        } catch (_: java.io.IOException) {
            // Retry after a foreground backoff. Local changes stay in the journal.
        } finally { channel.close() }
    }
    awaitClose { http.disconnect(); reader.cancel() }
}.flowOn(Dispatchers.IO)
