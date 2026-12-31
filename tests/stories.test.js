import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isHan, seededRandom } from "../web/js/util.js";
import {
  PictureQuiz, PictureRoundKind, PictureWord, PictureWords, Stories, StoriesTexts, Story, parsePictures, parseStories,
} from "../web/js/stories.js";

const web = new URL("../web/", import.meta.url);
const read = (path) => readFileSync(new URL(path, web), "utf8");
const hasHan = (text) => Array.from(text ?? "").some(isHan);

const stories = () => parseStories(read(Stories.ASSET));
const levelIds = () => new Set(JSON.parse(read("content/course/course.json")).levels.map((l) => l.id));
const pictures = () => parsePictures(read(PictureWords.ASSET));

test("stories parse with unique ids", () => {
  const all = stories();
  assert.ok(all.length > 0, "no stories");
  const ids = all.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate story ids: ${ids}`);
  for (const s of all) assert.ok(s.title.trim() !== "", `story ${s.id} has a blank title`);
});

test("levels are course levels", () => {
  const levels = levelIds();
  for (const s of stories()) assert.ok(levels.has(s.level), `story ${s.id}: unknown level '${s.level}'`);
});

test("lines are complete", () => {
  for (const story of stories()) {
    assert.ok(story.lines.length >= 6, `story ${story.id} has only ${story.lines.length} lines`);
    const speakers = new Set(story.speakers.map((s) => s.name));
    story.lines.forEach((line, i) => {
      const where = `story ${story.id} line ${i + 1}`;
      assert.ok(hasHan(line.hanzi), `${where}: no Chinese`);
      assert.ok(line.pinyin.trim() !== "", `${where}: no pinyin`);
      assert.ok(line.english.trim() !== "", `${where}: no English`);
      if (story.isDialogue) assert.ok(speakers.has(line.speaker), `${where}: unknown speaker '${line.speaker}'`);
    });
  }
});

test("questions have valid answers", () => {
  for (const story of stories()) {
    assert.equal(story.questions.length, 3, `story ${story.id} should have 3 questions`);
    story.questions.forEach((q, i) => {
      const where = `story ${story.id} question ${i + 1}`;
      assert.ok(q.question.trim() !== "", `${where}: blank question`);
      assert.ok(q.options.length >= 2, `${where}: needs at least 2 options`);
      assert.equal(new Set(q.options).size, q.options.length, `${where}: duplicate options`);
      assert.ok(q.answer >= 0 && q.answer < q.options.length, `${where}: answer ${q.answer} out of range`);
    });
  }
});

test("groups follow course levels", () => {
  const levels = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
  const list = [
    Story({ id: "1", title: "One", level: "b", lines: [] }),
    Story({ id: "2", title: "Two", level: "a", lines: [] }),
    Story({ id: "3", title: "Three", level: "zzz", lines: [] }),
  ];
  const groups = Stories.groups(list, levels);
  assert.deepEqual(groups.map(([level]) => level.id), ["a", "b", ""]);
  assert.equal(groups.at(-1)[0].title, "More");
  assert.deepEqual(groups.at(-1)[1].map((s) => s.id), ["3"]);
});

test("selected group: picked, else first unread, else first", () => {
  const levels = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
  const groups = Stories.groups([
    Story({ id: "1", title: "One", level: "a", lines: [] }),
    Story({ id: "2", title: "Two", level: "b", lines: [] }),
  ], levels);
  assert.equal(Stories.selectedGroup(groups, "b", new Set()), 1);
  assert.equal(Stories.selectedGroup(groups, null, new Set(["1"])), 1);
  assert.equal(Stories.selectedGroup(groups, "zzz", new Set(["1", "2"])), 0);
});

test("parsing applies the Kotlin defaults and ignores unknown keys", () => {
  const [s] = parseStories('{"stories":[{"id":"x","title":"X","extra":1,"lines":[{"hanzi":"你好"}]}]}');
  assert.deepEqual(s, {
    id: "x", title: "X", titleHanzi: "", level: "", emoji: "", description: "", speakers: [],
    lines: [{ speaker: null, hanzi: "你好", pinyin: "", english: "" }], questions: [], isDialogue: false,
  });
  const [d] = parseStories({ stories: [{ id: "d", title: "D", speakers: [{ name: "A" }], lines: [],
    questions: [{ question: "?", options: ["a", "b"], answer: 1 }] }] });
  assert.equal(d.isDialogue, true);
  assert.deepEqual(d.speakers, [{ name: "A", emoji: "" }]);
  assert.equal(d.questions[0].explain, null);
});

test("parsing refuses missing required fields and wrong types", () => {
  assert.throws(() => parseStories("{}"));
  assert.throws(() => parseStories('{"stories":[{"id":"x","title":"X"}]}'), /lines/);
  assert.throws(() => parseStories('{"stories":[{"id":"x","lines":[]}]}'), /title/);
  assert.throws(() => parseStories('{"stories":[{"id":"x","title":"X","lines":[{"hanzi":5}]}]}'));
  assert.throws(() => parseStories('{"stories":[{"id":"x","title":"X","lines":[],"questions":[{"question":"?","options":[],"answer":"1"}]}]}'));
  assert.throws(() => parsePictures('{"categories":[{"id":"c","title":"C","items":[{"hanzi":"马"}]}]}'), /emoji/);
  assert.throws(() => parseStories("not json"));
});

// ---- Picture words ----

test("picture categories parse with unique ids", () => {
  const categories = pictures();
  assert.ok(categories.length >= 10, `only ${categories.length} picture categories`);
  const ids = categories.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate category ids: ${ids}`);
  for (const c of categories) {
    assert.ok(c.title.trim() !== "", `category ${c.id} has a blank title`);
    assert.ok(hasHan(c.titleHanzi), `category ${c.id} has no Chinese title`);
    assert.ok(c.emoji.trim() !== "", `category ${c.id} has no picture`);
  }
});

