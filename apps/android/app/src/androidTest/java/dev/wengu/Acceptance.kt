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
    @get:Rule(order = 0) val seed = object : org.junit.rules.ExternalResource() {
        override fun before() {
            if (InstrumentationRegistry.getArguments().getString("scene") in listOf("first", "rich")) return
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            kotlinx.coroutines.runBlocking {
                MobileEngine(context, context.filesDir.resolve("library.sqlite").path).use {
                    if (InstrumentationRegistry.getArguments().getString("scene") == "artifact") {
                        it.importStream(org.json.JSONObject().put("op","import").put("format","wgpkg")) {
                            InstrumentationRegistry.getInstrumentation().context.assets.open("starter-10.wgpkg")
                        }
                    } else it.request(org.json.JSONObject().put("op", "open").put("testing", true))
                }
            }
        }
    }
    @get:Rule(order = 1) val ui = createAndroidComposeRule<MainActivity>()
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
        if (tag in listOf("front", "back", "note", "tags")) node.performScrollTo()
        node.performClick()
        node.performTextReplacement(value)
        pause(750)
    }

    private fun capture(name: String) {
        pause(250)
        requireForeground()
        val frame = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
        File(files, "$name.png").outputStream().use { check(frame.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        frame.recycle()
    }

    private fun requireForeground() {
        ui.waitUntil(8000) {
            val root = instrumentation.uiAutomation.rootInActiveWindow
            root?.packageName?.toString() == instrumentation.targetContext.packageName
        }
    }

    // The host starts the recorder only after the cold start finishes.
    private fun ready(action: String = "开始复习") {
        see(action)
        requireForeground()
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

    @Test fun first() {
        ready("仅在本机使用")
        capture("start")
        tap("登录或注册")
        see("登录并同步")
        capture("signin")
        tap("注册账号")
        see("注册并同步")
        capture("signup")
        icon("返回")
        tap("连接自部署服务器")
        see("连接并同步")
        capture("selfhost")
        icon("返回")
        tap("仅在本机使用")
        see("制作第一张卡")
        see("导入温故或 Anki 卡组")
        capture("empty")
        tap("制作第一张卡")
        enter("front", "水的化学式是什么？")
        enter("back", "H₂O")
        tap("保存")
        see("开始复习")
        tap("统计")
        see("复习节律")
        see("近 16 周暂无复习记录")
        capture("emptystats")
        tap("今日")
        tap("开始复习")
        tap("显示答案")
        see("H₂O")
        tap("简单")
        see("已评分 1 次")
        icon("撤销评分")
        see("H₂O")
        pause()
    }

    @Test fun review() {
        ready()
        capture("home")
        tap("开始复习")
        see("行到水穷处，")
        capture("review")
        val question = ui.onNodeWithText("行到水穷处，").fetchSemanticsNode().boundsInRoot
        tap("显示答案")
        see("坐看云起时。")
        check(question == ui.onNodeWithText("行到水穷处，").fetchSemanticsNode().boundsInRoot)
        capture("answer")
        pause(850)
        tap("良好")
        see("江流天地外，")
        icon("撤销评分")
        see("坐看云起时。")
        tap("简单")
        tap("江流天地外，")
        see("山色有无中。")
        pause(700)
        tap("困难")
        see("本轮剩余 23 张")
        icon("结束复习")
        see("23")
        pause()
    }

    @Test fun deck() {
        ready()
        ui.onNodeWithText("艺术史").performScrollTo().tap()
        see("复习 3 张")
        capture("deck")
        ui.onNodeWithTag("deck-plan").tap()
        see("今天只复习")
        capture("plan")
        ui.onNodeWithTag("review-only").tap()
        tap("保存")
        ui.onNodeWithText("复习 3 张").assertDoesNotExist()
        ui.onNodeWithTag("deck-plan").tap()
        ui.onNodeWithTag("review-only").assertIsOn().tap()
        tap("保存")
        see("复习 3 张")
        tap("复习 3 张")
        for ((answer, rating) in listOf("王希孟" to "简单", "莫奈《日出·印象》" to "简单", "黄公望" to "简单")) {
            tap("显示答案")
            see(answer)
            pause(850)
            tap(rating)
        }
        see("本轮复习完成")
        see("已评分 3 次")
        capture("complete")
        tap("完成")
        ui.onNodeWithText("复习 3 张").assertDoesNotExist()
        icon("返回")
        see("21")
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
        tap("简单")
        see("本轮复习完成")
        pause()
    }

    @Test fun manage() {
        ready()
        tap("卡片")
        capture("cards")
        enter("search", "tranquil")
        see("1 张卡片")
        ui.onNodeWithText("形容词  ·  宁静的").tap()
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
        capture("stats")
        pause(1600)
    }

    @Test fun tools() {
        ready()
        icon("设置")
        tap("温故账号")
        see("登录并同步")
        capture("account")
        icon("返回")
        ui.onNodeWithText("导入与导出").performScrollTo().tap()
        see("导出 .apkg")
        capture("transfer")
        icon("返回")
        icon("返回")
        tap("卡片")
        icon("卡片操作")
        tap("筛选与排序")
        see("应用")
        capture("filter")
        tap("应用")
        tap("今日")
        tap("开始复习")
        icon("复习操作")
        tap("为什么现在复习？")
        see("排期依据")
        capture("why")
        tap("好")
        pause()
    }

    private fun rendered(side: String, artifact: Boolean = false) {
        fun find(view: android.view.View): android.webkit.WebView? {
            if (view is android.webkit.WebView) return view
            if (view is android.view.ViewGroup) {
                for (index in 0 until view.childCount) find(view.getChildAt(index))?.let { return it }
            }
            return null
        }
        val height = java.util.concurrent.atomic.AtomicInteger(-1)
        ui.waitUntil(15000) {
            ui.runOnUiThread {
                val web = find(ui.activity.window.decorView)
                if (web?.title == "wengu-$side") {
                    val check = if (artifact) "document.querySelector('button')?.textContent === '切换到文字' && " else ""
                    web.evaluateJavascript(check + "document.querySelector('iframe')?.getBoundingClientRect().height || 0") {
                        height.set(it.toDoubleOrNull()?.toInt() ?: 0)
                    }
                }
            }
            height.get() >= 200
        }
        pause(900)
    }

    @Test fun artifact() {
        ready()
        tap("开始复习")
        rendered("question", artifact = true)
        capture("artifact")
        tap("显示答案")
        rendered("answer", artifact = true)
        capture("artifactanswer")
        tap("良好")
        icon("撤销评分")
        rendered("answer", artifact = true)
    }

    @Test fun rich() {
        ready("仅在本机使用")
        capture("start")
        tap("仅在本机使用")
        see("制作第一张卡")
        tap("制作第一张卡")
        ui.onNodeWithText("笔记类型", substring = true).tap()
        tap("双向")
        enter("front", "Water")
        enter("back", "H2O")
        tap("保存")
        see("开始复习")
        tap("开始复习")
        rendered("question")
        capture("rich")
        tap("显示答案")
        rendered("answer")
        capture("richanswer")
        tap("简单")
        see("显示答案")
        rendered("question")
        pause()
    }
}
