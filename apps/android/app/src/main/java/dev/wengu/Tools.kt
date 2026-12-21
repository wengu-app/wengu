package dev.wengu

import android.net.Uri
import android.util.Base64
import android.webkit.*
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject

data class Filter(val state: String? = null, val tag: String? = null, val type: Long? = null,
                  val deck: Long? = null, val sort: String = "created", val desc: Boolean = false) {
    fun json() = JSONObject().put("state", state).put("tags", tag?.let { JSONArray().put(it) })
        .put("noteTypeId", type).put("deckId", deck).put("sort",
            JSONObject().put("by", sort).put("direction", if (desc) "desc" else "asc"))
}

@Composable
fun Choice(label: String, options: List<String>, selected: Int, choose: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton({ open = true }) { Text("$label  ${options.getOrNull(selected).orEmpty()} ▾", maxLines = 1) }
        DropdownMenu(open, { open = false }) {
            options.forEachIndexed { index, text ->
                DropdownMenuItem({ Text(text) }, { choose(index); open = false })
            }
        }
    }
}

@Composable
fun FilterDialog(store: Store, library: Library, dismiss: () -> Unit) {
    var value by remember { mutableStateOf(store.filter) }
    val states = listOf(null, "new", "learning", "review", "due", "flagged", "suspended", "buried")
    val sorts = listOf("created", "modified", "sortField")
    val types = library.types.filter { it.id > 0 }
    AlertDialog(onDismissRequest = dismiss, title = { Title("筛选与排序") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (store.deck == null) Choice("卡组", listOf("全部") + library.decks.map { it.name },
                library.decks.indexOfFirst { it.id == value.deck } + 1) {
                value = value.copy(deck = library.decks.getOrNull(it - 1)?.id)
            }
            Choice("状态", listOf("全部","新卡","学习中","复习","到期","已标记","已暂停","已搁置"), states.indexOf(value.state)) {
                value = value.copy(state = states[it])
            }
            Choice("标签", listOf("全部") + library.tags, library.tags.indexOfFirst { it == value.tag } + 1) {
                value = value.copy(tag = library.tags.getOrNull(it - 1))
            }
            Choice("类型", listOf("全部") + types.map { it.name }, types.indexOfFirst { it.id == value.type } + 1) {
                value = value.copy(type = types.getOrNull(it - 1)?.id)
            }
            Choice("排序", listOf("创建时间","修改时间","排序字段"), sorts.indexOf(value.sort)) {
                value = value.copy(sort = sorts[it])
            }
            Choice("顺序", listOf("升序","降序"), if (value.desc) 1 else 0) { value = value.copy(desc = it == 1) }
        }
    }, confirmButton = { TextButton({ store.filter = value; dismiss() }) { Text("应用") } },
        dismissButton = { TextButton({ store.filter = Filter(); dismiss() }) { Text("清除筛选") } })
}

@Composable
fun Transfer(store: Store, library: Library) {
    val resolver = LocalContext.current.contentResolver
    var media by remember { mutableStateOf(true) }
    var progress by remember { mutableStateOf(true) }
    var deck by remember { mutableStateOf<Long?>(null) }
    var result by remember { mutableStateOf("") }
    val pick = rememberLauncherForActivityResult(OpenDocument()) { uri ->
        if (uri != null) store.update {
            val body = withContext(Dispatchers.IO) {
                Base64.encodeToString(checkNotNull(resolver.openInputStream(uri)).use { it.readBytes() }, Base64.NO_WRAP)
            }
            val report = JSONObject(store.engine.request(JSONObject().put("op", "import").put("body", body)))
            store.imported()
            result = report.getString("message") + "\n" + report.getJSONArray("warnings").join("\n")
        }
    }
    LaunchedEffect(Unit) {
        if (store.startRoute) pick.launch(arrayOf("*/*"))
    }
    val save = rememberLauncherForActivityResult(CreateDocument("application/octet-stream")) { uri ->
        if (uri != null) store.update {
            val report = JSONObject(store.engine.request(JSONObject().put("op", "export")
                .put("deckId", deck).put("media", media).put("scheduling", progress)))
            withContext(Dispatchers.IO) {
                checkNotNull(resolver.openOutputStream(uri, "wt")).use { it.write(Base64.decode(report.getString("body"), Base64.NO_WRAP)) }
            }
            result = "已导出 Anki 卡组\n" + report.getJSONArray("warnings").join("\n")
        }
    }
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Header("导入与导出", store::back)
        Caption("从设备或云盘导入 .apkg 或 .colpkg 文件，合并到当前资料库。")
        Primary("导入 Anki 文件", enabled = !store.saving) { pick.launch(arrayOf("*/*")) }
        HorizontalDivider()
        Choice("导出范围", listOf("全部卡组") + library.decks.map { it.name }, library.decks.indexOfFirst { it.id == deck } + 1) {
            deck = library.decks.getOrNull(it - 1)?.id
        }
        ToggleRow("包含媒体", media) { media = it }
        ToggleRow("包含学习进度", progress) { progress = it }
        Primary("导出 .apkg", enabled = !store.saving && library.total > 0) { save.launch("Wengu.apkg") }
        if (store.saving) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (result.isNotEmpty()) Text(result)
    }
}

