package dev.wengu

import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.*
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.*

fun dateLabel(now: Long, pattern: String): String = Instant.ofEpochMilli(now)
    .atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern(pattern, Locale.CHINA))

@Composable
fun Home(store: Store, library: Library, now: Long, wide: Boolean) {
    var menu by remember { mutableStateOf(false) }
    var creating by rememberSaveable { mutableStateOf(false) }
    val queue = library.queue(null, now)
    Column {
        Row(Modifier.fillMaxWidth().height(68.dp), verticalAlignment = Alignment.CenterVertically) {
            Mark()
            Spacer(Modifier.width(9.dp))
            Text("温故", fontSize = 23.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            Surface(shape = CircleShape, border = BorderStroke(1.dp, palette.outlineVariant)) {
                Row {
                    Box {
                        Action(Icons.Outlined.Add, "添加") { menu = true }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem({ Text("添加卡片") }, { menu = false; store.editor() },
                                leadingIcon = { Icon(Icons.Outlined.LibraryAdd, null) })
                            DropdownMenuItem({ Text("新建卡组") }, { menu = false; creating = true },
                                leadingIcon = { Icon(Icons.Outlined.CreateNewFolder, null) })
                        }
                    }
                    Action(Icons.Outlined.Settings, "设置") { store.page = Page.Settings }
                }
            }
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(top = if (wide) 54.dp else 14.dp, bottom = 12.dp)) {
            Caption(dateLabel(now, "M月d日 EEEE"))
            Spacer(Modifier.height(8.dp))
            if (wide) {
                Row(horizontalArrangement = Arrangement.spacedBy(64.dp)) {
                    Box(Modifier.weight(1f)) { Today(store, queue, library, now) }
                    Box(Modifier.weight(1f)) { Decks(store, library, now) }
                }
            } else {
                Today(store, queue, library, now)
                Spacer(Modifier.height(30.dp))
                Decks(store, library, now)
            }
        }
    }
    if (creating) CreateDeck(store, library) { creating = false }
}

@Composable
fun Breakdown(queue: List<Card>) {
    Row(Modifier.fillMaxWidth().padding(vertical = 16.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(15.dp)) {
        val new = queue.count { it.phase == Phase.New }
        val review = queue.count { it.phase == Phase.Review }
        listOf("新卡" to new, "学习中" to queue.size - new - review, "复习" to review)
            .forEachIndexed { i, (name, total) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(7.dp).background(listOf(palette.secondary, seal, palette.tertiary)[i], CircleShape))
                    Caption(" $name ")
                    Text("$total", fontSize = 15.sp, fontWeight = FontWeight.Medium)
                }
            }
    }
}

@Composable
fun DueHint(due: Long?) {
    if (due != null) Caption("下一张学习卡在 " + dateLabel(due, "HH:mm") + " 到期")
}

@Composable
private fun Today(store: Store, queue: List<Card>, library: Library, now: Long) {
    val seconds = queue.sumOf { when (it.phase) {
        Phase.New -> 25L
        Phase.Review -> 9L
        else -> 10L
    } }
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(if (queue.isEmpty()) "本轮已完成" else "今日待复习", fontSize = 20.sp, fontWeight = FontWeight.Medium)
                Row(verticalAlignment = Alignment.Bottom) {
                    Text("${queue.size}", fontSize = 66.sp, lineHeight = 76.sp, fontFamily = FontFamily.Serif)
                    Caption(" 张", Modifier.padding(bottom = 10.dp))
                }
                if (queue.isNotEmpty()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.Schedule, null, Modifier.size(15.dp), tint = muted)
                        Caption(" 约 ${max(1, (seconds / 60.0).roundToInt())} 分钟")
                    }
                }
            }
            Box(Modifier.weight(1.2f)) {
                if (queue.isNotEmpty()) Fan(queue)
                else Icon(Icons.Outlined.CheckCircle, null, Modifier.align(Alignment.Center).size(68.dp), tint = palette.tertiary)
            }
        }
        Breakdown(queue)
        if (queue.isNotEmpty()) Primary("开始复习", true) { store.start() }
        else DueHint(library.nextLearning(null, now))
    }
}

