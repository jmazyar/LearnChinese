// The lesson screen (LessonScreen.kt): course lessons, reviews of the deck and practice of the saved
// words. The state machine is LessonController (lesson-plan.js); this module only draws it and
// turns taps, swipes and keys into its actions.
//
// Route: #/lesson/<id>?mode=resume|fresh|browse; id "review" or "saved" builds a review session.
//
// Layout: a slim top bar (close, progress, sound, text size, start over), the step in the middle
// and a sticky footer at the thumb: the Check / Continue button (with ← for looking back) or, after
// an answer, the feedback panel. Steps are keyed by `${runId}/${position}`, so every step starts
// fresh while its answer only locks it in place.

import {
  h, zh, py, icon, button, iconButton, speakerButton, picture, spinner, emptyState, openDialog,
  confirmDialog, onSwipe, textSizeButton, speakableText, speakPieces, replace, tonedPy } from "./ui.js";
import { LessonController, LessonMode, LessonPhase, LessonPlan, LessonStep, Outcome } from "./lesson-plan.js";
import { Pinyin, Speakable, hasHan } from "./chinese.js";
import { PinyinChart, PinyinGuide } from "./pinyin.js";
import { SAVED_LESSON_ID } from "./review.js";
import { shuffled } from "./util.js";

// ---- Pure helpers (tested in tests/lesson-ui.test.js) ----

/**
 * How an answer option looks: "selected" (picked, not checked yet), "correct" (the right answer,
 * once answered), "wrong" (the learner's wrong pick: `selected`, or found from `given` when looking
 * back) or "".
 */
export function optionStatus(index, { selected = null, answer, locked = false, given = null, options = [] }) {
  if (!locked) return index === selected ? "selected" : "";
  if (index === answer) return "correct";
  const picked = selected ?? (given != null ? options.indexOf(given) : -1);
  return index === picked ? "wrong" : "";
}

/** SVG polyline points of a tone's pitch contour (1 low … 5 high) in a `w`×`h` box. */
export function contourPoints(contour, w = 40, h = 24, pad = 3) {
  const values = contour.length === 1 ? [contour[0], contour[0]] : contour;
  const step = (w - 2 * pad) / (values.length - 1);
  return values.map((v, i) => `${round(pad + i * step)},${round(pad + ((5 - v) / 4) * (h - 2 * pad))}`).join(" ");
}
const round = (n) => Math.round(n * 10) / 10;

/**
 * What a key does on the lesson screen: { type: "pick", index } (1–9), "enter", "replay" (Space),
 * "back" (←), "forward" (→), "undo" (Backspace), or null. Keys with Ctrl/Alt/Meta are left alone.
 */
export function lessonKey({ key, ctrlKey = false, altKey = false, metaKey = false }) {
  if (ctrlKey || altKey || metaKey) return null;
  if (/^[1-9]$/.test(key)) return { type: "pick", index: Number(key) - 1 };
  switch (key) {
    case "Enter": return { type: "enter" };
    case " ": case "Spacebar": return { type: "replay" };
    case "ArrowLeft": return { type: "back" };
    case "ArrowRight": return { type: "forward" };
    case "Backspace": return { type: "undo" };
    default: return null;
  }
}

/** The hash with `mode=fresh` replaced by `mode=resume`, so a reload continues the run. */
export const resumeHash = (hash) => hash.replace(/([?&])mode=fresh\b/, "$1mode=resume");

/** Leaving should be confirmed: a live (not browsed) run that has an answer or a passed step. */
export function needsLeaveConfirm(c) {
  if (c.phase?.type !== "Active" || c.isBrowse) return false;
  const s = c.session;
  return !!s && (s.history.length > 0 || s.liveFeedback != null);
}

/** The headline of the feedback panel (FeedbackBar in Kotlin). */
export function feedbackTitle(fb) {
  if (fb.revealed) return "Answer:";
  if (fb.outcome === Outcome.Correct) return "Nice work! 🎉";
  if (fb.outcome === Outcome.Wrong) return "Correct answer:";
  return `Skipped — you'll practise ${fb.correctAnswer} later`;
}

/** Pieces of a tip's note that its "▶ Listen" button plays (readings right after their characters are not played twice). */
export function listenPieces(note) {
  if (!note) return [];
  let spans;
  try { spans = Speakable.parse(note); } catch { return []; }
  return spans.filter((s) => s.kind !== "plain" && !(s.kind === "pinyin" && s.isReading));
}