test("picture items are complete", () => {
  for (const c of pictures()) {
    assert.ok(c.items.length >= 8, `category ${c.id} has only ${c.items.length} pictures`);
    c.items.forEach((item, i) => {
      const where = `category ${c.id} item ${i + 1}`;
      assert.ok(item.emoji.trim() !== "" && !item.emoji.includes("/"), `${where}: no picture`);
      assert.ok(hasHan(item.hanzi), `${where}: no Chinese`);
      assert.ok(item.pinyin.trim() !== "", `${where}: no pinyin`);
      assert.ok(item.english.trim() !== "", `${where}: no English`);
    });
    const hanzi = c.items.map((it) => it.hanzi);
    assert.equal(new Set(hanzi).size, hanzi.length, `category ${c.id}: duplicate words ${hanzi}`);
    const emoji = c.items.map((it) => it.emoji);
    assert.equal(new Set(emoji).size, emoji.length, `category ${c.id}: duplicate pictures ${emoji}`);
  }
});

test("picture quiz rounds have four distinct options with the answer", () => {
  for (const c of pictures()) {
    for (let seed = 0; seed < 20; seed++) {
      const rounds = PictureQuiz.rounds(c.items, seededRandom(seed));
      assert.equal(rounds.length, PictureQuiz.ROUNDS, `category ${c.id}`);
      rounds.forEach((round, i) => {
        const where = `category ${c.id} seed ${seed} round ${i + 1}`;
        assert.equal(round.options.length, PictureQuiz.OPTIONS, `${where}: options`);
        assert.equal(new Set(round.options.map((o) => o.hanzi)).size, PictureQuiz.OPTIONS, `${where}: duplicate words`);
        assert.equal(new Set(round.options.map((o) => o.emoji)).size, PictureQuiz.OPTIONS, `${where}: duplicate pictures`);
        assert.ok(round.answerIndex >= 0 && round.answerIndex < round.options.length, `${where}: answer missing`);
        if (i > 0) assert.notEqual(round.answer, rounds[i - 1].answer, `${where}: same word twice in a row`);
      });
      assert.ok(rounds.some((r) => r.kind === PictureRoundKind.PickPicture));
      assert.ok(rounds.some((r) => r.kind === PictureRoundKind.PickWord));
    }
  }
});

const words = (n) => Array.from({ length: n }, (_, i) => PictureWord({ emoji: `e${i + 1}`, hanzi: `字${i + 1}`, pinyin: "zì", english: `word ${i + 1}` }));

test("picture quiz asks every word before repeating", () => {
  for (let seed = 0; seed < 20; seed++) {
    const answers = PictureQuiz.rounds(words(8), seededRandom(seed)).map((r) => r.answer.hanzi);
    assert.equal(new Set(answers.slice(0, 8)).size, 8);
  }
});

test("picture quiz never repeats a word across the reshuffle", () => {
  for (let seed = 0; seed < 200; seed++) {
    const rounds = PictureQuiz.rounds(words(4), seededRandom(seed), 12);
    for (let i = 1; i < rounds.length; i++) assert.notEqual(rounds[i].answer, rounds[i - 1].answer);
    assert.deepEqual(rounds.map((r) => r.kind).slice(0, 2), [PictureRoundKind.PickPicture, PictureRoundKind.PickWord]);
  }
});

test("picture quiz is repeatable from its seed", () => {
  const a = PictureQuiz.rounds(words(9), seededRandom(42)).map((r) => r.options.map((o) => o.hanzi).join());
  const b = PictureQuiz.rounds(words(9), seededRandom(42)).map((r) => r.options.map((o) => o.hanzi).join());
  assert.deepEqual(a, b);
});

test("picture quiz needs four items", () => {
  assert.deepEqual(PictureQuiz.rounds(words(3), seededRandom(1)), []);
  assert.deepEqual(PictureQuiz.rounds(words(8), seededRandom(1), 0), []);
});

test("picture word as a word to save", () => {
  assert.deepEqual(PictureWords.toWord(PictureWord({ emoji: "🐴", hanzi: "马", pinyin: "mǎ", english: "horse" })),
    { hanzi: "马", pinyin: "mǎ", english: "horse", image: "🐴" });
  assert.deepEqual(PictureWords.toWord(PictureWord({ emoji: "🐴", hanzi: "马", pinyin: " " })),
    { hanzi: "马", pinyin: null, english: null, image: "🐴" });
});

test("screen texts", () => {
  const story = Story({ id: "s", title: "S", speakers: [{ name: "A", emoji: "" }], lines: [{}, {}] });
  assert.equal(StoriesTexts.list.cardInfo(story), "Dialogue · 2 lines");
  assert.equal(StoriesTexts.reader.done(story), "Finish");
  assert.equal(StoriesTexts.questions.wrong({ options: ["a", "b"], answer: 1 }), "Correct answer: b");
  assert.equal(StoriesTexts.pictureQuiz.finishedEmoji(10, 10), "🏆");
  assert.equal(StoriesTexts.pictureQuiz.finishedEmoji(5, 10), "🎉");
  assert.equal(StoriesTexts.pictureQuiz.finishedEmoji(4, 10), "💪");
  assert.equal(StoriesTexts.pictureQuiz.continue(9, 10), "See my score");
});
