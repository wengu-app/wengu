package dev.wengu

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.*

@Composable
private fun StartAction(icon: ImageVector, title: String, hint: String, primary: Boolean = false, click: () -> Unit) {
    Surface(onClick = click, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth(),
        border = if (primary) null else BorderStroke(1.dp, palette.outlineVariant),
        color = if (primary) Color(0xFFAF4024) else palette.surface,
        contentColor = if (primary) Color.White else ink) {
        Row(Modifier.padding(horizontal = 15.dp, vertical = 17.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                Text(hint, fontSize = 13.sp, lineHeight = 20.sp, color = if (primary) Color(0xFFFFEDE5) else muted)
            }
            Icon(Icons.Outlined.ChevronRight, null, Modifier.size(18.dp))
        }
    }
}

@Composable
fun Start(store: Store) {
    val first = store.firstRun
    val connected = store.connection?.enabled == true
    var confirm by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Mark(26)
            Text("温故", Modifier.padding(start = 8.dp), fontWeight = FontWeight.SemiBold, fontSize = 19.sp)
            Spacer(Modifier.weight(1f))
            if (!first) IconButton({ store.page = Page.Settings }, enabled = !store.saving) {
                Icon(Icons.Outlined.Settings, "设置")
            }
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
            Column(Modifier.widthIn(max = 400.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                .heightIn(min = maxHeight).padding(vertical = 22.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Image(painterResource(R.drawable.welcome_cards), null, Modifier.width(188.dp).aspectRatio(230f / 122))
                Spacer(Modifier.height(18.dp))
                Text(when {
                    store.restoring -> if (store.saving) "正在同步你的卡组" else "同步尚未完成"
                    first -> "欢迎使用温故"
                    else -> "开始你的第一组卡片"
                }, fontSize = 26.sp, fontWeight = FontWeight.Bold)
                Text(when {
                    store.restoring -> if (store.saving) "正在获取卡片和复习进度…" else store.syncStatus
                    first -> "记下今天学到的，在合适的时候复习。"
                    connected -> "新建的卡片会自动同步到其他设备。"
                    else -> "仅保存在本机，以后可以在设置里开启同步。"
                }, Modifier.padding(top = 9.dp, bottom = 26.dp), color = muted, fontSize = 14.sp, textAlign = TextAlign.Center)
                if (store.restoring) {
                    if (store.saving) CircularProgressIndicator()
                    else Primary("重试", true) { store.sync() }
                } else if (first) {
                    StartAction(Icons.Outlined.Cloud, "登录或注册", "同步卡组和复习进度，换台设备接着学。", true) { store.fromStart(Page.Account) }
                    Spacer(Modifier.height(13.dp))
                    StartAction(Icons.Outlined.PhoneAndroid, "仅在本机使用", "卡片只存在这台设备上，以后也能同步。") { store.useLocal() }
                    TextButton({ store.fromStart(Page.Server) }, Modifier.padding(top = 12.dp)) { Text("连接自部署服务器") }
                } else {
                    if (store.canCopy) {
                        TextButton({ confirm = true }, enabled = !store.saving) { Text("复制本机的 ${store.localCount} 张卡片到账号") }
                    }
                    StartAction(Icons.Outlined.AddBox, "制作第一张卡", "写下一个问题和答案，温故会安排复习。", true) { store.editor() }
                    Spacer(Modifier.height(13.dp))
                    StartAction(Icons.Outlined.FileDownload, "导入 Anki 卡组", "带上原来的图片、音频和复习记录。") { store.fromStart(Page.Transfer) }
                    if (!connected) TextButton({ store.fromStart(Page.Account) }, Modifier.padding(top = 12.dp)) { Text("已有温故卡组？去同步") }
                }
            }
        }
    }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false }, title = { Text("复制本机卡组？") },
        text = { Text("将以 Anki 格式复制卡片、复习记录和附件到当前账号并上传。原来的本机资料会保留。") },
        confirmButton = { TextButton({ confirm = false; store.copyLocal() }) { Text("复制并同步") } },
        dismissButton = { TextButton({ confirm = false }) { Text("取消") } })
}
