package dev.wengu

import android.graphics.Bitmap
import android.os.SystemClock
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Rule
import org.junit.Test

class Acceptance {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private val files get() = instrumentation.targetContext.filesDir

    private fun pause(ms: Long = 900L) {
        ui.waitForIdle()
        SystemClock.sleep(ms)
    }

    private fun see(text: String) {
        ui.waitUntil(10000) { ui.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
        ui.onAllNodesWithText(text).onFirst().assertIsDisplayed()
    }

    private fun SemanticsNodeInteraction.tap() {
        assertIsDisplayed().performTouchInput { click() }
        pause()
    }
    private fun tap(text: String) = ui.onNodeWithText(text).tap()
    private fun icon(name: String) = ui.onNodeWithContentDescription(name).tap()

    private fun enter(tag: String, value: String) {
        val node = ui.onNodeWithTag(tag)
        node.performClick()
        node.performTextReplacement(value)
        pause(750)
    }

    private fun capture(name: String) {
        pause(250)
        val frame = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
        File(files, "$name.png").outputStream().use { check(frame.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        frame.recycle()
    }

    // The host starts the recorder only after the cold start finishes.
    private fun ready() {
        see("开始复习")
        if (InstrumentationRegistry.getArguments().getString("record") == "true") {
            File(files, "ready").createNewFile()
            ui.waitUntil(30000) { File(files, "recording").exists() }
        }
        pause(1700)
    }

    @org.junit.After fun stopRecording() {
        if (File(files, "recording").exists()) {
            File(files, "finished").createNewFile()
            ui.waitUntil(15000) { File(files, "stopped").exists() }
        }
    }

    @Test fun review() {
        ready()
        capture("home")
        tap("开始复习")
        see("夕焼け")
        capture("review")
        val question = ui.onNodeWithText("夕焼け").fetchSemanticsNode().boundsInRoot
        tap("显示答案")
        see("ゆうやけ  ·  晚霞")
        check(question == ui.onNodeWithText("夕焼け").fetchSemanticsNode().boundsInRoot)
        capture("answer")
        pause(850)
        tap("良好")
        see("犬")
        icon("撤销评分")
        see("ゆうやけ  ·  晚霞")
        tap("简单")
        tap("犬")
        see("いぬ  ·  狗")
        pause(700)
        tap("困难")
        see("本轮剩余 19 张")
        icon("结束复习")
        see("19")
        pause()
    }

    @Test fun deck() {
        ready()
        ui.onNodeWithText("艺术史").performScrollTo().tap()
        see("复习 3 张")
        capture("deck")
        tap("复习 3 张")
        for ((answer, rating) in listOf("王希孟" to "良好", "莫奈《日出·印象》" to "简单", "黄公望" to "简单")) {
            tap("显示答案")
            see(answer)
            pause(850)
            tap(rating)
        }
        see("本轮复习完成")
        see("已复习 3 张")
        capture("complete")
        tap("完成")
        ui.onNodeWithText("复习 3 张").assertDoesNotExist()
        icon("返回")
        see("18")
        pause()
    }

    @Test fun create() {
        ready()
        icon("添加")
        tap("新建卡组")
        enter("name", "自然科学")
        tap("新建")
        see("还没有卡片")
        icon("添加卡片")
        enter("front", "水的化学式是什么？")
        enter("back", "H₂O")
        enter("note", "每个水分子由两个氢原子和一个氧原子构成。")
        capture("editor")
        tap("保存")
        see("复习 1 张")
        tap("复习 1 张")
        see("水的化学式是什么？")
        tap("显示答案")
        see("H₂O")
        pause(1100)
        tap("良好")
        see("本轮复习完成")
        pause()
    }

    @Test fun manage() {
        ready()
        tap("卡片")
        capture("cards")
        enter("search", "tranquil")
        see("1 张卡片")
        ui.onNodeWithTag("card-15").tap()
        see("编辑卡片")
        enter("note", "A tranquil lake at sunrise. 清晨平静的湖面。")
        tap("保存")
        see("1 张卡片")
        icon("暂停复习")
        ui.onNodeWithContentDescription("恢复复习").assertIsDisplayed()
        pause(600)
        icon("恢复复习")
        ui.onNodeWithContentDescription("暂停复习").assertIsDisplayed()
        enter("search", "湖面")
        see("tranquil")
        icon("清除搜索")
        see("24 张卡片")
        pause()
    }

    @Test fun appearance() {
        ready()
        icon("设置")
        capture("settings")
        tap("炭灰")
        ui.onNodeWithTag("intervals").tap()
        ui.onNodeWithTag("intervals").assertIsOff()
        tap("自部署服务器")
        see("验证并保存")
        capture("server")
        icon("返回")
        icon("返回")
        pause()
        capture("dark")
        tap("开始复习")
        tap("显示答案")
        ui.onNodeWithText("10 分钟").assertDoesNotExist()
        tap("良好")
        icon("结束复习")
        tap("统计")
        see("复习节律")
        see("1")
        capture("stats")
        pause(1600)
    }
}
