// Pronunciation and sound effects.
//
// Recordings (generated/audio/…, MP3) play through one Web Audio AudioContext; without a recording
// the browser's speech synthesis (zh-CN) speaks the text. Browsers start audio only after the user
// has touched the page, so the first pointer or key event unlocks the AudioContext (with a silent
// buffer for iOS Safari); before that, playing does nothing.
//
// Which recordings exist: every word in generated/audio/words.tsv (`text<TAB>human|tts`), and the
// syllables (generated/audio/syllables/<pinyin>.mp3, numbered with ü as v: ma3, lv4); a file that
// fails to load is forgotten, so the fallbacks are used next time.

import { pronunciationPlan } from "./chinese.js";

const WORDS = "generated/audio/words/";
const SYLLABLES = "generated/audio/syllables/";
const SEQUENCE_GAP_MS = 40;
const GROUP_GAP_MS = 450;
const BUFFER_CACHE = 48;

// ---- Sound effects, synthesized: no files ----

export const Sfx = Object.freeze({ Correct: "Correct", Wrong: "Wrong", Complete: "Complete" });

/** Short chimes as PCM samples (floats in -1..1). Pure, so it can be tested. */
export const SoundSynth = Object.freeze({
  SAMPLE_RATE: 44100,
  /** Bright rising chime, E5 → A5. */
  correct: [{ freq: 659.25, startMs: 0, ms: 90, gain: 1 }, { freq: 880, startMs: 70, ms: 130, gain: 1 }],
  /** Soft low falling "bonk", A3 → E3. */
  wrong: [{ freq: 220, startMs: 0, ms: 100, gain: 0.9 }, { freq: 164.81, startMs: 90, ms: 120, gain: 0.9 }],
  /** A short fanfare, C5 E5 G5 C6. */
  complete: [
    { freq: 523.25, startMs: 0, ms: 120, gain: 1 },
    { freq: 659.25, startMs: 110, ms: 120, gain: 1 },
    { freq: 783.99, startMs: 220, ms: 120, gain: 1 },
    { freq: 1046.5, startMs: 330, ms: 380, gain: 1 },
  ],

  /**
   * Mixes notes into one clip. Each note has a quick linear attack and an exponential decay that
   * reaches silence at its end, plus a quieter octave overtone for brightness.
   */
  render(notes, volume = 0.3, bright = 0.25) {
    const rate = this.SAMPLE_RATE;
    const totalMs = Math.max(0, ...notes.map((n) => n.startMs + n.ms));
    const length = Math.floor((totalMs * rate) / 1000);
    const mix = new Float32Array(length);
    const attack = Math.max(1, Math.floor(0.008 * rate));
    for (const note of notes) {
      const start = Math.floor((note.startMs * rate) / 1000);
      const count = Math.floor((note.ms * rate) / 1000);
      for (let i = 0; i < count && start + i < length; i++) {
        const progress = i / count;
        const env = Math.min(1, i / attack) * Math.exp(-4 * progress) * (1 - progress);
        const phase = 2 * Math.PI * note.freq * (i / rate);
        mix[start + i] += (note.gain * env * (Math.sin(phase) + bright * Math.sin(2 * phase))) / (1 + bright);
      }
    }
    for (let i = 0; i < length; i++) mix[i] = Math.max(-1, Math.min(1, mix[i] * volume));
    return mix;
  },

  renderSfx(sfx) {
    if (sfx === Sfx.Correct) return this.render(this.correct, 0.3, 0.3);
    if (sfx === Sfx.Wrong) return this.render(this.wrong, 0.35, 0.1);
    return this.render(this.complete, 0.3, 0.3);
  },
});

// ---- The browser side: AudioContext, decoded clips and speech ----

