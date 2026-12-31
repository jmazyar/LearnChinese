#!/usr/bin/env python3
"""Validate the course and build the generated files of the web app (PWA).

Runs in GitHub Actions before the site is published. The course and the stories are read from
web/content/; everything this script writes goes to web/generated/ (git-ignored):

  cedict.tsv                       CC-CEDICT, `traditional<TAB>simplified<TAB>pinyin<TAB>definitions`
  strokes.json                     Make Me a Hanzi stroke outlines and medians per character
  audio/syllables/<pinyin>.mp3     audio-cmn syllable recordings (`ma3`, `lv4`, neutral tone 5)
  audio/words/<chinese>.mp3        audio-cmn HSK recordings (24 kbps), or Piper TTS with --tts, for the
                                   course texts, story lines, picture words and the new HSK 1-5 words (--word-levels,
                                   --human-levels)
  audio/words.tsv                  `text<TAB>human|tts`: where each word recording came from
  images/<codepoints>.webp         Noto Emoji pictures for the lesson, story and picture-word emoji (`1f434.webp`),
                                   256 px, lossless WebP
  fonts/NotoSansSC-Regular.woff2   fallback Chinese font for devices without one: Noto Sans SC cut down to
                                   GB2312 levels 1+2, the characters of the course and the app, pinyin and Latin
  ocr/det.onnx, rec.onnx, dict.txt PaddleOCR PP-OCRv6 tiny text detection and recognition (camera tab)
  ort/                             onnxruntime-web (WebAssembly build) that runs the OCR models
  translate/                       Firefox Translations (Bergamot): the translator and its zh->en model
  licenses.txt                     every third-party source and its licence (linked from the About page)

When the site is assembled, tools/web_manifest.py adds the offline manifests (and packs) to the copy in dist/.

Sources and licences (also written to licenses.txt, see LICENSES below):
  CC-CEDICT        https://www.mdbg.net/chinese/dictionary?page=cedict    CC BY-SA 4.0
  Make Me a Hanzi  https://github.com/skishore/makemeahanzi               LGPL / Arphic Public License
  audio-cmn        https://github.com/hugolpz/audio-cmn                   CC BY-SA 4.0
  Noto Emoji       https://github.com/googlefonts/noto-emoji              Apache-2.0 (flags: public domain)
  Noto Sans SC     https://github.com/google/fonts                        SIL Open Font License 1.1
  Piper voice      zh_CN-chaowen-medium (rhasspy/piper-voices)
  HSK word lists   https://github.com/drkameleon/complete-hsk-vocabulary  MIT (only picks the words)
  PaddleOCR        PP-OCRv6 tiny models (RapidOCR ONNX export)            Apache-2.0
  onnxruntime-web  https://github.com/microsoft/onnxruntime               MIT
  Bergamot         Firefox Translations engine and zh-en model            MPL-2.0

The course, the stories (content/stories/stories.json) and the picture words (content/stories/pictures.json)
are validated first; problems are printed as `::error::` lines and the script exits 1.
Downloads are cached in --cache-dir so CI can restore them between runs; CC-CEDICT is downloaded
again when the cached copy is older than --dictionary-max-age days. The OCR, onnxruntime and translation
files are pinned: each download is checked against its size and SHA-256, and a mismatch fails the build.
Outputs that did not change are left untouched, so running the script twice does no work the second time.
Cache files that no build uses any more (old pins, earlier cache layouts) are deleted at the start.

Standard library only, plus the packages in tools/requirements.txt:
  Pillow           downscales and compresses the pictures (otherwise the 512 px originals are copied as PNG)
  fonttools+brotli subsets the fallback Chinese font and writes it as WOFF2
  zstandard        decompresses the translator's WebAssembly (not needed on Python 3.14+: compression.zstd)
  imageio-ffmpeg   an ffmpeg binary for --tts when ffmpeg is not on the PATH
  piper-tts        installed by the script itself the first time --tts has something to synthesize

Examples:
  python3 tools/build_content.py --validate-only      check the course JSON only
  python3 tools/build_content.py --skip-audio         everything but the recordings
  python3 tools/build_content.py --only-pinned        just the OCR and translation files (Translate tab)
  python3 tools/build_content.py --tts                everything, with generated speech (as CI does)
"""

from __future__ import annotations

import argparse
import contextlib
import filecmp
import gzip
import hashlib
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"  # the published site; file paths in the course JSON are relative to it
CONTENT = WEB / "content"

CEDICT_URL = "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz"
HANZI_URL = "https://raw.githubusercontent.com/skishore/makemeahanzi/master/graphics.txt"
AUDIO_CMN_GIT = "https://github.com/hugolpz/audio-cmn"
AUDIO_CMN_SYLLABLES = "24k-abr/syllabs"
# `cmn-<word>.mp3`, 24 kbps like the syllables: less than half the size of the 64k files, plenty for speech.
AUDIO_CMN_WORDS = "24k-abr/hsk"
# New HSK (3.0) word lists, used only to choose which dictionary words get a recording.
HSK_LIST_URL = "https://raw.githubusercontent.com/drkameleon/complete-hsk-vocabulary/main/wordlists/exclusive/new/{}.json"
HSK_MAX_LEVEL = 7  # 7 holds levels 7-9
WORD_LEVELS = 5  # HSK words that get a recording or generated speech
HUMAN_LEVELS = 3  # HSK words that get a recording when audio-cmn has one
NOTO_URL = "https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/png/512/emoji_u{}.png"
NOTO_FLAG_URL = "https://raw.githubusercontent.com/googlefonts/noto-emoji/main/third_party/region-flags/png/{}.png"
PIPER_VOICE = "zh_CN-chaowen-medium"
PIPER_VOICE_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/chaowen/medium/" + PIPER_VOICE
PIPER_PACKAGE = "piper-tts[zh]>=1.9,<2"

USER_AGENT = "content-builder/1.0 (+https://github.com)"
TIMEOUT = 60
RETRIES = 3
WORKERS = 8  # parallel downloads
IMAGE_SIZE = 256
# Scaled pictures are cached too; the version in the folder name invalidates them when IMAGE_SIZE or the
# compression changes (prune_cache() deletes the folders of other versions).
NOTO_SCALED = f"noto-{IMAGE_SIZE}-webp1"
# A picture is reduced to a 256-colour palette (about half the size as lossless WebP) when that changes no
# colour channel by more than this RMS; pictures with smooth gradients would band, so they keep every colour.
IMAGE_PALETTE_MAX_RMS = 3.0
TTS_BITRATE = "32k"
DICTIONARY_MAX_AGE_DAYS = 30

EXERCISE_TYPES = {"choice", "listen", "tone", "arrange", "write"}
TONE_RE = re.compile(r"^[a-zv]+[1-4]$")
PINYIN_VOWELS = set("aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ")
CEDICT_RE = re.compile(r"^(\S+) (\S+) \[([^\]]*)\] /(.*)/\s*$")


# ---------------------------------------------------------------- reporting

class BuildError(Exception):
    """A fatal problem; the message is printed as a GitHub error annotation."""


warnings: list[str] = []


def warn(message: str) -> None:
    warnings.append(message)
    print(f"::warning::{message}", flush=True)


def info(message: str) -> None:
    print(message, flush=True)


@contextlib.contextmanager
def step(title: str):
    """Prints [title] as a collapsible log group (GitHub Actions) and how long the step took."""
    started = time.monotonic()
    print(f"::group::{title}", flush=True)
    try:
        yield
    finally:
        print("::endgroup::", flush=True)
        info(f"{title}: {time.monotonic() - started:.1f} s")


