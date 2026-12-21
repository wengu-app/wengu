package dev.wengu

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.*
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.core.view.WindowCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import androidx.compose.ui.platform.LocalWindowInfo

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val store: Store = viewModel()
            val dark = when (store.appearance) {
                1 -> false
                2 -> true
                else -> isSystemInDarkTheme()
            }
            val view = LocalView.current
            SideEffect {
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
            }
            MaterialTheme(colorScheme = if (dark) charcoal else paper) {
                Wengu(store)
            }
        }
    }
}

private val paper = lightColorScheme(
    background = Color(0xFFF5F3EE), surface = Color(0xFFFBFAF7),
    onSurface = Color(0xFF1D1C19), onSurfaceVariant = Color(0xFF666259), outlineVariant = Color(0xFFDFDBD1),
    primary = Color(0xFFB84222), secondary = Color(0xFF42658D), tertiary = Color(0xFF346F5A), error = Color(0xFF936422),
    surfaceContainer = Color(0xFFFBFAF7), surfaceContainerHigh = Color(0xFFFBFAF7),
)
private val charcoal = darkColorScheme(
    background = Color(0xFF18191C), surface = Color(0xFF23252A),
    onSurface = Color(0xFFE4E2DC), onSurfaceVariant = Color(0xFFAAA89F), outlineVariant = Color(0xFF393A40),
    primary = Color(0xFFED8564), secondary = Color(0xFF89AEDA), tertiary = Color(0xFF79B9A0), error = Color(0xFFDBAC62),
    surfaceContainer = Color(0xFF23252A), surfaceContainerHigh = Color(0xFF23252A),
)
val palette: ColorScheme @Composable get() = MaterialTheme.colorScheme
val ink: Color @Composable get() = palette.onSurface
val muted: Color @Composable get() = palette.onSurfaceVariant
val seal: Color @Composable get() = palette.primary
val Grade.tint: Color @Composable get() = when (this) {
    Grade.Again -> seal
    Grade.Hard -> palette.error
    Grade.Good -> palette.tertiary
    Grade.Easy -> palette.secondary
}

@Composable
fun Mark(width: Int = 30) {
    Icon(painterResource(R.drawable.mark), null, Modifier.width(width.dp).aspectRatio(1.54f), tint = seal)
}

@Composable
fun Title(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, fontSize = 21.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

@Composable
fun Caption(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, color = muted, fontSize = 14.sp, lineHeight = 21.sp)
}

@Composable
fun Primary(text: String, arrow: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    Button(
        onClick, Modifier.fillMaxWidth().heightIn(min = 59.dp), enabled = enabled,
        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFB84222), contentColor = Color.White),
    ) {
        Text(text, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
        if (arrow) Icon(Icons.AutoMirrored.Outlined.ArrowForward, null, Modifier.padding(start = 8.dp).size(21.dp))
    }
}

@Composable
fun Action(icon: ImageVector, label: String, enabled: Boolean = true, click: () -> Unit) {
    IconButton(onClick = click, enabled = enabled) {
        Icon(icon, label, tint = if (enabled) seal else muted.copy(alpha = .38f))
    }
}

@Composable
fun Header(title: String, back: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().heightIn(min = 68.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) Action(Icons.AutoMirrored.Outlined.ArrowBack, "返回", click = back)
        Title(title, Modifier.weight(1f))
        actions()
    }
}

private val tabs = listOf(
    Triple(Page.Today, "今日", Icons.Outlined.WbTwilight),
    Triple(Page.Cards, "卡片", Icons.Outlined.Layers),
    Triple(Page.Stats, "统计", Icons.Outlined.BarChart),
)

@Composable
private fun Tabs(store: Store) {
    Surface(shape = CircleShape, shadowElevation = 3.dp, color = palette.surface,
        border = BorderStroke(1.dp, palette.outlineVariant)) {
        Row(Modifier.padding(5.dp)) {
            tabs.forEach { (page, label, icon) ->
                val active = store.page == page
                val color by animateColorAsState(if (active) seal else ink)
                val bg by animateColorAsState(if (active) seal.copy(alpha = .09f) else Color.Transparent)
                Column(Modifier.width(86.dp).clip(CircleShape).background(bg).clickable {
                    if (store.page != page) {
                        store.query = ""
                        store.filter = Filter()
                        store.deck = null
                        store.page = page
                    }
                }.padding(vertical = 5.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(icon, null, Modifier.size(26.dp), tint = color)
                    Text(label, color = color, fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

@Composable
private fun Wengu(store: Store) {
    val library = store.library
    val view = LocalView.current
    val focused = LocalWindowInfo.current.isWindowFocused
    val active = store.connection?.takeIf { it.enabled && store.page == Page.Today && focused }
    LaunchedEffect(active?.head?.space) {
        if (active == null) return@LaunchedEffect
        var backoff = 1000L
        while (isActive) {
            active.revisions().collect { rev ->
                backoff = 1000L
                if (store.connection?.head?.rev != rev && store.page == Page.Today) store.sync()
            }
            delay(backoff)
            backoff = minOf(60000L, backoff * 2)
        }
    }
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            value = System.currentTimeMillis()
            delay(15000)
            if (view.hasWindowFocus()) store.refresh()
        }
    }
    BackHandler(store.page != Page.Today) { store.back() }
    Box(Modifier.fillMaxSize().background(palette.background).safeDrawingPadding().imePadding(), Alignment.TopCenter) {
        CompositionLocalProvider(LocalContentColor provides ink) {
            if (library != null) {
                Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
                    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                        val wide = maxWidth >= 960.dp && maxWidth > maxHeight
                        val limit = when (store.page) {
                            Page.Today, Page.Stats -> if (wide) 1100.dp else 672.dp
                            else -> 680.dp
                        }
                        val padding = if (maxWidth < 360.dp) 16.dp else 23.dp
                        Box(Modifier.padding(horizontal = padding).widthIn(max = limit).fillMaxSize()) {
                            key(store.page) {
                                val fade = remember { androidx.compose.animation.core.Animatable(0f) }
                                LaunchedEffect(Unit) { fade.animateTo(1f, tween(240)) }
                                Box(Modifier.fillMaxSize().graphicsLayer {
                                    alpha = fade.value
                                    translationY = (1f - fade.value) * 10.dp.toPx()
                                }) {
                                    when (store.page) {
                                        Page.Today -> if (store.showStart) Start(store) else Home(store, library, now, wide)
                                        Page.Cards, Page.Deck -> Browser(store, library)
                                        Page.Stats -> Stats(store, now, wide)
                                        Page.Study -> Study(store, library)
                                        Page.Editor -> Editor(store, library)
                                        Page.Settings -> Settings(store)
                                        Page.Server -> ServerSettings(store)
                                        Page.Account -> Account(store)
                                        Page.Transfer -> Transfer(store, library)
                                    }
                                }
                            }
                        }
                    }
                    if (!store.showStart && tabs.any { it.first == store.page }) {
                        Box(Modifier.padding(vertical = 8.dp)) { Tabs(store) }
                    }
                }
            } else if (store.error == null) CircularProgressIndicator(Modifier.align(Alignment.Center))
            else Text("资料库未打开", Modifier.align(Alignment.Center))
            store.error?.let {
                AlertDialog(onDismissRequest = { if (library != null) store.error = null }, title = { Text("本机资料") },
                    text = { Text(it) }, confirmButton = {
                        TextButton({
                            store.error = null
                            if (library == null) store.openLibrary()
                        }) { Text(if (library == null) "重试" else "好") }
                    })
            }
        }
    }
}