class WebAudioEngine {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
    this.token = 0;
    this.source = null;
    this.busy = false;
    this.buffers = new Map();
    this.speechToken = 0;
    this.speaking = false;
    this.utterance = null;
    this.zhVoice = null;
    this.sfxSource = null;
    this.sfxBuffers = new Map();
    if (typeof window === "undefined") return;
    // Plays through the iPhone's silent switch.
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* not supported */ }
    const onGesture = () => {
      if (!this.unlocked || !this.ctx || this.ctx.state !== "running") this.unlock();
    };
    for (const type of ["pointerdown", "pointerup", "touchend", "mousedown", "keydown", "click"]) {
      window.addEventListener(type, onGesture, { capture: true, passive: true });
    }
    const synth = globalThis.speechSynthesis;
    if (synth) {
      try { synth.getVoices(); } catch { /* ignore */ }
      try { synth.addEventListener("voiceschanged", () => { this.zhVoice = this.findVoice(); }); } catch { /* ignore */ }
    }
  }

  context() {
    if (!this.ctx) {
      const C = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!C) return null;
      try { this.ctx = new C(); } catch { return null; }
    }
    return this.ctx;
  }

  ready() {
    return this.unlocked || !!navigator.userActivation?.hasBeenActive;
  }

  unlock() {
    this.unlocked = true;
    const ctx = this.context();
    if (!ctx || ctx.state === "running") return;
    try { ctx.resume().catch(() => {}); } catch { /* ignore */ }
    // A silent buffer started inside the gesture unlocks iOS Safari.
    try {
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, 22050);
      s.connect(ctx.destination);
      s.start(0);
    } catch { /* ignore */ }
  }

  resume() {
    const ctx = this.context();
    if (ctx && ctx.state !== "running") { try { ctx.resume().catch(() => {}); } catch { /* ignore */ } }
    return ctx;
  }

  remember(url, buffer) {
    this.buffers.delete(url);
    this.buffers.set(url, buffer);
    while (this.buffers.size > BUFFER_CACHE) this.buffers.delete(this.buffers.keys().next().value);
  }

  /** Starts a recording; false if audio is not available yet. `done(ok)` follows when it ends or fails. */
  playClip(url, done = () => {}) {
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
      .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.arrayBuffer(); })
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
    }).catch(() => finish(false));
    return true;
  }

  stopClip() {
    this.token++;
    const s = this.source;
    this.source = null;
    this.busy = false;
    if (s) {
      s.onended = null;
      try { s.stop(); } catch { /* already stopped */ }
    }
  }

  findVoice() {
    let voices = [];
    try { voices = globalThis.speechSynthesis?.getVoices() || []; } catch { /* ignore */ }
    const lang = (v) => String(v.lang || "").toLowerCase().replace("_", "-");
    const pick = (test) => voices.find((v) => test(lang(v)));
    return pick((l) => l === "zh-cn") || pick((l) => l.startsWith("zh-cn") || l.startsWith("cmn")) ||
      pick((l) => l.startsWith("zh-hans") || l === "zh-sg") || pick((l) => l === "zh") ||
      pick((l) => l.startsWith("zh") && !l.includes("hk") && !l.includes("yue")) ||
      pick((l) => l.startsWith("zh")) || null;
  }

  /** True if the browser has a Chinese voice (speech is the fallback for texts without a recording). */
  hasChineseVoice() {
    if (!this.zhVoice) this.zhVoice = this.findVoice();
    return !!this.zhVoice;
  }

  speak(text) {
    const synth = globalThis.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined" || !this.ready() || !text) return;
    try { synth.cancel(); } catch { /* ignore */ }
    const id = ++this.speechToken;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    if (!this.zhVoice) this.zhVoice = this.findVoice();
    if (this.zhVoice) u.voice = this.zhVoice;
    const end = () => { if (id === this.speechToken) { this.speaking = false; this.utterance = null; } };
    u.onend = end;
    u.onerror = end;
    this.utterance = u; // Safari drops callbacks of utterances that were garbage collected
    this.speaking = true;
    try { synth.speak(u); } catch { end(); }
    // Some engines never call onend (no voice): don't stay busy.
    setTimeout(end, 4000 + text.length * 600);
  }

  stopSpeech() {
    this.speechToken++;
    this.speaking = false;
    this.utterance = null;
    try { globalThis.speechSynthesis?.cancel(); } catch { /* ignore */ }
  }

  get isBusy() {
    let speaking = this.speaking;
    const synth = globalThis.speechSynthesis;
    if (speaking && synth) {
      try { speaking = synth.speaking || synth.pending; } catch { /* ignore */ }
      // Before speech starts, synth.speaking can still be false: count the request.
      if (!speaking && this.utterance) speaking = true;
    }
    return this.busy || speaking;
  }

  playSfx(sfx) {
    try {
      if (!this.ready()) return;
      const ctx = this.resume();
      if (!ctx) return;
      let buffer = this.sfxBuffers.get(sfx);
      if (!buffer) {
        const pcm = SoundSynth.renderSfx(sfx);
        if (!pcm.length) return;
        buffer = ctx.createBuffer(1, pcm.length, SoundSynth.SAMPLE_RATE);
        buffer.getChannelData(0).set(pcm);
        this.sfxBuffers.set(sfx, buffer);
      }
      if (this.sfxSource) { try { this.sfxSource.stop(); } catch { /* ignore */ } }
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.connect(ctx.destination);
      s.onended = () => { if (this.sfxSource === s) this.sfxSource = null; };
      this.sfxSource = s;
      s.start();
    } catch { /* a missing sound must never break a lesson */ }
  }
}

