package io.github.jmazyar.learnchinese

import android.app.Application
import android.content.Context
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaPlayer
import android.speech.tts.TextToSpeech
import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.io.IOException
import java.time.LocalDate
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.decodeFromStream

// Android implementations of Platform.kt: the Application that creates the container, bundled
// files from the APK's assets, DataStore storage, MediaPlayer/TextToSpeech audio and AudioTrack effects.

class LearnChineseApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(
            assets = AndroidAssets(this),
            store = DataStoreKeyValueStore(this),
            audioEngine = AndroidAudioEngine(this),
            sounds = AndroidSoundEffects(),
        )
    }
}

// ---- Small platform functions ----

actual val ioDispatcher: CoroutineDispatcher = Dispatchers.IO

actual fun todayEpochDay(): Long = LocalDate.now().toEpochDay()

actual fun Char.isHan(): Boolean = Character.UnicodeScript.of(code) == Character.UnicodeScript.HAN

actual fun decodeImage(bytes: ByteArray): ImageBitmap? = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()

actual fun logWarning(message: String, error: Throwable) {
    Log.w("LearnChinese", message, error)
}

@Composable
actual fun PlatformBackHandler(enabled: Boolean, onBack: () -> Unit) {
    androidx.activity.compose.BackHandler(enabled = enabled, onBack = onBack)
}

// ---- Bundled files: the APK's assets (app/src/main/assets) ----

class AndroidAssets(context: Context) : Assets {
    private val assets = context.applicationContext.assets

    override suspend fun readText(path: String): String = assets.open(path).bufferedReader().use { it.readText() }

    override suspend fun readBytes(path: String): ByteArray = assets.open(path).use { it.readBytes() }

    override suspend fun <T> readLines(path: String, read: (Sequence<String>) -> T): T =
        assets.open(path).bufferedReader().useLines { read(it) }

    @OptIn(ExperimentalSerializationApi::class)
    override suspend fun <T> readJson(path: String, deserializer: DeserializationStrategy<T>): T =
        assets.open(path).buffered().use { ContentJson.json.decodeFromStream(deserializer, it) }

    override suspend fun exists(path: String): Boolean = runCatching { assets.open(path).close() }.isSuccess
}

// ---- Storage: the DataStore file "progress", as in every earlier version ----

private val Context.progressStore by preferencesDataStore(name = "progress")

class DataStoreKeyValueStore(context: Context) : KeyValueStore {
    private val store = context.applicationContext.progressStore

    override val data: Flow<Prefs> = store.data
        .catch { e -> if (e is IOException) emit(emptyPreferences()) else throw e }
        .map { p -> Prefs(p.asMap().mapKeys { it.key.name }) }

    override suspend fun edit(transform: (MutablePrefs) -> Unit) {
        store.edit { p ->
            val copy = MutablePrefs(p.asMap().mapKeys { it.key.name })
            transform(copy)
            for (change in copy.changes) {
                val name = change.key.name
                val value = change.value
                if (value == null) {
                    // DataStore keys are equal by name, whatever their type.
                    p.remove(stringPreferencesKey(name))
                    continue
                }
                when (change.key.type) {
                    PrefType.BOOLEAN -> p[booleanPreferencesKey(name)] = value as Boolean
                    PrefType.INT -> p[intPreferencesKey(name)] = value as Int
                    PrefType.FLOAT -> p[floatPreferencesKey(name)] = value as Float
                    PrefType.STRING -> p[stringPreferencesKey(name)] = value as String
                    PrefType.STRING_SET -> p[stringSetPreferencesKey(name)] = (value as Set<*>).map { it as String }.toSet()
                }
            }
        }
    }
}

// ---- Audio: recordings with MediaPlayer, the phone's text-to-speech as the fallback ----

class AndroidAudioEngine(private val context: Context) : AudioEngine, TextToSpeech.OnInitListener {
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsFailed = false
    private var pending: String? = null
    private var player: MediaPlayer? = null

