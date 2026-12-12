package dev.wengu

import android.app.Application
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import org.json.JSONObject

enum class Page { Today, Cards, Stats, Deck, Study, Editor, Settings, Server }

class Store(app: Application) : AndroidViewModel(app) {
    private val preferences = app.getSharedPreferences("appearance", 0)
    var appearance by mutableStateOf(preferences.getInt("appearance", 0))
        private set
    var intervals by mutableStateOf(preferences.getBoolean("intervals", true))
        private set
    var library by mutableStateOf<Library?>(null)
        private set
    var revision by mutableIntStateOf(0)
        private set
    var saving by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    var page by mutableStateOf(Page.Today)
    var deck by mutableStateOf<Deck?>(null)
    var session by mutableStateOf<Session?>(null)
        private set
    var revealed by mutableStateOf(false)
    private var started = 0L
    var query by mutableStateOf("")
    var editing by mutableStateOf<Card?>(null)
    private var editorOrigin = Page.Today
    val engine = MobileEngine(app, app.filesDir.resolve("library.sqlite").path)

    init { openLibrary() }
    fun openLibrary() = update { library = request("open") }
    override fun onCleared() { engine.close() }

    private suspend inline fun <reified T> request(op: String, params: JSONObject = JSONObject()): T =
        decode(engine.request(params.put("op", op)))

    private fun update(action: suspend () -> Unit) {
        if (saving) return
        saving = true
        viewModelScope.launch {
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message ?: "无法读写资料库" }
            finally { saving = false }
        }
    }

    fun refresh() {
        if (page == Page.Today || page == Page.Deck) viewModelScope.launch {
            if (saving || library == null) return@launch
            try {
                val next = request<Library>("home")
                if (!saving) library = next
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message ?: "无法读取资料库" }
        }
    }

    suspend fun browse(id: Long?, text: String, offset: Int): CardPage =
        request("browse", JSONObject().put("deckId", id).put("query", text).put("offset", offset))

    suspend fun stats(): Report = request("stats")

    fun save(card: Card, after: () -> Unit = {}) = update {
        library = request("save", JSONObject().put("card", JSONObject(wire.encodeToString(card))))
        revision++
        after()
    }

    fun create(name: String, dismiss: () -> Unit) = update {
        val next = request<Library>("create", JSONObject().put("name", name))
        library = next
        deck = next.decks.first { it.id == next.createdId }
        dismiss()
        page = Page.Deck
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
                update { library = request("home") }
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

    private fun show(next: Session, reveal: Boolean = false) {
        session = next
        revealed = reveal
        started = SystemClock.elapsedRealtime()
        page = Page.Study
    }

    fun start() = update { show(request("start", JSONObject().put("deckId", deck?.id))) }

    fun rate(token: Long, grade: Grade) = update {
        show(request("answer", JSONObject().put("token", token).put("rating", grade.ordinal + 1)
            .put("takenMs", SystemClock.elapsedRealtime() - started)))
    }

    fun undo() = update { show(request("undo"), true) }
}
