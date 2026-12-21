package dev.wengu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.*
import kotlinx.coroutines.*

@Composable
fun Settings(store: Store) {
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Header("设置", store::back)
        Caption("外观")
        Surface(shape = CircleShape) {
            Row(Modifier.padding(5.dp)) {
                listOf("跟随系统", "暖纸", "炭灰").forEachIndexed { index, label ->
                    val selected = store.appearance == index
                    Surface({ store.theme(index) }, Modifier.weight(1f), shape = CircleShape,
                        color = if (selected) seal.copy(alpha = .12f) else palette.surface) {
                        Box(Modifier.height(46.dp), contentAlignment = Alignment.Center) {
                            Text(label, color = if (selected) seal else ink)
                        }
                    }
                }
            }
        }
        Surface(shape = RoundedCornerShape(18.dp)) {
            Row(Modifier.padding(horizontal = 17.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("显示评分间隔", Modifier.weight(1f))
                Switch(store.intervals, store::showIntervals, Modifier.testTag("intervals"))
            }
        }
        Caption("账号与同步")
        val active = store.connection
        Caption(active?.email ?: active?.address ?: "仅在本机 · ${store.library?.total ?: 0} 张卡片")
        if (active?.email != null) {
            Caption(active.head.mediaBytes?.let { "附件已用 %.1f / 100 MB".format(it / 1048576.0) } ?: "附件空间 100 MB")
        }
        val actions = buildList {
            if (active == null || active.email != null) add(Triple(Page.Account, "温故账号", Icons.Outlined.Person))
            if (active?.email == null) add(Triple(Page.Server, "自部署服务器", Icons.Outlined.Dns))
            add(Triple(Page.Transfer, "导入与导出", Icons.Outlined.SwapVert))
        }
        actions.forEach { (page, title, icon) ->
            Surface({ store.page = page }, shape = RoundedCornerShape(18.dp)) {
                Row(Modifier.padding(18.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(icon, null, tint = seal)
                    Text(title, Modifier.weight(1f).padding(start = 12.dp))
                    Icon(Icons.Outlined.ChevronRight, null, tint = muted)
                }
            }
        }
        if (store.syncStatus.isNotBlank()) Caption(store.syncStatus)
        ToggleRow("自动播放音频", store.autoplay) { store.rendering(store.original, it) }
        ToggleRow("使用原版排版", store.original) { store.rendering(it, store.autoplay) }
        Caption("笔记类型 · 制卡置顶与排版")
        store.library?.types?.forEach { type ->
            key(type.id) {
                var pinned by remember { mutableStateOf(store.pinned(type.id)) }
                var mode by remember { mutableIntStateOf(store.mode(type.id)) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(pinned, { pinned = it; store.pin(type.id, it) })
                    Text(type.name, Modifier.weight(1f))
                    if (type.id > 0) Choice("", listOf("跟随默认", "温故", "原版"), mode) {
                        mode = it
                        store.mode(type.id, it)
                    }
                }
            }
        }
    }
}

@Composable
fun ServerSettings(store: Store) {
    val scope = rememberCoroutineScope()
    var address by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Header("自部署服务器", store::back)
        val connection = store.connection
        if (connection?.email != null) {
            Text("请先在温故账号中退出登录，再连接自部署服务器。")
            return@Column
        }
        if (connection == null) {
            OutlinedTextField(address, { address = it }, Modifier.fillMaxWidth(), label = { Text("HTTPS 根地址") },
                singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), enabled = !busy)
            OutlinedTextField(key, { key = it }, Modifier.fillMaxWidth(), label = { Text("访问密钥") },
                singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                visualTransformation = PasswordVisualTransformation(), enabled = !busy)
        } else {
            Text(connection.address)
            Text("资料库版本  ${connection.head.rev}")
        }
        Caption(if (store.startRoute) "连接后自动同步卡组和复习进度。" else "首次同步时请确保一端为空。本机已有的卡组会上传至空服务器。")
        Primary(if (busy) "请稍候…" else if (store.startRoute) "连接并同步" else if (connection == null) "验证并保存" else "重新验证",
            enabled = !busy && !store.saving && (connection != null || (address.isNotBlank() && key.isNotBlank()))) {
            busy = true
            message = ""
            scope.launch {
                try {
                    val next = withContext(Dispatchers.IO) {
                        store.engine.verify(connection?.address ?: address, connection?.token ?: key, connection?.head)
                    }
                    if (store.startRoute && store.page != Page.Server) return@launch
                    store.connect(next.copy(enabled = store.startRoute || connection?.enabled == true))
                    key = ""
                    message = "连接成功"
                } catch (e: ProbeError) {
                    message = e.description
                } catch (_: Exception) {
                    message = "连接或保存失败，请检查网络和设备存储。"
                } finally { busy = false }
            }
        }
        if (message.isNotBlank()) Text(message, color = if (message == "连接成功") palette.tertiary else seal)
        if (connection != null) {
            Primary(if (connection.enabled) "立即同步" else if ((store.library?.total ?: 0) > 0) "上传本机卡组并开启同步" else "开启自动同步", enabled = !busy && !store.saving) { store.sync() }
            Caption(store.syncStatus)
            TextButton({ store.connect(null); message = ""; address = "" }, enabled = !busy && !store.saving) {
                Text("移除此设备上的连接")
            }
        }
    }
}
