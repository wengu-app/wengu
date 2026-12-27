package dev.wengu

import kotlinx.serialization.Serializable

enum class Grade(val label: String) { Again("重来"), Hard("困难"), Good("良好"), Easy("简单") }

@Serializable data class Counts(val new: Int, val learning: Int, val review: Int, val total: Int, val minutes: Int)
@Serializable data class DeckPlan(
    val day: Int, val newPerDay: Int, val reviewsPerDay: Int, val retentionPercent: Int,
    val newToday: Int, val reviewsToday: Int, val newStudied: Int, val reviewStudied: Int,
)
@Serializable data class Deck(
    val id: Long, val name: String, val cover: Int, val counts: Counts, val total: Int,
    val plan: DeckPlan?, val limitedReviews: Int, val hasChildren: Boolean,
)
@Serializable data class Template(val id: Long, val name: String, val fields: List<String>, val cloze: Boolean)
@Serializable data class Item(val id: Long, val label: String, val deckId: Long, val suspended: Boolean, val buried: Boolean)
@Serializable data class Draft(val message: String, val count: Int)
@Serializable data class Card(
    val id: Long, val deckId: Long, val question: String, val answer: String,
    val note: String, val suspended: Boolean, val due: Boolean = false,
    val typeId: Long = -1, val rich: Boolean = false, val tags: String = "",
    val extra: List<String> = emptyList(), val items: List<Item> = emptyList(),
    val summary: String? = null, val subtitle: String? = null, val buried: Boolean = false, val flag: Int = 0,
)
@Serializable data class Library(
    val limitedReviews: Int, val decks: List<Deck>, val total: Int, val counts: Counts, val question: String?,
    val nextDue: Long?, val createdId: Long?, val types: List<Template>, val tags: List<String>, val undo: String?,
)
@Serializable data class CardPage(val cards: List<Card>, val total: Int, val nextDue: Long?)
@Serializable data class Session(
    val limitedReviews: Int, val token: Long, val remaining: Int, val done: Int, val card: Card?,
    val labels: List<String>, val canUndo: Boolean, val nextDue: Long?,
    val rich: Boolean, val typeId: Long, val flag: Int, val why: List<String>,
)
@Serializable data class Day(val dayStartMs: Long, val reviews: Int)
@Serializable data class Report(
    val rolloverHour: Int, val today: Int, val month: Int, val history: List<Day>, val ratings: List<Int>, val retention: String,
    val lines: List<String>, val upcoming: List<Int>,
)
