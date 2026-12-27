package dev.wengu

import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class EngineTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    private suspend inline fun <reified T> MobileEngine.call(op: String, params: JSONObject = JSONObject()): T =
        decode(request(params.put("op", op)))

    private fun score(s: Session, rating: Int) = JSONObject().put("token", s.token)
        .put("rating", rating).put("takenMs", 2000)

    @Test fun realSchedulingAndUndo() = runBlocking {
        MobileEngine(context, ":memory:").use { e ->
            val home = e.call<Library>("open", JSONObject().put("testing", true))
            assertEquals(24, home.counts.new)
            val first = e.call<Session>("start")
            assertEquals(listOf("1 分钟", "5.5 分钟", "10 分钟"), first.labels.take(3))
            val next = e.call<Session>("answer", score(first, 3))
            assertNotEquals(first.card?.id, next.card?.id)
            assertEquals(1, e.call<Report>("stats").today)
            assertTrue(runCatching { e.call<Session>("answer", score(first, 3)) }.isFailure)
            val undo = e.call<Session>("undo")
            assertEquals(first.card, undo.card)
            assertEquals(first.labels, undo.labels)
            assertEquals(0, e.call<Report>("stats").today)
        }
    }

    @Test fun nativePackageAndShardedFiles() = runBlocking {
        val data = ByteArray(600000) { 17 }
        val archive = java.io.ByteArrayOutputStream()
        MobileEngine(context, ":memory:").use { e ->
            e.importStream(JSONObject().put("op","media").put("name","large.png")) { data.inputStream() }
            val card = Card(0, 0, "A<img src='large.png'>", "B", "", false, rich = true)
            e.call<Library>("save", JSONObject().put("card", JSONObject(wire.encodeToString(Card.serializer(), card))))
            e.exportStream(JSONObject().put("op","export").put("format","wgpkg")) { archive }
        }
        MobileEngine(context, ":memory:").use { e ->
            e.importStream(JSONObject().put("op","import").put("format","wgpkg")) { archive.toByteArray().inputStream() }
            val id = checkNotNull(e.call<Session>("start").card).id
            val rendered = JSONObject(e.request(JSONObject().put("op","render").put("id",id)))
            val hash = rendered.getJSONArray("allowed").getString(0)
            assertTrue(rendered.getString("payload").length < 32000)
            assertArrayEquals(data, e.files.file(hash).readBytes())
            assertTrue(runCatching { e.files.file("../invalid") }.isFailure)
            assertTrue(runCatching { e.files.verify(e.files.file(hash), "0".repeat(64)) }.isFailure)
        }
    }

    @Test fun legacyBlobMigration() = runBlocking {
        val file = context.cacheDir.resolve(UUID.randomUUID().toString())
        val data = ByteArray(96000) { 11 }
        val hash = java.security.MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
        try {
            android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(file, null).use { db ->
                db.execSQL("CREATE TABLE device_blobs(hash TEXT PRIMARY KEY, content TEXT)")
                db.execSQL("INSERT INTO device_blobs VALUES (?,?)", arrayOf(hash, android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP)))
            }
            MobileEngine(context, file.path).use { e ->
                e.call<Library>("open")
                assertArrayEquals(data, e.files.file(hash).readBytes())
            }
        } finally {
            file.delete()
            java.io.File("${file.path}.blobs").deleteRecursively()
        }
    }

    @Test fun rejectChangedServer() = runBlocking {
        MobileEngine(context, ":memory:").use { engine ->
            val head = Head("space", 1, "1d0c9ef1-a636-4bad-a4b1-c59fd8189d44")
            val body = wire.encodeToString(Head.serializer(), head)
            assertEquals(head, engine.checkHead(body, head))
            for (prior in listOf(head.copy(space = "new"), head.copy(rev = 2),
                head.copy(tip = "2d0c9ef1-a636-4bad-a4b1-c59fd8189d44"))) {
                assertTrue(runCatching { engine.checkHead(body, prior) }.exceptionOrNull() is ProbeError)
            }
        }
    }

    @Test fun persistenceAndSearch() = runBlocking {
        val file = context.cacheDir.resolve(UUID.randomUUID().toString())
        try {
            val id = MobileEngine(context, file.path).use { e ->
                val home = e.call<Library>("open")
                assertEquals(0, home.total)
                val card = Card(0, home.decks.single().id, "水的化学式", "H₂O", "<br> & \n笔记", false)
                e.call<Library>("save", JSONObject().put("card", JSONObject(wire.encodeToString(Card.serializer(), card))))
                val page = e.call<CardPage>("browse", JSONObject().put("query", "水的化学"))
                assertEquals(card.note, page.cards.single().note)
                val s = e.call<Session>("start")
                assertNull(e.call<Session>("answer", score(s, 4)).card)
                page.cards.single().id
            }
            MobileEngine(context, file.path).use { e ->
                assertEquals(0, e.call<Library>("open").counts.total)
                assertEquals(id, e.call<CardPage>("browse").cards.single().id)
                assertEquals(listOf(0, 0, 0, 1), e.call<Report>("stats").ratings)
            }
        } finally { file.delete() }
    }

    @Test fun mediaAndReversedCardsSurviveAnkiRoundTrip() = runBlocking {
        val bytes = "AP8Eggc="
        val data = MobileEngine(context, ":memory:").use { e ->
            val result = e.request(JSONObject().put("op", "media").put("name", "图.png").put("body", bytes))
            assertEquals("图.png", JSONObject(result).getString("name"))
            val card = Card(0, 0, "水<img src=\"图.png\">", "Water", "", false,
                rich = true, typeId = -2, tags = "双语")
            val home = e.call<Library>("save", JSONObject().put("card", JSONObject(wire.encodeToString(Card.serializer(), card))))
            assertEquals(2, home.total)
            JSONObject(e.request(JSONObject().put("op", "export"))).getString("body")
        }
        MobileEngine(context, ":memory:").use { e ->
            e.request(JSONObject().put("op", "import").put("body", data))
            val page = e.call<CardPage>("browse", JSONObject().put("filter", Filter(tag = "双语").json()))
            val entry = page.cards.single()
            assertEquals(2, entry.items.size)
            val rendered = e.request(JSONObject().put("op", "render").put("id", entry.id))
            assertTrue(JSONObject(rendered).getString("payload").contains(bytes))
            val first = e.call<Session>("start")
            assertTrue(first.rich)
            val flagged = e.call<Session>("review", JSONObject().put("action", "flag").put("flag", 3).put("token", first.token))
            assertEquals(3, flagged.flag)
            val buried = e.call<Session>("review", JSONObject().put("action", "bury").put("token", flagged.token))
            assertNotEquals(first.card?.id, buried.card?.id)
        }
    }
}