// ---- The screen ----

const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Mounts the lesson `id`; `query.mode` is resume (default), fresh or browse. */
export function mountLesson(root, app, { id }, query = {}) {
  const mode = LessonMode.of(query.mode);
  const audio = app.audio;
  let controller = null;
  const isEmptyReview = () => controller?.isReview && controller.lesson && controller.lesson.exercises.length === 0;
  controller = new LessonController({
    store: app.store,
    loadLesson: (lessonId) => app.content.lesson(lessonId),
    loadVocabulary: () => app.content.vocabulary(),
    audio,
    // The controller already checks the sound switch; an empty review finishes without a fanfare.
    sounds: { play: (sfx) => { if (!isEmptyReview()) audio.sfx(sfx); } },
  }, id, mode);

  const timers = new Set();
  const later = (fn, ms) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
    return t;
  };

  // -- Frame --
  root.classList.add("lesson-view");
  const bar = h("span");
  const progress = h("div", {
    class: "progress lesson-progress", role: "progressbar", "aria-label": "Lesson progress",
    "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0",
  }, bar);
  const soundBtn = iconButton("volume", "Mute all sounds", () => controller.toggleSound(), { cls: "lesson-sound" });
  const restartBtn = controller.isSaved ? iconButton("refresh", "Start over", () => askRestart(), { disabled: true }) : null;
  const header = h("header", { class: "lesson-bar" },
    iconButton("close", controller.isReview ? "Close review" : "Close lesson", () => app.back(), { cls: "lesson-close" }),
    progress, soundBtn, textSizeButton(app), restartBtn);
  const banner = h("p", { class: "lesson-banner", hidden: true });
  const body = h("div", { class: "lesson-body" });
  const footer = h("div", { class: "lesson-footer" });
  const screen = h("div", { class: "screen full lesson" }, header, banner, body, footer);
  root.append(screen);
  body.append(spinner("Loading lesson…"));

  // -- State of what is drawn --
  let view = null; // the step view: { el, footer?, lock(fb), pick(i), check(), replay(), undo(), dispose() }
  let viewKey = null;
  let viewFeedback;
  let shownPhase = null;
  let lastPosition = 0;

  const unsubscribe = controller.subscribe(() => render());

  function render() {
    const c = controller;
    // Top bar.
    const pct = Math.round(c.progress * 100);
    bar.style.setProperty("--value", pct + "%");
    progress.setAttribute("aria-valuenow", String(pct));
    soundBtn.replaceChildren(icon(c.soundOn ? "volume" : "volumeOff"));
    const soundLabel = c.soundOn ? "Mute all sounds" : "Turn sounds on";
    soundBtn.setAttribute("aria-label", soundLabel);
    soundBtn.title = soundLabel;
    soundBtn.setAttribute("aria-pressed", String(!c.soundOn));
    if (restartBtn) restartBtn.disabled = c.phase !== LessonPhase.Active;

    const phase = c.phase.type;
    if (phase !== "Active") {
      banner.hidden = true;
      if (shownPhase === phase) return;
      shownPhase = phase;
      clearView();
      if (phase === "Failed") showFailed();
      else if (phase === "Finished") showFinished(c.phase);
      return;
    }
    shownPhase = phase;
    const shown = c.viewed;
    if (!shown) return;
    banner.hidden = c.isLive;
    banner.textContent = c.isBrowse ? "Browsing · answers are shown" : "Looking back · answers can't be changed";

    const key = `${c.runId}/${c.position}`;
    if (key !== viewKey) {
      const direction = c.position < lastPosition ? "back" : "forward";
      lastPosition = c.position;
      clearView();
      viewKey = key;
      viewFeedback = shown.feedback;
      view = buildStep(shown);
      replace(body, view.el);
      if (!reducedMotion()) {
        view.el.classList.add(direction === "back" ? "lesson-enter-back" : "lesson-enter");
      }
      root.scrollTop = 0;
      renderFooter();
      view.el.focus({ preventScroll: true });
    } else if (shown.feedback !== viewFeedback) {
      viewFeedback = shown.feedback;
      if (shown.feedback) view.lock?.(shown.feedback);
      renderFooter();
      footer.querySelector(".lesson-continue")?.focus({ preventScroll: true });
    } else {
      // Only the back button's state may have changed.
      const backBtn = footer.querySelector(".lesson-back");
      if (backBtn) backBtn.hidden = !c.canGoBack;
    }
  }

  function clearView() {
    view?.dispose?.();
    view = null;
    viewKey = null;
    audio.stop?.();
  }

  // -- Footer: back + main action, or the feedback panel --

  function backButton() {
    const b = iconButton("back", "Previous step", () => controller.back(), { cls: "lesson-back" });
    b.hidden = !controller.canGoBack;
    return b;
  }

  /** Continue on a card or an answered step: next live step, forward while looking back, or close at the end of browsing. */
  function onNext() {
    const c = controller;
    if (c.isLive) {
      if (c.viewed?.step.type === LessonStep.PRACTICE) c.continueAfterFeedback();
      else c.next();
    } else if (c.canGoForward) c.forward();
    else app.back();
  }

  function nextLabel(fallback) {
    const c = controller;
    return !c.isLive && !c.canGoForward && c.isBrowse ? "Done" : fallback;
  }

  function renderFooter() {
    const c = controller;
    const shown = c.viewed;
    footer.className = "lesson-footer";
    footer.removeAttribute("role");
    if (!shown || !view) { footer.replaceChildren(); return; }
    const step = shown.step;
    if (step.type !== LessonStep.PRACTICE) {
      const label = step.type === LessonStep.COACH ? "Got it" : "Continue";
      replace(footer, h("div", { class: "lesson-actions" }, backButton(),
        button(nextLabel(label), onNext, { cls: "btn-block btn-lg lesson-continue" })));
      return;
    }
    if (shown.feedback) {
      replace(footer, feedbackPanel(shown.feedback));
      return;
    }
    replace(footer, h("div", { class: "lesson-actions" }, backButton(), view.footer));
  }

  function feedbackPanel(fb) {
    const tone = fb.revealed ? "neutral" : fb.outcome === Outcome.Correct ? "correct" : fb.outcome === Outcome.Wrong ? "wrong" : "neutral";
    footer.className = `lesson-footer lesson-feedback is-${tone}`;
    footer.setAttribute("role", "status");
    const iconName = fb.revealed ? "eye" : fb.outcome === Outcome.Correct ? "check" : fb.outcome === Outcome.Wrong ? "close" : "forward";
    const showAnswer = fb.revealed || fb.outcome === Outcome.Wrong;
    return h("div", { class: "lesson-feedback-inner" },
      h("div", { class: "lesson-feedback-head" },
        h("span", { class: "lesson-feedback-icon", "aria-hidden": "true" }, icon(iconName)),
        h("h2", null, feedbackTitle(fb))),
      showAnswer ? speakableText(app, fb.correctAnswer, { tag: "p", cls: "lesson-feedback-answer" }) : null,
      showAnswer && fb.given && fb.given.trim() ? h("p", { class: "lesson-feedback-given" }, "You answered: ", h("span", { lang: hasHan(fb.given) ? "zh-CN" : null }, fb.given)) : null,
      fb.explanation ? speakableText(app, fb.explanation, { tag: "div", cls: "lesson-feedback-explain" }) : null,
      h("div", { class: "lesson-actions" }, backButton(),
        button(nextLabel("Continue"), onNext, { cls: "btn-block btn-lg lesson-continue" })));
  }

  // -- Steps --

  function buildStep(shown) {
    const { step, feedback } = shown;
    const live = controller.isLive;
    if (step.type === LessonStep.TEACH) return teachView(step.card);
    if (step.type === LessonStep.COACH) return coachView(step.kind);
    const ex = step.exercise;
    const ctx = { live, feedback, locked: !!feedback || !live, hints: controller.hints };
    switch (ex.type) {
      case "choice": return choiceView(ex, ctx);
      case "listen": return listenView(ex, ctx);
      case "tone": return toneView(ex, ctx);
      case "arrange": return arrangeView(ex, ctx);
      case "write": return writeView(ex, ctx);
      default: return { el: h("div", { class: "lesson-step", tabindex: "-1" }, h("p", null, "This exercise can't be shown.")), footer: button("Skip", () => controller.submit(Outcome.Skipped, null), { cls: "btn-block btn-lg" }) };
    }
  }

  /** Plays something a moment after the step appears (the step's own sound, like Kotlin's LaunchedEffect). */
  function autoPlay(play) {
    const t = later(play, 220);
    return () => { clearTimeout(t); timers.delete(t); };
  }

  /** Picture, characters, pinyin, meaning, play button and note of an intro card. */
  function wordCard(card, { imageSize = 120, big = true } = {}) {
    const listen = card.hanzi == null ? listenPieces(card.note) : [];
    return [
      picture(card.image, imageSize, "lesson-picture"),
      card.hanzi ? zh(card.hanzi, big ? "lesson-word-hanzi" : "lesson-word-hanzi small") : null,
      card.pinyin ? tonedPy(card.pinyin, "pinyin lesson-word-pinyin") : null,
      card.english ? h("p", { class: "lesson-word-english" }, card.english) : null,
      card.hanzi ? speakerButton(() => audio.play(card.hanzi, card.audio), { size: big ? 72 : 56, label: "Play " + card.hanzi }) : null,
      card.note ? speakableText(app, card.note, { tag: "p", cls: "lesson-word-note" }) : null,
      listen.length ? button("▶ Listen", () => speakPieces(app, listen), { kind: "text", cls: "lesson-listen" }) : null,
    ];
  }

  function teachView(card) {
    const el = h("div", { class: "lesson-step", tabindex: "-1" },
      h("p", { class: "lesson-kicker" }, card.hanzi ? "New word" : "Tip"),
      h("div", { class: "card lesson-card" }, wordCard(card)));
    const play = () => card.hanzi && audio.play(card.hanzi, card.audio);
    const stop = card.hanzi ? autoPlay(play) : null;
    const listen = card.hanzi == null ? listenPieces(card.note) : [];
    return { el, replay: card.hanzi ? play : listen.length ? () => speakPieces(app, listen) : null, dispose: stop };
  }

  function coachView(kind) {
    const coaching = LessonPlan.coaching(kind);
    const el = h("div", { class: "lesson-step", tabindex: "-1" },
      h("p", { class: "lesson-kicker" }, "How this works"),
      h("div", { class: "card lesson-card" },
        h("div", { class: "lesson-coach-emoji", "aria-hidden": "true" }, coaching.emoji),
        h("h2", { class: "lesson-coach-title" }, coaching.title),
        speakableText(app, coaching.body, { tag: "p", cls: "lesson-coach-body" }),
        coaching.points.length ? h("ul", { class: "lesson-coach-points" },
          coaching.points.map((p) => h("li", null, speakableText(app, p)))) : null));
    return { el };
  }

  /** The instruction of an exercise, with the 💡 Hint button when there are word cards to show. */
  function ask(text, hints) {
    return h("div", { class: "lesson-ask" },
      h("h2", null, text),
      hints.length ? h("button", { type: "button", class: "chip lesson-hint", onclick: () => showHint(hints), "aria-haspopup": "dialog" },
        h("span", { "aria-hidden": "true" }, "💡"), "Hint") : null);
  }

  function showHint(cards) {
    openDialog((close) => h("div", { class: "dialog-body lesson-hint-sheet" },
      h("h2", null, "💡 Hint"),
      cards.map((card, i) => [i > 0 ? h("hr", { class: "lesson-hint-divider" }) : null,
        h("div", { class: "lesson-hint-card" }, wordCard(card, { imageSize: 72, big: false }))]),
      h("div", { class: "dialog-actions" }, button("Close", () => close(), { kind: "text" }))),
    { sheet: true, label: "Hint" });
  }

  /** The Check button; enabled once there is something to check. */
  function checkButton(onCheck) {
    return button("Check", onCheck, { cls: "btn-block btn-lg lesson-check", disabled: true });
  }

  /**
   * Answer options (choice, listen, tone). `labels`: what is shown; `given`: the text each option
   * would be as an answer (to find the learner's pick when looking back). Returns the list element
   * and its controls.
   */
  function optionList(count, { answer, ctx, givenOf, renderOption, onChange }) {
    let selected = null;
    const options = Array.from({ length: count }, (_, i) => givenOf(i));
    const buttons = options.map((_, i) => h("button", {
      type: "button", class: "lesson-option", dataset: { option: String(i) }, "aria-pressed": "false",
      onclick: () => select(i),
    }, h("span", { class: "lesson-option-key", "aria-hidden": "true" }, String(i + 1)), renderOption(i)));
    const el = h("div", { class: "lesson-options", role: "group" }, buttons);
    const paint = (locked, feedback) => {
      buttons.forEach((b, i) => {
        const status = optionStatus(i, { selected, answer, locked, given: feedback?.given ?? null, options });
        b.className = "lesson-option" + (status ? " " + status : "") + (locked && !status ? " dim" : "");
        b.setAttribute("aria-pressed", String(i === selected));
        b.disabled = locked;
        if (status === "correct" && locked) b.setAttribute("aria-label", b.textContent.slice(1) + " (correct answer)");
      });
    };
    function select(i) {
      if (ctx.locked || i < 0 || i >= count) return;
      selected = i;
      paint(false);
      onChange?.(i);
    }
    paint(ctx.locked, ctx.feedback);
    if (ctx.locked) el.classList.add("locked");
    return {
      el,
      select,
      get selected() { return selected; },
      lock(feedback) {
        ctx.locked = true;
        el.classList.add("locked");
        paint(true, feedback);
        if (!reducedMotion()) {
          const b = buttons[feedback.outcome === Outcome.Correct ? answer : selected];
          b?.classList.add(feedback.outcome === Outcome.Correct ? "lesson-pop" : "lesson-shake");
        }
      },
    };
  }

  /** The shared part of the option exercises: options + Check, keys and locking. */
  function optionExercise(el, ctx, { count, answer, givenOf, renderOption, replay = null, dispose = null }) {
    const check = checkButton(() => doCheck());
    const list = optionList(count, { answer, ctx, givenOf, renderOption, onChange: () => { check.disabled = false; } });
    el.append(list.el);
    const doCheck = () => {
      if (ctx.locked || list.selected == null) return;
      controller.submit(list.selected === answer ? Outcome.Correct : Outcome.Wrong, givenOf(list.selected));
    };
    return {
      el, footer: check, replay, dispose,
      lock: (fb) => list.lock(fb),
      pick: (i) => list.select(i),
      check: doCheck,
      canCheck: () => !ctx.locked && list.selected != null,
    };
  }

  const optionText = (text) => hasHan(text)
    ? h("span", { class: "lesson-option-text zh", lang: "zh-CN" }, text)
    : h("span", { class: "lesson-option-text" }, text);

  function choiceView(ex, ctx) {
    const play = ex.speak ? () => audio.play(ex.speak, ex.audio) : null;
    const el = h("div", { class: "lesson-step", tabindex: "-1" },
      ask(ex.instruction, ctx.hints),
      ex.image ? h("div", { class: "lesson-center" }, picture(ex.image, 96, "lesson-picture")) : null,
      h("div", { class: "lesson-prompt" },
        play ? speakerButton(play, { size: 72, label: "Play " + ex.speak }) : null,
        h("div", { class: "lesson-prompt-text" },
          hasHan(ex.prompt) ? zh(ex.prompt, "lesson-prompt-zh") : h("p", { class: "lesson-prompt-en" }, ex.prompt),
          ex.pinyin ? tonedPy(ex.pinyin, "pinyin lesson-prompt-py") : null)));
    return optionExercise(el, ctx, {
      count: ex.options.length, answer: ex.answer, givenOf: (i) => ex.options[i],
      renderOption: (i) => optionText(ex.options[i]), replay: play, dispose: play ? autoPlay(play) : null,
    });
  }

  function listenView(ex, ctx) {
    const play = () => audio.play(ex.speak, ex.audio);
    const el = h("div", { class: "lesson-step", tabindex: "-1" },
      ask(ex.instruction, ctx.hints),
      h("div", { class: "lesson-center lesson-big-play" },
        speakerButton(play, { size: 112, label: "Play the word again", cls: "lesson-speaker-xl" }),
        h("p", { class: "muted small" }, "Tap to listen again")));
    return optionExercise(el, ctx, {
      count: ex.options.length, answer: ex.answer, givenOf: (i) => ex.options[i],
      renderOption: (i) => optionText(ex.options[i]), replay: play, dispose: autoPlay(play),
    });
  }

  function toneView(ex, ctx) {
    const base = Pinyin.stripTones(ex.pinyin);
    const correct = Pinyin.toneOf(ex.pinyin);
    const play = () => audio.play(ex.hanzi ?? Pinyin.toMarked(ex.pinyin), ex.audio, ex.pinyin);
    const el = h("div", { class: "lesson-step", tabindex: "-1" },
      ask("Which tone do you hear?", ctx.hints),
      h("div", { class: "lesson-center lesson-big-play" },
        speakerButton(play, { size: 112, label: "Play the syllable again", cls: "lesson-speaker-xl" }),
        py(base, "lesson-tone-base")));
    return optionExercise(el, ctx, {
      count: 4, answer: correct - 1, givenOf: (i) => Pinyin.syllableToMarked(`${base}${i + 1}`),
      renderOption: (i) => {
        const tone = PinyinGuide.TONES[i];
        return h("span", { class: `lesson-tone-option tone-${i + 1}` },
          h("svg", { class: "lesson-contour", viewBox: "0 0 40 24", width: "40", height: "24", "aria-hidden": "true" },
            h("polyline", { points: contourPoints(tone.contour), fill: "none", stroke: "currentColor", "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round" })),
          py(Pinyin.syllableToMarked(`${base}${i + 1}`), "lesson-tone-mark"),
          h("span", { class: "lesson-tone-desc" }, PinyinChart.TONE_DESCRIPTIONS[i]));
      },
      replay: play, dispose: autoPlay(play),
    });
  }

  function arrangeView(ex, ctx) {
    const bank = shuffled([...ex.answer, ...(ex.distractors ?? [])]);
    const chosen = []; // indexes into bank, in answer order
    const answerRow = h("div", { class: "lesson-answer-row", "aria-label": "Your sentence", role: "group" });
    const bankRow = h("div", { class: "lesson-bank", "aria-label": "Words", role: "group" });
    const check = checkButton(() => doCheck());
    const el = h("div", { class: "lesson-step", tabindex: "-1" },
      ask("Translate this sentence", ctx.hints),
      h("p", { class: "lesson-arrange-english" }, ex.english),
      answerRow, bankRow);

    const tile = (word, props) => h("button", { type: "button", class: "lesson-tile", lang: "zh-CN", ...props }, word);
    const paint = (fresh = -1) => {
      const locked = ctx.locked;
      if (locked && chosen.length === 0) {
        // Looking back or browsing: show the right sentence.
        replace(answerRow, ex.answer.map((w) => tile(w, { disabled: true })));
      } else {
        replace(answerRow, chosen.map((i) => tile(bank[i], {
          class: ["lesson-tile", i === fresh && !reducedMotion() && "lesson-pop"],
          disabled: locked, "aria-label": `Remove ${bank[i]}`, onclick: () => remove(i),
        })));
      }
      if (!answerRow.children.length) answerRow.append(h("span", { class: "lesson-answer-hint muted" }, "Tap the words below"));
      replace(bankRow, bank.map((w, i) => {
        const used = chosen.includes(i);
        return tile(w, {
          class: ["lesson-tile", used && "used"], disabled: locked || used, "aria-hidden": used ? "true" : null,
          onclick: () => add(i),
        });
      }));
      check.disabled = locked || chosen.length === 0;
    };
    const add = (i) => {
      if (ctx.locked || i < 0 || i >= bank.length || chosen.includes(i)) return;
      chosen.push(i);
      paint(i);
    };
    const remove = (i) => {
      if (ctx.locked) return;
      const at = chosen.indexOf(i);
      if (at >= 0) chosen.splice(at, 1);
      paint();
    };
    const doCheck = () => {
      if (ctx.locked || chosen.length === 0) return;
      const words = chosen.map((i) => bank[i]);
      const ok = words.length === ex.answer.length && words.every((w, i) => w === ex.answer[i]);
      controller.submit(ok ? Outcome.Correct : Outcome.Wrong, words.join(""));
    };
    paint();
    const replay = () => audio.play(ex.answer.join(""));
    return {
      el, footer: check,
      replay: () => { if (ctx.locked) replay(); },
      lock(fb) {
        ctx.locked = true;
        paint();
        answerRow.classList.add(fb.outcome === Outcome.Correct ? "is-correct" : "is-wrong");
      },
      pick: add,
      undo: () => { if (chosen.length) remove(chosen[chosen.length - 1]); },
      check: doCheck,
      canCheck: () => !ctx.locked && chosen.length > 0,
    };
  }

  function writeView(ex, ctx) {
    const label = [ex.pinyin, ex.english].filter(Boolean).join(" · ");
    const pad = h("div", { class: "lesson-write-pad", "data-no-swipe": "" }, spinner());
    const actions = h("div", { class: "lesson-write-actions" });
    const el = h("div", { class: "lesson-step", tabindex: "-1" },
      ask("Write the character", ctx.hints),
      h("p", { class: "lesson-write-label" }, zh(ex.character, "lesson-write-char"), label ? h("span", null, label) : null),
      pad);
    let practice = null;
    let disposed = false;
    const play = () => audio.play(ex.character);
    const submitOk = () => { if (!ctx.locked && ctx.live) controller.submit(Outcome.Correct, null); };
    const skip = button("Can't write now — skip", () => { if (!ctx.locked) controller.submit(Outcome.Skipped, null); }, { kind: "text", cls: "btn-block lesson-skip", disabled: ctx.locked });
    Promise.all([
      app.content.strokes().catch(() => ({})),
      import("./writing.js").catch((e) => { console.warn("Writing practice not available", e); return null; }),
    ]).then(([strokes, mod]) => {
      if (disposed) return;
      const data = strokes?.[ex.character];
      if (!data || !mod?.characterPractice) {
        replace(pad, h("p", { class: "lesson-write-missing muted" },
          !data ? `Stroke data for ${ex.character} isn't available here, so this one needs no writing.` : "Writing practice isn't available right now."));
        replace(actions, button("Continue", submitOk, { cls: "btn-block btn-lg lesson-check", disabled: ctx.locked }));
        return;
      }
      practice = mod.characterPractice(app, ex.character, data, {
        onComplete: () => { if (!ctx.locked) later(submitOk, 350); },
      });
      replace(pad, practice.el);
      replace(actions, skip);
    }).catch((e) => {
      console.warn(e);
      if (!disposed) replace(actions, button("Continue", submitOk, { cls: "btn-block btn-lg lesson-check" }));
    });
    return {
      el, footer: actions, replay: play,
      lock() {
        ctx.locked = true;
        skip.disabled = true;
        actions.querySelectorAll("button").forEach((b) => { b.disabled = true; });
      },
      check: () => { const b = actions.querySelector(".lesson-check"); if (b && !b.disabled) b.click(); },
      canCheck: () => !ctx.locked && !!actions.querySelector(".lesson-check:not(:disabled)"),
      dispose() {
        disposed = true;
        try { practice?.dispose?.(); } catch (e) { console.warn(e); }
      },
    };
  }

  // -- Other phases --

  function showFailed() {
    footer.className = "lesson-footer";
    footer.replaceChildren();
    replace(body, emptyState("😕", "This lesson couldn't be opened.", "It may not be part of this version of the course.",
      button("Back", () => app.back(), { kind: "tonal" })));
  }

  function showFinished(phase) {
    footer.className = "lesson-footer";
    const c = controller;
    if (isEmptyReview()) {
      const saved = id === SAVED_LESSON_ID;
      replace(body, emptyState(saved ? "🔖" : "🌱",
        saved ? "No saved words to practise" : "Nothing to review yet",
        saved ? "Save words with the bookmark in the dictionary or in lessons, then practise them here."
          : "Finish a lesson first: its words come back here for review when they are due."));
      replace(footer, h("div", { class: "lesson-actions" }, button("Back", () => app.back(), { cls: "btn-block btn-lg" })));
      return;
    }
    const s = c.session;
    const done = h("div", { class: "lesson-done", tabindex: "-1" },
      h("div", { class: "lesson-done-emoji", "aria-hidden": "true" }, "🎉"),
      h("h1", null, c.isReview ? "Review complete!" : "Lesson complete!"),
      c.lesson?.title && !c.isReview ? h("p", { class: "muted" }, c.lesson.title) : null,
      h("div", { class: "lesson-stats" },
        h("div", { class: "lesson-stat xp" }, h("span", { class: "lesson-stat-value" }, `+${phase.xp}`), h("span", { class: "lesson-stat-label" }, "XP")),
        h("div", { class: "lesson-stat" }, h("span", { class: "lesson-stat-value" }, `${phase.accuracy}%`), h("span", { class: "lesson-stat-label" }, "Accuracy"))),
      s ? h("p", { class: "muted small" }, [
        `${s.correct} right`,
        s.mistakes ? ` · ${s.mistakes} to practise again` : "",
        s.skipped ? ` · ${s.skipped} skipped` : "",
      ].join("")) : null);
    replace(body, done);
    replace(footer, h("div", { class: "lesson-actions stack-actions" },
      button("Continue", () => app.back(), { cls: "btn-block btn-lg lesson-continue" }),
      !c.isReview ? button("Look through this lesson", () => app.navigate(`lesson/${encodeURIComponent(id)}?mode=browse`, { replace: true }), { kind: "text", cls: "btn-block" }) : null));
    done.focus({ preventScroll: true });
    footer.querySelector(".lesson-continue")?.focus({ preventScroll: true });
  }

  async function askRestart() {
    const ok = await confirmDialog({
      title: "Start over?",
      text: "Your answers in this lesson so far will be cleared and the lesson starts from the beginning.",
      ok: "Start over", danger: true,
    });
    if (ok) controller.restart();
  }

  // -- Gestures and keys --

  function goForward() {
    switch (controller.forwardAction) {
      case "next": controller.next(); break;
      case "continue": controller.continueAfterFeedback(); break;
      case "forward": controller.forward(); break;
      default: break;
    }
  }

  const dialogOpen = () => !!document.querySelector("dialog[open]");
  const unswipe = onSwipe(root, {
    onLeft: () => { if (!dialogOpen()) goForward(); },
    onRight: () => { if (!dialogOpen()) controller.back(); },
    threshold: 72,
  });

  function onKey(e) {
    if (!root.isConnected || e.defaultPrevented || dialogOpen()) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    const action = lessonKey(e);
    if (!action || controller.phase !== LessonPhase.Active) {
      // Enter on the finished screen continues.
      if (action?.type === "enter" && controller.phase.type === "Finished" && !target?.closest("button")) { e.preventDefault(); app.back(); }
      return;
    }
    const answering = controller.isLive && controller.viewed?.step.type === LessonStep.PRACTICE && !controller.viewed.feedback;
    switch (action.type) {
      case "pick":
        if (answering && view?.pick) { e.preventDefault(); view.pick(action.index); }
        break;
      case "enter": {
        const option = target?.closest("[data-option]");
        if (target?.closest("button") && !option) return; // the focused button handles Enter itself
        e.preventDefault();
        if (answering) {
          if (option) view?.pick?.(Number(option.dataset.option));
          if (view?.canCheck?.()) view.check();
        } else if (controller.forwardAction) goForward();
        else if (!controller.isLive && !controller.canGoForward) app.back();
        break;
      }
      case "replay":
        // A focused button (an option, a word tile, Check…) handles Space itself: it presses it.
        if (target?.closest("button")) return;
        if (view?.replay) { e.preventDefault(); view.replay(); }
        break;
      case "back": e.preventDefault(); controller.back(); break;
      case "forward": e.preventDefault(); goForward(); break;
      case "undo":
        if (answering && view?.undo) { e.preventDefault(); view.undo(); }
        break;
    }
  }
  document.addEventListener("keydown", onKey);

  // -- Start --

  /** After a fresh start the run is saved: make the address resume it, so a reload continues it. */
  const routePrefix = "#/lesson/" + encodeURIComponent(id);
  function fixUrl() {
    if (mode !== LessonMode.Fresh || !root.isConnected) return;
    const hash = location.hash;
    if (!hash.startsWith(routePrefix + "?") || !/[?&]mode=fresh\b/.test(hash)) return;
    const next = resumeHash(hash);
    history.replaceState(history.state, "", next);
    app.route = next.replace(/^#\/?/, "");
  }

  let disposed = false;
  controller.start().then(() => {
    if (disposed) return;
    fixUrl();
    render();
  }, (e) => {
    console.error(e);
    if (!disposed) showFailed();
  });

  // The router may ask twice for one back (popstate and hashchange): both get the same answer.
  let leaving = null;
  async function askLeave() {
    const ok = await confirmDialog({
      title: controller.isReview ? "Leave this review?" : "Leave this lesson?",
      text: controller.isSaved
        ? "Your progress is saved: you can continue where you left off."
        : "Answers so far still count for your review schedule.",
      ok: "Leave", cancel: "Stay",
    });
    // The router puts the lesson's address back when staying; keep it a "resume" one.
    if (!ok) setTimeout(fixUrl, 0);
    return ok;
  }

  return {
    beforeLeave() {
      if (!needsLeaveConfirm(controller)) return true;
      leaving ??= askLeave().finally(() => { leaving = null; });
      return leaving;
    },
    dispose() {
      disposed = true;
      unsubscribe();
      document.removeEventListener("keydown", onKey);
      unswipe();
      for (const t of timers) clearTimeout(t);
      timers.clear();
      clearView();
      controller.dispose();
      audio.stop?.();
    },
  };
}