// ---- Pronunciation ----

const audioSyllable = (numbered) => numbered.toLowerCase().replace("u:", "v").replace(/ü/g, "v");

/**
 * Plays pronunciations. Recordings first: an explicit file from the lesson, then
 * generated/audio/words/<text>.mp3, then (for one syllable) generated/audio/syllables/<pinyin>.mp3;
 * dictionary words and sentences without their own recording are played as their syllables after
 * tone sandhi. Without any recording, speech synthesis speaks the text.
 */
export class AudioPlayer {
  constructor(engine = new WebAudioEngine()) {
    this.engine = engine;
    /** Texts with a word or sentence recording. */
    this.words = new Set();
    /** Syllable recordings that failed to load. */
    this.missing = new Set();
    this.mutedValue = false;
    this.sequence = 0;
    this.gap = null;
    this.ready = null;
  }

  /** Reads the list of word recordings; call once at start. */
  preload() {
    this.ready ??= fetch(WORDS.replace(/words\/$/, "words.tsv"))
      .then((r) => (r.ok ? r.text() : ""))
      .then((text) => {
        for (const line of text.split("\n")) {
          const word = line.split("\t")[0].trim();
          if (word) this.words.add(word);
        }
      })
      .catch(() => {});
    return this.ready;
  }

  /** When true nothing is played; turning it on stops what is playing (a lesson's sound toggle). */
  get muted() { return this.mutedValue; }
  set muted(value) {
    this.mutedValue = !!value;
    if (value) this.stop();
  }

  /** True while a recording or speech plays (briefly false between the clips of a sequence). */
  get isBusy() { return this.engine.isBusy; }

  /** True if the browser can speak Chinese (for texts without a recording). */
  get canSpeak() { return this.engine.hasChineseVoice(); }

  wordPath(text) { return this.words.has(text) ? WORDS + encodeURIComponent(text) + ".mp3" : null; }

  syllablePath(numbered) {
    const name = audioSyllable(numbered);
    return this.missing.has(name) ? null : SYLLABLES + name + ".mp3";
  }

  /** True if `text` has its own word or sentence recording. */
  hasWord(text) { return this.words.has(text); }

  stop() {
    this.cancelSequence();
    this.engine.stopClip();
    this.engine.stopSpeech();
  }

  cancelSequence() {
    this.sequence++;
    clearTimeout(this.gap);
    this.gap = null;
  }

