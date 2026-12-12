package dev.wengu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*

@Composable
fun Browser(store: Store, library: Library, now: Long) {
    val deck = store.deck
    val query = store.query.trim()
    val filtered = library.cardsIn(deck?.id).filter { card ->
        query.isEmpty() || listOf(card.question, card.answer, card.note).any { it.contains(query, ignoreCase = true) }
    }
    val queue = library.queue(deck?.id, now)
    Column {
        Header(deck?.name ?: "卡片", if (deck != null) store::back else null) {
            Action(Icons.Outlined.Add, "添加卡片") { store.editor() }
        }
        OutlinedTextField(store.query, { store.query = it }, Modifier.fillMaxWidth().testTag("search"),
            placeholder = { Text("搜索问题、答案和笔记") }, singleLine = true, shape = RoundedCornerShape(22.dp),
            leadingIcon = { Icon(Icons.Outlined.Search, null) },
            trailingIcon = {
                if (store.query.isNotEmpty()) Action(Icons.Outlined.Close, "清除搜索") { store.query = "" }
            })
        key(query) {
            LazyColumn(Modifier.fillMaxWidth()) {
                if (deck != null && query.isEmpty()) item {
                    Breakdown(queue)
                    if (queue.isNotEmpty()) Primary("复习 ${queue.size} 张", true) { store.start() }
                    else DueHint(library.nextLearning(deck.id, now))
                }
                item { Caption("${filtered.size} 张卡片", Modifier.padding(vertical = 15.dp)) }
                if (filtered.isEmpty()) item {
                    Text(if (query.isEmpty()) "还没有卡片" else "没有匹配的卡片", color = muted,
                        modifier = Modifier.padding(vertical = 28.dp))
                }
                itemsIndexed(filtered, key = { _, card -> card.id }) { index, card ->
                    val top = if (index == 0) 20.dp else 0.dp
                    val bottom = if (index == filtered.lastIndex) 20.dp else 0.dp
                    Surface(shape = RoundedCornerShape(top, top, bottom, bottom)) {
                        Column {
                            Row(Modifier.fillMaxWidth().testTag("card-${card.id}").clickable(enabled = !store.saving) { store.editor(card) }
                                .padding(start = 12.dp, end = 3.dp).padding(vertical = 11.dp),
                                verticalAlignment = Alignment.CenterVertically) {
                                if (deck == null) Cover(library.decks.first { it.id == card.deck })
                                Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                                    Text(card.question, fontSize = 17.sp, fontWeight = FontWeight.Medium,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(card.answer, color = muted, fontSize = 14.sp, maxLines = 1,
                                        overflow = TextOverflow.Ellipsis)
                                }
                                IconButton(onClick = { store.save(library.upsert(card.copy(paused = !card.paused))) },
                                    enabled = !store.saving) {
                                    if (card.paused) Icon(Icons.Outlined.PlayCircle, "恢复复习", tint = palette.error)
                                    else Icon(Icons.Outlined.PauseCircle, "暂停复习", Modifier.size(21.dp),
                                        tint = if (card.due <= now) seal else muted.copy(alpha = .45f))
                                }
                            }
                            if (index < filtered.lastIndex) HorizontalDivider(Modifier.padding(start = 19.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun Editor(store: Store, library: Library) {
    val original = store.editing
    var deckId by rememberSaveable { mutableIntStateOf(original?.deck ?: store.deck?.id ?: library.decks.first().id) }
    var question by rememberSaveable { mutableStateOf(original?.question.orEmpty()) }
    var answer by rememberSaveable { mutableStateOf(original?.answer.orEmpty()) }
    var note by rememberSaveable { mutableStateOf(original?.note.orEmpty()) }
    var paused by rememberSaveable { mutableStateOf(original?.paused ?: false) }
    var menu by remember { mutableStateOf(false) }
    Column {
        Header(if (original == null) "添加卡片" else "编辑卡片", store::back) {
            TextButton({
                val card = original ?: Card((library.cards.maxOfOrNull { it.id } ?: 0) + 1, deckId, "", "")
                store.save(library.upsert(card.copy(deck = deckId, question = question.trim(), answer = answer.trim(),
                    note = note.trim(), paused = paused))) {
                    if (original == null) store.query = ""
                    store.finishEditing()
                }
            }, enabled = !store.saving && question.isNotBlank() && answer.isNotBlank()) {
                Text("保存", fontSize = 17.sp)
            }
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Box {
                Surface(onClick = { menu = true }, shape = RoundedCornerShape(18.dp)) {
                    Row(Modifier.fillMaxWidth().padding(15.dp), verticalAlignment = Alignment.CenterVertically) {
                        Caption("卡组   ")
                        Text(library.decks.first { it.id == deckId }.name, Modifier.weight(1f))
                        Icon(Icons.Outlined.ExpandMore, "选择卡组")
                    }
                }
                DropdownMenu(menu, { menu = false }) {
                    library.decks.forEach { deck ->
                        DropdownMenuItem({ Text(deck.name) }, { deckId = deck.id; menu = false })
                    }
                }
            }
            @Composable
            fun field(name: String, tag: String, value: String, change: (String) -> Unit) {
                OutlinedTextField(value, change, Modifier.fillMaxWidth().testTag(tag), label = { Text(name) },
                    minLines = if (tag == "note") 2 else 3, shape = RoundedCornerShape(18.dp))
            }
            field("正面 · 问题", "front", question) { question = it }
            field("背面 · 答案", "back", answer) { answer = it }
            field("补充说明（可选）", "note", note) { note = it }
            if (original != null) Row(verticalAlignment = Alignment.CenterVertically) {
                Text("暂停复习", Modifier.weight(1f))
                Switch(paused, { paused = it })
            }
        }
    }
}

@Composable
fun CreateDeck(store: Store, library: Library, dismiss: () -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    val duplicate = library.decks.any { it.name.equals(name.trim(), ignoreCase = true) }
    AlertDialog(onDismissRequest = dismiss, title = { Title("新建卡组") }, text = {
        OutlinedTextField(name, { name = it }, Modifier.testTag("name"), singleLine = true,
            label = { Text("卡组名称") }, isError = duplicate,
            supportingText = { if (duplicate) Text("已有同名卡组") })
    }, confirmButton = {
        TextButton({
            val deck = Deck(library.decks.maxOf { it.id } + 1, name.trim())
            store.save(library.copy(decks = library.decks + deck)) {
                dismiss()
                store.deck = deck
                store.page = Page.Deck
            }
        }, enabled = name.isNotBlank() && !duplicate && !store.saving) { Text("新建") }
    }, dismissButton = { TextButton(dismiss) { Text("取消") } })
}
