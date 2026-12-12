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
fun Stats(library: Library, now: Long, wide: Boolean) {
    val today = studyDay(now)
    val days = remember(library, today) { library.history.groupBy { studyDay(it.at) } }
    val month = days.filterKeys { it in today.minusDays(29)..today }.values.flatten()
    val reviews = month.filter { it.wasReview }
    val retention = if (reviews.isEmpty()) "—" else
        "${(100.0 * reviews.count { it.grade != Grade.Again } / reviews.size).roundToInt()}%"
    Column {
        Header("统计")
        Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(23.dp)) {
            Row {
                listOf("今日复习" to "${days[today].orEmpty().size}", "近 30 天" to "${month.size}", "记住率" to retention)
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
                    Box(Modifier.weight(1f)) { Rhythm(today, days) }
                    Box(Modifier.weight(1f)) { Ratings(month) }
                }
            } else {
                Rhythm(today, days)
                HorizontalDivider()
                Ratings(month)
            }
        }
    }
}

@Composable
private fun Rhythm(today: LocalDate, days: Map<LocalDate, List<Review>>) {
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Title("复习节律", Modifier.weight(1f))
            Caption("近 16 周")
        }
        Spacer(Modifier.height(18.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            repeat(16) { week ->
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    repeat(7) { day ->
                        val date = today.minusDays((111 - week * 7 - day).toLong())
                        val count = days[date].orEmpty().size
                        val alpha = when (count) {
                            0 -> .06f
                            in 1..3 -> .2f
                            in 4..6 -> .4f
                            in 7..9 -> .62f
                            else -> .9f
                        }
                        val shape = RoundedCornerShape(3.dp)
                        Box(Modifier.aspectRatio(1f).background(ink.copy(alpha = alpha), shape)
                            .then(if (date == today) Modifier.border(1.5.dp, seal, shape) else Modifier)
                            .semantics { contentDescription = "$date 复习 $count 次" })
                    }
                }
            }
        }
        Row(Modifier.padding(top = 9.dp)) {
            Caption(dateLabel(today.minusDays(111).startMs(), "M月d日"), Modifier.weight(1f))
            Caption("今天")
        }
    }
}

@Composable
private fun Ratings(month: List<Review>) {
    Column(verticalArrangement = Arrangement.spacedBy(15.dp)) {
        Title("近 30 天评分")
        Grade.entries.forEach { grade ->
            val count = month.count { it.grade == grade }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(grade.label, fontSize = 15.sp)
                LinearProgressIndicator(progress = { count.toFloat() / maxOf(1, month.size) },
                    modifier = Modifier.weight(1f).padding(horizontal = 18.dp).height(7.dp), color = grade.tint,
                    trackColor = palette.outlineVariant, gapSize = 0.dp, drawStopIndicator = {})
                Text("$count", Modifier.widthIn(min = 28.dp))
            }
        }
        Caption("记住率按近 30 天复习卡中选择「困难」「良好」或「简单」的比例计算。统计包含示例记录，每天凌晨 4 点更新日期。")
    }
}
