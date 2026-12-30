#!/usr/bin/env python3
"""Validate the course and build the generated assets of the app.

Runs in GitHub Actions before Gradle. Everything it writes goes to
app/src/main/assets/generated/ (git-ignored):

  cedict.tsv                       CC-CEDICT, `traditional<TAB>simplified<TAB>pinyin<TAB>definitions`
  strokes.json                     Make Me a Hanzi stroke outlines and medians per character
  audio/syllables/<pinyin>.mp3     audio-cmn syllable recordings (`ma3`, `lv4`, neutral tone 5)
  audio/words/<chinese>.mp3        audio-cmn HSK recordings (24 kbps), or Piper TTS with --tts, for the
                                   course texts, story lines, picture words and the new HSK 1-5 words (--word-levels,
                                   --human-levels)
  audio/words.tsv                  `text<TAB>human|tts`: where each word recording came from
  images/<codepoints>.png          Noto Emoji pictures for the lesson, story and picture-word emoji (`1f434.png`), 256 px
  fonts/*.ttf                      only with --web-fonts, for the web app (PWA): NotoSansSC-Regular/Bold (subset),
                                   NotoColorEmoji (COLRv1 subset), NotoSansSymbols2-Regular (only when needed)

Sources and licences:
  CC-CEDICT        https://www.mdbg.net/chinese/dictionary?page=cedict    CC BY-SA 4.0
  Make Me a Hanzi  https://github.com/skishore/makemeahanzi               LGPL / Arphic Public License
  audio-cmn        https://github.com/hugolpz/audio-cmn                   CC BY-SA 4.0
  Noto Emoji       https://github.com/googlefonts/noto-emoji              Apache-2.0 (flags: public domain)
  Noto fonts       https://github.com/google/fonts (--web-fonts)          SIL Open Font License 1.1
  Piper voice      zh_CN-chaowen-medium (rhasspy/piper-voices)
  HSK word lists   https://github.com/drkameleon/complete-hsk-vocabulary    MIT (only picks the words)

The course, the stories (assets/stories/stories.json) and the picture words (assets/stories/pictures.json) are validated first; problems are printed as `::error::` lines and the script exits 1.
Downloads are cached in --cache-dir so CI can restore them between runs; CC-CEDICT is downloaded
again when the cached copy is older than --dictionary-max-age days. Outputs that did not change
are left untouched, so running the script twice does no work the second time.

Standard library only, plus the optional packages in tools/requirements.txt:
  Pillow           downscales and compresses the pictures (otherwise the 512 px originals are copied)
  imageio-ffmpeg   an ffmpeg binary for --tts when ffmpeg is not on the PATH
  piper-tts        installed by the script itself the first time --tts has something to synthesize

Examples:
  python3 tools/build_content.py --validate-only      check the course JSON only
  python3 tools/build_content.py --skip-audio         dictionary, strokes and pictures
  python3 tools/build_content.py --tts                everything, with generated speech (as CI does)
"""

from __future__ import annotations

import argparse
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
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "app/src/main/assets"

