package dev.wengu

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.OpenDocument
import android.util.Base64
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import org.json.JSONObject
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
fun Browser(store: Store, library: Library) {
    val deck = library.decks.find { it.id == store.deck?.id }
    val query = store.query.trim()
    var result by remember(deck?.id, query, store.filter, store.revision) { mutableStateOf<CardPage?>(null) }
    var offset by remember(deck?.id, query, store.filter, store.revision) { mutableIntStateOf(0) }
    LaunchedEffect(library, query, deck?.id, offset, store.filter, store.revision) {
        try {
            val page = store.browse(deck?.id, query, offset)
            result = page.copy(cards = result?.cards.orEmpty().take(offset) + page.cards)
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { store.error = e.message }
    }
    var dialog by remember { mutableStateOf("") }
    if (dialog == "plan" && deck?.plan != null) {
        PlanDialog(store, deck, deck.plan) { dialog = "" }
    }
    if (dialog == "filter") FilterDialog(store, library) { dialog = "" }
    if (deck != null && dialog in listOf("rename", "deleteDeck")) {
        val rename = dialog == "rename"
        var name by remember { mutableStateOf(deck.name) }
        AlertDialog(onDismissRequest = { dialog = "" }, title = { Title(if (rename) "重命名卡组" else "删除卡组？") },
            text = { if (rename) OutlinedTextField(name, { name = it }) else Text("将删除「${deck.name}」及子卡组中的卡片。") },
            confirmButton = { TextButton({
                store.change(dialog, JSONObject().put("deckId", deck.id).put("name", name)) {
                    dialog = ""
                    if (!rename) store.restoreHome() else store.deck = store.library?.decks?.find { it.id == deck.id }
                }
            }, enabled = !store.saving && name.isNotBlank()) { Text(if (rename) "保存" else "删除") } },
            dismissButton = { TextButton({ dialog = "" }) { Text("取消") } })
    }
    val filtered = result?.cards.orEmpty()
    Column {
        Header(deck?.name ?: "卡片", if (deck != null) store::back else null) {
            Box {
                var open by remember { mutableStateOf(false) }
                Action(Icons.Outlined.MoreVert, "卡片操作") { open = true }
                DropdownMenu(open, { open = false }) {
                    DropdownMenuItem({ Text("筛选与排序") }, { open = false; dialog = "filter" })
                    if (deck != null && deck.id != 0L) {
                        DropdownMenuItem({ Text("重命名卡组") }, { open = false; dialog = "rename" })
                        DropdownMenuItem({ Text("删除卡组") }, { open = false; dialog = "deleteDeck" })
                    }
                    library.undo?.let {
                        DropdownMenuItem({ Text("撤销 · $it") }, { open = false; store.change("restore") { store.restoreHome() } })
                    }
                }
            }
            Action(Icons.Outlined.Add, "添加卡片") { store.editor() }
        }
        OutlinedTextField(store.query, { store.query = it }, Modifier.fillMaxWidth().testTag("search"),
            placeholder = { Text("搜索问题、答案和笔记") }, singleLine = true, shape = RoundedCornerShape(22.dp),
            leadingIcon = { Icon(Icons.Outlined.Search, null) },
            trailingIcon = {
                if (store.query.isNotEmpty()) Action(Icons.Outlined.Close, "清除搜索") { store.query = "" }
            })
        if (store.filter != Filter()) TextButton({ store.filter = Filter() }) { Text("清除筛选") }
        key(query, store.filter) {
            LazyColumn(Modifier.fillMaxWidth()) {
                if (deck != null && query.isEmpty()) item {
                    Breakdown(deck.counts)
                    if (deck.limitedReviews > 0) Caption("还有 ${deck.limitedReviews} 张到期卡超出今日上限。")
                    deck.plan?.let { plan ->
                        Row(Modifier.fillMaxWidth().testTag("deck-plan").clickable { dialog = "plan" }
                            .padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.Tune, null, Modifier.size(18.dp))
                            Text("学习计划", Modifier.padding(start = 6.dp).weight(1f))
                            Caption("今天新卡 ${plan.newToday} · 复习 ${plan.reviewsToday}")
                            Icon(Icons.Outlined.ChevronRight, null, Modifier.size(18.dp), tint = muted)
                        }
                    }
                    if (deck.counts.total > 0) Primary("复习 ${deck.counts.total} 张", true) { store.start() }
                    else DueHint(result?.nextDue)
                }
                item { Caption("${result?.total ?: 0} 张卡片", Modifier.padding(vertical = 15.dp)) }
                if (result != null && filtered.isEmpty()) item {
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
                                if (deck == null) Cover(library.decks.first { it.id == card.deckId })
                                Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                                    Text(card.summary?.ifBlank { "媒体卡片" } ?: card.question, fontSize = 17.sp, fontWeight = FontWeight.Medium,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(card.subtitle ?: card.answer, color = muted, fontSize = 14.sp, maxLines = 1,
                                        overflow = TextOverflow.Ellipsis)
                                    if (card.flag != 0 || card.tags.isNotBlank() || card.buried)
                                        Caption(listOfNotNull(if (card.flag != 0) "⚑ ${card.flag}" else null,
                                            if (card.buried) "已搁置" else null, card.tags).joinToString("  "))
                                }
                                IconButton(onClick = { store.save(card.copy(suspended = !card.suspended)) },
                                    enabled = !store.saving) {
                                    if (card.suspended) Icon(Icons.Outlined.PlayCircle, "恢复复习", tint = palette.error)
                                    else Icon(Icons.Outlined.PauseCircle, "暂停复习", Modifier.size(21.dp),
                                        tint = if (card.due) seal else muted.copy(alpha = .45f))
                                }
                            }
                            if (index < filtered.lastIndex) HorizontalDivider(Modifier.padding(start = 19.dp))
                        }
                    }
                }
                if (filtered.size < (result?.total ?: 0)) item {
                    TextButton({ offset = filtered.size }) { Text("加载更多") }
                }
            }
        }
    }
}

