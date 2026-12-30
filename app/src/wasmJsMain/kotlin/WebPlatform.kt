@file:OptIn(ExperimentalWasmJsInterop::class)

package io.github.jmazyar.learnchinese

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.decodeToImageBitmap
import kotlin.js.ExperimentalWasmJsInterop
import kotlin.js.Promise
import kotlin.wasm.unsafe.UnsafeWasmMemoryApi
import kotlin.wasm.unsafe.withScopedMemoryAllocator
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.await
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// Web (Kotlin/Wasm) implementations of Platform.kt: files fetched from the site, localStorage,
// browser history for back. Audio is in WebAudio.kt, fonts and the entry point in Main.kt.
// Browser APIs are reached with js() only, so no extra browser library is needed. js() must be
// the whole body of a top-level function, and only JsAny types, primitives, String and function
// types of those cross the boundary.

// ---- Small platform functions ----

actual val ioDispatcher: CoroutineDispatcher = Dispatchers.Default

private fun localEpochDay(): Double = js("Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000)")

actual fun todayEpochDay(): Long = localEpochDay().toLong()

/** Han script in the Basic Multilingual Plane (a Char is one UTF-16 unit, as on Android). */
actual fun Char.isHan(): Boolean {
    val c = code
    return c in 0x4E00..0x9FFF || c in 0x3400..0x4DBF || c in 0xF900..0xFA6D || c in 0xFA70..0xFAD9 ||
        c in 0x2E80..0x2E99 || c in 0x2E9B..0x2EF3 || c in 0x2F00..0x2FD5 ||
        c == 0x3005 || c == 0x3007 || c in 0x3021..0x3029 || c in 0x3038..0x303B
}

actual fun decodeImage(bytes: ByteArray): ImageBitmap? = runCatching { bytes.decodeToImageBitmap() }.getOrNull()

private fun consoleWarn(message: String): Unit = js("{ console.warn(message); }")

actual fun logWarning(message: String, error: Throwable) {
    consoleWarn("LearnChinese: $message: $error")
}

// ---- Back: browser history ----

/**
 * While any back handler is enabled, one extra history entry (a "guard") sits on top of the page's
 * own entry. The browser's back button, Android's back gesture on an installed PWA and the iOS swipe
 * all pop it, which fires popstate: the topmost enabled handler runs, and the guard is pushed again
 * if a handler is still enabled. When none is (the first tab), back leaves the app, as on Android.
 */
@Composable
actual fun PlatformBackHandler(enabled: Boolean, onBack: () -> Unit) {
    val latest = rememberUpdatedState(onBack)
    val entry = remember { WebBack.Entry { latest.value() } }
    DisposableEffect(entry) {
        WebBack.add(entry)
        onDispose { WebBack.remove(entry) }
    }
    SideEffect { WebBack.setEnabled(entry, enabled) }
}

/** Calls [onPop] with the guard serial of the new history state (0 if it is not a guard) on popstate. */
private fun listenPopState(onPop: (Double) -> Unit): Unit = js(
    """{
    window.addEventListener('popstate', (e) => {
        const s = e.state;
        onPop((s && typeof s.learnChineseBack === 'number') ? s.learnChineseBack : 0);
    });
}""",
)

/** A guard left in history.state by an earlier page load (reload) becomes a plain entry. */
private fun clearStaleGuard(): Unit = js(
    """{
    try {
        const s = history.state;
        if (s && typeof s.learnChineseBack === 'number') history.replaceState(null, '');
    } catch (e) {}
}""",
)

private fun pushGuardState(serial: Double): Unit = js("{ try { history.pushState({ learnChineseBack: serial }, ''); } catch (e) {} }")

private fun historyBack(): Unit = js("{ history.back(); }")

private fun nowMillis(): Double = js("Date.now()")

internal object WebBack {
    class Entry(val onBack: () -> Unit) {
        var enabled = false
    }

    /** In registration order: the last enabled one is the topmost. */
    private val entries = mutableListOf<Entry>()
    private var installed = false
    /** True while our guard entry is the current history entry. */
    private var guarded = false
    /** Serial of the current guard; unique per page load, so stale guards from a reload are told apart. */
    private var serial = 0.0
    /** popstate events caused by our own history.back(), to be ignored. */
    private var ownPops = 0

    fun add(entry: Entry) {
        install()
        entries += entry
        sync()
    }

