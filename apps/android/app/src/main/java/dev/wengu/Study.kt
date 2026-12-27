package dev.wengu

import androidx.compose.animation.*
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*

@Composable
fun Study(store: Store, library: Library) {
    val session = store.session ?: return
    val card = session.card
    val done = session.done
    val haptic = LocalHapticFeedback.current
    val progress by animateFloatAsState(done.toFloat() / maxOf(1, done + session.remaining))
    Column(Modifier.fillMaxSize().padding(bottom = 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.heightIn(min = 72.dp), verticalAlignment = Alignment.CenterVertically) {
            Action(Icons.Outlined.Close, "结束复习", !store.saving, store::back)
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(store.deck?.name ?: "全部卡组", fontSize = 18.sp, fontWeight = FontWeight.Bold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Caption("本轮剩余 ${session.remaining} 张")
            }
            if (card != null) Box {
                var menu by remember { mutableStateOf(false) }
                var info by remember { mutableStateOf(false) }
                Action(Icons.Outlined.MoreVert, "复习操作", !store.saving) { menu = true }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem({ Text("为什么现在复习？") }, { menu = false; info = true })
                    DropdownMenuItem({ Text("编辑卡片") }, { menu = false; store.editor(card) })
                    DropdownMenuItem({ Text("搁置到明天") }, { menu = false; store.review("bury") })
                    DropdownMenuItem({ Text("暂停复习") }, { menu = false; store.review("suspend") })
                    listOf("清除标记","红色","橙色","绿色","蓝色","粉色","青色","紫色").forEachIndexed { index, name ->
                        DropdownMenuItem({ Text(if (index == session.flag) "✓ $name" else name) },
                            { menu = false; store.review("flag", index) })
                    }
                }
                if (info) AlertDialog(onDismissRequest = { info = false }, title = { Title("排期依据") },
                    text = { Text(session.why.joinToString("\n")) },
                    confirmButton = { TextButton({ info = false }) { Text("好") } })
            }
            Action(Icons.AutoMirrored.Outlined.Undo, "撤销评分", session.canUndo && !store.saving, store::undo)
        }
        LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth(),
            color = seal, trackColor = palette.outlineVariant, gapSize = 0.dp, drawStopIndicator = {})
        if (card == null) {
            Spacer(Modifier.weight(1f))
            Icon(Icons.Outlined.CheckCircle, null, Modifier.size(54.dp), tint = seal)
            Text(if (session.limitedReviews > 0) "今日计划已完成" else "本轮复习完成", Modifier.padding(vertical = 14.dp), fontSize = 27.sp, fontWeight = FontWeight.Bold)
            Caption(if (session.limitedReviews > 0) "还有 ${session.limitedReviews} 张到期卡超出今日上限。" else "当前到期卡已全部复习")
            Caption("已评分 $done 次")
            Spacer(Modifier.height(12.dp))
            DueHint(session.nextDue)
            Spacer(Modifier.weight(1f))
            Primary("完成", onClick = store::back)
            return@Column
        }
        fun reveal() {
            if (store.session == session && !store.revealed) {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                store.revealed = true
            }
        }
        key(session.token) {
            var interaction by remember { mutableStateOf<org.json.JSONObject?>(null) }
            if (session.rich) RichCard(store, card.id, card.typeId, store.revealed, Modifier.fillMaxWidth().weight(1f),
                result = { event ->
                    if (store.session == session && !store.saving && !store.revealed) {
                        interaction = event
                        val outcome = event.getString("outcome")
                        if (event.optBoolean("autoRate") && outcome != "completed") {
                            store.rate(session.token, if (outcome == "correct") Grade.Good else Grade.Again, event)
                        } else reveal()
                    }
                }) { reveal() }
            else BoxWithConstraints(Modifier.fillMaxWidth().weight(1f).clickable(enabled = !store.revealed) { reveal() }) {
                val top = (maxHeight * .16f).coerceAtMost(132.dp)
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = top, bottom = 28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    Caption(library.decks.first { it.id == card.deckId }.name)
                    Spacer(Modifier.height(30.dp))
                    val size = if (card.question.length < 4) 60 else 32
                    Text(card.question, fontFamily = FontFamily.Serif, fontSize = size.sp,
                        lineHeight = (size + 10).sp, textAlign = TextAlign.Center)
                    androidx.compose.animation.AnimatedVisibility(store.revealed,
                        enter = fadeIn(tween(240)) + slideInVertically(tween(220)) { it / 12 }) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Row(Modifier.width(170.dp).padding(vertical = 33.dp), verticalAlignment = Alignment.CenterVertically) {
                                HorizontalDivider(Modifier.weight(1f))
                                Box(Modifier.padding(horizontal = 13.dp)) { Mark(20) }
                                HorizontalDivider(Modifier.weight(1f))
                            }
                            Text(card.answer, fontSize = 23.sp, lineHeight = 32.sp,
                                fontWeight = FontWeight.Medium, textAlign = TextAlign.Center)
                            if (card.note.isNotBlank()) Text(card.note, Modifier.padding(top = 20.dp),
                                fontSize = 17.sp, lineHeight = 28.sp, color = muted, textAlign = TextAlign.Center)
                        }
                    }
                }
            }
            Box(Modifier.heightIn(min = 76.dp), contentAlignment = Alignment.Center) {
                if (!store.revealed) Primary("显示答案") { reveal() }
                else Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    Grade.entries.forEach { grade ->
                        Surface(onClick = { store.rate(session.token, grade, interaction?.put("autoRate", false)) }, enabled = !store.saving,
                            modifier = Modifier.weight(1f), shape = CircleShape, color = palette.surface,
                            shadowElevation = 2.dp, border = BorderStroke(1.dp, palette.outlineVariant)) {
                            Column(Modifier.heightIn(min = 64.dp).padding(vertical = 7.dp),
                                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                                Text(grade.label, fontSize = 17.sp, color = grade.tint, fontWeight = FontWeight.SemiBold)
                                if (store.intervals) Text(session.labels[grade.ordinal], color = muted, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}
