package io.github.jmazyar.learnchinese

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

// Answer sound effects, synthesized in code: no audio files.

enum class Sfx { Correct, Wrong, Complete }

/** Builds short 16-bit mono PCM clips. Pure Kotlin, so it can be unit-tested. */
object SoundSynth {
    const val SAMPLE_RATE = 44_100

    /** One note: [freq] in Hz, [ms] long, starting [startMs] into the clip. */
    data class Note(val freq: Double, val startMs: Int, val ms: Int, val gain: Double = 1.0)

    /** Bright rising chime, E5 -> A5. */
    val correct = listOf(Note(659.25, 0, 90), Note(880.0, 70, 130))

    /** Soft low falling "bonk", A3 -> E3. */
    val wrong = listOf(Note(220.0, 0, 100, 0.9), Note(164.81, 90, 120, 0.9))

    /** A short fanfare, C5 E5 G5 C6. */
    val complete = listOf(
        Note(523.25, 0, 120),
        Note(659.25, 110, 120),
        Note(783.99, 220, 120),
        Note(1046.5, 330, 380),
    )

    fun notesFor(sfx: Sfx): List<Note> = when (sfx) {
        Sfx.Correct -> correct
        Sfx.Wrong -> wrong
        Sfx.Complete -> complete
    }

    /**
     * Mixes [notes] into one clip. Each note has a quick linear attack and an exponential decay,
     * plus a quieter octave overtone for brightness ([bright] = 0 gives a pure sine).
     */
    fun render(notes: List<Note>, volume: Double = 0.3, bright: Double = 0.25): ShortArray {
        val totalMs = notes.maxOfOrNull { it.startMs + it.ms } ?: 0
        val length = totalMs * SAMPLE_RATE / 1000
        val mix = DoubleArray(length)
        for (note in notes) {
            val start = note.startMs * SAMPLE_RATE / 1000
            val count = note.ms * SAMPLE_RATE / 1000
            val attack = (0.008 * SAMPLE_RATE).toInt().coerceAtLeast(1)
            for (i in 0 until count) {
                val at = start + i
                if (at >= length) break
                val t = i.toDouble() / SAMPLE_RATE
                val progress = i.toDouble() / count
                // Attack, then decay that reaches silence exactly at the end of the note.
                val env = min(1.0, i.toDouble() / attack) * exp(-4.0 * progress) * (1.0 - progress)
                val phase = 2 * PI * note.freq * t
                mix[at] += note.gain * env * (sin(phase) + bright * sin(2 * phase)) / (1 + bright)
            }
        }
        return ShortArray(length) { i ->
            (mix[i] * volume * Short.MAX_VALUE).roundToInt().coerceIn(-Short.MAX_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
    }

    fun render(sfx: Sfx): ShortArray = when (sfx) {
        Sfx.Correct -> render(correct, volume = 0.3, bright = 0.3)
        Sfx.Wrong -> render(wrong, volume = 0.35, bright = 0.1)
        Sfx.Complete -> render(complete, volume = 0.3, bright = 0.3)
    }
}

/**
 * Plays [Sfx] clips with a static AudioTrack on a background thread, so the UI never waits.
 * Any audio failure is swallowed: a missing sound must never crash a lesson.
 */
class SoundEffects {
    private val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "sound-effects").apply { isDaemon = true }
    }
    private val clips = HashMap<Sfx, ShortArray>()

    // Only touched on the executor thread.
    private var track: AudioTrack? = null

    fun play(sfx: Sfx) {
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