@Composable
private fun Fan(queue: List<Card>) {
    val spread = remember { Animatable(0f) }
    LaunchedEffect(Unit) { spread.animateTo(1f, tween(1250, easing = CubicBezierEasing(.31f, .29f, .28f, 1f))) }
    val groups = listOf(queue.count { it.phase == Phase.New }, queue.count { it.phase == Phase.Review })
    val gaps = queue.size - 1
    val angle = 70 * (gaps / (gaps + 48.0)).pow(.65)
    val layers = min(40, queue.size)
    BoxWithConstraints(Modifier.fillMaxWidth().aspectRatio(1.5f), contentAlignment = Alignment.Center) {
        val unit = maxWidth / 180
        repeat(layers) { i ->
            val top = i == layers - 1
            val fraction = if (layers == 1) .5 else i.toDouble() / (layers - 1)
            val a = angle * (2 * fraction - 1)
            val rad = Math.toRadians(a)
            val tint = when {
                (fraction * gaps).roundToInt() < groups[0] -> palette.secondary
                (fraction * gaps).roundToInt() >= queue.size - groups[1] -> palette.tertiary
                else -> seal
            }
            val shape = RoundedCornerShape(unit * 5)
            val base = tint.copy(alpha = if (top) .09f else .55f).compositeOver(palette.surface)
            Column(Modifier.size(unit * 53, unit * 75).graphicsLayer {
                val f = spread.value
                rotationZ = -5f + (5f + a.toFloat()) * f
                translationX = unit.toPx() * 55 * sin(rad).toFloat() * f
                translationY = unit.toPx() * (55 - angle * .15 - 55 * cos(rad)).toFloat() * f
                this.shape = shape
                shadowElevation = if (i == 0 || top) 3.dp.toPx() else 0f
            }.background(base, shape).border(.7.dp, Color.Black.copy(alpha = .23f), shape)
                .padding(1.dp).border(.6.dp, Color.White.copy(alpha = .52f), shape),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                if (top) {
                    Text(queue.first().question, Modifier.padding(horizontal = 4.dp), fontFamily = FontFamily.Serif,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, fontSize = (unit.value * 11).sp,
                        lineHeight = (unit.value * 13).sp)
                    Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        HorizontalDivider(Modifier.width(unit * 9))
                        Mark(7)
                        HorizontalDivider(Modifier.width(unit * 9))
                    }
                }
            }
        }
    }
}

@Composable
fun Cover(deck: Deck) {
    val tint = listOf(seal, palette.secondary, palette.tertiary, palette.error)[(deck.id - 1) % 4]
    Box(Modifier.size(41.dp, 47.dp).clip(RoundedCornerShape(6.dp)).background(tint.copy(alpha = .12f))) {
        Box(Modifier.padding(start = 6.dp).width(1.dp).fillMaxHeight().background(tint.copy(alpha = .3f)))
        Box(Modifier.padding(start = 5.dp).align(Alignment.Center)) {
            when (deck.id) {
                1, 2 -> Text(if (deck.id == 1) "あ" else "Aa", color = tint, fontSize = 19.sp, fontFamily = FontFamily.Serif)
                else -> Icon(when (deck.id) {
                    3 -> Icons.Outlined.Eco
                    4 -> Icons.Outlined.AccountBalance
                    else -> Icons.Outlined.BookmarkBorder
                }, null, tint = tint)
            }
        }
    }
}

@Composable
private fun Decks(store: Store, library: Library, now: Long) {
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Title("我的卡组", Modifier.weight(1f))
            Caption("${library.decks.size} 组 · ${library.cards.size} 张")
        }
        Spacer(Modifier.height(6.dp))
        library.decks.forEachIndexed { i, deck ->
            if (i > 0) HorizontalDivider(Modifier.padding(start = 56.dp))
            Row(Modifier.fillMaxWidth().clickable {
                store.deck = deck
                store.page = Page.Deck
            }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Cover(deck)
                Column(Modifier.weight(1f).padding(horizontal = 15.dp)) {
                    Text(deck.name, fontWeight = FontWeight.Medium, fontSize = 17.sp,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Caption("共 ${library.cardsIn(deck.id).size} 张")
                }
                val count = library.queue(deck.id, now).size
                if (count > 0) Text("$count", fontSize = 17.sp)
                else Icon(Icons.Outlined.Check, "已完成", tint = palette.tertiary)
                Icon(Icons.Outlined.ChevronRight, null, Modifier.padding(start = 8.dp).size(19.dp), tint = muted)
            }
        }
    }
}
