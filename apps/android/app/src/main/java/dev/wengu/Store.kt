package dev.wengu

import android.app.Application
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import org.json.JSONObject

enum class Page { Today, Cards, Stats, Deck, Study, Editor, Settings, Server, Transfer, Account }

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
    private val vault = Vault(app)
    private val application = app
    var connection by mutableStateOf<Connection?>(null)
        private set
    var syncStatus by mutableStateOf("")
    var filter by mutableStateOf(Filter())
    var original by mutableStateOf(preferences.getBoolean("original", false))
    var autoplay by mutableStateOf(preferences.getBoolean("autoplay", true))
    lateinit var engine: MobileEngine
        private set

    private var hydration: Job? = null
    var localCount by mutableIntStateOf(preferences.getInt("localCardCount", 0))
        private set
    var firstRun by mutableStateOf(!preferences.getBoolean("started", false))
        private set
    var restoring by mutableStateOf(false)
        private set
    var startRoute by mutableStateOf(false)
        private set
    val showStart get() = firstRun || restoring || (library?.total == 0 && library?.decks?.all { it.id == 0L } == true)
    val canCopy get() = localCount > 0 && connection?.email != null && connection?.head?.rev == 0L && !restoring && library?.total == 0

    fun fromStart(destination: Page) {
        startRoute = true
        page = destination
    }

    fun useLocal() {
        firstRun = false
        preferences.edit().putBoolean("started", true).apply()
    }

    fun copyLocal() = update {
        if (!canCopy) return@update
        val source = MobileEngine(application, application.filesDir.resolve("library.sqlite").path)
        val file = java.io.File.createTempFile("copy-", ".wgpkg", application.cacheDir)
        val report = try {
            source.request(JSONObject().put("op", "open"))
            source.exportStream(JSONObject().put("op", "export").put("format", "wgpkg")) { file.outputStream() }
            if (!synchronizeNow(checkNotNull(connection)) || !canCopy) return@update
            engine.importStream(JSONObject().put("op", "import").put("format", "wgpkg")) { file.inputStream() }
        } finally { file.delete(); source.close() }
        imported()
        synchronizeNow(checkNotNull(connection))
        if (report.getJSONArray("warnings").length() > 0) error = report.getJSONArray("warnings").join("\n")
    }

    private suspend fun activate(next: Connection?, persist: Boolean = false) {
        val file = application.filesDir.resolve(next?.database ?: "library.sqlite")
        val candidate = MobileEngine(application, file.path)
        try {
            val opened: Library = decode(candidate.request(JSONObject().put("op", "open")))
            if (persist && next != null) withContext(Dispatchers.IO) { vault.save(next) }
            hydration?.cancel()
            hydration = null
            if (::engine.isInitialized) engine.close()
            if (persist && next?.email != null && connection == null) {
                localCount = library?.total ?: 0
                preferences.edit().putInt("localCardCount", localCount).apply()
            }
            if (next != null || opened.total > 0 || opened.decks.any { it.id != 0L }) useLocal()
            restoring = next?.takeIf { it.enabled }?.let {
                val key = "restored." + it.head.space
                val pending = (persist && opened.total == 0) || !preferences.getBoolean(key, opened.total > 0)
                if (pending) preferences.edit().putBoolean(key, false).apply()
                pending
            } ?: false
            engine = candidate
            library = opened
            connection = next
            deck = null
            session = null
            editing = null
            query = ""
            filter = Filter()
            revision++
        } catch (e: Throwable) {
            candidate.close()
            throw e
        }
    }

    fun connect(next: Connection?) = update {
        if (next == null) {
            connection?.let { logout(it) }
            withContext(Dispatchers.IO) { vault.clear() }
        }
        activate(next, persist = next != null)
        syncStatus = ""
        if (next?.enabled == true) synchronizeNow(next)
        if (next == null || next.enabled) {
            startRoute = false
            restoreHome()
        }
    }

    private suspend fun synchronizeNow(config: Connection): Boolean {
        syncStatus = "正在同步…"
        var completed = false
        try {
            val result = engine.synchronize(config)
            withContext(Dispatchers.IO) { vault.save(result) }
            connection = result
            completed = true
            syncStatus = "已同步"
            val active = engine
            if (hydration?.isActive != true) hydration = viewModelScope.launch {
                try { active.exchange(result, true) }
                catch (e: CancellationException) { throw e }
                catch (e: Exception) { if (engine === active) syncStatus = "已同步，部分素材待下载" }
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { syncStatus = e.message ?: "未能同步，已保留本地修改" }
        library = request("home")
        if (completed) {
            restoring = false
            preferences.edit().putBoolean("restored." + config.head.space, true).apply()
        }
        revision++
        return completed
    }

    fun sync() {
        val config = connection ?: return
        update { synchronizeNow(config) }
    }

    private fun key(type: Long) = "${connection?.database ?: "library.sqlite"}.type.$type"
    fun mode(type: Long): Int = preferences.getInt(key(type), 0)
    fun mode(type: Long, value: Int) { preferences.edit().putInt(key(type), value).apply() }
    fun pinned(type: Long) = preferences.getBoolean(key(type) + ".pin", false)
    fun pin(type: Long, value: Boolean) { preferences.edit().putBoolean(key(type) + ".pin", value).apply() }

    fun rendering(originalMode: Boolean, play: Boolean) {
        original = originalMode
        autoplay = play
        preferences.edit().putBoolean("original", originalMode).putBoolean("autoplay", play).apply()
    }


    init { openLibrary() }
    fun openLibrary() = update {
        val next = withContext(Dispatchers.IO) { vault.load() }
        activate(next)
        if (next?.enabled == true) synchronizeNow(next)
    }
    override fun onCleared() { if (::engine.isInitialized) engine.close() }

    internal suspend inline fun <reified T> request(op: String, params: JSONObject = JSONObject()): T =
        decode(engine.request(params.put("op", op)))

    fun update(action: suspend () -> Unit) {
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
        if ((page == Page.Today || page == Page.Stats) && connection?.enabled == true) { sync(); return }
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
        request("browse", JSONObject().put("deckId", id).put("query", text).put("offset", offset).put("filter", filter.json()))

    suspend fun stats(id: Long?): Report = request("stats", JSONObject().put("deckId", id))

    fun change(op: String, data: JSONObject = JSONObject(), after: () -> Unit = {}) = update {
        library = request(op, data)
        revision++
        after()
    }

    fun restoreHome() {
        deck = null
        query = ""
        filter = Filter()
        page = Page.Today
    }

    fun review(action: String, flag: Int = 0) = update {
        show(request("review", JSONObject().put("token", session?.token).put("action", action).put("flag", flag)),
            revealed && action == "flag")
    }

    suspend fun imported() {
        library = request("home")
        revision++
    }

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
            Page.Server, Page.Account, Page.Transfer -> if (startRoute) {
                startRoute = false
                Page.Today
            } else Page.Settings
            else -> {
                deck = null
                query = ""
                filter = Filter()
                Page.Today
            }
        }
    }

    fun finishEditing() {
        if (deck?.id == 0L) deck = library?.decks?.firstOrNull()
        if (editorOrigin == Page.Study) startAfterEdit() else page = editorOrigin
    }

    private fun startAfterEdit() {
        viewModelScope.launch {
            try { show(request("start", JSONObject().put("deckId", deck?.id))) }
            catch (e: Exception) { error = e.message; restoreHome() }
        }
    }

    fun editor(card: Card? = null) {
        editorOrigin = page
        editing = card
        page = Page.Editor
    }

    private fun show(next: Session, reveal: Boolean = false) {
        revision++
        session = next
        revealed = reveal
        started = SystemClock.elapsedRealtime()
        page = Page.Study
    }

    fun start() = update { show(request("start", JSONObject().put("deckId", deck?.id))) }

    fun rate(token: Long, grade: Grade, event: JSONObject? = null) = update {
        if (session?.token != token) return@update
        if (event?.optBoolean("autoRate") == true && SystemClock.elapsedRealtime() - started < 400) {
            revealed = true
            return@update
        }
        show(request("answer", JSONObject().put("token", token).put("rating", grade.ordinal + 1)
            .put("interaction", event).put("takenMs", SystemClock.elapsedRealtime() - started)))
    }

    fun undo() = update { show(request("undo"), true) }
}
