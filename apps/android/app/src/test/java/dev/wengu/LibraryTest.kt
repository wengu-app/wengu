package dev.wengu

import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class LibraryTest {
    private val now = Instant.parse("2026-06-12T12:00:00Z").toEpochMilli()
    private val library = sample(now)

    @Test fun sessionOrder() {
        val due = library.queue(null, now)
        assertEquals(21, due.size)
        assertEquals(13, due.count { it.phase == Phase.New })
        assertEquals("夕焼け", due.first().question)
        assertEquals("serendipity", library.queue(2, now).first().question)
        assertEquals(listOf(8, 6, 4, 3), library.decks.map { library.queue(it.id, now).size })
    }

    @Test fun grades() {
        val new = library.queue(null, now).first()
        assertEquals(listOf("1 分钟", "6 分钟", "10 分钟", "4 天"), Grade.entries.map { new.interval(it).label })
        val review = library.cards.first()
        assertEquals(listOf("1 分钟", "2 天", "5 天", "9 天"), Grade.entries.map { review.interval(it).label })
        val next = library.rate(review, Grade.Again, now, 1700)
        assertEquals(Phase.Relearning, next.cards.first().phase)
        assertEquals(now + 60000, next.nextLearning(1, now))
        assertTrue(next.queue(1, now + 60000).any { it.id == review.id })
        assertEquals(library, next.undo(review))
    }

    @Test fun roundTripAndUndo() {
        val first = library.queue(null, now).first()
        val next = library.rate(first, Grade.Easy, now, 2000)
        assertEquals(studyDay(now).plusDays(4).startMs(), next.cards.first { it.id == first.id }.due)
        assertThrows(IllegalArgumentException::class.java) { next.rate(first, Grade.Good, now, 0) }
        val second = next.queue(null, now).first()
        val twice = next.rate(second, Grade.Good, now, 100)
        assertEquals(library, Json.decodeFromString<Library>(Json.encodeToString(twice)).undo(second).undo(first))
    }

    @Test fun editMoveSuspend() {
        val card = Card(25, 1, "正面", "背面")
        val result = library.upsert(card).upsert(card.copy(deck = 3, paused = true))
        assertEquals(25, result.cards.size)
        assertEquals(21, result.queue(null, now).size)
        assertEquals(5, result.upsert(card.copy(deck = 3)).queue(3, now).size)
        assertThrows(IllegalArgumentException::class.java) { result.upsert(card.copy(question = " ")) }
    }

    @Test fun fourAm() {
        val zone = ZoneId.of("Asia/Shanghai")
        val four = Instant.parse("2026-06-11T20:00:00Z").toEpochMilli()
        assertEquals("2026-06-11", studyDay(four - 1, zone).toString())
        assertEquals("2026-06-12", studyDay(four, zone).toString())
    }

    @Test fun serverChecks() {
        assertEquals("example.org", origin("https://example.org/").host)
        listOf("http://example.org", "https://user@example.org", "https://example.org/a",
            "https://example.org?query", "https://example.org:70000").forEach {
            assertThrows(ProbeError::class.java) { origin(it) }
        }
        val head = Head("space", 1, "1d0c9ef1-a636-4bad-a4b1-c59fd8189d44")
        head.validate(head)
        assertThrows(ProbeError::class.java) { Head("space", 0, "").validate(head) }
        assertThrows(ProbeError::class.java) { head.copy(space = "new").validate(head) }
        assertThrows(ProbeError::class.java) { head.copy(tip = "2d0c9ef1-a636-4bad-a4b1-c59fd8189d44").validate(head) }
    }
}
