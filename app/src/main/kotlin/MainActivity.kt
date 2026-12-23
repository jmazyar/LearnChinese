package io.github.jmazyar.learnchinese

import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Create
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import kotlinx.coroutines.launch

// App entry point, theme, navigation and small shared UI pieces.

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val container = (application as LearnChineseApp).container
        setContent {
            AppTheme { AppNavigation(container) }
        }
    }
}

// ---- Theme ----

object AppColors {
    val Correct = Color(0xFF2E9E5B)
    val Wrong = Color(0xFFE5484D)
    val Gold = Color(0xFFF5B400)
    val Neutral = Color(0xFF6E7781)
}

private val LightColors = lightColorScheme(
    primary = Color(0xFF1F9D6B),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFB8F0D5),
    onPrimaryContainer = Color(0xFF002115),
    secondary = Color(0xFFD94848),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFFFDAD6),
    onSecondaryContainer = Color(0xFF410004),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFF6FD9A7),
    onPrimary = Color(0xFF003824),
    primaryContainer = Color(0xFF005236),
    onPrimaryContainer = Color(0xFFB8F0D5),
    secondary = Color(0xFFFFB4AB),
    onSecondary = Color(0xFF690005),
    secondaryContainer = Color(0xFF93000A),
    onSecondaryContainer = Color(0xFFFFDAD6),
)

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) DarkColors else LightColors, content = content)
}

// ---- Navigation ----

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab("learn", "Learn", Icons.Filled.Home),
    Tab("characters", "Characters", Icons.Filled.Create),
    Tab("tools", "Tools", Icons.Filled.Build),
)

@Composable
fun AppNavigation(container: AppContainer) {
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route

    Scaffold(
        bottomBar = {
            if (tabs.any { it.route == route }) {
                NavigationBar {
                    tabs.forEach { tab ->
                        NavigationBarItem(
                            selected = route == tab.route,
                            onClick = {
                                nav.navigate(tab.route) {
                                    popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        NavHost(nav, startDestination = "learn", modifier = Modifier.padding(padding)) {
            composable("learn") {
                HomeScreen(
                    container,
                    onOpenLesson = { nav.navigate("lesson/$it") },
                    onAbout = { nav.navigate("about") },
                )
            }
            composable("lesson/{id}") { entry ->
                LessonScreen(container, entry.arguments?.getString("id").orEmpty(), onExit = { nav.popBackStack() })
            }
            composable("characters") {
                CharacterListScreen(container, onOpen = { nav.navigate("write/" + Uri.encode(it)) })
            }
            composable("write/{char}") { entry ->
                WritingScreen(container, entry.arguments?.getString("char").orEmpty(), onBack = { nav.popBackStack() })
            }
            composable("tools") { ToolsScreen(container, onAbout = { nav.navigate("about") }) }
            composable("about") {
                AboutScreen(
                    onBack = { nav.popBackStack() },
                    onReplayTips = { container.scope.launch { container.progress.resetTips() } },
                )
            }
        }
    }
}

// ---- Shared UI ----

/**
 * A lesson picture. [image] is either an asset path (`images/horse.webp`) or an emoji.
 * For an emoji, a bundled picture `generated/images/<codepoints>.png` (e.g. `1f434.png`) is used when CI
 * provided one; otherwise the emoji itself is drawn.
 */
@Composable
fun LessonImage(image: String?, size: Dp, modifier: Modifier = Modifier) {
    if (image.isNullOrBlank()) return
    val context = LocalContext.current
    val bitmap = remember(image) {
        val path = if ('/' in image) image else "generated/images/${emojiFileName(image)}.png"
        runCatching { context.assets.open(path).use { BitmapFactory.decodeStream(it) }?.asImageBitmap() }.getOrNull()
    }
    if (bitmap != null) {
        Image(bitmap, contentDescription = null, modifier = modifier.size(size))
    } else if ('/' !in image) {
        Text(image, fontSize = (size.value * 0.75f).sp, modifier = modifier)
    }
}

/** `🐴` -> `1f434`; variation selectors are dropped, as in the Twemoji/OpenMoji file names. */
fun emojiFileName(emoji: String): String =
    emoji.codePoints().toArray().filter { it != 0xFE0F }.joinToString("-") { Integer.toHexString(it) }

@Composable
fun SpeakerButton(onClick: () -> Unit, modifier: Modifier = Modifier) {
    FilledTonalIconButton(onClick = onClick, modifier = modifier.size(52.dp)) {
        Icon(Icons.Filled.PlayArrow, contentDescription = "Play pronunciation")
    }
}

@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, color: Color? = null) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.fillMaxWidth().height(52.dp),
        colors = if (color != null) ButtonDefaults.buttonColors(containerColor = color) else ButtonDefaults.buttonColors(),
    ) {
        Text(text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
    }
}

@Composable
fun Loading(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
}
