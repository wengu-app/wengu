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
        Caption("资料库")
        Surface({ store.page = Page.Server }, shape = RoundedCornerShape(18.dp)) {
            Row(Modifier.padding(18.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Dns, null, tint = seal)
                Text("自部署服务器", Modifier.weight(1f).padding(start = 12.dp))
                Icon(Icons.Outlined.ChevronRight, null, tint = muted)
            }
        }
        Caption("卡片和复习记录保存在本机。复习间隔由 FSRS 根据评分计算。")
    }
}

@Composable
fun ServerSettings(store: Store) {
    val context = LocalContext.current
    val vault = remember { Vault(context) }
    val scope = rememberCoroutineScope()
    var saved by remember { mutableStateOf<Connection?>(null) }
    var address by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(true) }
    var message by remember { mutableStateOf("") }
    var unreadable by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        try {
            saved = withContext(Dispatchers.IO) { vault.load() }
        } catch (_: Exception) {
            unreadable = true
            message = "无法读取已保存的连接，请移除后重试。"
        } finally { busy = false }
    }
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Header("自部署服务器", store::back)
        val connection = saved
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
        Caption("仅验证连接并读取资料库版本。访问密钥在本机加密保存，卡片不会上传。")
        Primary(if (busy) "请稍候…" else if (connection == null) "验证并保存" else "重新验证",
            enabled = !busy && !unreadable && (connection != null || (address.isNotBlank() && key.isNotBlank()))) {
            busy = true
            message = ""
            scope.launch {
                try {
                    val next = withContext(Dispatchers.IO) {
                        store.engine.verify(connection?.address ?: address, connection?.token ?: key, connection?.head)
                    }
                    withContext(Dispatchers.IO) { vault.save(next) }
                    saved = next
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
        if (connection != null || unreadable) TextButton({
            try {
                vault.clear()
                saved = null
                unreadable = false
                address = ""
                key = ""
                message = ""
            } catch (_: Exception) { message = "移除失败，请重试。" }
        }, enabled = !busy) { Text("移除此设备上的连接") }
    }
}