def human_size(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return str(n)


def tree_size(path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file()) if path.exists() else 0


# ---------------------------------------------------------------- characters

def is_cjk(ch: str) -> bool:
    cp = ord(ch)
    return (
        0x4E00 <= cp <= 0x9FFF  # CJK Unified Ideographs
        or 0x3400 <= cp <= 0x4DBF  # Extension A
        or 0x20000 <= cp <= 0x323AF  # Extensions B-H
        or 0xF900 <= cp <= 0xFAFF  # Compatibility Ideographs
    )


def cjk_chars(text: str) -> list[str]:
    return [ch for ch in text if is_cjk(ch)]


SENTENCE_ENDS = "？！。"


def han_pieces(text: str) -> list[str]:
    """The tappable Chinese pieces of an explanation text, as the app (web/js) splits them.

    A piece is a run of characters; a full-width comma between two characters joins them into one
    sentence, and ？！。 end a piece (and belong to it). Anything else (…, 、, spaces, Latin text)
    separates pieces: `太 + adjective + 了: 太贵了！` -> 太, 了, 太贵了！; `快…了` -> 快, 了.
    """
    pieces = []
    i, n = 0, len(text)
    while i < n:
        if not is_cjk(text[i]):
            i += 1
            continue
        j = i + 1
        while j < n:
            c = text[j]
            if is_cjk(c) or (c == "，" and j + 1 < n and is_cjk(text[j + 1])):
                j += 1
            elif c in SENTENCE_ENDS:
                while j < n and text[j] in SENTENCE_ENDS:
                    j += 1
                break
            else:
                break
        pieces.append(text[i:j])
        i = j
    return pieces


def emoji_codepoints(emoji: str) -> list[int]:
    """Codepoints of an emoji without variation selector 16, as emojiFileName() in web/js/util.js."""
    return [ord(ch) for ch in emoji if ord(ch) != 0xFE0F]


def emoji_file_name(emoji: str) -> str:
    """`🐴` -> `1f434`, `🇨🇳` -> `1f1e8-1f1f3`; must match emojiFileName() in web/js/util.js."""
    return "-".join(f"{cp:x}" for cp in emoji_codepoints(emoji))


# ---------------------------------------------------------------- validation

@dataclass
class CourseInfo:
    """Everything the build steps need from the course."""

    lessons: int = 0
    exercises: int = 0
    chars: dict[str, None] = field(default_factory=dict)  # every CJK char, in order of appearance
    write_chars: dict[str, None] = field(default_factory=dict)
    spoken: dict[str, None] = field(default_factory=dict)  # Chinese texts the app will speak
    tone_hanzi: set[str] = field(default_factory=set)  # spoken by tone exercises
    other_spoken: set[str] = field(default_factory=set)  # spoken anywhere else
    images: dict[str, None] = field(default_factory=dict)  # emoji
    tone_pinyin: dict[str, None] = field(default_factory=dict)

    @property
    def tone_only(self) -> set[str]:
        """Texts only tone exercises speak: their exact syllable recording is better than a word file."""
        return self.tone_hanzi - self.other_spoken


class Validator:
    def __init__(self, course_dir: Path):
        self.course_dir = course_dir
        self.level_ids: set[str] | None = None
        self.errors = 0
        self.course = CourseInfo()

    def error(self, path: Path, message: str) -> None:
        self.errors += 1
        try:
            shown = path.relative_to(ROOT)
        except ValueError:
            shown = path
        print(f"::error file={shown}::{path.name}: {message}", flush=True)

    def load_json(self, path: Path):
        if not path.is_file():
            self.error(path, "file not found")
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError) as e:
            self.error(path, f"invalid JSON: {e}")
            return None

    def collect_strings(self, value) -> None:
        """Records every CJK character in any string of a JSON value."""
        if isinstance(value, str):
            for ch in cjk_chars(value):
                self.course.chars.setdefault(ch)
        elif isinstance(value, list):
            for v in value:
                self.collect_strings(v)
        elif isinstance(value, dict):
            for v in value.values():
                self.collect_strings(v)

    def speak(self, text, tone: bool = False) -> None:
        if isinstance(text, str) and text.strip():
            self.course.spoken.setdefault(text.strip())
            (self.course.tone_hanzi if tone else self.course.other_spoken).add(text.strip())

    def image(self, path: Path, where: str, image) -> None:
        if not isinstance(image, str) or not image.strip():
            return
        if "/" in image:  # a file path (relative to web/) rather than an emoji
            if not (WEB / image).is_file():
                warn(f"{path.name} {where}: image file {image} not found")
        else:
            self.course.images.setdefault(image)

    def audio(self, path: Path, where: str, audio) -> None:
        if isinstance(audio, str) and audio and not audio.startswith("generated/") and not (WEB / audio).is_file():
            warn(f"{path.name} {where}: audio file {audio} not found; the app will use text-to-speech")

    def options(self, path: Path, where: str, ex: dict) -> None:
        options, answer = ex.get("options"), ex.get("answer")
        if not isinstance(options, list) or len(options) < 2 or not all(isinstance(o, str) and o for o in options):
            self.error(path, f"{where}: options must be a list of at least 2 non-empty strings")
            return
        if len(set(options)) != len(options):
            self.error(path, f"{where}: duplicate options {options}")
        if not isinstance(answer, int) or isinstance(answer, bool) or not 0 <= answer < len(options):
            self.error(path, f"{where}: answer {answer!r} is not an index into {len(options)} options")

    def require_str(self, path: Path, where: str, ex: dict, key: str) -> str | None:
        value = ex.get(key)
        if not isinstance(value, str) or not value.strip():
            self.error(path, f"{where}: missing '{key}'")
            return None
        return value

    def exercise(self, path: Path, where: str, ex) -> None:
        if not isinstance(ex, dict):
            self.error(path, f"{where}: exercise must be an object")
            return
        kind = ex.get("type")
        if kind not in EXERCISE_TYPES:
            self.error(path, f"{where}: unknown exercise type {kind!r} (known: {', '.join(sorted(EXERCISE_TYPES))})")
            return
        where = f"{where} ({kind})"
        self.audio(path, where, ex.get("audio"))
        if kind == "choice":
            self.require_str(path, where, ex, "prompt")
            self.options(path, where, ex)
            self.speak(ex.get("speak"))
            self.image(path, where, ex.get("image"))
        elif kind == "listen":
            self.options(path, where, ex)
            if self.require_str(path, where, ex, "speak"):
                self.speak(ex["speak"])
        elif kind == "tone":
            pinyin = ex.get("pinyin")
            if not isinstance(pinyin, str) or not TONE_RE.match(pinyin):
                self.error(path, f"{where}: pinyin {pinyin!r} must be numbered like ma3 (ü as v, tones 1-4)")
            else:
                self.course.tone_pinyin.setdefault(pinyin)
            self.speak(ex.get("hanzi"), tone=True)
        elif kind == "arrange":
            self.require_str(path, where, ex, "english")
            answer = ex.get("answer")
            if not isinstance(answer, list) or not answer or not all(isinstance(t, str) and t for t in answer):
                self.error(path, f"{where}: answer must be a non-empty list of tiles")
            else:
                self.speak("".join(answer))
            distractors = ex.get("distractors", [])
            if not isinstance(distractors, list) or not all(isinstance(t, str) and t for t in distractors):
                self.error(path, f"{where}: distractors must be a list of strings")
        elif kind == "write":
            ch = ex.get("character")
            if not isinstance(ch, str) or len(ch) != 1 or not is_cjk(ch):
                self.error(path, f"{where}: character {ch!r} must be a single Chinese character")
            else:
                self.course.write_chars.setdefault(ch)
                self.speak(ch)

    def lesson(self, ref_id: str, path: Path) -> None:
        lesson = self.load_json(path)
        if lesson is None:
            return
        if not isinstance(lesson, dict):
            self.error(path, "a lesson must be a JSON object")
            return
        self.course.lessons += 1
        self.collect_strings(lesson)
        if lesson.get("id") != ref_id:
            self.error(path, f"lesson id {lesson.get('id')!r} does not match {ref_id!r} in course.json")
        if not isinstance(lesson.get("title"), str):
            self.error(path, "missing 'title'")
        intro = lesson.get("intro", [])
        if not isinstance(intro, list):
            self.error(path, "'intro' must be a list")
            intro = []
        for i, card in enumerate(intro):
            if not isinstance(card, dict):
                self.error(path, f"intro[{i}] must be an object")
                continue
            self.speak(card.get("hanzi"))
            # The Chinese in a card's note can be tapped to hear it, so it gets a recording too.
            # Notes of tip cards only (no hanzi): with every word-card note it would be too much speech.
            note = card.get("note")
            if isinstance(note, str) and not card.get("hanzi"):
                for piece in han_pieces(note):
                    self.speak(piece)
            self.image(path, f"intro[{i}]", card.get("image"))
            self.audio(path, f"intro[{i}]", card.get("audio"))
        exercises = lesson.get("exercises")
        if not isinstance(exercises, list) or not exercises:
            self.error(path, "'exercises' must be a non-empty list")
            return
        for i, ex in enumerate(exercises):
            self.course.exercises += 1
            self.exercise(path, f"exercises[{i}]", ex)

    def levels(self, course_path: Path, course: dict) -> set[str] | None:
        """The ids of the course's levels, or None when it has no `levels`."""
        if "levels" not in course:
            return None
        levels = course["levels"]
        if not isinstance(levels, list) or not levels:
            self.error(course_path, "'levels' must be a non-empty list")
            return set()
        ids: set[str] = set()
        for i, level in enumerate(levels):
            if not isinstance(level, dict):
                self.error(course_path, f"levels[{i}] must be an object")
                continue
            lid = level.get("id")
            if not isinstance(lid, str) or not lid or lid in ids:
                self.error(course_path, f"levels[{i}]: level id {lid!r} is missing or duplicated")
                continue
            ids.add(lid)
            if not isinstance(level.get("title"), str) or not level["title"]:
                self.error(course_path, f"level {lid}: missing 'title'")
            for key in ("subtitle", "description"):
                if key in level and not isinstance(level[key], str):
                    self.error(course_path, f"level {lid}: '{key}' must be a string")
        return ids

    def run(self) -> CourseInfo:
        course_path = self.course_dir / "course.json"
        course = self.load_json(course_path)
        if course is None:
            return self.course
        self.collect_strings(course)
        units = course.get("units") if isinstance(course, dict) else None
        if not isinstance(units, list) or not units:
            self.error(course_path, "'units' must be a non-empty list")
            return self.course
        level_ids = self.levels(course_path, course)
        self.level_ids = level_ids
        used_levels: set[str] = set()
        unit_ids: set[str] = set()
        lesson_ids: set[str] = set()
        files: set[str] = set()
        for u, unit in enumerate(units):
            if not isinstance(unit, dict):
                self.error(course_path, f"units[{u}] must be an object")
                continue
            uid = unit.get("id")
            if not isinstance(uid, str) or not uid or uid in unit_ids:
                self.error(course_path, f"units[{u}]: unit id {uid!r} is missing or duplicated")
            unit_ids.add(uid)
            if level_ids is not None:
                level = unit.get("level")
                if level not in level_ids:
                    self.error(course_path, f"unit {uid}: level {level!r} is not one of the course's levels")
                else:
                    used_levels.add(level)
            if not isinstance(unit.get("title"), str):
                self.error(course_path, f"unit {uid}: missing 'title'")
            lessons = unit.get("lessons")
            if not isinstance(lessons, list) or not lessons:
                self.error(course_path, f"unit {uid}: 'lessons' must be a non-empty list")
                continue
            for ref in lessons:
                if not isinstance(ref, dict) or not all(isinstance(ref.get(k), str) and ref.get(k) for k in ("id", "title", "file")):
                    self.error(course_path, f"unit {uid}: lesson entries need 'id', 'title' and 'file'")
                    continue
                if ref["id"] in lesson_ids:
                    self.error(course_path, f"duplicate lesson id {ref['id']!r}")
                    continue
                lesson_ids.add(ref["id"])
                if ref["file"] in files:
                    self.error(course_path, f"lesson file {ref['file']} is used twice")
                files.add(ref["file"])
                self.lesson(ref["id"], self.course_dir / ref["file"])
        for level in sorted((level_ids or set()) - used_levels):
            self.error(course_path, f"level {level}: has no units")
        # Lesson files that course.json never mentions are probably a mistake.
        for extra in sorted(p.name for p in self.course_dir.glob("*.json")):
            if extra != "course.json" and extra not in files:
                warn(f"{extra} is not listed in course.json")
        return self.course

    def stories(self, path: Path) -> int:
        """Validates the stories file; its lines are spoken texts, so CI gives each a recording.

        Returns the number of stories. A missing file is fine (no stories); a broken one is an error.
        """
        if not path.is_file():
            return 0
        data = self.load_json(path)
        stories = data.get("stories") if isinstance(data, dict) else None
        if not isinstance(stories, list):
            self.error(path, "'stories' must be a list")
            return 0
        self.collect_strings(stories)
        ids: set[str] = set()
        for s, story in enumerate(stories):
            if not isinstance(story, dict):
                self.error(path, f"stories[{s}] must be an object")
                continue
            sid = story.get("id")
            if not isinstance(sid, str) or not sid or sid in ids:
                self.error(path, f"stories[{s}]: story id {sid!r} is missing or duplicated")
            ids.add(sid)
            where = f"story {sid}"
            self.require_str(path, where, story, "title")
            if self.level_ids is not None and story.get("level") not in self.level_ids:
                self.error(path, f"{where}: level {story.get('level')!r} is not one of the course's levels")
            self.image(path, where, story.get("emoji"))
            speakers = story.get("speakers", [])
            if not isinstance(speakers, list) or not all(isinstance(sp, dict) and isinstance(sp.get("name"), str) for sp in speakers):
                self.error(path, f"{where}: 'speakers' must be a list of objects with a 'name'")
                speakers = []
            names = {sp["name"] for sp in speakers}
            lines = story.get("lines")
            if not isinstance(lines, list) or not lines:
                self.error(path, f"{where}: 'lines' must be a non-empty list")
                lines = []
            elif len(lines) < 6:
                warn(f"{path.name} {where}: only {len(lines)} lines")
            for i, line in enumerate(lines):
                lw = f"{where} line {i + 1}"
                if not isinstance(line, dict):
                    self.error(path, f"{lw}: must be an object")
                    continue
                hanzi = self.require_str(path, lw, line, "hanzi")
                pinyin = self.require_str(path, lw, line, "pinyin")
                self.require_str(path, lw, line, "english")
                if names and line.get("speaker") not in names:
                    self.error(path, f"{lw}: speaker {line.get('speaker')!r} is not one of {sorted(names)}")
                if hanzi:
                    self.speak(hanzi)
                if hanzi and pinyin:
                    chars = cjk_chars(hanzi)
                    syllables = pinyin_syllables(pinyin)
                    erhua = chars.count("儿")  # 一点儿 is yìdiǎnr: one syllable fewer
                    if not len(chars) - erhua <= syllables <= len(chars):
                        warn(f"{path.name} {lw}: {syllables} pinyin syllables for {len(chars)} characters: {pinyin}")
            questions = story.get("questions", [])
            if not isinstance(questions, list):
                self.error(path, f"{where}: 'questions' must be a list")
                continue
            for q, question in enumerate(questions):
                qw = f"{where} question {q + 1}"
                if not isinstance(question, dict):
                    self.error(path, f"{qw}: must be an object")
                    continue
                self.require_str(path, qw, question, "question")
                self.options(path, qw, question)
        return len(stories)

    def pictures(self, path: Path) -> int:
        """Validates the picture dictionary; its emoji get Noto pictures and its words recordings.

        Returns the number of pictures. A missing file is fine; a broken one is an error.
        """
        if not path.is_file():
            return 0
        data = self.load_json(path)
        categories = data.get("categories") if isinstance(data, dict) else None
        if not isinstance(categories, list):
            self.error(path, "'categories' must be a list")
            return 0
        self.collect_strings(categories)
        ids: set[str] = set()
        count = 0
        for c, category in enumerate(categories):
            if not isinstance(category, dict):
                self.error(path, f"categories[{c}] must be an object")
                continue
            cid = category.get("id")
            if not isinstance(cid, str) or not cid or cid in ids:
                self.error(path, f"categories[{c}]: category id {cid!r} is missing or duplicated")
            ids.add(cid)
            where = f"category {cid}"
            self.require_str(path, where, category, "title")
            self.require_str(path, where, category, "titleHanzi")
            if self.require_str(path, where, category, "emoji"):
                self.image(path, where, category["emoji"])
            items = category.get("items")
            if not isinstance(items, list) or len(items) < 8:
                self.error(path, f"{where}: 'items' must be a list of at least 8 pictures (the quiz needs 4 options)")
                continue
            seen_hanzi: set[str] = set()
            seen_emoji: set[str] = set()
            for i, item in enumerate(items):
                iw = f"{where} item {i + 1}"
                if not isinstance(item, dict):
                    self.error(path, f"{iw}: must be an object")
                    continue
                count += 1
                emoji = self.require_str(path, iw, item, "emoji")
                hanzi = self.require_str(path, iw, item, "hanzi")
                pinyin = self.require_str(path, iw, item, "pinyin")
                self.require_str(path, iw, item, "english")
                if emoji:
                    if "/" in emoji:
                        self.error(path, f"{iw}: 'emoji' must be an emoji, not a file path")
                    elif emoji in seen_emoji:
                        self.error(path, f"{iw}: picture {emoji} is used twice in this category")
                    seen_emoji.add(emoji)
                    self.image(path, iw, emoji)
                if hanzi:
                    if hanzi in seen_hanzi:
                        self.error(path, f"{iw}: {hanzi} is used twice in this category")
                    seen_hanzi.add(hanzi)
                    if not cjk_chars(hanzi):
                        self.error(path, f"{iw}: 'hanzi' has no Chinese characters: {hanzi!r}")
                    self.speak(hanzi)
                if hanzi and pinyin:
                    chars = cjk_chars(hanzi)
                    syllables = pinyin_syllables(pinyin)
                    if syllables != len(chars):
                        warn(f"{path.name} {iw}: {syllables} pinyin syllables for {len(chars)} characters: {hanzi} {pinyin}")
        return count