  /** Plays `text`: `asset` (a lesson's own file) or its recording, else `syllable`'s recording, else speech. */
  play(text, asset = null, syllable = null) {
    if (this.mutedValue) return;
    this.cancelSequence();
    this.engine.stopSpeech();
    const path = asset || this.wordPath(text) || (syllable ? this.syllablePath(syllable) : null);
    if (path && this.startClip(path, () => {}, () => this.engine.speak(text))) return;
    this.engine.speak(text);
  }

  /** Starts a clip; `onFail` runs (instead of `onDone`) when it cannot be loaded. */
  startClip(path, onDone, onFail = () => {}) {
    return this.engine.playClip(path, (ok) => {
      if (ok) { onDone(); return; }
      if (path.startsWith(SYLLABLES)) this.missing.add(path.slice(SYLLABLES.length, -4));
      else if (path.startsWith(WORDS)) this.words.delete(decodeURIComponent(path.slice(WORDS.length, -4)));
      onFail();
    });
  }

  /** A dictionary word: its recording, else its syllables after tone sandhi, else speech. `numbered`: CC-CEDICT pinyin. */
  speakWord(text, numbered) {
    if (this.mutedValue) return;
    if (!numbered || !numbered.trim() || this.hasWord(text)) {
      this.play(text);
      return;
    }
    this.playClips(pronunciationPlan([[text, numbered]], () => false), text);
  }

  /** Dictionary-segmented text ([{text, entry}]): each word from its recording or syllables, in one sequence. */
  speakSentence(segments, text) {
    if (this.mutedValue) return;
    if (this.hasWord(text.trim())) {
      this.play(text.trim());
      return;
    }
    const plan = pronunciationPlan(segments.map((s) => [s.text, s.entry?.pinyin ?? null]), (t) => this.hasWord(t));
    this.playClips(plan, text);
  }

  clipPath(clip) {
    return clip.kind === "word" ? this.wordPath(clip.text) : this.syllablePath(clip.numbered);
  }

  playClips(clips, text) {
    this.playSequence(clips.map((c) => this.clipPath(c)).filter(Boolean), text);
  }

  /** Plays groups of clips (e.g. the parts of a tip) with a longer pause between groups. */
  playGroups(groups, fallbackText = null) {
    if (this.mutedValue) return;
    const paths = [];
    const pauses = new Set();
    for (const group of groups) {
      const clips = group.map((c) => this.clipPath(c)).filter(Boolean);
      if (!clips.length) continue;
      if (paths.length) pauses.add(paths.length);
      paths.push(...clips);
    }
    this.cancelSequence();
    this.engine.stopSpeech();
    this.playFrom(paths, 0, this.sequence, fallbackText, false, pauses);
  }

  /** Plays files one after another with a short gap; if none plays, speaks `fallbackText`. */
  playSequence(paths, fallbackText = null) {
    if (this.mutedValue) return;
    this.cancelSequence();
    this.engine.stopSpeech();
    this.playFrom(paths, 0, this.sequence, fallbackText, false, new Set());
  }

  playFrom(paths, start, id, fallbackText, playedAny, pauses) {
    if (id !== this.sequence || this.mutedValue) return;
    if (start >= paths.length) {
      if (!playedAny && fallbackText) this.engine.speak(fallbackText);
      return;
    }
    const next = start + 1;
    const wait = pauses.has(next) ? GROUP_GAP_MS : SEQUENCE_GAP_MS;
    const started = this.startClip(
      paths[start],
      () => {
        if (id === this.sequence) this.gap = setTimeout(() => this.playFrom(paths, next, id, fallbackText, true, pauses), wait);
      },
      () => { if (id === this.sequence) this.playFrom(paths, next, id, fallbackText, playedAny, pauses); },
    );
    if (!started && !playedAny && fallbackText) this.engine.speak(fallbackText);
  }

  /** An answer sound, unless sound effects are off (the caller checks the setting). */
  sfx(kind) {
    this.engine.playSfx(kind);
  }
}
