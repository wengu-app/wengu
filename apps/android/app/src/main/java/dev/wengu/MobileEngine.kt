package dev.wengu

import android.content.Context
import android.util.Base64
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.binding.function
import java.io.Closeable
import java.security.SecureRandom
import java.util.concurrent.Executors
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import org.json.JSONArray
import org.json.JSONObject

// Only packaged JS runs here. Neither card content nor server data becomes script source.
class MobileEngine(context: Context, private val path: String) : Closeable {
    internal val files = BlobFiles(context.cacheDir, path)
    private val archiveFile = context.cacheDir.resolve(java.util.UUID.randomUUID().toString())
    private var archive: SQLiteConnection? = null
    private fun closeArchive() {
        archive?.close()
        archive = null
        for (suffix in listOf("", "-journal", "-wal", "-shm")) java.io.File(archiveFile.path + suffix).delete()
    }

    private fun fileSql(request: String): String {
        val args = JSONArray(request)
        return when (args.getString(0)) {
            "open" -> {
                closeArchive()
                archiveFile.writeBytes(Base64.decode(args.getString(1), Base64.NO_WRAP))
                archive = BundledSQLiteDriver().open(archiveFile.path)
                "[]"
            }
            "bytes" -> JSONObject().put("data", Base64.encodeToString(archiveFile.readBytes(), Base64.NO_WRAP)).toString()
            "close" -> { closeArchive(); "[]" }
            else -> query(checkNotNull(archive), request)
        }
    }

    private val assets = context.applicationContext.assets
    private val thread = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val lock = Mutex()
    private val random = SecureRandom()
    private var db: SQLiteConnection? = null
    private var js: QuickJs? = null
    private var input = ""

    private fun query(connection: SQLiteConnection, request: String): String {
        val args = JSONArray(request)
        val op = args.getString(0)
        val params = args.getJSONArray(2)
        val rows = JSONArray()
        connection.prepare(args.getString(1)).use { statement ->
            for (i in 0 until params.length()) {
                when (val value = params.get(i)) {
                    JSONObject.NULL -> statement.bindNull(i + 1)
                    is String -> statement.bindText(i + 1, value)
                    is Double -> statement.bindDouble(i + 1, value)
                    is Number -> statement.bindLong(i + 1, value.toLong())
                    else -> error("Unsupported SQL input")
                }
            }
            while (statement.step()) {
                val values = JSONArray()
                val row = JSONObject()
                for (i in 0 until statement.getColumnCount()) {
                    val value: Any = when (statement.getColumnType(i)) {
                        1 -> statement.getLong(i)
                        2 -> statement.getDouble(i)
                        3 -> statement.getText(i)
                        4 -> JSONObject().put("blob", Base64.encodeToString(statement.getBlob(i), Base64.NO_WRAP))
                        5 -> JSONObject.NULL
                        else -> error("Unsupported SQL result")
                    }
                    if (op == "values") values.put(value) else row.put(statement.getColumnName(i), value)
                }
                if (op == "values") rows.put(values) else rows.put(row)
            }
        }
        if (op == "run") return connection.prepare("SELECT changes()").use {
            check(it.step())
            JSONObject().put("changes", it.getLong(0)).toString()
        }
        return rows.toString()
    }

    private suspend fun initialize(): QuickJs {
        val source = assets.open("wengu.js").bufferedReader().use { it.readText() }
        val connection = BundledSQLiteDriver().open(path)
        db = connection
        val runtime = QuickJs.create(thread)
        try {
            runtime.function<String, String>("nativeArchive") {
                try { fileSql(it) }
                catch (e: Exception) {
                    closeArchive()
                    JSONObject().put("error", e.message ?: "Anki file error").toString()
                }
            }
            runtime.function<String, String>("nativeSql") {
                try { query(connection, it) }
                catch (e: Exception) { JSONObject().put("error", e.message ?: "SQLite error").toString() }
            }
            runtime.function<Int, String>("nativeRandom") { n ->
                val bytes = ByteArray(n)
                random.nextBytes(bytes)
                bytes.joinToString(",", "[", "]") { (it.toInt() and 255).toString() }
            }
            runtime.function<String, String>("nativeBlob") { files.respond(it) }
            runtime.function<String, String>("nativeInput") { input }
            runtime.evaluate<Boolean>(source + "\n;true", "wengu.js")
            js = runtime
            return runtime
        } catch (e: Throwable) {
            runtime.close()
            connection.close()
            db = null
            throw e
        }
    }

    suspend fun request(command: JSONObject): String = withContext(thread) {
        lock.withLock {
            val runtime = js ?: initialize()
            input = command.toString()
            try {
                val response = runtime.evaluate<String>("await Wengu.dispatch(nativeInput(''))")
                if (response.startsWith("{\"error\":")) error(JSONObject(response).getString("error"))
                response
            } finally { input = "" }
        }
    }

    private val transferLock = Mutex()

    suspend fun importStream(command: JSONObject, open: () -> java.io.InputStream) = withContext(Dispatchers.IO) {
        transferLock.withLock {
            try {
                open().use { input -> files.transfer.outputStream().use { input.copyTo(it) } }
                JSONObject(request(command))
            } finally { files.transfer.delete() }
        }
    }

    suspend fun exportStream(command: JSONObject, open: () -> java.io.OutputStream) = withContext(Dispatchers.IO) {
        transferLock.withLock {
            try {
                val result = JSONObject(request(command.put("staged", true)))
                files.transfer.inputStream().use { input -> open().use { input.copyTo(it) } }
                result
            } finally { files.transfer.delete() }
        }
    }

    // Queue destruction after any pending call, on the runtime's own thread.
    override fun close() {
        CoroutineScope(thread).launch {
            lock.withLock {
                closeArchive()
                files.close()
                js?.close()
                db?.close()
                thread.close()
            }
        }
    }
}

internal val wire = Json { ignoreUnknownKeys = true }
internal inline fun <reified T> decode(value: String): T = wire.decodeFromString(value)