def pinyin_syllables(pinyin: str) -> int:
    """Roughly counts the syllables of word-joined pinyin with tone marks: one per group of vowels.

    Syllables are split at apostrophes (Xī'ān) and at consonants; y and w count as consonants.
    """
    count = 0
    for chunk in re.split(r"[^\w]+|'", pinyin.lower()):
        in_vowels = False
        for ch in chunk:
            vowel = ch in PINYIN_VOWELS
            if vowel and not in_vowels:
                count += 1
            in_vowels = vowel
    return count


# ---------------------------------------------------------------- downloads and outputs

def fetch(url: str, dest: Path, optional: bool = False, max_age_days: float | None = None) -> bool:
    """Downloads [url] to [dest] unless already cached.

    With [max_age_days], a cached file older than that is downloaded again; if that fails,
    the old copy is kept with a warning. With [optional], a 404 (remembered in a `.404`
    marker) or a failure returns False; otherwise failures raise BuildError after RETRIES attempts.
    """
    stale = False
    if dest.is_file():
        if max_age_days is None or time.time() - dest.stat().st_mtime < max_age_days * 86400:
            return True
        stale = True
    missing = dest.with_name(dest.name + ".404")
    if optional and missing.exists():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    last: Exception | None = None
    for attempt in range(1, RETRIES + 1):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response, open(part, "wb") as out:
                shutil.copyfileobj(response, out, 1 << 20)
            part.replace(dest)
            return True
        except urllib.error.HTTPError as e:
            if e.code == 404 and not stale:
                part.unlink(missing_ok=True)
                if optional:
                    missing.touch()
                    return False
                raise BuildError(f"{url}: not found (404)") from e
            last = e
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = e
        part.unlink(missing_ok=True)
        if attempt < RETRIES:
            time.sleep(2 * attempt)
    if stale:
        warn(f"could not refresh {url} ({last}); using the cached copy")
        return True
    if optional:
        warn(f"download failed: {url}: {last}")
        return False
    raise BuildError(f"download failed after {RETRIES} attempts: {url}: {last}")


def run(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=True, **kwargs)


def same_file(a: Path, b: Path) -> bool:
    return b.is_file() and a.stat().st_size == b.stat().st_size and filecmp.cmp(a, b, shallow=False)


def sync_file(src: Path, dest: Path) -> None:
    """Copies [src] to [dest] unless [dest] already has the same content."""
    if not same_file(src, dest):
        part = dest.with_name(dest.name + ".part")
        shutil.copyfile(src, part)
        part.replace(dest)


def write_if_changed(dest: Path, data: bytes) -> None:
    """Writes [data] to [dest] atomically, leaving the file untouched when it is already up to date."""
    if dest.is_file() and dest.stat().st_size == len(data) and dest.read_bytes() == data:
        return
    part = dest.with_name(dest.name + ".part")
    part.write_bytes(data)
    part.replace(dest)