    fun remove(entry: Entry) {
        entries -= entry
        sync()
    }

    fun setEnabled(entry: Entry, enabled: Boolean) {
        if (entry.enabled == enabled) return
        entry.enabled = enabled
        sync()
    }

    private fun install() {
        if (installed) return
        installed = true
        runCatching {
            clearStaleGuard()
            serial = nowMillis()
            listenPopState { onPopState(it) }
        }
    }

    private fun sync() {
        val wanted = entries.any { it.enabled }
        runCatching {
            if (wanted && !guarded) {
                serial += 1
                pushGuardState(serial)
                guarded = true
            } else if (!wanted && guarded) {
                guarded = false
                ownPops++
                historyBack()
            }
        }
    }

    private fun onPopState(stateSerial: Double) {
        if (stateSerial != 0.0 && stateSerial == serial) {
            // Forward onto our guard again.
            guarded = true
            sync()
            return
        }
        if (ownPops > 0) {
            ownPops--
            // A guard pushed while our history.back() was pending is gone (or was never reached): push it again.
            if (guarded) {
                guarded = false
                sync()
            }
            return
        }
        if (!guarded) return // not ours (e.g. an entry of another page load)
        guarded = false
        runCatching { entries.lastOrNull { it.enabled }?.onBack?.invoke() }
            .onFailure { logWarning("Back handler failed", it) }
        sync()
    }
}

// ---- Bundled files, fetched from the site (`assets/<path>`, next to index.html) ----

private const val ASSET_BASE = "assets/"

/** The URL of an asset: the path as is (the browser encodes it), except the characters URLs give a meaning. */
internal fun assetUrl(path: String): String =
    ASSET_BASE + path.replace("%", "%25").replace("#", "%23").replace("?", "%3F")

/** Resolves to the text, or null if the request failed. */
private fun fetchText(url: String): Promise<JsAny?> =
    js("fetch(url).then(r => r.ok ? r.text() : null).catch(() => null)")

/** Resolves to an ArrayBuffer, or null if the request failed. */
private fun fetchArrayBuffer(url: String): Promise<JsAny?> =
    js("fetch(url).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null)")

/** Resolves to true if a HEAD request succeeds. */
private fun fetchExists(url: String): Promise<JsAny?> =
    js("fetch(url, { method: 'HEAD' }).then(r => r.ok).catch(() => false)")

/**
 * Resolves to the asset paths (relative to `assets/`, one per line) listed in `assets-manifest.json`,
 * which the web build writes next to index.html (tools/web_manifest.py); null without it.
 */
private fun fetchAssetList(): Promise<JsAny?> = js(
    """fetch('assets-manifest.json').then(r => r.ok ? r.json() : null).then(m => {
        if (!m || !Array.isArray(m.files)) return null;
        return m.files.map(f => String(f.path).replace(/^assets\//, '')).join('\n');
    }).catch(() => null)""",
)

private fun arrayBufferLength(buffer: JsAny): Int = js("buffer.byteLength")

/** Copies [buffer] into the Wasm linear memory at [address]; false if that memory is not reachable. */
private fun copyToLinearMemory(buffer: JsAny, address: Int, size: Int): Boolean = js(
    """{
    if (typeof wasmExports === 'undefined' || !wasmExports.memory) return false;
    new Int8Array(wasmExports.memory.buffer, address, size).set(new Int8Array(buffer, 0, size));
    return true;
}""",
)

private fun byteAt(buffer: JsAny, index: Int): Byte = js("new Int8Array(buffer, index, 1)[0]")

/**
 * An ArrayBuffer as a ByteArray. The bytes are copied in one JS call into scoped linear memory and
 * read from there in Wasm (as Compose's own resource loader does), instead of one JS call per byte.
 */
@OptIn(UnsafeWasmMemoryApi::class)
internal fun arrayBufferToByteArray(buffer: JsAny): ByteArray {
    val size = arrayBufferLength(buffer)
    if (size == 0) return ByteArray(0)
    val copied = withScopedMemoryAllocator { allocator ->
        val pointer = allocator.allocate(size)
        if (copyToLinearMemory(buffer, pointer.address.toInt(), size)) ByteArray(size) { (pointer + it).loadByte() } else null
    }
    return copied ?: ByteArray(size) { byteAt(buffer, it) }
}

