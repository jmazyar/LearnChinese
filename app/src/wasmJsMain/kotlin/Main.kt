@file:OptIn(ExperimentalWasmJsInterop::class)

package io.github.jmazyar.learnchinese

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.platform.Font
import androidx.compose.ui.window.ComposeViewport
import kotlin.js.ExperimentalWasmJsInterop
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

// Web entry point: the app's container and the Compose canvas filling the page (<body>). The
// canvas cannot use the browser's fonts, so the bundled ones (generated/fonts, built with
// tools/build_content.py --web-fonts) are loaded first; index.html shows its loading screen
// until window.appReady() is called after the first frame drawn with them.

@OptIn(ExperimentalComposeUiApi::class)
fun main() {
    runCatching { installWebAudio() }
    val container = AppContainer(
        assets = WebAssets(),
        store = LocalStorageKeyValueStore(),
        audioEngine = WebAudioEngine(),
        sounds = WebSoundEffects(),
    )
    ComposeViewport { WebApp(container) }
}

private fun signalAppReady(): Unit = js("{ if (typeof window.appReady === 'function') window.appReady(); }")

@Composable
private fun WebApp(container: AppContainer) {
    val resolver = LocalFontFamilyResolver.current
    var fonts by remember { mutableStateOf<WebFonts?>(null) }
    LaunchedEffect(Unit) {
        fonts = loadWebFonts(container.assets, resolver)
    }
    val loaded = fonts
    if (loaded == null) {
        // index.html's loading screen covers this.
        Box(Modifier.fillMaxSize().background(if (isSystemInDarkTheme()) Color(0xFF1C1B1F) else Color(0xFFFFFBFE)))
    } else {
        val platform = remember(loaded) {
            PlatformUi(fontFamily = loaded.text, navigationBack = true)
        }
        App(container, platform)
        LaunchedEffect(Unit) {
            // Two frames: the first lays out and draws, the second is on screen.
            withFrameNanos { }
            withFrameNanos { }
            runCatching { signalAppReady() }
        }
    }
}

/** [text]: the family of every text style; null when the site has no fonts (Compose's default then). */
private class WebFonts(val text: FontFamily?)

/**
 * Loads the bundled fonts. Noto Sans SC (regular and bold) becomes the app's text family; it and the
 * colour emoji font (and Noto Sans Symbols 2, when the build made one) are also preloaded as fallback
 * fonts, so characters a family lacks (emoji) are found there. Emoji are kept in their own family:
 * one family with both the Chinese and the emoji font shows only the emoji font's glyphs.
 */
private suspend fun loadWebFonts(assets: Assets, resolver: FontFamily.Resolver): WebFonts = coroutineScope {
    suspend fun read(name: String): ByteArray? =
        runCatching { assets.readBytes("generated/fonts/$name") }.getOrNull()?.takeIf { it.isNotEmpty() }

    val regular = async { read("NotoSansSC-Regular.ttf") }
    val bold = async { read("NotoSansSC-Bold.ttf") }
    val emoji = async { read("NotoColorEmoji.ttf") }
    val symbols = async { read("NotoSansSymbols2-Regular.ttf") }

    emoji.await()?.let { bytes ->
        runCatching { resolver.preload(FontFamily(Font("NotoColorEmoji", bytes))) }
            .onFailure { logWarning("Emoji font not loaded", it) }
    }
    symbols.await()?.let { bytes ->
        runCatching { resolver.preload(FontFamily(Font("NotoSansSymbols2", bytes))) }
            .onFailure { logWarning("Symbols font not loaded", it) }
    }
    val regularBytes = regular.await()
    val boldBytes = bold.await()
    val family = if (regularBytes == null) {
        null
    } else {
        FontFamily(
            listOfNotNull(
                Font("NotoSansSC-Regular", regularBytes, FontWeight.Normal),
                boldBytes?.let { Font("NotoSansSC-Bold", it, FontWeight.Bold) },
            ),
        )
    }
    if (family != null) {
        runCatching { resolver.preload(family) }.onFailure { logWarning("Chinese font not loaded", it) }
    } else {
        logWarning("No bundled fonts", NoSuchElementException("generated/fonts/NotoSansSC-Regular.ttf"))
    }
    WebFonts(family)
}