def prune(directory: Path, keep: set[str]) -> None:
    """Deletes files in [directory] that are not in [keep]: leftovers of earlier builds."""
    if directory.is_dir():
        for f in directory.iterdir():
            if f.is_file() and f.name not in keep:
                f.unlink()


# ---------------------------------------------------------------- CC-CEDICT

def build_cedict(cache: Path, out: Path, max_age_days: float) -> tuple[int, set[str]]:
    """Writes cedict.tsv; returns the entry count and the syllables seen with the neutral tone.

    Every entry is kept, variants included: the app's segmenter and lookup need them for
    traditional and variant characters, and they add only about 50 KB.
    """
    gz = cache / "cedict_1_0_ts_utf-8_mdbg.txt.gz"
    fetch(CEDICT_URL, gz, max_age_days=max_age_days)
    lines: list[str] = []
    neutral: set[str] = set()
    try:
        with gzip.open(gz, "rt", encoding="utf-8") as src:
            for line in src:
                if line.startswith("#") or not line.strip():
                    continue
                m = CEDICT_RE.match(line)
                if not m:
                    continue
                trad, simp, pinyin, defs = m.groups()
                pinyin = pinyin.replace("u:", "ü").replace("U:", "Ü")
                lines.append(f"{trad}\t{simp}\t{pinyin}\t{defs.replace(chr(9), ' ')}\n")
                for syllable in pinyin.lower().split():
                    if syllable.endswith("5") and syllable[:-1].isalpha():
                        neutral.add(syllable.replace("ü", "v"))
    except (OSError, EOFError, UnicodeDecodeError) as e:
        gz.unlink(missing_ok=True)  # a truncated download; fetch it again next time
        raise BuildError(f"cannot read {gz.name}: {e}") from e
    if len(lines) < 50_000:
        gz.unlink(missing_ok=True)
        raise BuildError(f"CC-CEDICT has only {len(lines)} entries; the download looks broken")
    write_if_changed(out, "".join(lines).encode("utf-8"))
    return len(lines), neutral


# ---------------------------------------------------------------- strokes

def read_characters(path: Path) -> list[str]:
    """Characters from tools/characters.txt; whitespace and `#` lines are ignored."""
    if not path.is_file():
        warn(f"{path.relative_to(ROOT) if path.is_relative_to(ROOT) else path} not found; only course characters get stroke data")
        return []
    chars: dict[str, None] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("#"):
            continue
        for ch in line:
            if not ch.isspace():
                chars.setdefault(ch)
    return list(chars)