@Composable
fun Editor(store: Store, library: Library) {
    val original = store.editing
    var deckId by rememberSaveable { mutableLongStateOf(original?.deckId ?: store.deck?.id ?: library.decks.first().id) }
    var question by rememberSaveable { mutableStateOf(original?.question.orEmpty()) }
    var answer by rememberSaveable { mutableStateOf(original?.answer.orEmpty()) }
    var note by rememberSaveable { mutableStateOf(original?.note.orEmpty()) }
    var tags by rememberSaveable { mutableStateOf(original?.tags.orEmpty()) }
    var rich by rememberSaveable { mutableStateOf(original?.rich ?: false) }
    var typeId by rememberSaveable { mutableLongStateOf(original?.typeId ?: -1L) }
    val types = remember(library) { library.types.sortedBy { !store.pinned(it.id) } }
    val type = types.first { it.id == typeId }
    var extra by rememberSaveable(typeId) { mutableStateOf(ArrayList(type.fields.drop(3).mapIndexed { j, _ ->
        original?.extra?.getOrNull(j).orEmpty()
    })) }
    var deleting by remember { mutableStateOf(false) }
    val resolver = LocalContext.current.contentResolver
    val attach = rememberLauncherForActivityResult(OpenDocument()) { uri ->
        if (uri != null) store.update {
            val mime = resolver.getType(uri).orEmpty()
            val suffix = android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
            require(suffix != null && (mime.startsWith("audio/") || mime.startsWith("image/"))) { "请选择图片或音频" }
            val data = withContext(Dispatchers.IO) {
                Base64.encodeToString(checkNotNull(resolver.openInputStream(uri)).use { it.readBytes() }, Base64.NO_WRAP)
            }
            val name = JSONObject(store.engine.request(JSONObject().put("op", "media")
                .put("name", "${java.util.UUID.randomUUID()}.$suffix").put("body", data))).getString("name")
            rich = true
            question += if (mime.startsWith("audio/")) "[sound:$name]" else "<img src=\"$name\">"
        }
    }
    if (deleting && original != null) AlertDialog(onDismissRequest = { deleting = false },
        title = { Title("删除笔记及全部关联卡片？") }, confirmButton = {
            TextButton({ store.change("delete", JSONObject().put("id", original.id)) { store.finishEditing() } }) { Text("删除") }
        }, dismissButton = { TextButton({ deleting = false }) { Text("取消") } })
    var paused by rememberSaveable { mutableStateOf(original?.suspended ?: false) }
    var menu by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<Item?>(null) }
    val card = Card(original?.id ?: 0L, deckId, question, answer, note, paused,
        typeId = typeId, tags = tags, rich = rich, extra = extra)
    var draft by remember { mutableStateOf<Draft?>(null) }
    LaunchedEffect(card) {
        if (original == null) {
            delay(150)
            try { draft = store.request("draft", JSONObject().put("card", JSONObject(wire.encodeToString(card)))) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { store.error = e.message }
        }
    }
    preview?.let { item ->
        androidx.compose.ui.window.Dialog(onDismissRequest = { preview = null }) {
            Surface(shape = RoundedCornerShape(18.dp)) {
                Column(Modifier.fillMaxWidth().fillMaxHeight(.8f)) {
                    Header("预览", { preview = null })
                    RichCard(store, item.id, typeId, true, Modifier.weight(1f).fillMaxWidth()) {}
                }
            }
        }
    }
    Column {
        Header(if (original == null) "添加卡片" else "编辑卡片", store::back) {
            TextButton({
                store.save(card) {
                    if (original == null) store.query = ""
                    store.finishEditing()
                }
            }, enabled = !store.saving && question.isNotBlank()) {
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
            if (original == null) Choice("笔记类型", types.map { it.name }, types.indexOf(type)) {
                typeId = types[it].id
            } else Caption(type.name)
            if (type.cloze) Caption("用 {{c1::内容}} 标记填空，用 c2 添加另一张卡。")
            field(type.fields.first(), "front", question) { question = it }
            if (type.fields.size >= 2) field(type.fields[1], "back", answer) { answer = it }
            if (type.fields.size >= 3) field(type.fields[2], "note", note) { note = it }
            extra.forEachIndexed { index, value ->
                field(type.fields[index + 3], "extra-$index", value) { next -> extra = ArrayList(extra).apply { set(index, next) } }
            }
            if (original == null && question.isNotEmpty()) draft?.let { Caption(it.message) }
            OutlinedTextField(tags, { tags = it }, Modifier.fillMaxWidth().testTag("tags"), label = { Text("标签 · 用空格分隔") })
            ToggleRow("编辑 HTML 源码", rich) { rich = it }
            TextButton({ attach.launch(arrayOf("image/*", "audio/*")) }) { Text("正面插入图片或音频") }
            original?.items?.forEach { item ->
                HorizontalDivider()
                TextButton({ preview = item }) { Text(item.label + " · 预览") }
                fun updateItem(action: String, dest: Long? = null) {
                    val data = JSONObject().put("id", item.id).put("action", action).put("deckId", dest)
                    store.change(if (action == "unbury") "unbury" else "item", data) { store.finishEditing() }
                }
                if (item.id != original?.id) {
                    Choice("移动至", library.decks.map { it.name }, library.decks.indexOfFirst { it.id == item.deckId }) {
                        updateItem("move", library.decks[it].id)
                    }
                    TextButton({ updateItem(if (item.suspended) "resume" else "suspend") }) {
                        Text(if (item.suspended) "恢复此卡片" else "暂停此卡片")
                    }
                }
                if (item.buried) TextButton({ updateItem("unbury") }) { Text("取消搁置") }
            }
            if (original != null) TextButton({ deleting = true }) { Text("删除笔记", color = palette.error) }
            if (original != null) Row(verticalAlignment = Alignment.CenterVertically) {
                Text("暂停复习", Modifier.weight(1f))
                Switch(paused, { paused = it })
            }
        }
    }
}

@Composable
fun CreateDeck(store: Store, dismiss: () -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    AlertDialog(onDismissRequest = dismiss, title = { Title("新建卡组") }, text = {
        OutlinedTextField(name, { name = it }, Modifier.testTag("name"), singleLine = true,
            label = { Text("卡组名称") })
    }, confirmButton = {
        TextButton({ store.create(name, dismiss) }, enabled = name.isNotBlank() && !store.saving) { Text("新建") }
    }, dismissButton = { TextButton(dismiss) { Text("取消") } })
}
