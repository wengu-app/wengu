package dev.wengu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.*
import java.time.LocalDate
import kotlin.math.roundToInt

@Composable
fun Stats(store: Store, now: Long, wide: Boolean) {
    var value by remember { mutableStateOf<Report?>(null) }
    var deck by remember { mutableStateOf<Long?>(null) }
    val decks = store.library?.decks.orEmpty()
    LaunchedEffect(now, deck, store.revision) {
        try { value = store.stats(deck) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { store.error = e.message }
    }
    val report = value ?: return
    Column {
        Header("统计") {
            Choice("", listOf("全部卡组") + decks.map { it.name }, decks.indexOfFirst { it.id == deck } + 1) {
                deck = decks.getOrNull(it - 1)?.id
            }
        }
        Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(23.dp)) {
            Row {
                listOf("今日复习" to "${report.today}", "近 30 天" to "${report.month}", "记住率" to report.retention)
                    .forEach { (name, value) ->
                        Column(Modifier.weight(1f)) {
                            Caption(name)
                            Text(value, Modifier.padding(top = 6.dp), fontFamily = FontFamily.Serif, fontSize = 34.sp)
                        }
                    }
            }
            HorizontalDivider()
            if (wide) {
                Row(horizontalArrangement = Arrangement.spacedBy(64.dp)) {
                    Box(Modifier.weight(1f)) { Rhythm(report.history) }
                    Box(Modifier.weight(1f)) { Ratings(report) }
                }
            } else {
                Rhythm(report.history)
                HorizontalDivider()
                Ratings(report)
            }
            HorizontalDivider()
            Title("到期预测 · 今天起 31 天")
            val peak = maxOf(1, report.upcoming.maxOrNull() ?: 0)
            if (report.upcoming.none { it > 0 }) Caption("未来 31 天暂无到期卡片")
            else Row(Modifier.fillMaxWidth().height(96.dp), horizontalArrangement = Arrangement.spacedBy(3.dp),
                verticalAlignment = Alignment.Bottom) {
                report.upcoming.forEachIndexed { index, count ->
                    Box(Modifier.weight(1f).height((if (count == 0) 0f else maxOf(1f, 96f * count / peak)).dp)
                        .background(if (index == 0) seal else palette.secondary, RoundedCornerShape(3.dp))
                        .semantics { contentDescription = "$index 天后 $count 张" })
                }
            }
            report.lines.forEach { Text(it) }
        }
    }
}

@Composable
private fun Rhythm(days: List<Day>) {
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Title("复习节律", Modifier.weight(1f))
            Caption("近 16 周")
        }
        Spacer(Modifier.height(18.dp))
        if (days.none { it.reviews > 0 }) {
            Caption("近 16 周暂无复习记录")
            return@Column
        }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            repeat(16) { week ->
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    repeat(7) { day ->
                        val date = days[week * 7 + day]
                        val count = date.reviews
                        val alpha = when (count) {
                            0 -> 0f
                            in 1..3 -> .2f
                            in 4..6 -> .4f
                            in 7..9 -> .62f
                            else -> .9f
                        }
                        val shape = RoundedCornerShape(3.dp)
                        Box(Modifier.aspectRatio(1f).background(ink.copy(alpha = alpha), shape)
                            .then(if (date == days.last()) Modifier.border(1.5.dp, seal, shape) else Modifier)
                            .semantics { contentDescription = "${dateLabel(date.dayStartMs, "M月d日")} 复习 $count 次" })
                    }
                }
            }
        }
        Row(Modifier.padding(top = 9.dp)) {
            Caption(dateLabel(days.first().dayStartMs, "M月d日"), Modifier.weight(1f))
            Caption("今天")
        }
    }
}

@Composable
private fun Ratings(report: Report) {
    Column(verticalArrangement = Arrangement.spacedBy(15.dp)) {
        Title("近 30 天评分")
        Grade.entries.forEach { grade ->
            val count = report.ratings[grade.ordinal]
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(grade.label, fontSize = 15.sp)
                LinearProgressIndicator(progress = { count.toFloat() / maxOf(1, report.month) },
                    modifier = Modifier.weight(1f).padding(horizontal = 18.dp).height(7.dp), color = grade.tint,
                    trackColor = palette.outlineVariant, gapSize = 0.dp, drawStopIndicator = {})
                Text("$count", Modifier.widthIn(min = 28.dp))
            }
        }
        Caption("记住率按近 30 天复习卡中选择「困难」「良好」或「简单」的比例计算。每天 ${report.rolloverHour} 点开始新的学习日。")
    }
}