def build_strokes(cache: Path, out: Path, wanted: list[str], required: set[str]) -> tuple[int, int]:
    """Writes strokes.json for [wanted] (in order); returns (written, missing)."""
    graphics = cache / "makemeahanzi-graphics.txt"
    fetch(HANZI_URL, graphics)
    wanted_set = set(wanted)
    found: dict[str, dict] = {}
    try:
        with open(graphics, encoding="utf-8") as src:
            for line in src:
                if not line.strip():
                    continue
                entry = json.loads(line)
                ch = entry.get("character")
                if ch in wanted_set:
                    # Round median points to whole units: the source has a few decimals (e.g. 懂).
                    medians = [[[round(x), round(y)] for x, y in stroke] for stroke in entry["medians"]]
                    found[ch] = {"strokes": entry["strokes"], "medians": medians}
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, KeyError, TypeError, ValueError) as e:
        graphics.unlink(missing_ok=True)  # a truncated download; fetch it again next time
        raise BuildError(f"cannot read {graphics.name}: {e}") from e
    lacking = sorted(required - found.keys())
    if lacking:
        raise BuildError(f"no stroke data for write characters: {' '.join(lacking)}")
    data = {ch: found[ch] for ch in wanted if ch in found}
    write_if_changed(out, json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    return len(data), len(wanted) - len(data)


# ---------------------------------------------------------------- audio-cmn

def audio_cmn(cache: Path) -> Path:
    """A sparse checkout of audio-cmn with the 24 kbps syllable and HSK word folders."""
    repo = cache / "audio-cmn"
    folders = [repo / AUDIO_CMN_SYLLABLES, repo / AUDIO_CMN_WORDS]
    if all(d.is_dir() and any(d.glob("cmn-*.mp3")) for d in folders):
        return repo
    # A checkout missing a folder (an interrupted run): setting the folders again fetches just their files.
    if (repo / ".git").is_dir():
        try:
            run(["git", "-C", str(repo), "sparse-checkout", "set", AUDIO_CMN_SYLLABLES, AUDIO_CMN_WORDS], timeout=600)
            if all(d.is_dir() and any(d.glob("cmn-*.mp3")) for d in folders):
                return repo
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass
    last: Exception | None = None
    for attempt in range(1, RETRIES + 1):
        shutil.rmtree(repo, ignore_errors=True)
        try:
            run(["git", "clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse",
                 "--branch", "master", AUDIO_CMN_GIT, str(repo)], timeout=600)
            run(["git", "-C", str(repo), "sparse-checkout", "set", AUDIO_CMN_SYLLABLES, AUDIO_CMN_WORDS], timeout=600)
            return repo
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
            last = e
            time.sleep(2 * attempt)
    raise BuildError(f"could not clone {AUDIO_CMN_GIT}: {last}")


# ---------------------------------------------------------------- syllable audio

def build_syllables(repo: Path, out_dir: Path, neutral: set[str]) -> int:
    """Copies the audio-cmn syllable recordings, `cmn-ma3.mp3` -> `ma3.mp3`."""
    src = repo / AUDIO_CMN_SYLLABLES
    out_dir.mkdir(parents=True, exist_ok=True)
    written: set[str] = set()
    for f in sorted(src.glob("cmn-*.mp3")):
        name = f.name[len("cmn-"):].lower()
        if name.startswith("_"):  # interjections such as cmn-_hm1.mp3
            continue
        sync_file(f, out_dir / name)
        written.add(name)
    if len(written) < 1000:
        raise BuildError(f"only {len(written)} syllable recordings in {AUDIO_CMN_GIT}/{AUDIO_CMN_SYLLABLES}")
    # audio-cmn dropped its neutral-tone files because they were copies of tone 1;
    # recreate them for syllables the dictionary uses with tone 5 (de5, le5, ma5...).
    for syllable in sorted(neutral):
        first, name = f"{syllable[:-1]}1.mp3", f"{syllable}.mp3"
        if first in written and name not in written:
            sync_file(out_dir / first, out_dir / name)
            written.add(name)
    prune(out_dir, written)
    return len(written)


# ---------------------------------------------------------------- word audio

def find_ffmpeg() -> str | None:
    """ffmpeg from the PATH, else the static binary of the imageio-ffmpeg package."""
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore[import-not-found]
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:  # not installed, or no binary for this platform
        return None


def tts_cache_name(text: str) -> str:
    return hashlib.sha1(f"{PIPER_VOICE}\n{TTS_BITRATE}\n{text}".encode()).hexdigest()[:20] + ".mp3"


def import_piper():
    """PiperVoice, installing PIPER_PACKAGE into this interpreter first when it is missing."""
    def load():
        try:
            from piper_tts import PiperVoice  # type: ignore[import-not-found]
        except ImportError:
            from piper import PiperVoice  # type: ignore[import-not-found]  # piper-tts before 1.9
        return PiperVoice

    try:
        return load()
    except ImportError:
        pass
    run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", PIPER_PACKAGE], timeout=900)
    import importlib
    import site
    importlib.invalidate_caches()
    user_site = site.getusersitepackages()
    if os.path.isdir(user_site) and user_site not in sys.path:  # pip fell back to a user install
        site.addsitedir(user_site)
    return load()


def synthesize(texts: list[str], cache: Path, max_minutes: float | None) -> dict[str, Path]:
    """Piper TTS for [texts]; returns the MP3s in the cache. Every failure is only a warning.

    The voice is loaded once, in this process; each text's speech is piped straight into an
    ffmpeg encoder running on a thread pool while the next text is synthesized. Every MP3 is
    stored in the cache as soon as it is made, so an interrupted run loses no finished work.
    """
    tts_dir = cache / "tts"
    done = {t: mp3 for t in texts if (mp3 := tts_dir / tts_cache_name(t)).is_file()}
    todo = [t for t in texts if t not in done]
    if not todo:
        return done
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        warn("ffmpeg not found (install it or `pip install imageio-ffmpeg`); skipping text-to-speech")
        return done
    info(f"Synthesizing {len(todo)} text(s) with Piper ({len(done)} cached) ...")
    piper = cache / "piper"
    model = piper / f"{PIPER_VOICE}.onnx"
    # g2pW (Chinese pronunciation) may come from the Hugging Face hub: keep it in the cache too.
    os.environ.setdefault("HF_HOME", str(cache / "huggingface"))
    try:
        fetch(PIPER_VOICE_URL + ".onnx", model)
        fetch(PIPER_VOICE_URL + ".onnx.json", piper / f"{PIPER_VOICE}.onnx.json")
        PiperVoice = import_piper()
        try:
            voice = PiperVoice.load(model, download_dir=piper)
        except TypeError:  # versions without download_dir
            voice = PiperVoice.load(model)
    except subprocess.CalledProcessError as e:
        warn(f"Piper TTS unavailable: pip install failed with exit code {e.returncode}")
        return done
    except Exception as e:  # BuildError, timeouts, import or model errors
        warn(f"Piper TTS unavailable: {type(e).__name__}: {e}")
        return done
    tts_dir.mkdir(parents=True, exist_ok=True)

    def encode(text: str, wav: bytes) -> tuple[str, Path | None]:
        target = tts_dir / tts_cache_name(text)
        part = target.with_name(target.name + ".part.mp3")
        try:
            run([ffmpeg, "-y", "-loglevel", "error", "-f", "wav", "-i", "pipe:0", "-ac", "1", "-b:a", TTS_BITRATE,
                 str(part)], input=wav, timeout=120)
            part.replace(target)
            return text, target
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as e:
            warn(f"ffmpeg failed for {text}: {e}")
            part.unlink(missing_ok=True)
            return text, None

    started = time.monotonic()
    deadline = started + max_minutes * 60 if max_minutes else None
    failed = 0
    futures = []
    with ThreadPoolExecutor(max(2, (os.cpu_count() or 2) - 1)) as pool:
        for i, text in enumerate(todo, 1):
            if deadline and time.monotonic() > deadline:
                warn(f"TTS time limit of {max_minutes:g} min reached; {len(todo) - i + 1} text(s) are left for the next run")
                break
            try:
                buffer = io.BytesIO()
                with wave.open(buffer, "wb") as w:
                    if hasattr(voice, "synthesize_wav"):
                        voice.synthesize_wav(text, w)
                    else:  # piper-tts before 1.3
                        voice.synthesize(text, w)
                wav = buffer.getvalue()
                if len(wav) < 1000:
                    raise ValueError("no audio")
                futures.append(pool.submit(encode, text, wav))
            except Exception as e:
                failed += 1
                if failed <= 20:
                    warn(f"TTS failed for {text}: {type(e).__name__}: {e}")
            if i % 250 == 0:
                info(f"  {i}/{len(todo)} synthesized, {time.monotonic() - started:.0f} s")
        for future in futures:
            text, mp3 = future.result()
            if mp3 is not None:
                done[text] = mp3
    if failed > 20:
        warn(f"TTS failed for {failed} texts in all")
    info(f"  {len(futures)} text(s) synthesized in {time.monotonic() - started:.0f} s")
    return done


def safe_file_name(text: str) -> bool:
    return not any(c in text for c in "/\\\0") and text not in (".", "..") and len(text.encode()) <= 200


def hsk_words(cache: Path, levels: int) -> dict[str, int]:
    """The new (HSK 3.0) words of levels 1..[levels], with the first level each appears in.

    The lists only choose which dictionary words get a recording; a level that cannot be
    downloaded is skipped with a warning.
    """
    words: dict[str, int] = {}
    for level in range(1, min(levels, HSK_MAX_LEVEL) + 1):
        path = cache / "hsk" / f"new-{level}.json"
        if not fetch(HSK_LIST_URL.format(level), path, optional=True):
            warn(f"HSK {level} word list unavailable; its words get no recordings")
            continue
        try:
            entries = json.loads(path.read_text(encoding="utf-8"))
            found = [e["simplified"] for e in entries if isinstance(e, dict) and isinstance(e.get("simplified"), str)]
        except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
            path.unlink(missing_ok=True)  # a broken download; fetch it again next time
            warn(f"cannot read the HSK {level} word list: {e}")
            continue
        for word in found:
            word = word.strip()
            if word and all(is_cjk(ch) for ch in word) and safe_file_name(word):
                words.setdefault(word, level)
    return words


@dataclass
class WordAudio:
    human: int = 0
    tts: int = 0
    left: int = 0  # course texts left to the device's text-to-speech
    hsk: int = 0  # HSK words wanted
    hsk_human: int = 0
    hsk_tts: int = 0


def build_words(course: CourseInfo, repo: Path, cache: Path, out_dir: Path, syllable_dir: Path, use_tts: bool,
                word_levels: int, human_levels: int, tts_minutes: float | None) -> WordAudio:
    """Word recordings for the course and for HSK words, which the dictionary tools can then play.

    A text gets the audio-cmn recording when there is one, else Piper speech with [use_tts].
    HSK words of levels 1..[human_levels] are added only when they have a recording; those of
    levels 1..[word_levels] are added either way. Writes audio/words.tsv: `text<TAB>human|tts`.
    """
    has_syllables = syllable_dir.is_dir() and any(syllable_dir.glob("*.mp3"))
    course_texts = []
    for text in course.spoken:
        if not safe_file_name(text):
            warn(f"cannot store audio for {text!r}; the app will use text-to-speech")
        elif text in course.tone_only and has_syllables:
            continue  # the tone exercise plays the exact syllable recording instead
        else:
            course_texts.append(text)
    hsk = hsk_words(cache, max(word_levels, human_levels))
    hsk_dir = repo / AUDIO_CMN_WORDS

    def human(text: str) -> Path | None:
        mp3 = hsk_dir / f"cmn-{text}.mp3"
        return mp3 if mp3.is_file() else None

    recorded = {t: mp3 for t in [*course_texts, *hsk] if (mp3 := human(t)) is not None}
    rest = list(dict.fromkeys([t for t in course_texts if t not in recorded]
                              + [w for w, level in hsk.items() if level <= word_levels and w not in recorded]))
    made = synthesize(rest, cache, tts_minutes) if use_tts and rest else {}
    out_dir.mkdir(parents=True, exist_ok=True)
    files = recorded | made
    for text, mp3 in files.items():
        sync_file(mp3, out_dir / f"{text}.mp3")
    prune(out_dir, {f"{t}.mp3" for t in files})
    manifest = "".join(f"{t}\t{'human' if t in recorded else 'tts'}\n" for t in sorted(files))
    write_if_changed(out_dir.parent / "words.tsv", manifest.encode("utf-8"))
    return WordAudio(
        human=len(recorded), tts=len(made), left=sum(1 for t in course.spoken if t not in files),
        hsk=sum(1 for w, level in hsk.items() if level <= word_levels or w in recorded),
        hsk_human=sum(1 for w in hsk if w in recorded), hsk_tts=sum(1 for w in hsk if w in made),
    )


# ---------------------------------------------------------------- images

def noto_url(emoji: str) -> str | None:
    cps = emoji_codepoints(emoji)
    if not cps:
        return None
    if len(cps) == 2 and all(0x1F1E6 <= cp <= 0x1F1FF for cp in cps):  # flag: regional indicators -> CN
        return NOTO_FLAG_URL.format("".join(chr(cp - 0x1F1E6 + ord("A")) for cp in cps))
    return NOTO_URL.format("_".join(f"{cp:04x}" for cp in cps))


def compress_image(src: Path, dest: Path) -> None:
    """Writes [src] scaled to IMAGE_SIZE as a lossless WebP, from a 256-colour palette when that looks the same.

    Lossless WebP of the palette picture is about half the size of the palette PNG the app used before;
    pictures with gradients keep every colour (lossless WebP of the full RGBA picture).
    """
    from PIL import Image, ImageChops, ImageStat

    with Image.open(src) as original:
        img = original.convert("RGBA")
    img.thumbnail((IMAGE_SIZE, IMAGE_SIZE), Image.LANCZOS)

    def webp(picture) -> bytes:
        data = io.BytesIO()
        # exact=False lets the encoder change the colour of fully transparent pixels (smaller, invisible).
        picture.save(data, "WEBP", lossless=True, quality=100, method=6, exact=False)
        return data.getvalue()

    best = webp(img)
    palette = img.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).convert("RGBA")
    error = max(ImageStat.Stat(ImageChops.difference(img, palette)).rms)
    if error <= IMAGE_PALETTE_MAX_RMS:
        small = webp(palette)
        if len(small) < len(best):
            best = small
    write_if_changed(dest, best)


def build_images(emojis: list[str], cache: Path, out_dir: Path) -> int:
    pillow = importlib.util.find_spec("PIL") is not None  # optional
    if not pillow:
        warn("Pillow not installed; copying the 512 px PNG originals, which the app does not request (it wants .webp)")
    out_dir.mkdir(parents=True, exist_ok=True)
    noto = cache / "noto"
    scaled = cache / NOTO_SCALED

    def one(emoji: str) -> str | None:
        url = noto_url(emoji)
        if url is None:
            return None
        cached = noto / Path(urllib.parse.urlparse(url).path).name
        if not fetch(url, cached, optional=True):
            warn(f"no Noto image for {emoji} ({emoji_file_name(emoji)}); the app draws the emoji")
            return None
        if pillow:
            name = f"{emoji_file_name(emoji)}.webp"
            small = scaled / (cached.stem + ".webp")
            if not small.is_file() or small.stat().st_mtime < cached.stat().st_mtime:
                small.parent.mkdir(parents=True, exist_ok=True)
                try:
                    compress_image(cached, small)
                except Exception as e:  # a broken download in the cache: fetch it again next time
                    cached.unlink(missing_ok=True)
                    warn(f"cannot read the Noto image for {emoji} ({cached.name}: {e}); the app draws the emoji")
                    return None
            sync_file(small, out_dir / name)
        else:
            name = f"{emoji_file_name(emoji)}.png"
            sync_file(cached, out_dir / name)
        return name

    # One emoji per file: with and without U+FE0F they share a file, and two threads must never write it.
    unique = list({emoji_file_name(e): e for e in emojis}.values())
    with ThreadPoolExecutor(WORKERS) as pool:
        names = {n for n in pool.map(one, unique) if n}
    prune(out_dir, names)
    return len(names)