@Composable
fun ToggleRow(name: String, value: Boolean, change: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(name, Modifier.weight(1f))
        Switch(value, change)
    }
}

@Composable
fun Account(store: Store) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var register by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    var connecting by remember { mutableStateOf(false) }
    val config = store.connection
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Header("温故账号", store::back)
        if (config != null) {
            Text(config.email ?: config.address)
            Caption(store.syncStatus.ifEmpty { "资料库版本 ${config.head.rev}" })
            Primary("立即同步", enabled = !store.saving) { store.sync() }
            TextButton({ store.connect(null) }, enabled = !store.saving) {
                Text(if (config.email != null) "退出登录" else "断开自部署连接")
            }
        } else {
            Caption(if ((store.library?.total ?: 0) > 0) "登录会切换到账号资料库。本机卡片会保留，不会自动上传。若两边已有卡组，请先导出再手动导入。"
                else "登录后自动同步卡组和复习进度，每个账号有 100 MB 免费附件空间。")
            OutlinedTextField(email, { email = it }, Modifier.fillMaxWidth(), label = { Text("邮箱") }, singleLine = true)
            OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(), label = { Text("密码（至少 10 个字符）") },
                singleLine = true, visualTransformation = PasswordVisualTransformation())
            Primary(if (register) "注册并同步" else "登录并同步", enabled = !connecting && !store.saving && password.isNotEmpty()) {
                connecting = true
                scope.launch {
                    try {
                        val next = authenticate(email, password, register)
                        password = ""
                        if (store.page == Page.Account) store.connect(next)
                    } catch (e: CancellationException) { throw e }
                    catch (e: Exception) { store.error = e.message }
                    finally { connecting = false }
                }
            }
            if (store.startRoute) TextButton({ store.fromStart(Page.Server) }) { Text("连接自部署服务器") }
            TextButton({ register = !register }) { Text(if (register) "已有账号，登录" else "注册账号") }
        }
    }
}

@Composable
fun RichCard(store: Store, id: Long, type: Long, revealed: Boolean, modifier: Modifier, reveal: () -> Unit) {
    val context = LocalContext.current
    var html by remember(id) { mutableStateOf<String?>(null) }
    val onReveal by rememberUpdatedState(reveal)
    val answer by rememberUpdatedState(revealed)
    LaunchedEffect(id) {
        try {
            val result = store.engine.request(JSONObject().put("op", "render").put("id", id))
            html = withContext(Dispatchers.IO) {
                val data = Base64.encodeToString(JSONObject(result).getString("payload").encodeToByteArray(), Base64.NO_WRAP)
                context.assets.open("viewer.html").bufferedReader().use { it.readText() }
                    .replace("__AUDIO__", if (store.autoplay) "yes" else "no")
                    .replace("__MODE__", when (store.mode(type)) {
                        1 -> "wengu"
                        2 -> "original"
                        else -> if (store.original) "original" else "auto"
                    })
                    .replace("__WENGU_DATA__", data)
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { store.error = e.message }
    }
    val document = html
    if (document == null) Box(modifier, contentAlignment = Alignment.Center) { CircularProgressIndicator() }
    else AndroidView(factory = { ctx ->
        WebView(ctx).apply {
            layoutParams = android.view.ViewGroup.LayoutParams(
                android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT)
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.blockNetworkLoads = true
            settings.mediaPlaybackRequiresUserGesture = false
            webChromeClient = object : WebChromeClient() {
                override fun onReceivedTitle(view: WebView?, title: String?) {
                    if (title == "wengu-reveal") onReveal()
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?) = true
                override fun onPageFinished(view: WebView, url: String?) {
                    if (answer) view.evaluateJavascript("window.reveal?.()", null)
                }
            }
            loadDataWithBaseURL("https://localhost/", document, "text/html", "UTF-8", null)
        }
    }, modifier = modifier, onRelease = { it.destroy() }, update = {
        if (revealed) it.evaluateJavascript("window.reveal?.()", null)
    })
}
