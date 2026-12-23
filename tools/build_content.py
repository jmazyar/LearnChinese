#!/usr/bin/env python3
"""Validate the course and build the generated assets of the app.

Runs in GitHub Actions before Gradle. Everything it writes goes to
app/src/main/assets/generated/ (git-ignored):

  cedict.tsv                       CC-CEDICT, `traditional<TAB>simplified<TAB>pinyin<TAB>definitions`
  strokes.json                     Make Me a Hanzi stroke outlines and medians per character
  audio/syllables/<pinyin>.mp3     audio-cmn syllable recordings (`ma3`, `lv4`, neutral tone 5)
  audio/words/<chinese>.mp3        audio-cmn HSK recordings (24 kbps), or Piper TTS with --tts
  images/<codepoints>.png          Noto Emoji pictures for the lesson emoji (`1f434.png`), 256 px

Sources and licences:
  CC-CEDICT        https://www.mdbg.net/chinese/dictionary?page=cedict    CC BY-SA 4.0
  Make Me a Hanzi  https://github.com/skishore/makemeahanzi               LGPL / Arphic Public License
  audio-cmn        https://github.com/hugolpz/audio-cmn                   CC BY-SA 4.0
  Noto Emoji       https://github.com/googlefonts/noto-emoji              Apache-2.0 (flags: public domain)
  Piper voice      zh_CN-chaowen-medium (rhasspy/piper-voices)

The course is validated first; problems are printed as `::error::` lines and the script exits 1.
Downloads are cached in --cache-dir so CI can restore them between runs; CC-CEDICT is downloaded
again when the cached copy is older than --dictionary-max-age days. Outputs that did not change
are left untouched, so running the script twice does no work the second time.

Standard library only, plus the optional packages in tools/requirements.txt:
  Pillow           downscales and compresses the pictures (otherwise the 512 px originals are copied)
  imageio-ffmpeg   an ffmpeg binary for --tts when ffmpeg is not on the PATH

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
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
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
HSK_AUDIO_URL = "https://raw.githubusercontent.com/hugolpz/audio-cmn/master/24k-abr/hsk/cmn-{}.mp3"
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


def emoji_codepoints(emoji: str) -> list[int]:
    """Codepoints of an emoji without variation selector 16, as emojiFileName() in MainActivity.kt."""
    return [ord(ch) for ch in emoji if ord(ch) != 0xFE0F]


def emoji_file_name(emoji: str) -> str:
    """`🐴` -> `1f434`, `🇨🇳` -> `1f1e8-1f1f3`; must match emojiFileName() in MainActivity.kt."""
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


# ---------------------------------------------------------------- syllable audio

def build_syllables(cache: Path, out_dir: Path, neutral: set[str]) -> int:
    """Copies the audio-cmn syllable recordings, `cmn-ma3.mp3` -> `ma3.mp3`."""
    repo = cache / "audio-cmn"
    src = repo / AUDIO_CMN_SYLLABLES
    if not src.is_dir() or not any(src.glob("cmn-*.mp3")):
        last: Exception | None = None
        for attempt in range(1, RETRIES + 1):
            shutil.rmtree(repo, ignore_errors=True)
            try:
                run(["git", "clone", "--quiet", "--depth", "1", "--filter=blob:none", "--sparse",
                     "--branch", "master", AUDIO_CMN_GIT, str(repo)], timeout=600)
                run(["git", "-C", str(repo), "sparse-checkout", "set", AUDIO_CMN_SYLLABLES], timeout=600)
                break
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
                last = e
                time.sleep(2 * attempt)
        else:
            raise BuildError(f"could not clone {AUDIO_CMN_GIT}: {last}")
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

PIPER_HELPER = r"""
import json, sys, wave
job = json.load(open(sys.argv[1], encoding="utf-8"))
try:
    from piper_tts import PiperVoice
except ImportError:
    from piper import PiperVoice
try:
    voice = PiperVoice.load(job["model"], download_dir=job["download_dir"])
except TypeError:
    voice = PiperVoice.load(job["model"])
for item in job["items"]:
    try:
        with wave.open(item["wav"], "wb") as w:
            if hasattr(voice, "synthesize_wav"):
                voice.synthesize_wav(item["text"], w)
            else:
                voice.synthesize(item["text"], w)
    except Exception as e:
        print("::warning::TTS failed for %s: %s" % (item["text"], e), flush=True)