/** Every asset path, from `assets-manifest.json`; null when the site has none (a local development run). */
internal object AssetIndex {
    private var loading: CompletableDeferred<Set<String>?>? = null

    suspend fun paths(): Set<String>? {
        loading?.let { return it.await() }
        val deferred = CompletableDeferred<Set<String>?>()
        loading = deferred
        val list = runCatching { fetchAssetList().await<JsString?>()?.toString() }.getOrNull()
        deferred.complete(list?.lineSequence()?.filter { it.isNotEmpty() }?.toHashSet())
        return deferred.await()
    }
}

class WebAssets : Assets {
    override suspend fun readText(path: String): String {
        val text = fetchText(assetUrl(path)).await<JsString?>() ?: throw NoSuchElementException("Missing asset $path")
        return text.toString()
    }

    override suspend fun readBytes(path: String): ByteArray {
        val buffer = fetchArrayBuffer(assetUrl(path)).await<JsAny?>() ?: throw NoSuchElementException("Missing asset $path")
        return arrayBufferToByteArray(buffer)
    }

    override suspend fun exists(path: String): Boolean {
        AssetIndex.paths()?.let { return path in it }
        return fetchExists(assetUrl(path)).await<JsBoolean?>()?.toBoolean() ?: false
    }
}

// ---- Storage: one JSON value in the browser's localStorage ----

private fun storageGet(key: String): String? = js("{ try { return localStorage.getItem(key); } catch (e) { return null; } }")

private fun storageSet(key: String, value: String): Boolean =
    js("{ try { localStorage.setItem(key, value); return true; } catch (e) { return false; } }")

/** Calls [onChange] when another tab of the app changes [key]. */
private fun listenStorage(key: String, onChange: () -> Unit): Unit =
    js("{ window.addEventListener('storage', (e) => { if (e.key === key) onChange(); }); }")

/**
 * Keeps the values in memory and saves them to localStorage under [name] after every edit; [data]
 * emits after every edit, and when another tab changes them. A missing or corrupt value counts as empty.
 */
class LocalStorageKeyValueStore(private val name: String = "progress") : KeyValueStore {
    private val state = MutableStateFlow(Prefs(load()))

    override val data: Flow<Prefs> = state

    init {
        runCatching { listenStorage(name) { state.value = Prefs(load()) } }
    }

    override suspend fun edit(transform: (MutablePrefs) -> Unit) {
        // Single-threaded and without suspension: atomic.
        val copy = MutablePrefs(state.value.asMap())
        transform(copy)
        val values = copy.asMap().toMap()
        state.value = Prefs(values)
        if (!storageSet(name, encode(values))) consoleWarn("LearnChinese: progress not saved (storage full or blocked)")
    }

    private fun load(): Map<String, Any> = runCatching { storageGet(name)?.let { decode(it) } }.getOrNull() ?: emptyMap()

    // Each value is stored as [type, value], so Int and Float stay apart.
    private fun encode(values: Map<String, Any>): String {
        val entries = values.mapNotNull { (key, value) ->
            val stored: List<JsonElement> = when (value) {
                is Boolean -> listOf(JsonPrimitive("b"), JsonPrimitive(value))
                is Int -> listOf(JsonPrimitive("i"), JsonPrimitive(value))
                is Float -> listOf(JsonPrimitive("f"), JsonPrimitive(value))
                is String -> listOf(JsonPrimitive("s"), JsonPrimitive(value))
                is Set<*> -> listOf(JsonPrimitive("ss"), JsonArray(value.map { JsonPrimitive(it.toString()) }))
                else -> null
            } ?: return@mapNotNull null
            key to JsonArray(stored)
        }
        return JsonObject(entries.toMap()).toString()
    }

    private fun decode(text: String): Map<String, Any> =
        Json.parseToJsonElement(text).jsonObject.mapNotNull { (key, element) ->
            runCatching {
                val pair = element.jsonArray
                val value: Any = when (pair[0].jsonPrimitive.content) {
                    "b" -> pair[1].jsonPrimitive.boolean
                    "i" -> pair[1].jsonPrimitive.int
                    "f" -> pair[1].jsonPrimitive.float
                    "s" -> pair[1].jsonPrimitive.content
                    "ss" -> pair[1].jsonArray.map { it.jsonPrimitive.content }.toSet()
                    else -> error("Unknown type")
                }
                key to value
            }.getOrNull()
        }.toMap()
}