# ---------------------------------------------------------------- fallback Chinese font
#
# The app uses the system fonts. Devices without a Chinese font (some Linux desktops, stripped-down
# Android builds) get this one through @font-face: Noto Sans SC Regular cut down to GB2312 levels 1+2
# (6763 hanzi), every character of the course, the stories and the app's own text, pinyin with tone
# marks, Latin and punctuation, written as WOFF2. Emoji are left to the system.

WEB_FONT_SC_URL = "https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf"
WEB_FONT_NAME = "NotoSansSC-Regular.woff2"
WEB_FONT_WEIGHT = 400
WEB_FONT_BASE_RANGES = [
    (0x0020, 0x007E),  # ASCII
    (0x00A0, 0x00FF),  # Latin-1
    (0x0100, 0x017F),  # Latin Extended-A: ā ē ī ō ū ...
    (0x01CD, 0x01DC),  # ǎ ǐ ǒ ǔ ǖ ǘ ǚ ǜ
    (0x0250, 0x02FF),  # IPA and spacing modifiers (ˇ ˋ ˊ ˙)
    (0x0300, 0x030C),  # combining tone marks
    (0x2000, 0x206F),  # general punctuation: – — ‘ ’ “ ” … •
    (0x20A0, 0x20BF),  # currency signs
    (0x2100, 0x214F),  # letterlike symbols
    (0x2190, 0x21FF),  # arrows
    (0x2460, 0x24FF),  # enclosed numbers
    (0x3000, 0x303F),  # CJK punctuation: 。、「」《》
    (0x3100, 0x312F),  # bopomofo
    (0xFF00, 0xFFEF),  # full-width forms: ，！？：；（）
]
# Characters that are emoji by default (Emoji_Presentation=Yes) below U+1F000; everything from U+1F000
# up is treated as emoji too. These are left out of the font so the system's colour emoji is used.
WEB_FONT_BMP_EMOJI = [
    (0x231A, 0x231B), (0x23E9, 0x23EC), (0x23F0, 0x23F0), (0x23F3, 0x23F3), (0x25FD, 0x25FE),
    (0x2614, 0x2615), (0x2648, 0x2653), (0x267F, 0x267F), (0x2693, 0x2693), (0x26A1, 0x26A1),
    (0x26AA, 0x26AB), (0x26BD, 0x26BE), (0x26C4, 0x26C5), (0x26CE, 0x26CE), (0x26D4, 0x26D4),
    (0x26EA, 0x26EA), (0x26F2, 0x26F3), (0x26F5, 0x26F5), (0x26FA, 0x26FA), (0x26FD, 0x26FD),
    (0x2705, 0x2705), (0x270A, 0x270B), (0x2728, 0x2728), (0x274C, 0x274C), (0x274E, 0x274E),
    (0x2753, 0x2755), (0x2757, 0x2757), (0x2795, 0x2797), (0x27B0, 0x27B0), (0x27BF, 0x27BF),
    (0x2B1B, 0x2B1C), (0x2B50, 0x2B50), (0x2B55, 0x2B55),
]
WEB_FONT_TEXT_SUFFIXES = {".json", ".js", ".mjs", ".html", ".css", ".webmanifest"}
WEB_FONT_SKIP_DIRS = {"generated", "icons", "node_modules"}


def web_font_sources(web_dir: Path) -> tuple[set[int], set[int]]:
    """Codepoints in the site's own text files (content JSON, HTML, JS, CSS): (all, those followed by U+FE0F)."""
    files: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(web_dir):
        dirnames[:] = [d for d in dirnames if d not in WEB_FONT_SKIP_DIRS and not d.startswith(".")]
        files += [Path(dirpath) / f for f in filenames if Path(f).suffix in WEB_FONT_TEXT_SUFFIXES]
    seen: set[int] = set()
    emoji_style: set[int] = set()
    for f in files:
        try:
            text = f.read_text(encoding="utf-8")
            if f.suffix == ".json":
                text = json.dumps(json.loads(text), ensure_ascii=False)  # \uXXXX escapes become characters
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            continue
        for i, ch in enumerate(text):
            cp = ord(ch)
            if cp > 0x7E:
                seen.add(cp)
                if i + 1 < len(text) and text[i + 1] == "\ufe0f":
                    emoji_style.add(cp)
    return seen, emoji_style


def is_default_emoji(cp: int) -> bool:
    return cp >= 0x1F000 or any(lo <= cp <= hi for lo, hi in WEB_FONT_BMP_EMOJI)


def gb2312_chars() -> set[int]:
    """The 6763 hanzi of GB2312 levels 1 and 2 (rows 0xB0-0xF7)."""
    chars: set[int] = set()
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                chars.add(ord(bytes((hi, lo)).decode("gb2312")))
            except UnicodeDecodeError:
                pass
    return chars


def subset_font(src: Path, unicodes: set[int], weight: int | None = None) -> bytes:
    """[src] cut down to [unicodes] as a static WOFF2 (instancing a variable font at [weight])."""
    from fontTools import subset
    from fontTools.ttLib import TTFont

    options = subset.Options()
    options.layout_features = ["*"]  # keep the CJK forms and the pinyin ligatures
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.notdef_outline = True
    options.drop_tables += ["vhea", "vmtx", "VORG", "BASE", "STAT", "SVG"]
    font = TTFont(src)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)
    if weight is not None and "fvar" in font:
        from fontTools.varLib import instancer
        font = instancer.instantiateVariableFont(font, {"wght": weight}, updateFontNames=False)
        font["OS/2"].usWeightClass = weight
    font.flavor = "woff2"
    data = io.BytesIO()
    font.save(data)
    return data.getvalue()


def build_web_font(cache: Path, out_dir: Path, web_dir: Path, cedict_tsv: Path) -> list[str]:
    """Writes fonts/NotoSansSC-Regular.woff2; returns summary lines."""
    for module, package in (("fontTools", "fonttools"), ("brotli", "brotli")):
        if importlib.util.find_spec(module) is None:
            raise BuildError(f"the fallback font needs {package}: pip install -r tools/requirements.txt "
                             "(or skip it with --skip-fonts)")
    from fontTools.ttLib import TTFont

    sc_src = cache / "fonts" / "NotoSansSC-VF.ttf"
    fetch(WEB_FONT_SC_URL, sc_src)
    out_dir.mkdir(parents=True, exist_ok=True)

    used, emoji_style = web_font_sources(web_dir)
    accents: set[int] = set()  # non-Chinese letters in the dictionary's definitions (é, ü, ...)
    if cedict_tsv.is_file():
        with open(cedict_tsv, encoding="utf-8") as f:
            for line in f:
                parts = line.split("\t", 3)
                if len(parts) == 4:
                    accents.update(ord(c) for c in parts[3] if ord(c) > 0x7E and not is_cjk(c))
    base = {cp for lo, hi in WEB_FONT_BASE_RANGES for cp in range(lo, hi + 1)}
    text = {cp for cp in used if not (is_default_emoji(cp) or cp in emoji_style)} - {0xFE0F, 0xFE0E, 0x200D, 0x20E3}

    sc_cmap = set(TTFont(sc_src, lazy=True).getBestCmap())
    wanted = (text | gb2312_chars() | base | accents) & sc_cmap
    # Subsetting (and instancing the variable font) takes a while, so the result is cached under a key of
    # everything it depends on; a run whose text brings no new character reuses it.
    import fontTools
    key = hashlib.sha256(f"{sha256_of(sc_src)} {fontTools.version} {WEB_FONT_WEIGHT} {sorted(wanted)}".encode()).hexdigest()
    subset = cache / "fonts" / f"subset-{key[:20]}.woff2"
    if not subset.is_file():
        for old in subset.parent.glob("subset-*.woff2"):
            old.unlink()
        write_if_changed(subset, subset_font(sc_src, wanted, WEB_FONT_WEIGHT))
    sync_file(subset, out_dir / WEB_FONT_NAME)
    prune(out_dir, {WEB_FONT_NAME})
    size = (out_dir / WEB_FONT_NAME).stat().st_size
    hanzi = sum(1 for cp in wanted if is_cjk(chr(cp)))
    missing = sorted(cp for cp in text if is_cjk(chr(cp)) and cp not in sc_cmap)
    if missing:
        warn("Noto Sans SC has no " + " ".join(chr(cp) for cp in missing) + "; the fallback font cannot show them")
    return [f"fonts/{WEB_FONT_NAME}  {hanzi} hanzi (GB2312 + course and app), {len(wanted)} characters, "
            f"{human_size(size)}"]


# ---------------------------------------------------------------- pinned downloads (OCR, onnxruntime, translation)

@dataclass(frozen=True)
class Pinned:
    """A download whose exact bytes are known: the build fails when the size or the SHA-256 differs."""

    url: str
    size: int
    sha256: str

    @property
    def cache_name(self) -> str:
        """The file name in cache/pinned/; it starts with the hash, so a new pin never reuses an old download."""
        return f"{self.sha256[:16]}-{Path(urllib.parse.urlparse(self.url).path).name}"


@dataclass(frozen=True)
class Output:
    """A file to write under generated/, with the size and SHA-256 it must have."""

    name: str
    size: int
    sha256: str


OCR_BASE = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/"
OCR_FILES = {  # output name in generated/ocr -> source
    "det.onnx": Pinned(OCR_BASE + "onnx/PP-OCRv6/det/PP-OCRv6_det_tiny.onnx", 1_829_618,
                       "f42c0fbd294d95eac1a550e131b277dac97462c8025fa4b6c3cec1b7894bd3d5"),
    "rec.onnx": Pinned(OCR_BASE + "onnx/PP-OCRv6/rec/PP-OCRv6_rec_tiny.onnx", 4_489_813,
                       "e16e242de5937ad92609223f19bc2aff3727ee40b095f996907c24749bad251b"),
    "dict.txt": Pinned(OCR_BASE + "paddle/PP-OCRv6/rec/PP-OCRv6_rec_tiny/ppocrv6_tiny_dict.txt", 27_156,
                       "c5cbe34ef40c29c4df07ed012bf96569cb69a2d2a01a07027e9f13cb832bd9cd"),
}

