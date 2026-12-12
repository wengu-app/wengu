package dev.wengu

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.serialization.Serializable

@Serializable data class Deck(val id: Int, val name: String)
enum class Phase { New, Learning, Review, Relearning }
enum class Grade(val label: String) { Again("重来"), Hard("困难"), Good("良好"), Easy("简单") }

@Serializable
data class Card(
    val id: Int, val deck: Int, val question: String, val answer: String,
    val note: String = "", val phase: Phase = Phase.New,
    val due: Long = 0, val paused: Boolean = false,
)

@Serializable
data class Review(val at: Long, val card: Int, val grade: Grade, val wasReview: Boolean, val takenMs: Long)

fun studyDay(time: Long, zone: ZoneId = ZoneId.systemDefault()): LocalDate {
    val clock = Instant.ofEpochMilli(time).atZone(zone)
    return clock.toLocalDate().minusDays(if (clock.hour < 4) 1 else 0)
}

fun LocalDate.startMs() = atTime(4, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

// Demo library only. Keep these intervals separate from the production FSRS scheduler.
data class Interval(val count: Int, val days: Boolean) {
    val label get() = if (days) "$count 天" else "$count 分钟"

    fun apply(card: Card, now: Long): Card = when {
        days -> card.copy(phase = Phase.Review, due = studyDay(now).plusDays(count.toLong()).startMs())
        else -> card.copy(
            phase = if (card.phase in listOf(Phase.Review, Phase.Relearning)) Phase.Relearning else Phase.Learning,
            due = now + 60_000L * count,
        )
    }
}

fun Card.interval(grade: Grade): Interval = when (grade) {
    Grade.Again -> Interval(1, false)
    Grade.Hard -> if (phase == Phase.Review) Interval(2, true) else Interval(6, false)
    Grade.Good -> if (phase == Phase.New) Interval(10, false) else Interval(if (phase == Phase.Review) 5 else 1, true)
    Grade.Easy -> Interval(if (phase == Phase.Review) 9 else 4, true)
}

@Serializable
data class Library(val decks: List<Deck>, val cards: List<Card>, val history: List<Review>) {
    fun cardsIn(deck: Int?) = cards.filter { deck == null || it.deck == deck }

    fun queue(deck: Int?, now: Long): List<Card> {
        val due = cardsIn(deck).filter { !it.paused && it.due <= now }.toMutableList()
        if (deck == null) {
            val lead = due.firstOrNull { it.phase == Phase.New } ?: due.firstOrNull { it.phase != Phase.Review }
            if (lead != null) due.add(0, due.removeAt(due.indexOf(lead)))
        }
        return due
    }

    fun nextLearning(deck: Int?, now: Long) = cardsIn(deck).filter {
        !it.paused && it.due > now && it.phase in listOf(Phase.Learning, Phase.Relearning)
    }.minOfOrNull { it.due }

    fun upsert(card: Card): Library {
        require(decks.any { it.id == card.deck } && card.question.isNotBlank() && card.answer.isNotBlank())
        return copy(cards = if (cards.any { it.id == card.id })
            cards.map { if (it.id == card.id) card else it } else cards + card)
    }

    fun rate(card: Card, grade: Grade, now: Long, elapsed: Long): Library {
        require(card in cards && !card.paused && card.due <= now)
        val review = Review(now, card.id, grade, card.phase == Phase.Review, elapsed.coerceAtLeast(0))
        return upsert(card.interval(grade).apply(card, now)).copy(history = history + review)
    }

    fun undo(previous: Card): Library {
        require(history.lastOrNull()?.card == previous.id)
        return upsert(previous).copy(history = history.dropLast(1))
    }
}
