@file:OptIn(ExperimentalWasmJsInterop::class)

package io.github.jmazyar.learnchinese

import kotlin.js.ExperimentalWasmJsInterop
import kotlin.js.Promise
import kotlinx.coroutines.await

// Web audio: recordings and sound effects through one Web Audio AudioContext, speech through the
// browser's speechSynthesis. Browsers only start audio after the user has touched the page, so the
// first pointer or key event resumes the AudioContext (and plays a silent buffer, for iOS Safari);
// before that, clips and speech are skipped quietly (AudioPlayer then has nothing to wait for).
// The JS side is one object, globalThis.__learnChineseAudio, installed by installWebAudio().

/** Installs the audio object and the listeners that unlock audio on the first user gesture; idempotent. */
internal fun installWebAudio(): Unit = js(
    """{
    if (globalThis.__learnChineseAudio) return;
    const rt = {
        ctx: null,
        unlocked: false,
        token: 0,
        source: null,
        busy: false,
        buffers: new Map(),
        speechToken: 0,
        speaking: false,
        utterance: null,
        zhVoice: null,
        sfxSource: null,
        context() {
            if (!this.ctx) {
                const C = globalThis.AudioContext || globalThis.webkitAudioContext;
                if (!C) return null;
                try { this.ctx = new C(); } catch (e) { return null; }
            }
            return this.ctx;
        },
        ready() {
            if (this.unlocked) return true;
            const ua = navigator.userActivation;
            return !!(ua && ua.hasBeenActive);
        },
        unlock() {
            this.unlocked = true;
            const ctx = this.context();
            if (!ctx) return;
            if (ctx.state !== 'running') {
                try { ctx.resume().catch(() => {}); } catch (e) {}
                // A silent buffer started inside the gesture unlocks iOS Safari.
                try {
                    const s = ctx.createBufferSource();
                    s.buffer = ctx.createBuffer(1, 1, 22050);
                    s.connect(ctx.destination);
                    s.start(0);
                } catch (e) {}
            }
        },
        resume() {
            const ctx = this.context();
            if (ctx && ctx.state !== 'running') { try { ctx.resume().catch(() => {}); } catch (e) {} }
            return ctx;
        },
        remember(url, buffer) {
            this.buffers.delete(url);
            this.buffers.set(url, buffer);
            while (this.buffers.size > 48) this.buffers.delete(this.buffers.keys().next().value);
        },
        play(url, done) {
            this.stopClip();
            if (!this.ready()) return false;
            const ctx = this.resume();
            if (!ctx) return false;
            const token = ++this.token;
            this.busy = true;
            let finished = false;
            const finish = (ok) => {
                if (finished) return;
                finished = true;
                if (token !== this.token) return;
                this.busy = false;
                this.source = null;
                try { done(ok); } catch (e) { console.warn(e); }
            };
            const cached = this.buffers.get(url);
            const load = cached ? Promise.resolve(cached) : fetch(url)
                .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
                .then((data) => new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject)));
            load.then((buffer) => {
                if (token !== this.token) return;
                this.remember(url, buffer);
                const s = ctx.createBufferSource();
                s.buffer = buffer;
                s.connect(ctx.destination);
                s.onended = () => finish(true);
                this.source = s;
                s.start();
                // If the context stays suspended (audio blocked), never wait forever.
                setTimeout(() => finish(true), buffer.duration * 1000 + 2500);
            }).catch((e) => finish(false));
            return true;
        },
        stopClip() {
            this.token++;
            const s = this.source;
            this.source = null;
            this.busy = false;
            if (s) {
                s.onended = null;
                try { s.stop(); } catch (e) {}
            }
        },
        findVoice() {
            const synth = globalThis.speechSynthesis;
            if (!synth) return null;
            let voices = [];
            try { voices = synth.getVoices() || []; } catch (e) {}
            const lang = (v) => String(v.lang || '').toLowerCase().replace('_', '-');
            const pick = (test) => voices.find((v) => test(lang(v)));
            return pick((l) => l === 'zh-cn') || pick((l) => l.startsWith('zh-cn') || l.startsWith('cmn'))
                || pick((l) => l.startsWith('zh-hans') || l === 'zh-sg') || pick((l) => l === 'zh')
                || pick((l) => l.startsWith('zh') && !l.includes('hk') && !l.includes('yue'))
                || pick((l) => l.startsWith('zh')) || null;
        },
        speak(text) {
            const synth = globalThis.speechSynthesis;
            if (!synth || typeof SpeechSynthesisUtterance === 'undefined' || !this.ready()) return;
            try { synth.cancel(); } catch (e) {}
            const id = ++this.speechToken;
            const u = new SpeechSynthesisUtterance(text);
            u.lang = 'zh-CN';
            if (!this.zhVoice) this.zhVoice = this.findVoice();
            if (this.zhVoice) u.voice = this.zhVoice;
            const end = () => { if (id === this.speechToken) { this.speaking = false; this.utterance = null; } };
            u.onend = end;
            u.onerror = end;
            this.utterance = u; // Safari drops callbacks of utterances that were garbage collected
            this.speaking = true;
            try { synth.speak(u); } catch (e) { end(); }
            // Some engines never call onend (no voice): don't stay busy.
            setTimeout(end, 4000 + text.length * 600);
        },
        stopSpeech() {
            this.speechToken++;
            this.speaking = false;
            this.utterance = null;
            const synth = globalThis.speechSynthesis;
            if (synth) { try { synth.cancel(); } catch (e) {} }
        },
        isBusy() {
            const synth = globalThis.speechSynthesis;
            let speaking = this.speaking;
            if (speaking && synth) {
                try { speaking = synth.speaking || synth.pending; } catch (e) {}
                // Before speech starts, synth.speaking can still be false: count the request.
                if (!speaking && this.utterance) speaking = true;
            }
            return this.busy || speaking;
        },
        playPcm(buffer) {
            if (!this.ready()) return;
            const ctx = this.resume();
            if (!ctx || !buffer) return;
            if (this.sfxSource) { try { this.sfxSource.stop(); } catch (e) {} }
            const s = ctx.createBufferSource();
            s.buffer = buffer;
            s.connect(ctx.destination);
            s.onended = () => { if (this.sfxSource === s) this.sfxSource = null; };
            this.sfxSource = s;
            s.start();
        },
    };
    globalThis.__learnChineseAudio = rt;
    // Plays through the iPhone's silent switch, like the Android app.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
    const onGesture = () => {
        const ctx = rt.ctx;
        if (!rt.unlocked || !ctx || ctx.state !== 'running') rt.unlock();
    };
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'keydown', 'click']) {
        window.addEventListener(type, onGesture, { capture: true, passive: true });
    }
    const synth = globalThis.speechSynthesis;
    if (synth) {
        try { synth.getVoices(); } catch (e) {}
        try { synth.addEventListener('voiceschanged', () => { rt.zhVoice = rt.findVoice(); }); } catch (e) {}
    }
}""",
)