    /** Listing the folders is slow, so it happens once, ahead of time ([preload]). */
    override val recordings: Map<String, String> by lazy {
        buildMap {
            for (dir in listOf("generated/audio/syllables", "generated/audio/words")) {
                context.assets.list(dir).orEmpty().forEach { name -> put("$dir/${name.substringBeforeLast('.')}", "$dir/$name") }
            }
        }
    }

    override suspend fun preload() {
        recordings.size
    }

    override val isBusy: Boolean
        get() = pending != null ||
            runCatching { player?.isPlaying == true }.getOrDefault(false) ||
            runCatching { tts?.isSpeaking == true }.getOrDefault(false)

    // MediaPlayer callbacks arrive on the looper of the thread that created the player: the UI thread.
    override fun playClip(path: String, onDone: () -> Unit): Boolean {
        runCatching { player?.release() }
        player = null
        // Built in a local first, so a failure releases this player instead of leaking it.
        val mp = MediaPlayer()
        return try {
            context.assets.openFd(path).use { fd ->
                mp.setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
                // Without an error listener, a playback error also ends in onCompletion.
                mp.setOnCompletionListener { done ->
                    done.release()
                    if (player === done) player = null
                    onDone()
                }
                mp.prepare()
                mp.start()
            }
            player = mp
            true
        } catch (e: Exception) {
            // Missing, compressed or unplayable file.
            runCatching { mp.release() }
            false
        }
    }

    override fun speak(text: String) {
        val engine = tts
        when {
            // With no TTS engine, onInit(ERROR) may run inside the constructor, before `tts` is set.
            engine == null || ttsFailed -> {
                engine?.shutdown()
                ttsReady = false
                ttsFailed = false
                pending = text
                tts = TextToSpeech(context, this)
            }
            !ttsReady -> pending = text
            else -> engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "speak")
        }
    }

    override fun stopSpeech() {
        pending = null
        runCatching { tts?.stop() }
    }

    override fun stopAll() {
        runCatching { player?.release() }
        player = null
        stopSpeech()
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.setLanguage(Locale.SIMPLIFIED_CHINESE)
            ttsReady = true
            pending?.let { tts?.speak(it, TextToSpeech.QUEUE_FLUSH, null, "speak") }
        } else {
            ttsFailed = true // retried on the next speak()
        }
        pending = null
    }
}

// ---- Sound effects: a static AudioTrack on a background thread ----

/**
 * Plays [Sfx] clips with a static AudioTrack on a background thread, so the UI never waits.
 * Any audio failure is swallowed: a missing sound must never crash a lesson.
 */
class AndroidSoundEffects : SoundEffects {
    private val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "sound-effects").apply { isDaemon = true }
    }
    private val clips = HashMap<Sfx, ShortArray>()

    // Only touched on the executor thread.
    private var track: AudioTrack? = null

    override fun play(sfx: Sfx) {
        try {
            executor.execute(Runnable { runCatching { playNow(sfx) } })
        } catch (e: Exception) {
            // Executor shut down or rejected: no sound.
        }
    }

    private fun playNow(sfx: Sfx) {
        releaseTrack()
        val data = clips.getOrPut(sfx) { SoundSynth.render(sfx) }
        if (data.isEmpty()) return
        val t = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_GAME)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(SoundSynth.SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(data.size * 2)
            .build()
        track = t
        try {
            t.write(data, 0, data.size)
            t.play()
        } catch (e: Exception) {
            releaseTrack()
            return
        }
        val ms = data.size * 1000L / SoundSynth.SAMPLE_RATE + 300
        executor.schedule(Runnable { if (track === t) releaseTrack() }, ms, TimeUnit.MILLISECONDS)
    }

    private fun releaseTrack() {
        val t = track ?: return
        track = null
        runCatching { t.stop() }
        runCatching { t.release() }
    }
}