"""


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


def synthesize(texts: list[str], cache: Path) -> dict[str, Path]:
    """Piper TTS for [texts]; returns the MP3s it made. Every failure is only a warning."""
    cache = cache.resolve()  # the helper runs in another working directory
    tts_dir = cache / "tts"
    done = {t: tts_dir / tts_cache_name(t) for t in texts if (tts_dir / tts_cache_name(t)).is_file()}
    todo = [t for t in texts if t not in done]
    if not todo:
        return done
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        warn("ffmpeg not found (install it or `pip install imageio-ffmpeg`); skipping text-to-speech")
        return done
    info(f"Synthesizing {len(todo)} text(s) with Piper ...")
    try:
        run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", PIPER_PACKAGE],
            timeout=900)
        piper = cache / "piper"
        model = piper / f"{PIPER_VOICE}.onnx"
        fetch(PIPER_VOICE_URL + ".onnx", model)
        fetch(PIPER_VOICE_URL + ".onnx.json", piper / f"{PIPER_VOICE}.onnx.json")
    except subprocess.CalledProcessError as e:
        warn(f"Piper TTS unavailable: pip install failed with exit code {e.returncode}")
        return done
    except (subprocess.TimeoutExpired, BuildError) as e:
        warn(f"Piper TTS unavailable: {e}")
        return done
    tts_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        items = [{"text": t, "wav": str(Path(tmp) / f"{i}.wav")} for i, t in enumerate(todo)]
        job = Path(tmp) / "job.json"
        job.write_text(json.dumps({"model": str(model), "download_dir": str(piper), "items": items}), encoding="utf-8")
        env = dict(os.environ, HF_HOME=str(cache / "huggingface"))
        try:
            run([sys.executable, "-c", PIPER_HELPER, str(job)], env=env, cwd=piper, timeout=3600)
        except subprocess.CalledProcessError as e:
            warn(f"Piper TTS failed with exit code {e.returncode}; see the log above")
        except subprocess.TimeoutExpired:
            warn("Piper TTS timed out")

        def encode(item: dict) -> tuple[str, Path | None]:
            wav = Path(item["wav"])
            if not wav.is_file() or wav.stat().st_size < 1000:
                return item["text"], None
            target = tts_dir / tts_cache_name(item["text"])
            part = target.with_name(target.name + ".part.mp3")
            try:
                run([ffmpeg, "-y", "-loglevel", "error", "-i", str(wav), "-ac", "1", "-b:a", TTS_BITRATE, str(part)],
                    timeout=120)
                part.replace(target)
                return item["text"], target
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
                warn(f"ffmpeg failed for {item['text']}: {e}")
                part.unlink(missing_ok=True)
                return item["text"], None

        with ThreadPoolExecutor(os.cpu_count() or 2) as pool:
            for text, mp3 in pool.map(encode, items):
                if mp3 is not None:
                    done[text] = mp3
    return done


def safe_file_name(text: str) -> bool:
    return not any(c in text for c in "/\\\0") and text not in (".", "..") and len(text.encode()) <= 200


def build_words(course: CourseInfo, cache: Path, out_dir: Path, syllable_dir: Path, use_tts: bool) -> tuple[int, int, int]:
    """Word recordings; returns (human, tts, left to the app)."""
    has_syllables = syllable_dir.is_dir() and any(syllable_dir.glob("*.mp3"))
    texts = []
    for text in course.spoken:
        if not safe_file_name(text):
            warn(f"cannot store audio for {text!r}; the app will use text-to-speech")
        elif text in course.tone_only and has_syllables:
            continue  # the tone exercise plays the exact syllable recording instead
        else:
            texts.append(text)
    out_dir.mkdir(parents=True, exist_ok=True)
    hsk = cache / "hsk-24k"

    def human(text: str) -> Path | None:
        cached = hsk / f"{text}.mp3"
        return cached if fetch(HSK_AUDIO_URL.format(urllib.parse.quote(text, safe="")), cached, optional=True) else None

    with ThreadPoolExecutor(WORKERS) as pool:
        recorded = {t: mp3 for t, mp3 in zip(texts, pool.map(human, texts)) if mp3 is not None}
    rest = [t for t in texts if t not in recorded]
    made = synthesize(rest, cache) if use_tts and rest else {}
    for text, mp3 in (recorded | made).items():
        sync_file(mp3, out_dir / f"{text}.mp3")
    prune(out_dir, {f"{t}.mp3" for t in recorded | made})
    return len(recorded), len(made), len(course.spoken) - len(recorded) - len(made)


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
    steps.add_argument("--skip-images", action="store_true", help="do not build images")
    steps.add_argument("--dictionary-max-age", type=float, default=DICTIONARY_MAX_AGE_DAYS, metavar="DAYS",
                       help=f"download CC-CEDICT again when the cached copy is older (default: {DICTIONARY_MAX_AGE_DAYS})")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    started = time.monotonic()
    validator = Validator(args.course_dir.resolve())
    course = validator.run()
    if validator.errors:
        print(f"Course validation failed with {validator.errors} error(s).")
        return 1
    info(f"Course OK: {course.lessons} lessons, {course.exercises} exercises, {len(course.chars)} characters, "
         f"{len(course.write_chars)} to write, {len(course.spoken)} spoken texts, {len(course.images)} images, "
         f"{len(course.tone_pinyin)} tone syllables.")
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
            info("Copying syllable recordings ...")
            syllables = build_syllables(cache, syllables_dir, neutral)
            for p in course.tone_pinyin:
                if not (syllables_dir / f"{p}.mp3").is_file():
                    warn(f"no recording for tone syllable {p}; the app will use text-to-speech")
            summary.append(f"audio/syllables     {syllables} files, {human_size(tree_size(syllables_dir))}")
            info("Collecting word recordings ...")
            human, tts, left = build_words(course, cache, words_dir, syllables_dir, args.tts)
            summary.append(f"audio/words         {human} recorded + {tts} TTS ({left} left to the phone), "
                           f"{human_size(tree_size(words_dir))}")

        if not args.skip_images:
            images_dir = out / "images"
            info("Fetching emoji images ...")
            images = build_images(list(course.images), cache, images_dir)
            summary.append(f"images              {images}/{len(course.images)} files, {human_size(tree_size(images_dir))}")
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
