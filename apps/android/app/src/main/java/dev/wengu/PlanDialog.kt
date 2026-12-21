package dev.wengu

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.json.JSONObject

@Composable
private fun PlanField(label: String, value: String, extra: Int = 0, studied: Int = 0,
                      enabled: Boolean = true, update: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        if (extra > 0) TextButton({
            update((maxOf(studied, value.toIntOrNull() ?: 0) + extra).coerceAtMost(9999).toString())
        }, enabled = enabled && (value.toIntOrNull() ?: 0) < 9999) { Text("+$extra") }
        OutlinedTextField(value, { if (it.length <= 4 && it.all { ch -> ch in '0'..'9' }) update(it) },
            Modifier.width(86.dp), enabled = enabled, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
    }
}

@Composable
fun PlanDialog(store: Store, deck: Deck, plan: DeckPlan, dismiss: () -> Unit) {
    var daily by rememberSaveable { mutableStateOf(plan.newPerDay.toString()) }
    var reviews by rememberSaveable { mutableStateOf(plan.reviewsPerDay.toString()) }
    var target by rememberSaveable { mutableStateOf(plan.retentionPercent.toString()) }
    var today by rememberSaveable { mutableStateOf(plan.newToday.takeUnless { it == 0 || it == plan.newPerDay }?.toString()) }
    var due by rememberSaveable { mutableStateOf(plan.reviewsToday.takeUnless { it == plan.reviewsPerDay }?.toString()) }
    var only by rememberSaveable { mutableStateOf(plan.newToday == 0 && plan.newPerDay > 0) }
    val newToday = if (only) "0" else today ?: daily
    val reviewsToday = due ?: reviews
    val valid = listOf(daily, reviews, newToday, reviewsToday).all { it.toIntOrNull() in 0..9999 } &&
        target.toIntOrNull() in 70..99
    AlertDialog(onDismissRequest = dismiss, title = { Title("学习计划") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Caption("每日计划 · ${deck.name}")
            PlanField("新卡上限", daily) { daily = it }
            PlanField("复习上限", reviews) { reviews = it }
            PlanField("目标记住率 (%)", target) { target = it }
            Caption("目标越高，复习越频繁。修改后从下次评分起生效。")
            if (deck.hasChildren) Caption("从本组开始学习时，上限包含子卡组。子卡组仍有各自的上限。")
            HorizontalDivider(Modifier.padding(top = 12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("仅限今天", Modifier.weight(1f))
                TextButton({ today = null; due = null; only = false }) { Text("恢复每日计划") }
            }
            Caption("今天已学 ${plan.newStudied} 张新卡，已复习 ${plan.reviewStudied} 张。")
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("今天只复习", Modifier.weight(1f))
                Switch(only, { only = it }, Modifier.testTag("review-only"))
            }
            PlanField("新卡上限", newToday, 10, plan.newStudied, !only) { today = it }
            PlanField("复习上限", reviewsToday, 50, plan.reviewStudied) { due = it }
            Caption("上限包括今天已学的卡片。明天自动恢复每日计划。")
            if (!valid) Text("张数须为 0 至 9999 的整数，目标记住率为 70% 至 99%。", color = palette.error)
        }
    }, confirmButton = {
        TextButton({
            val next = plan.copy(newPerDay = daily.toInt(), reviewsPerDay = reviews.toInt(),
                retentionPercent = target.toInt(), newToday = newToday.toInt(), reviewsToday = reviewsToday.toInt())
            store.change("plan", JSONObject().put("deckId", deck.id).put("plan", JSONObject(Json.encodeToString(next))), dismiss)
        }, enabled = valid && !store.saving) { Text("保存") }
    }, dismissButton = { TextButton(dismiss) { Text("取消") } })
}
