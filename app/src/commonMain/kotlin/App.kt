package io.github.jmazyar.learnchinese

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.Density
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.material3.DropdownMenu
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Switch
import androidx.compose.ui.semantics.Role
import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Create
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import androidx.savedstate.read
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The app's root, theme, navigation and small shared UI pieces (images, buttons, loading).
// The platform entry points (Android: MainActivity; web: main()) show [App].

/** The bundled files, for composables without the container (pictures). Provided by [App]. */
val LocalAssets = staticCompositionLocalOf<Assets> { error("No Assets provided") }

/** The whole app: theme, navigation and the text size setting. [platform]: what the platform adds (Android: nothing). */
@Composable
fun App(container: AppContainer, platform: PlatformUi = PlatformUi()) {
    // The text size setting scales every sp size in the app, on top of the phone's own setting.
    val textScale by container.progress.textScale.collectAsState(initial = 1f)
    val density = LocalDensity.current
    CompositionLocalProvider(
        LocalDensity provides Density(density.density, density.fontScale * textScale),
        LocalAssets provides container.assets,
    ) {
        AppTheme(platform.fontFamily) { AppNavigation(container, platform) }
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

/** The app's colours; [fontFamily], when given, is used by every text style (the web's bundled fonts). */
@Composable
fun AppTheme(fontFamily: FontFamily? = null, content: @Composable () -> Unit) {
    val typography = remember(fontFamily) { if (fontFamily == null) Typography() else Typography().withFontFamily(fontFamily) }
    MaterialTheme(
        colorScheme = if (isSystemInDarkTheme()) DarkColors else LightColors,
        typography = typography,
        content = content,
    )
}

private fun Typography.withFontFamily(family: FontFamily) = copy(
    displayLarge = displayLarge.copy(fontFamily = family),
    displayMedium = displayMedium.copy(fontFamily = family),
    displaySmall = displaySmall.copy(fontFamily = family),
    headlineLarge = headlineLarge.copy(fontFamily = family),
    headlineMedium = headlineMedium.copy(fontFamily = family),
    headlineSmall = headlineSmall.copy(fontFamily = family),
    titleLarge = titleLarge.copy(fontFamily = family),
    titleMedium = titleMedium.copy(fontFamily = family),
    titleSmall = titleSmall.copy(fontFamily = family),
    bodyLarge = bodyLarge.copy(fontFamily = family),
    bodyMedium = bodyMedium.copy(fontFamily = family),
    bodySmall = bodySmall.copy(fontFamily = family),
    labelLarge = labelLarge.copy(fontFamily = family),
    labelMedium = labelMedium.copy(fontFamily = family),
    labelSmall = labelSmall.copy(fontFamily = family),
)

// ---- Navigation ----

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab("learn", "Learn", Icons.Filled.Home),
    Tab("stories", "Stories", Icons.Filled.Face),
    Tab("characters", "Characters", Icons.Filled.Create),
    Tab("tools", "Dictionary", Icons.Filled.Search),
)

/** Slide direction from one tab to another, or null when either route is not a tab. */
private fun tabDirection(from: String?, to: String?): AnimatedContentTransitionScope.SlideDirection? {
    val a = tabs.indexOfFirst { it.route == from }
    val b = tabs.indexOfFirst { it.route == to }
    if (a < 0 || b < 0 || a == b) return null
    return if (b > a) AnimatedContentTransitionScope.SlideDirection.Left else AnimatedContentTransitionScope.SlideDirection.Right
}

@Composable
fun AppNavigation(container: AppContainer, platform: PlatformUi = PlatformUi()) {
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route
    val goToTab: (String) -> Unit = { target ->
        nav.navigate(target) {
            popUpTo(nav.graph.findStartDestination().id) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }
    // On the web, the browser's back button and back gesture go back in the app, as Android's back does.
    // Screens' own back handlers (registered later) come first. Android's NavHost handles this itself.
    BackHandler(enabled = platform.navigationBack && backStack != null && nav.previousBackStackEntry != null) {
        nav.popBackStack()
    }
    // Swiping left or right on a main screen moves to the next or previous tab. Horizontal
    // scrollers inside a screen (chip rows, the pinyin chart) take the drag first.
    val tabIndex = tabs.indexOfFirst { it.route == route }
    val latestTabIndex by rememberUpdatedState(tabIndex)
    val swipeThreshold = with(LocalDensity.current) { 96.dp.toPx() }
    val tabSwipe = Modifier.pointerInput(Unit) {
        var total = 0f
        detectHorizontalDragGestures(
            onDragStart = { total = 0f },
            onDragEnd = {
                val i = latestTabIndex
                val next = when {
                    i < 0 -> -1
                    total < -swipeThreshold -> i + 1
                    total > swipeThreshold -> i - 1
                    else -> -1
                }
                if (next in tabs.indices) goToTab(tabs[next].route)
            },
            onHorizontalDrag = { _, dx -> total += dx },
        )
    }

    Scaffold(
        bottomBar = {
            if (tabs.any { it.route == route }) {
                NavigationBar {
                    tabs.forEach { tab ->
                        NavigationBarItem(
                            selected = route == tab.route,
                            onClick = { goToTab(tab.route) },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        NavHost(
            nav,
            startDestination = "learn",
            modifier = Modifier.padding(padding).then(if (tabIndex >= 0) tabSwipe else Modifier),
            // Between tabs, screens slide in the direction of the tab; other screens fade.
            enterTransition = {
                tabDirection(initialState.destination.route, targetState.destination.route)
                    ?.let { slideIntoContainer(it, tween(250)) } ?: fadeIn(tween(250))
            },
            exitTransition = {
                tabDirection(initialState.destination.route, targetState.destination.route)
                    ?.let { slideOutOfContainer(it, tween(250)) } ?: fadeOut(tween(250))
            },
        ) {
            composable("learn") {
                HomeScreen(
                    container,
                    onOpenLesson = { id, mode -> nav.navigate("lesson/$id?mode=${mode.route}") },
                    onAbout = { nav.navigate("about") },
                )
            }
            composable(
                "lesson/{id}?mode={mode}",
                arguments = listOf(navArgument("mode") { type = NavType.StringType; defaultValue = LessonMode.Resume.route }),
            ) { entry ->
                LessonScreen(
                    container,
                    entry.arg("id").orEmpty(),
                    LessonMode.of(entry.arg("mode")),
                    onExit = { nav.popBackStack() },
                )
            }
            composable("stories") {
                StoriesScreen(container, onOpen = { nav.navigate("story/$it") })
            }
            composable("story/{id}") { entry ->
                StoryScreen(container, entry.arg("id").orEmpty(), onBack = { nav.popBackStack() })
            }
            composable("characters") {
                CharacterListScreen(container, onOpen = { nav.navigate("write/" + encodeRouteArg(it)) })
            }
            composable("write/{char}") { entry ->
                WritingScreen(container, entry.arg("char").orEmpty(), onBack = { nav.popBackStack() })
            }
            composable("tools") {
                ToolsScreen(
                    container,
                    onAbout = { nav.navigate("about") },
                    onOpenLesson = { id, mode -> nav.navigate("lesson/$id?mode=${mode.route}") },
                    onWrite = { nav.navigate("write/" + encodeRouteArg(it)) },
                )
            }
            composable("about") {
                AboutScreen(
                    onBack = { nav.popBackStack() },
                    onReplayTips = { container.scope.launch { container.progress.resetTips() } },
                    settings = {
                        TextSizeControl(container, Modifier.fillMaxWidth())
                        UnlockAllControl(container, Modifier.fillMaxWidth())
                        platform.settings?.invoke(container)
                    },
                )
            }
        }
    }
}

/** A string argument of the route; null if it is missing. */
private fun NavBackStackEntry.arg(name: String): String? = arguments?.read { getStringOrNull(name) }

// ---- Shared UI ----

/** "Text size" with A− / A+ buttons and the current size; changes the whole app at once. */
@Composable
fun TextSizeControl(container: AppContainer, modifier: Modifier = Modifier) {
    val scale by container.progress.textScale.collectAsState(initial = 1f)
    val set: (Float) -> Unit = { container.scope.launch { container.progress.setTextScale(it) } }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = modifier) {
        Text("Text size", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        OutlinedButton(onClick = { set(TextScale.step(scale, -1)) }, enabled = scale > TextScale.STEPS.first()) { Text("A−") }
        TextButton(onClick = { set(1f) }) { Text("${TextScale.percent(scale)}%") }
        OutlinedButton(onClick = { set(TextScale.step(scale, 1)) }, enabled = scale < TextScale.STEPS.last()) { Text("A+") }
    }
}

/** "Unlock all lessons": a switch that opens every lesson without finishing the ones before it. */
@Composable
fun UnlockAllControl(container: AppContainer, modifier: Modifier = Modifier) {
    val on by container.progress.unlockAll.collectAsState(initial = false)
    val set: (Boolean) -> Unit = { container.scope.launch { container.progress.setUnlockAll(it) } }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier.toggleable(value = on, role = Role.Switch, onValueChange = set),
    ) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text("Unlock all lessons", style = MaterialTheme.typography.titleMedium)
            Text(
                "Open any lesson without finishing the ones before it.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Switch(checked = on, onCheckedChange = null)
    }
}

/** An "Aa" button that opens the text size control; used in the lesson top bar. */
@Composable
fun TextSizeButton(container: AppContainer) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }, modifier = Modifier.semantics { contentDescription = "Text size" }) {
            Text("Aa", fontWeight = FontWeight.Bold, fontSize = 18.sp, color = MaterialTheme.colorScheme.primary)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            TextSizeControl(container, Modifier.padding(horizontal = 16.dp, vertical = 8.dp).widthIn(min = 280.dp))
        }
    }
}

/**
 * A lesson picture. [image] is either an asset path (`images/horse.webp`) or an emoji.
 * For an emoji, a bundled picture `generated/images/<codepoints>.png` (e.g. `1f434.png`) is used when CI
 * provided one; otherwise the emoji itself is drawn.
 */
@Composable
fun LessonImage(image: String?, size: Dp, modifier: Modifier = Modifier) {
    if (image.isNullOrBlank()) return
    val assets = LocalAssets.current
    // Decoded off the main thread; null while loading, then the picture or LoadedImage(null) if there is none.
    var loaded by remember(image) { mutableStateOf<LoadedImage?>(null) }
    LaunchedEffect(image) {
        val path = if ('/' in image) image else "generated/images/${emojiFileName(image)}.png"
        loaded = withContext(ioDispatcher) {
            LoadedImage(runCatching { decodeImage(assets.readBytes(path)) }.getOrNull())
        }
    }
    val bitmap = loaded?.bitmap
    when {
        // Keep the space while loading, so the layout doesn't jump.
        loaded == null -> Spacer(modifier.size(size))
        bitmap != null -> Image(bitmap, contentDescription = null, modifier = modifier.size(size))
        '/' !in image -> Text(image, fontSize = (size.value * 0.75f).sp, modifier = modifier)
    }
}

private class LoadedImage(val bitmap: ImageBitmap?)

/** `🐴` -> `1f434`; variation selectors are dropped, as in the Twemoji/OpenMoji file names. */
fun emojiFileName(emoji: String): String =
    codePoints(emoji).filter { it != 0xFE0F }.joinToString("-") { it.toString(16) }

@Composable
fun SpeakerButton(onClick: () -> Unit, modifier: Modifier = Modifier, size: Dp = 52.dp) {
    // The whole circle is the touch target; the icon grows with it.
    FilledTonalIconButton(onClick = onClick, modifier = modifier.size(size)) {
        Icon(Icons.Filled.PlayArrow, contentDescription = "Play pronunciation", modifier = Modifier.size(size * 0.55f))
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

/**
 * Plays the speakable parts of explanation texts ([Speakable]): each part's recording, else its
 * syllables, else text-to-speech. The dictionary is loaded only for Chinese without a recording
 * or a reading; a new request replaces one still waiting for it.
 */
class PieceSpeaker(private val container: AppContainer, private val scope: CoroutineScope) {
    private var job: Job? = null

    /** Plays [pieces] in order, with a short pause between them. Lesson mute applies. */
    fun speak(pieces: List<Speakable.Span>) {
        job?.cancel()
        job = scope.launch {
            val audio = container.audio
            val needsDictionary = pieces.any { piece ->
                piece is Speakable.Hanzi && piece.pinyin == null &&
                    !audio.hasWord(piece.text) && !audio.hasWord(piece.text.filter { it.isHan() })
            }
            val dictionary = if (needsDictionary) container.dictionary.await() else null
            val groups = pieces.map { Speakable.clips(it, dictionary, audio::hasWord) }
            val fallback = pieces.filterIsInstance<Speakable.Hanzi>().joinToString("，") { it.text }.ifEmpty { null }
            audio.playGroups(groups, fallback)
        }
    }
}

@Composable
fun rememberPieceSpeaker(container: AppContainer): PieceSpeaker {
    val scope = rememberCoroutineScope()
    return remember(container, scope) { PieceSpeaker(container, scope) }
}

/**
 * Text whose Chinese and tone-marked pinyin ([Speakable.parse]) are shown in the primary colour,
 * underlined, and play when tapped.
 */
@Composable
fun SpeakableText(
    text: String,
    container: AppContainer,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
    textAlign: TextAlign? = null,
) {
    val spans = remember(text) { Speakable.parse(text) }
    val speaker = rememberPieceSpeaker(container)
    val color = MaterialTheme.colorScheme.primary
    val annotated = remember(spans, color, speaker) {
        val linkStyles = TextLinkStyles(style = SpanStyle(color = color, textDecoration = TextDecoration.Underline))
        buildAnnotatedString {
            for (span in spans) {
                if (span is Speakable.Plain) {
                    append(span.text)
                } else {
                    val link = LinkAnnotation.Clickable(
                        tag = "speak",
                        styles = linkStyles,
                        linkInteractionListener = { speaker.speak(listOf(span)) },
                    )
                    withLink(link) { append(span.text) }
                }
            }
        }
    }
    Text(annotated, modifier = modifier, style = style, textAlign = textAlign)
}