ORT_VERSION = "1.31.1"
ORT_PACKAGE = Pinned(f"https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-{ORT_VERSION}.tgz", 34_586_352,
                     "bdccdb9fbb9ab537247c0c734e9b1d2b1b338b4f2a09faa58f0dc1cfa27c312c")
ORT_FILES = [  # extracted from package/dist/ into generated/ort: the WebAssembly-only (CPU, SIMD) build
    Output("ort.wasm.min.mjs", 53_725, "c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234"),
    Output("ort-wasm-simd-threaded.mjs", 24_738, "30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3"),
    Output("ort-wasm-simd-threaded.wasm", 14_848_852, "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d"),
]

FIREFOX_COMMIT = "48d55cf7ec80093903e2ef7f58b61a84a22ef716"
FIREFOX_ATTACHMENTS = "https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/"
TRANSLATE_FILES = {  # output name in generated/translate -> source (stored as is)
    "bergamot-translator.js": Pinned(
        f"https://raw.githubusercontent.com/mozilla-firefox/firefox/{FIREFOX_COMMIT}"
        "/toolkit/components/translations/bergamot-translator/bergamot-translator.js",
        100_187, "faff1ef6285b0d26f01787776fd49299dfb756ecb9688aa990c250e66797b47d"),
    "model.zhen.intgemm.alphas.bin": Pinned(
        FIREFOX_ATTACHMENTS + "translations-models/715efbde-c974-4696-981a-83c0c5f82ad5.bin",
        43_977_787, "5cd149601802fc8a18124a1c1306144dbbedc058630c4ddb2d53aa76fa9c7c06"),
    "lex.50.50.zhen.s2t.bin": Pinned(
        FIREFOX_ATTACHMENTS + "translations-models/ae5f53d2-59ec-4aad-944d-999e50d6a65c.bin",
        9_219_192, "8524dd4c93ffd7f0ae7be32f77a7c14fea7cdbbebe34ea6ad0ec368d5ddd8b13"),
    "vocab.zhen.spm": Pinned(
        FIREFOX_ATTACHMENTS + "translations-models/17ff5d42-6d4c-42f8-ad3c-b8042b5bafa7.spm",
        1_359_697, "dff594318ab7d8b7b60b844ab98ebe6b932ae8045fab15235404c787715965b3"),
}
# The translator's WebAssembly, zstd-compressed in Firefox's Remote Settings.
TRANSLATE_WASM_ZST = Pinned(FIREFOX_ATTACHMENTS + "translations-wasm-v2/a76f9efe-b185-4a7f-9c3b-5f5d216d12e6.zst",
                            1_211_955, "327fcfc7b7e9d95f6fa0844ebf899cfc05469872ef02d3aef5783182839a6255")
TRANSLATE_WASM = Output("bergamot-translator.wasm", 4_960_506,
                        "f38ef807636a7c994afedaab7ff8ffe0d590d21897f05139f747b80fd7bbe926")


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def matches(path: Path, size: int, sha256: str) -> bool:
    return path.is_file() and path.stat().st_size == size and sha256_of(path) == sha256


def fetch_pinned(pin: Pinned, cache: Path) -> Path:
    """Downloads [pin] into cache/pinned/ (once) and checks its size and SHA-256; a mismatch is a BuildError.

    A cached copy that does not match (a truncated earlier download) is downloaded again once.
    """
    dest = cache / "pinned" / pin.cache_name
    if matches(dest, pin.size, pin.sha256):
        return dest
    dest.unlink(missing_ok=True)
    fetch(pin.url, dest)
    size, digest = dest.stat().st_size, sha256_of(dest)
    if size != pin.size or digest != pin.sha256:
        dest.unlink(missing_ok=True)
        raise BuildError(f"{pin.url}: got {size} bytes with SHA-256 {digest}, expected {pin.size} bytes with "
                         f"SHA-256 {pin.sha256}; the file changed upstream, so check it and update the pin")
    return dest


def write_output(data_or_src: bytes | Path, dest: Path, out: Output) -> None:
    """Writes an extracted or decompressed file after checking it against its expected size and hash."""
    data = data_or_src.read_bytes() if isinstance(data_or_src, Path) else data_or_src
    digest = hashlib.sha256(data).hexdigest()
    if len(data) != out.size or digest != out.sha256:
        raise BuildError(f"{out.name}: {len(data)} bytes with SHA-256 {digest}, expected {out.size} bytes with "
                         f"SHA-256 {out.sha256}")
    write_if_changed(dest, data)


def build_ocr(cache: Path, out_dir: Path) -> list[str]:
    """generated/ocr: the PaddleOCR PP-OCRv6 tiny detection and recognition models and the character list."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, pin in OCR_FILES.items():
        sync_file(fetch_pinned(pin, cache), out_dir / name)
    prune(out_dir, set(OCR_FILES))
    return [f"ocr/                {len(OCR_FILES)} files (PP-OCRv6 tiny), {human_size(tree_size(out_dir))}"]


def build_ort(cache: Path, out_dir: Path) -> list[str]:
    """generated/ort: onnxruntime-web's WebAssembly build, extracted from the npm package."""
    out_dir.mkdir(parents=True, exist_ok=True)
    if not all(matches(out_dir / f.name, f.size, f.sha256) for f in ORT_FILES):
        package = fetch_pinned(ORT_PACKAGE, cache)
        try:
            with tarfile.open(package, "r:gz") as tar:
                for f in ORT_FILES:
                    member = tar.extractfile(f"package/dist/{f.name}")  # by exact name: nothing else is extracted
                    if member is None:
                        raise BuildError(f"{ORT_PACKAGE.url} has no package/dist/{f.name}")
                    write_output(member.read(), out_dir / f.name, f)
        except (tarfile.TarError, KeyError, OSError, EOFError) as e:
            raise BuildError(f"cannot extract {package.name}: {e}") from e
    prune(out_dir, {f.name for f in ORT_FILES})
    return [f"ort/                onnxruntime-web {ORT_VERSION}, {len(ORT_FILES)} files, {human_size(tree_size(out_dir))}"]


def zstd_decompress(data: bytes) -> bytes:
    try:
        from compression import zstd  # Python 3.14+
        return zstd.decompress(data)
    except ImportError:
        pass
    try:
        import zstandard  # type: ignore[import-not-found]
    except ImportError as e:
        raise BuildError("the translator needs zstandard (or Python 3.14+): pip install -r tools/requirements.txt "
                         "(or skip it with --skip-translation)") from e
    return zstandard.ZstdDecompressor().decompress(data, max_output_size=64 * 1024 * 1024)


def build_translation(cache: Path, out_dir: Path) -> list[str]:
    """generated/translate: the Bergamot translator (JS + WebAssembly) and the zh->en model of Firefox."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, pin in TRANSLATE_FILES.items():
        sync_file(fetch_pinned(pin, cache), out_dir / name)
    wasm = out_dir / TRANSLATE_WASM.name
    if not matches(wasm, TRANSLATE_WASM.size, TRANSLATE_WASM.sha256):
        try:
            data = zstd_decompress(fetch_pinned(TRANSLATE_WASM_ZST, cache).read_bytes())
        except BuildError:
            raise
        except Exception as e:  # a corrupt frame
            raise BuildError(f"cannot decompress {TRANSLATE_WASM_ZST.url}: {e}") from e
        write_output(data, wasm, TRANSLATE_WASM)
    names = set(TRANSLATE_FILES) | {TRANSLATE_WASM.name}
    prune(out_dir, names)
    return [f"translate/          Bergamot + zh-en model, {len(names)} files, {human_size(tree_size(out_dir))}"]


# ---------------------------------------------------------------- cache housekeeping

# Cache entries written by earlier versions of this script. CI saves the whole cache folder, so anything
# not deleted here would be carried from run to run for ever.
STALE_CACHE = [
    "hsk-24k",  # per-word HSK downloads, replaced by the audio-cmn checkout
    "fonts/NotoColorEmoji-COLRv1.ttf", "fonts/NotoSansSymbols2-Regular.ttf",  # fonts no longer subset
]
PINS = [*OCR_FILES.values(), ORT_PACKAGE, *TRANSLATE_FILES.values(), TRANSLATE_WASM_ZST]


def prune_cache(cache: Path) -> None:
    """Deletes cache files no build uses any more: old layouts, other picture versions, replaced pins."""
    freed = 0

    def remove(path: Path) -> None:
        nonlocal freed
        freed += tree_size(path)
        if path.is_dir():
            shutil.rmtree(path, ignore_errors=True)
        else:
            path.unlink(missing_ok=True)

    for rel in STALE_CACHE:
        if (cache / rel).exists():
            remove(cache / rel)
    for d in cache.glob("noto-*"):  # scaled pictures of another size or compression version
        if d.is_dir() and d.name != NOTO_SCALED:
            remove(d)
    pinned = cache / "pinned"
    if pinned.is_dir():
        keep = {pin.cache_name for pin in PINS}
        for f in pinned.iterdir():
            if f.is_file() and f.name not in keep:
                remove(f)
    if freed:
        info(f"Deleted {human_size(freed)} of cache files that are no longer used.")


# ---------------------------------------------------------------- licences

LICENSES = f"""Third-party content and software in Learn Chinese
==================================================