private fun audioReady(): Boolean = js("{ const rt = globalThis.__learnChineseAudio; return !!(rt && rt.ready()); }")

/** Starts a recording; false if audio is not available yet. [done] gets false when it could not be loaded or decoded. */
private fun audioPlay(url: String, done: (Boolean) -> Unit): Boolean =
    js("{ const rt = globalThis.__learnChineseAudio; return !!(rt && rt.play(url, done)); }")

private fun audioStopClip(): Unit = js("{ const rt = globalThis.__learnChineseAudio; if (rt) rt.stopClip(); }")

private fun audioSpeak(text: String): Unit = js("{ const rt = globalThis.__learnChineseAudio; if (rt) rt.speak(text); }")

private fun audioStopSpeech(): Unit = js("{ const rt = globalThis.__learnChineseAudio; if (rt) rt.stopSpeech(); }")

private fun audioBusy(): Boolean = js("{ const rt = globalThis.__learnChineseAudio; return !!(rt && rt.isBusy()); }")

/** A mono AudioBuffer of [length] samples, or null without Web Audio. */
private fun audioCreateBuffer(length: Int, sampleRate: Int): JsAny? = js(
    """{
    const rt = globalThis.__learnChineseAudio;
    const ctx = rt && rt.context();
    if (!ctx) return null;
    try { return ctx.createBuffer(1, length, sampleRate); } catch (e) { return null; }
}""",
)