CEDICT_URL = "https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz"
HANZI_URL = "https://raw.githubusercontent.com/skishore/makemeahanzi/master/graphics.txt"
AUDIO_CMN_GIT = "https://github.com/hugolpz/audio-cmn"
AUDIO_CMN_SYLLABLES = "24k-abr/syllabs"
# 24 kbps like the syllables: less than half the size of the 64k files, plenty for speech.
AUDIO_CMN_WORDS = "24k-abr/hsk"  # `cmn-<word>.mp3`, 24 kbps like the syllables: plenty for speech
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
# A picture is stored with a 256-colour palette (about 5x smaller) when that changes no colour
# channel by more than this RMS; pictures with smooth gradients would band, so they stay RGBA.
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
    """The tappable Chinese pieces of an explanation text, as Speakable.parse() in Chinese.kt splits them.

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
    """Codepoints of an emoji without variation selector 16, as emojiFileName() in commonMain/kotlin/App.kt."""
    return [ord(ch) for ch in emoji if ord(ch) != 0xFE0F]


def emoji_file_name(emoji: str) -> str:
    """`🐴` -> `1f434`, `🇨🇳` -> `1f1e8-1f1f3`; must match emojiFileName() in commonMain/kotlin/App.kt."""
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
        if "/" in image:  # an asset path rather than an emoji
            if not (ASSETS / image).is_file():
                warn(f"{path.name} {where}: image asset {image} not found")
        else:
            self.course.images.setdefault(image)

    def audio(self, path: Path, where: str, audio) -> None:
        if isinstance(audio, str) and audio and not audio.startswith("generated/") and not (ASSETS / audio).is_file():
            warn(f"{path.name} {where}: audio asset {audio} not found; the app will use text-to-speech")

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
                        self.error(path, f"{iw}: 'emoji' must be an emoji, not an asset path")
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
    traditional and variant characters, and they add only about 1% (50 KB) to the APK.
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
    # An older cache has only the syllables: adding the word folder fetches just its files.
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
    done = {t: tts_dir / tts_cache_name(t) for t in texts if (tts_dir / tts_cache_name(t)).is_file()}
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
    left: int = 0  # course texts left to the phone's text-to-speech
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
    shutil.rmtree(cache / "hsk-24k", ignore_errors=True)  # files of the old per-word downloads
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
    """Writes [src] scaled to IMAGE_SIZE as a PNG, with a palette when that looks the same."""
    from PIL import Image, ImageChops, ImageStat

    with Image.open(src) as original:
        img = original.convert("RGBA")
    img.thumbnail((IMAGE_SIZE, IMAGE_SIZE), Image.LANCZOS)
    best = io.BytesIO()
    img.save(best, "PNG", optimize=True)
    palette = img.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    error = max(ImageStat.Stat(ImageChops.difference(img, palette.convert("RGBA"))).rms)
    if error <= IMAGE_PALETTE_MAX_RMS:
        small = io.BytesIO()
        palette.save(small, "PNG", optimize=True)
        if small.tell() < best.tell():
            best = small
    write_if_changed(dest, best.getvalue())


def build_images(emojis: list[str], cache: Path, out_dir: Path) -> int:
    pillow = importlib.util.find_spec("PIL") is not None  # optional
    if not pillow:
        warn("Pillow not installed; copying 512 px images unscaled")
    out_dir.mkdir(parents=True, exist_ok=True)
    noto = cache / "noto"
    # Scaled pictures are cached too; the version in the folder name invalidates them when
    # IMAGE_SIZE or the compression changes.
    scaled = cache / f"noto-{IMAGE_SIZE}-v2"

    def one(emoji: str) -> str | None:
        url = noto_url(emoji)
        if url is None:
            return None
        cached = noto / Path(urllib.parse.urlparse(url).path).name
        if not fetch(url, cached, optional=True):
            warn(f"no Noto image for {emoji} ({emoji_file_name(emoji)}); the app draws the emoji")
            return None
        name = f"{emoji_file_name(emoji)}.png"
        if pillow:
            small = scaled / cached.name
            if not small.is_file() or small.stat().st_mtime < cached.stat().st_mtime:
                small.parent.mkdir(parents=True, exist_ok=True)
                compress_image(cached, small)
            sync_file(small, out_dir / name)
        else:
            sync_file(cached, out_dir / name)
        return name

    with ThreadPoolExecutor(WORKERS) as pool:
        names = {n for n in pool.map(one, emojis) if n}
    prune(out_dir, names)
    return len(names)


# ---------------------------------------------------------------- web fonts (--web-fonts)
#
# A Compose canvas on the web (Kotlin/Wasm) cannot use the browser's fonts, so the PWA bundles its own:
# Noto Sans SC (Chinese, pinyin tone marks, Latin), cut down to the characters the app can show, and
# Noto Color Emoji (COLRv1, which Skia renders) cut down to the emoji the app uses. Off by default:
# the Android app uses the system fonts and does not ship these files.

WEB_FONT_SC_URL = "https://github.com/google/fonts/raw/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf"
WEB_FONT_EMOJI_URL = "https://github.com/google/fonts/raw/main/ofl/notocoloremoji/NotoColorEmoji-Regular.ttf"
WEB_FONT_SYMBOLS_URL = "https://github.com/google/fonts/raw/main/ofl/notosanssymbols2/NotoSansSymbols2-Regular.ttf"
WEB_FONT_WEIGHTS = {"Regular": 400, "Bold": 700}
# Above this size per weight, the Chinese font falls back to GB2312 levels 1+2 plus the app's own characters.
WEB_FONT_SC_MAX_BYTES = 6 * 1024 * 1024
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
# up is treated as emoji too. These are left out of the Chinese font so the colour emoji is used.
WEB_FONT_BMP_EMOJI = [
    (0x231A, 0x231B), (0x23E9, 0x23EC), (0x23F0, 0x23F0), (0x23F3, 0x23F3), (0x25FD, 0x25FE),
    (0x2614, 0x2615), (0x2648, 0x2653), (0x267F, 0x267F), (0x2693, 0x2693), (0x26A1, 0x26A1),
    (0x26AA, 0x26AB), (0x26BD, 0x26BE), (0x26C4, 0x26C5), (0x26CE, 0x26CE), (0x26D4, 0x26D4),
    (0x26EA, 0x26EA), (0x26F2, 0x26F3), (0x26F5, 0x26F5), (0x26FA, 0x26FA), (0x26FD, 0x26FD),
    (0x2705, 0x2705), (0x270A, 0x270B), (0x2728, 0x2728), (0x274C, 0x274C), (0x274E, 0x274E),
    (0x2753, 0x2755), (0x2757, 0x2757), (0x2795, 0x2797), (0x27B0, 0x27B0), (0x27BF, 0x27BF),
    (0x2B1B, 0x2B1C), (0x2B50, 0x2B50), (0x2B55, 0x2B55),
]
WEB_FONT_SKIP_DIRS = {"build", ".gradle", ".git", ".kotlin", ".cache", "generated", "node_modules", ".idea"}


def web_font_sources(content_dir: Path) -> tuple[set[int], set[int]]:
    """Codepoints in the content JSON and the Kotlin sources: (all, those followed by U+FE0F)."""
    files: list[Path] = []
    for top, suffix in ((content_dir, ".json"), (ROOT, ".kt")):
        for dirpath, dirnames, filenames in os.walk(top):
            dirnames[:] = [d for d in dirnames if d not in WEB_FONT_SKIP_DIRS]
            files += [Path(dirpath) / f for f in filenames if f.endswith(suffix)]
    seen: set[int] = set()
    emoji_style: set[int] = set()
    for f in files:
        try:
            text = f.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if f.suffix == ".json":
            text = json.dumps(json.loads(text), ensure_ascii=False)  # \uXXXX escapes become characters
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


def subset_font(src: Path, dest: Path, unicodes: set[int], weight: int | None = None,
                drop_tables: tuple[str, ...] = ()) -> int:
    """Writes [src] cut down to [unicodes] as a static TTF (instancing variable fonts at [weight])."""
    from fontTools import subset
    from fontTools.ttLib import TTFont

    options = subset.Options()
    options.layout_features = ["*"]  # keep ligatures (emoji sequences) and the CJK forms
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.notdef_outline = True
    options.drop_tables += ["vhea", "vmtx", "VORG", "BASE", "STAT", "SVG", *drop_tables]
    font = TTFont(src)
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)
    if weight is not None and "fvar" in font:
        from fontTools.varLib import instancer
        font = instancer.instantiateVariableFont(font, {"wght": weight}, updateFontNames=False)
        font["OS/2"].usWeightClass = weight
    data = io.BytesIO()
    font.save(data)
    write_if_changed(dest, data.getvalue())
    return dest.stat().st_size


def build_web_fonts(cache: Path, out_dir: Path, content_dir: Path, cedict_tsv: Path) -> list[str]:
    """Writes fonts/NotoSansSC-{Regular,Bold}.ttf, fonts/NotoColorEmoji.ttf and, when needed,
    fonts/NotoSansSymbols2-Regular.ttf; returns summary lines."""
    if importlib.util.find_spec("fontTools") is None:
        raise BuildError("--web-fonts needs fontTools: pip install -r tools/requirements.txt")
    from fontTools.ttLib import TTFont

    fonts_cache = cache / "fonts"
    sc_src = fonts_cache / "NotoSansSC-VF.ttf"
    emoji_src = fonts_cache / "NotoColorEmoji-COLRv1.ttf"
    symbols_src = fonts_cache / "NotoSansSymbols2-Regular.ttf"
    for url, dest in ((WEB_FONT_SC_URL, sc_src), (WEB_FONT_EMOJI_URL, emoji_src), (WEB_FONT_SYMBOLS_URL, symbols_src)):
        fetch(url, dest)
    out_dir.mkdir(parents=True, exist_ok=True)

    used, emoji_style = web_font_sources(content_dir)
    dictionary: set[int] = set()
    if cedict_tsv.is_file():
        with open(cedict_tsv, encoding="utf-8") as f:
            for line in f:
                parts = line.split("\t", 3)
                if len(parts) == 4:
                    dictionary.update(ord(c) for c in parts[1])  # simplified headwords
                    dictionary.update(ord(c) for c in parts[3] if not is_cjk(c))  # accents in the definitions
    else:
        warn(f"{cedict_tsv.name} not found; the web Chinese font covers only the course characters")
    base = {cp for lo, hi in WEB_FONT_BASE_RANGES for cp in range(lo, hi + 1)}

    sc_cmap = set(TTFont(sc_src, lazy=True).getBestCmap())
    emoji_cmap = set(TTFont(emoji_src, lazy=True).getBestCmap())
    symbols_cmap = set(TTFont(symbols_src, lazy=True).getBestCmap())
    as_emoji = {cp for cp in used if cp in emoji_cmap and (is_default_emoji(cp) or cp in emoji_style)}
    used_text = used - as_emoji - {0xFE0F, 0xFE0E, 0x200D, 0x20E3}

    summary: list[str] = []
    wanted = (used_text | dictionary | base) & sc_cmap
    names: set[str] = set()
    sizes: dict[str, int] = {}
    fallback = False
    for style, weight in WEB_FONT_WEIGHTS.items():
        name = f"NotoSansSC-{style}.ttf"
        names.add(name)
        sizes[name] = subset_font(sc_src, out_dir / name, wanted, weight)
        if style == "Regular" and sizes[name] > WEB_FONT_SC_MAX_BYTES and not fallback:
            info(f"  {name} with the whole dictionary is {human_size(sizes[name])}; using GB2312 + course characters")
            fallback = True
            wanted = (used_text | gb2312_chars() | base | {cp for cp in dictionary if not is_cjk(chr(cp))}) & sc_cmap
            sizes[name] = subset_font(sc_src, out_dir / name, wanted, weight)
    hanzi = sum(1 for cp in wanted if is_cjk(chr(cp)))
    summary.append(f"fonts/NotoSansSC    {hanzi} hanzi ({'GB2312 + course' if fallback else 'dictionary + course'}), "
                   + ", ".join(f"{n.split('-')[1][:-4]} {human_size(s)}" for n, s in sizes.items()))

    left = {cp for cp in used_text if cp not in wanted and cp > 0x7E and not 0xE000 <= cp <= 0xF8FF}
    symbols = left & symbols_cmap
    if symbols:
        names.add("NotoSansSymbols2-Regular.ttf")
        size = subset_font(symbols_src, out_dir / "NotoSansSymbols2-Regular.ttf", symbols | {0x20})
        summary.append(f"fonts/NotoSansSymbols2 {len(symbols)} symbols ({''.join(map(chr, sorted(symbols)))}), "
                       f"{human_size(size)}")
    # Text-style symbols that only the emoji font has (▶ without U+FE0F, say) are drawn in colour too.
    as_emoji |= (left - symbols) & emoji_cmap
    emoji_wanted = as_emoji | ({0xFE0F, 0x200D, 0x20E3} & emoji_cmap)
    # Skin tones, keycaps, flags and ZWJ sequences are ligatures of these; the subsetter keeps the ones
    # whose parts are all included.
    emoji_wanted |= {cp for cp in used if cp in emoji_cmap and 0x1F3FB <= cp <= 0x1F3FF}
    names.add("NotoColorEmoji.ttf")
    size = subset_font(emoji_src, out_dir / "NotoColorEmoji.ttf", emoji_wanted)
    summary.append(f"fonts/NotoColorEmoji {len(as_emoji)} emoji (COLRv1), {human_size(size)}")

    missing = left - symbols - emoji_cmap
    if missing:
        warn("no web font has " + " ".join(f"U+{cp:04X}" for cp in sorted(missing))
             + "; they show as boxes in the web app")
    prune(out_dir, names)
    return summary


# ---------------------------------------------------------------- main

def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=__doc__.split("\n\n", 1)[0],
        epilog=__doc__.split("\n\n", 1)[1],
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    paths = parser.add_argument_group("paths")
    paths.add_argument("--course-dir", type=Path, default=ASSETS / "course", metavar="DIR",
                       help="course JSON folder (default: app/src/main/assets/course)")
    paths.add_argument("--characters", type=Path, default=ROOT / "tools/characters.txt", metavar="FILE",
                       help="extra characters for the Characters tab (default: tools/characters.txt)")
    paths.add_argument("--out-dir", type=Path, default=ASSETS / "generated", metavar="DIR",
                       help="output folder (default: app/src/main/assets/generated)")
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
    steps.add_argument("--web-fonts", action="store_true",
                       help="also build fonts/ for the web app (needs fontTools; not used by the Android app)")
    steps.add_argument("--dictionary-max-age", type=float, default=DICTIONARY_MAX_AGE_DAYS, metavar="DAYS",
                       help=f"download CC-CEDICT again when the cached copy is older (default: {DICTIONARY_MAX_AGE_DAYS})")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    started = time.monotonic()
    validator = Validator(args.course_dir.resolve())
    course = validator.run()
    stories = validator.stories(args.course_dir.resolve().parent / "stories/stories.json")
    pictures = validator.pictures(args.course_dir.resolve().parent / "stories/pictures.json")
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
    try:
        info("Building cedict.tsv ...")
        entries, neutral = build_cedict(cache, out / "cedict.tsv", args.dictionary_max_age)
        summary.append(f"cedict.tsv          {entries} entries, {human_size(tree_size(out / 'cedict.tsv'))}")

        info("Building strokes.json ...")
        wanted = list(dict.fromkeys(read_characters(args.characters.resolve()) + list(course.chars)))
        written, missing = build_strokes(cache, out / "strokes.json", wanted, set(course.write_chars))
        summary.append(f"strokes.json        {written} characters ({missing} without data), "
                       f"{human_size(tree_size(out / 'strokes.json'))}")

        if not args.skip_audio:
            syllables_dir, words_dir = out / "audio/syllables", out / "audio/words"
            info("Fetching audio-cmn ...")
            repo = audio_cmn(cache)
            info("Copying syllable recordings ...")
            syllables = build_syllables(repo, syllables_dir, neutral)
            for p in course.tone_pinyin:
                if not (syllables_dir / f"{p}.mp3").is_file():
                    warn(f"no recording for tone syllable {p}; the app will use text-to-speech")
            summary.append(f"audio/syllables     {syllables} files, {human_size(tree_size(syllables_dir))}")
            info("Collecting word recordings ...")
            words = build_words(course, repo, cache, words_dir, syllables_dir, args.tts,
                                args.word_levels, args.human_levels, args.tts_max_minutes)
            summary.append(f"audio/words         {words.human} recorded + {words.tts} TTS "
                           f"({words.left} course texts left to the phone), {human_size(tree_size(words_dir))}")
            summary.append(f"  HSK words         {words.hsk_human} recorded + {words.hsk_tts} TTS "
                           f"of {words.hsk} wanted (levels 1-{args.word_levels}, recordings 1-{args.human_levels})")

        if not args.skip_images:
            images_dir = out / "images"
            info("Fetching emoji images ...")
            images = build_images(list(course.images), cache, images_dir)
            summary.append(f"images              {images}/{len(course.images)} files, {human_size(tree_size(images_dir))}")
        if args.web_fonts:
            info("Building web fonts ...")
            summary += build_web_fonts(cache, out / "fonts", args.course_dir.resolve().parent, out / "cedict.tsv")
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
