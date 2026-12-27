package dev.wengu

import android.util.Base64
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

internal class BlobFiles(cache: File, path: String) {
    private val ephemeral = path == ":memory:"
    private val root = if (ephemeral) cache.resolve(UUID.randomUUID().toString()) else File("$path.blobs")
    val transfer = cache.resolve(UUID.randomUUID().toString())
    private val stage = cache.resolve(UUID.randomUUID().toString())
    private val digest = MessageDigest.getInstance("SHA-256")

    fun file(hash: String): File {
        require(hash.matches(Regex("[a-f0-9]{64}")))
        return root.resolve(hash.take(2)).resolve(hash)
    }

    fun verify(source: File, hash: String) {
        val sha = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(65536)
        source.inputStream().use { input ->
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                sha.update(buffer, 0, n)
            }
        }
        check(sha.digest().joinToString("") { "%02x".format(it) } == hash) { "附件校验失败" }
    }

    private fun install(source: File, hash: String) {
        verify(source, hash)
        val target = file(hash)
        target.parentFile!!.mkdirs()
        android.system.Os.rename(source.path, target.path)
    }

    fun download(input: InputStream, hash: String) {
        val tmp = File.createTempFile("wengu-", ".part", transfer.parentFile)
        try {
            tmp.outputStream().use { out -> input.copyTo(out, 65536) }
            install(tmp, hash)
        } finally { tmp.delete() }
    }

    fun respond(request: String): String = try {
        val args = JSONArray(request)
        val op = args.getString(0)
        val key = args.getString(1)
        val offset = args.getLong(2)
        val chunk = Base64.decode(args.getString(3), Base64.NO_WRAP)
        require(chunk.size <= 49152)
        val value = when (op) {
            "digestStart" -> { digest.reset(); "" }
            "digestUpdate" -> { digest.update(chunk); "" }
            "digestFinish" -> Base64.encodeToString(digest.digest(), Base64.NO_WRAP)
            else -> {
                val target = if (key == "transfer") transfer else file(key)
                when (op) {
                    "size" -> if (target.isFile) target.length().toString() else "-1"
                    "read" -> RandomAccessFile(target, "r").use {
                        it.seek(offset)
                        val bytes = ByteArray(minOf(49152L, it.length() - offset).toInt())
                        it.readFully(bytes)
                        Base64.encodeToString(bytes, Base64.NO_WRAP)
                    }
                    "start" -> { stage.writeBytes(byteArrayOf()); "" }
                    "append" -> { check(stage.length() == offset); stage.appendBytes(chunk); "" }
                    "finish" -> {
                        check(stage.length() == offset)
                        if (key == "transfer") android.system.Os.rename(stage.path, target.path)
                        else install(stage, key)
                        ""
                    }
                    "delete" -> { check(!target.exists() || target.delete()); "" }
                    else -> error("未知文件请求")
                }
            }
        }
        JSONObject().put("value", value).toString()
    } catch (e: Exception) {
        JSONObject().put("error", e.message ?: "无法访问附件").toString()
    }

    fun close() {
        transfer.delete()
        stage.delete()
        if (ephemeral) root.deleteRecursively()
    }
}