private fun audioChannelData(buffer: JsAny): JsAny = js("buffer.getChannelData(0)")

private fun setSample(data: JsAny, index: Int, value: Float): Unit = js("{ data[index] = value; }")

private fun audioPlayBuffer(buffer: JsAny): Unit =
    js("{ const rt = globalThis.__learnChineseAudio; if (rt) { try { rt.playPcm(buffer); } catch (e) {} } }")

/** Resolves to the contents of a text file of the site, or null. */
private fun fetchSiteText(url: String): Promise<JsAny?> =
    js("fetch(url).then(r => r.ok ? r.text() : null).catch(() => null)")

// ---- Recordings and speech ----

class WebAudioEngine : AudioEngine {
    init {
        runCatching { installWebAudio() }
    }

    /**
     * Known from `assets-manifest.json` (every file of the site, see [AssetIndex]). Without it (a
     * local development run): the words in `generated/audio/words.tsv`, and every syllable of the
     * pinyin chart in tones 1 to 4; a recording that then fails to load is dropped from the map.
     */
    override var recordings: Map<String, String> = emptyMap()
        private set

    override suspend fun preload() {
        recordings = runCatching { loadRecordings() }.getOrElse {
            logWarning("Recordings not listed", it)
            emptyMap()
        }
    }

    private suspend fun loadRecordings(): Map<String, String> {
        val dirs = listOf("$SYLLABLES/", "$WORDS/")
        AssetIndex.paths()?.let { paths ->
            return paths.asSequence()
                .filter { path -> dirs.any { path.startsWith(it) && '/' !in path.substring(it.length) } }
                .associateBy { it.substringBeforeLast('.') }
        }
        return buildMap {
            val words = fetchSiteText(assetUrl("generated/audio/words.tsv")).await<JsString?>()?.toString().orEmpty()
            for (line in words.lineSequence()) {
                val text = line.substringBefore('\t').trim()
                if (text.isNotEmpty()) put("$WORDS/$text", "$WORDS/$text.mp3")
            }
            for (syllable in PinyinChart.syllables) {
                for (tone in 1..4) {
                    val name = syllable.numbered(tone)
                    put("$SYLLABLES/$name", "$SYLLABLES/$name.mp3")
                }
            }
        }
    }

    override val isBusy: Boolean
        get() = runCatching { audioBusy() }.getOrDefault(false)

    override fun playClip(path: String, onDone: () -> Unit): Boolean = runCatching {
        audioPlay(assetUrl(path)) { ok ->
            if (!ok) {
                // Missing or undecodable: use the fallbacks next time.
                recordings = recordings - path.substringBeforeLast('.')
            }
            onDone()
        }
    }.getOrDefault(false)

    override fun speak(text: String) {
        runCatching { audioSpeak(text) }
    }

    override fun stopSpeech() {
        runCatching { audioStopSpeech() }
    }

    override fun stopAll() {
        runCatching { audioStopClip() }
        stopSpeech()
    }

    private companion object {
        const val SYLLABLES = "generated/audio/syllables"
        const val WORDS = "generated/audio/words"
    }
}

// ---- Sound effects ----

/** Plays [SoundSynth]'s clips through Web Audio; buffers are built once. Failures are silent. */
class WebSoundEffects : SoundEffects {
    private val buffers = HashMap<Sfx, JsAny>()

    init {
        runCatching { installWebAudio() }
    }

    override fun play(sfx: Sfx) {
        runCatching {
            if (!audioReady()) return
            val buffer = buffers[sfx] ?: build(sfx)?.also { buffers[sfx] = it } ?: return
            audioPlayBuffer(buffer)
        }
    }

    private fun build(sfx: Sfx): JsAny? {
        val pcm = SoundSynth.render(sfx)
        if (pcm.isEmpty()) return null
        val buffer = audioCreateBuffer(pcm.size, SoundSynth.SAMPLE_RATE) ?: return null
        val data = audioChannelData(buffer)
        for (i in pcm.indices) setSample(data, i, pcm[i] / 32768f)
        return buffer
    }
}
