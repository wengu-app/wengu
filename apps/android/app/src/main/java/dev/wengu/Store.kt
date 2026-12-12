package dev.wengu

import android.app.Application
import android.os.SystemClock
import android.util.AtomicFile
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

enum class Page { Today, Cards, Stats, Deck, Study, Editor, Settings, Server }

data class Session(
    val queue: List<Card>, val answered: List<Card> = emptyList(),
    val revealed: Boolean = false, val started: Long = SystemClock.elapsedRealtime(),
)

class Store(app: Application) : AndroidViewModel(app) {
    private val storage = AtomicFile(File(app.filesDir, "demo.json"))
    private val preferences = app.getSharedPreferences("appearance", 0)
    var appearance by mutableStateOf(preferences.getInt("appearance", 0))
        private set
    var intervals by mutableStateOf(preferences.getBoolean("intervals", true))
        private set
    var library by mutableStateOf<Library?>(null)
        private set
    var saving by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    var page by mutableStateOf(Page.Today)
    var deck by mutableStateOf<Deck?>(null)
    var session by mutableStateOf<Session?>(null)
    var query by mutableStateOf("")
    var editing by mutableStateOf<Card?>(null)
    private var editorOrigin = Page.Today

    init {
        viewModelScope.launch {
            try {
                library = withContext(Dispatchers.IO) {
                    if (storage.baseFile.exists() || File(storage.baseFile.path + ".bak").exists()) {
                        Json.decodeFromString<Library>(storage.readFully().decodeToString())
                    } else sample(System.currentTimeMillis()).also { write(it) }
                }
            } catch (_: Exception) {
                error = "本机资料读取失败。原文件已保留，请检查存储空间后重新打开。"
            }
        }
    }

    private fun write(next: Library) {
        val bytes = Json.encodeToString(next).encodeToByteArray()
        val stream = storage.startWrite()
        try {
            stream.write(bytes)
            storage.finishWrite(stream)
        } catch (e: Exception) {
            storage.failWrite(stream)
            throw e
        }
    }

    fun save(next: Library, after: () -> Unit = {}) {
        if (saving) return
        saving = true
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { write(next) }
                library = next
                after()
            } catch (_: Exception) {
                error = "保存失败，请检查可用空间后重试。"
            } finally {
                saving = false
            }
        }
    }

    fun theme(index: Int) {
        appearance = index
        preferences.edit().putInt("appearance", index).apply()
    }

    fun showIntervals(show: Boolean) {
        intervals = show
        preferences.edit().putBoolean("intervals", show).apply()
    }

    fun back() {
        if (saving) return
        page = when (page) {
            Page.Study -> {
                session = null
                if (deck == null) Page.Today else Page.Deck
            }
            Page.Editor -> editorOrigin
            Page.Server -> Page.Settings
            else -> {
                deck = null
                query = ""
                Page.Today
            }
        }
    }

    fun finishEditing() { page = editorOrigin }

    fun editor(card: Card? = null) {
        editorOrigin = page
        editing = card
        page = Page.Editor
    }

    fun start() {
        session = Session(library!!.queue(deck?.id, System.currentTimeMillis()))
        page = Page.Study
    }

    fun rate(card: Card, grade: Grade) {
        val current = session ?: return
        if (!current.revealed || current.queue.firstOrNull() != card || saving) return
        val elapsed = SystemClock.elapsedRealtime() - current.started
        val now = System.currentTimeMillis()
        if (card.due > now) return
        save(library!!.rate(card, grade, now, elapsed)) {
            session = Session(current.queue.drop(1), current.answered + card)
        }
    }

    fun undo() {
        val current = session ?: return
        val previous = current.answered.lastOrNull() ?: return
        save(library!!.undo(previous)) {
            session = Session(listOf(previous) + current.queue, current.answered.dropLast(1), true)
        }
    }
}
