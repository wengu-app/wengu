package dev.wengu

import kotlinx.serialization.Serializable

enum class Grade(val label: String) { Again("重来"), Hard("困难"), Good("良好"), Easy("简单") }

@Serializable data class Counts(val new: Int, val learning: Int, val review: Int, val total: Int, val minutes: Int)
@Serializable data class Deck(val id: Long, val name: String, val cover: Int, val counts: Counts, val total: Int)
@Serializable data class Card(
    val id: Long, val deckId: Long, val question: String, val answer: String,
    val note: String, val suspended: Boolean, val due: Boolean = false,
)
@Serializable data class Library(
    val decks: List<Deck>, val total: Int, val counts: Counts, val question: String?,
    val nextDue: Long?, val createdId: Long?,
)
@Serializable data class CardPage(val cards: List<Card>, val total: Int, val nextDue: Long?)
@Serializable data class Session(
    val token: Long, val remaining: Int, val done: Int, val card: Card?,
    val labels: List<String>, val canUndo: Boolean, val nextDue: Long?,
)
@Serializable data class Day(val dayStartMs: Long, val reviews: Int)
@Serializable data class Report(
    val today: Int, val month: Int, val history: List<Day>, val ratings: List<Int>, val retention: String,
)