The app's own code and course are in the project's repository. Everything below comes from other
projects and keeps its own licence. Files are under generated/ unless noted.

CC-CEDICT (generated/cedict.tsv)
  Chinese-English dictionary. https://www.mdbg.net/chinese/dictionary?page=cedict
  Licence: Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)
  https://creativecommons.org/licenses/by-sa/4.0/

Make Me a Hanzi (generated/strokes.json)
  Stroke outlines and medians. https://github.com/skishore/makemeahanzi
  Licence: GNU LGPL (derived from Arphic PL KaitiM GB and UKai fonts, Arphic Public License)
  https://github.com/skishore/makemeahanzi/blob/master/COPYING

audio-cmn (generated/audio/syllables, recordings marked "human" in generated/audio/words.tsv)
  Mandarin syllable and word recordings. https://github.com/hugolpz/audio-cmn
  Licence: Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)

Piper text-to-speech (recordings marked "tts" in generated/audio/words.tsv)
  Generated with Piper (https://github.com/rhasspy/piper) and the voice {PIPER_VOICE}
  (https://huggingface.co/rhasspy/piper-voices); see the voice's model card for its licence.

HSK word lists
  https://github.com/drkameleon/complete-hsk-vocabulary - MIT licence. Used only to choose which words
  get a recording.

Noto Emoji (generated/images)
  https://github.com/googlefonts/noto-emoji
  Licence: Apache License 2.0 (images); the flag images are in the public domain.
  https://www.apache.org/licenses/LICENSE-2.0

Noto Sans SC (generated/fonts/{WEB_FONT_NAME}, a subset)
  https://github.com/google/fonts/tree/main/ofl/notosanssc
  Licence: SIL Open Font License 1.1. https://openfontlicense.org

PaddleOCR PP-OCRv6 tiny models (generated/ocr)
  https://github.com/PaddlePaddle/PaddleOCR, ONNX export by RapidOCR
  ({OCR_BASE})
  Licence: Apache License 2.0. https://www.apache.org/licenses/LICENSE-2.0

ONNX Runtime Web {ORT_VERSION} (generated/ort)
  https://github.com/microsoft/onnxruntime - Copyright (c) Microsoft Corporation.
  Licence: MIT. https://github.com/microsoft/onnxruntime/blob/main/LICENSE

Firefox Translations / Bergamot (generated/translate)
  The bergamot-translator engine (JavaScript and WebAssembly) and the Chinese-English translation model
  from Mozilla Firefox (https://github.com/mozilla-firefox/firefox, commit {FIREFOX_COMMIT};
  models: https://github.com/mozilla/translations).
  Licence: Mozilla Public License 2.0. https://www.mozilla.org/MPL/2.0/
  The files are unmodified; their source is available at the addresses above.
"""


# ---------------------------------------------------------------- main

def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=__doc__.split("\n\n", 1)[0],
        epilog=__doc__.split("\n\n", 1)[1],
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    paths = parser.add_argument_group("paths")
    paths.add_argument("--course-dir", type=Path, default=CONTENT / "course", metavar="DIR",
                       help="course JSON folder; the stories are read from its sibling stories/ "
                            "(default: web/content/course)")
    paths.add_argument("--characters", type=Path, default=ROOT / "tools/characters.txt", metavar="FILE",
                       help="extra characters for the Characters tab (default: tools/characters.txt)")
    paths.add_argument("--out-dir", type=Path, default=WEB / "generated", metavar="DIR",
                       help="output folder (default: web/generated)")
    paths.add_argument("--cache-dir", type=Path, default=ROOT / ".cache/content", metavar="DIR",
                       help="download cache (default: .cache/content)")
    steps = parser.add_argument_group("steps")
    steps.add_argument("--validate-only", action="store_true", help="only validate the course; no downloads")
    steps.add_argument("--tts", action="store_true",
                       help="synthesize word audio missing from audio-cmn with Piper (needs ffmpeg)")
    steps.add_argument("--skip-audio", action="store_true", help="do not build audio")
    steps.add_argument("--word-levels", type=int, default=WORD_LEVELS, metavar="N",
                       help=f"new HSK levels 1..N whose words get a recording, or Piper speech with --tts "
                            f"(0 for none; default: {WORD_LEVELS})")
    steps.add_argument("--human-levels", type=int, default=HUMAN_LEVELS, metavar="N",
                       help=f"new HSK levels 1..N whose words get the audio-cmn recording when there is one, "
                            f"even beyond --word-levels (default: {HUMAN_LEVELS})")
    steps.add_argument("--tts-max-minutes", type=float, default=None, metavar="MIN",
                       help="stop synthesizing after this long; the rest is done by the next run (default: no limit)")
    steps.add_argument("--skip-images", action="store_true", help="do not build images")
    steps.add_argument("--skip-fonts", action="store_true", help="do not build the fallback Chinese font")
    steps.add_argument("--skip-ocr", action="store_true", help="do not download the OCR models (camera tab)")
    steps.add_argument("--skip-ort", action="store_true", help="do not download onnxruntime-web (runs the OCR models)")
    steps.add_argument("--skip-translation", action="store_true",
                       help="do not download the translator and its zh-en model")
    steps.add_argument("--only-pinned", action="store_true",
                       help="build only the pinned downloads (OCR, onnxruntime, translation) and licenses.txt")
    steps.add_argument("--dictionary-max-age", type=float, default=DICTIONARY_MAX_AGE_DAYS, metavar="DAYS",
                       help=f"download CC-CEDICT again when the cached copy is older (default: {DICTIONARY_MAX_AGE_DAYS})")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    started = time.monotonic()
    course_dir = args.course_dir.resolve()
    validator = Validator(course_dir)
    course = validator.run()
    stories = validator.stories(course_dir.parent / "stories/stories.json")
    pictures = validator.pictures(course_dir.parent / "stories/pictures.json")
    if validator.errors:
        print(f"Course validation failed with {validator.errors} error(s).")
        return 1
    info(f"Course OK: {course.lessons} lessons, {course.exercises} exercises, {stories} stories, {pictures} picture words, "
         f"{len(course.chars)} characters, {len(course.write_chars)} to write, {len(course.spoken)} spoken texts, "
         f"{len(course.images)} images, {len(course.tone_pinyin)} tone syllables.")
    if args.validate_only:
        return 0

    out: Path = args.out_dir.resolve()
    cache: Path = args.cache_dir.resolve()
    out.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)
    summary: list[str] = []
    content = not args.only_pinned
    try:
        prune_cache(cache)
        if content:
            with step("CC-CEDICT dictionary"):
                entries, neutral = build_cedict(cache, out / "cedict.tsv", args.dictionary_max_age)
            summary.append(f"cedict.tsv          {entries} entries, {human_size(tree_size(out / 'cedict.tsv'))}")

            with step("Stroke data"):
                wanted = list(dict.fromkeys(read_characters(args.characters.resolve()) + list(course.chars)))
                written, missing = build_strokes(cache, out / "strokes.json", wanted, set(course.write_chars))
            summary.append(f"strokes.json        {written} characters ({missing} without data), "
                           f"{human_size(tree_size(out / 'strokes.json'))}")

        if content and not args.skip_audio:
            syllables_dir, words_dir = out / "audio/syllables", out / "audio/words"
            with step("Syllable recordings (audio-cmn)"):
                repo = audio_cmn(cache)
                syllables = build_syllables(repo, syllables_dir, neutral)
                for p in course.tone_pinyin:
                    if not (syllables_dir / f"{p}.mp3").is_file():
                        warn(f"no recording for tone syllable {p}; the app will use text-to-speech")
            summary.append(f"audio/syllables     {syllables} files, {human_size(tree_size(syllables_dir))}")
            with step("Word recordings" + (" and generated speech" if args.tts else "")):
                words = build_words(course, repo, cache, words_dir, syllables_dir, args.tts,
                                    args.word_levels, args.human_levels, args.tts_max_minutes)
            summary.append(f"audio/words         {words.human} recorded + {words.tts} TTS "
                           f"({words.left} course texts left to the device), {human_size(tree_size(words_dir))}")
            summary.append(f"  HSK words         {words.hsk_human} recorded + {words.hsk_tts} TTS "
                           f"of {words.hsk} wanted (levels 1-{args.word_levels}, recordings 1-{args.human_levels})")

        if content and not args.skip_images:
            images_dir = out / "images"
            with step("Pictures (Noto Emoji)"):
                images = build_images(list(course.images), cache, images_dir)
            summary.append(f"images              {images}/{len(course.images)} files, {human_size(tree_size(images_dir))}")

        if content and not args.skip_fonts:
            with step("Fallback Chinese font"):
                summary += build_web_font(cache, out / "fonts", WEB, out / "cedict.tsv")

        if not args.skip_ocr:
            with step("OCR models"):
                summary += build_ocr(cache, out / "ocr")
        if not args.skip_ort:
            with step("onnxruntime-web"):
                summary += build_ort(cache, out / "ort")
        if not args.skip_translation:
            with step("Translator and its zh-en model"):
                summary += build_translation(cache, out / "translate")

        write_if_changed(out / "licenses.txt", LICENSES.encode("utf-8"))
        summary.append("licenses.txt        third-party sources and licences")
    except BuildError as e:
        print(f"::error::{e}", flush=True)
        return 1

    info("")
    info(f"Generated content in {out} ({human_size(tree_size(out))}, {time.monotonic() - started:.0f} s):")
    for line in summary:
        info(f"  {line}")
    if warnings:
        info(f"  {len(warnings)} warning(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
