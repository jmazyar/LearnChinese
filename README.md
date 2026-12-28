# <img src="docs/icon.svg" width="36" height="36" alt="" align="top"> Learn Chinese

Learn Chinese is an offline Android app for learning Mandarin, with short lessons, listening and tone practice, and stroke-by-stroke character writing. It is created by Javad Mazyar and built with [Kotlin](https://kotlinlang.org/) and [Jetpack Compose](https://developer.android.com/compose).

[![Latest release](https://img.shields.io/github/v/release/jmazyar/LearnChinese?label=latest%20release&logo=github&sort=semver)](https://github.com/jmazyar/LearnChinese/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/jmazyar/LearnChinese/total?logo=github)](https://github.com/jmazyar/LearnChinese/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/jmazyar/LearnChinese/build.yml?branch=main&logo=githubactions&logoColor=white&label=build)](https://github.com/jmazyar/LearnChinese/actions/workflows/build.yml)
[![Built with Kotlin](https://img.shields.io/badge/built%20with-Kotlin-7F52FF?logo=kotlin&logoColor=white)](https://kotlinlang.org/)
[![Built with Jetpack Compose](https://img.shields.io/badge/built%20with-Jetpack%20Compose-4285F4?logo=jetpackcompose&logoColor=white)](https://developer.android.com/compose)
[![Android 8.0+ arm64](https://img.shields.io/badge/Android-8.0%2B%20%C2%B7%20arm64-3DDC84?logo=android&logoColor=white)](#download--install)

<p align="center">
  <a href="https://github.com/jmazyar/LearnChinese/releases/latest/download/LearnChinese-Android-arm64.apk"><img alt="Download APK" src="https://img.shields.io/badge/Download%20APK-3DDC84?style=for-the-badge&logo=android&logoColor=white"></a>
</p>

<p align="center">
  <a href="https://github.com/sponsors/jmazyar"><img alt="Sponsor" src="https://img.shields.io/badge/Sponsor-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white"></a>
  <a href="https://paypal.me/JMazyar"><img alt="Donate with PayPal" src="https://img.shields.io/badge/PayPal-003087?style=for-the-badge&logo=paypal&logoColor=white"></a>
</p>

<!--
Screenshots: add them under docs/screenshots/ and uncomment.
<p align="center">
  <img src="docs/screenshots/home.png" height="480" alt="The course path with units and lessons">
  <img src="docs/screenshots/lesson.png" height="480" alt="A listening exercise">
  <img src="docs/screenshots/writing.png" height="480" alt="Writing a character stroke by stroke">
</p>
-->

## Contents

- [Features](#features)
- [Download & install](#download--install)
- [How lessons work](#how-lessons-work)
  - [Levels and units](#levels-and-units)
  - [Inside a lesson](#inside-a-lesson)
  - [Coming back to a lesson](#coming-back-to-a-lesson)
- [Review](#review)
- [Characters and pinyin](#characters-and-pinyin)
- [Dictionary](#dictionary)
- [Offline content & credits](#offline-content--credits)
- [Adding lessons](#adding-lessons)
- [Building & releases](#building--releases)
  - [Building the content locally](#building-the-content-locally)
- [Release signing setup](#release-signing-setup)
- [Project layout](#project-layout)

## Features

- **34 units and 93 lessons in five levels:** Beginner (HSK 1), Elementary (HSK 1–2), Pre-intermediate (HSK 2–3), Intermediate (HSK 3–4) and Upper-intermediate (HSK 4–5), from pinyin and tones to greetings, numbers, family, food, time, places, daily life, shopping, travel, hobbies, health, comparisons, plans and linking ideas, then work, opinions, city life, telling stories, culture, the news, the environment, technology and debating.
- **Vocabulary and grammar together.** New words and short grammar tips are taught right before the exercises that use them.
- **Start at your level.** The first lesson of every level is open, so if you already know some Chinese you can skip ahead.
- **Exercises of several kinds:** multiple choice, listening, tone recognition, building sentences from word tiles, and writing characters, with a 💡 hint when you are stuck and feedback after each answer.
- **Pick up where you left off.** An unfinished lesson continues where you closed it; a finished one can be practised again or browsed step by step, back and forward.
- **Stories tab:** 25 short dialogues and stories (5 per level) for reading and listening practice. Show or hide pinyin and English, play a line or the whole story, tap any word for its meaning (and ⭐ save it to your reviews), then answer three comprehension questions.
- **Picture words** (in the Stories tab): a picture dictionary of about 260 everyday words in 15 topics (numbers, animals, food and drink, fruit and vegetables, the home, transport, clothes, the body, family, weather and nature, colours, places, school and office, sports and hobbies, jobs). Tap a picture to hear the word and ⭐ save it to your reviews; each topic has a 10-round quiz ("Which picture is 猫?" and "What is this?").
- **Spaced-repetition review** of every word you have learned, so words come back just before you would forget them.
- **Characters tab** with a pinyin guide for beginners (tones, initials, finals, spelling rules, listening quizzes and a pinyin chart of every syllable with all four tones), stroke-by-stroke writing practice, and a converter from tone numbers to tone marks (`ni3 hao3` → `nǐ hǎo`).
- **Dictionary tab:** search as you type in Chinese characters (with a word-by-word breakdown), pinyin with or without tones, or English, and ⭐ save words to practise them in your reviews.
- **Pronunciation audio, pictures and answer sounds** bundled in the app; sound effects can be switched off.
- **XP levels and a daily streak** to keep you going; your level and XP bar are shown at the top of the Learn tab.
- **Completely offline.** No account and no ads; everything is inside the app.

## Download & install

[Download the latest APK](https://github.com/jmazyar/LearnChinese/releases/latest/download/LearnChinese-Android-arm64.apk). The link always downloads the newest version; older versions are under [all releases](https://github.com/jmazyar/LearnChinese/releases).

The app needs Android 8.0 or later on a 64-bit ARM (arm64) phone or tablet, which is almost every device sold in recent years.

Open the downloaded APK to install it. Learn Chinese is not in the Play Store, so your phone may ask you to allow installing apps from your browser or file manager ("Install unknown apps"). Allow it for that app, then go back and tap **Install**. Newer versions install over the old one and keep your progress.

## How lessons work

### Levels and units

The **Learn** tab shows the course in five levels: **Beginner** (HSK 1), **Elementary** (HSK 1–2), **Pre-intermediate** (HSK 2–3), **Intermediate** (HSK 3–4) and **Upper-intermediate** (HSK 4–5). Pick a level at the top to see its path of units, each with a few lessons, and how many of its lessons you have finished. Within a level, lessons unlock in order. The first lesson of every level is always open, so if you already know the basics you can start at a later level instead of at the beginning. Beginners can start with pinyin and the four tones before moving on to characters.

| Level | Unit | Topics |
| --- | --- | --- |
| Beginner | Start Here | how Chinese works, pinyin basics and your first characters |
| Beginner | Pinyin & Tones | hear and say the four tones and the neutral tone |
| Beginner | Greetings | say hello, goodbye, thank you and sorry |
| Beginner | People | introduce yourself and ask someone's name |
| Beginner | Numbers | count from 1 to 99 and talk about age |
| Beginner | Family | talk about the people in your family |
| Beginner | Food & Drink | order food and drinks and say what you'd like |
| Elementary | Time & Dates | talk about days, dates and the time |
| Elementary | Places | say where people and things are |
| Elementary | Daily Life | talk about work, study and your day |
| Elementary | Shopping | ask prices, count things and buy what you need |
| Elementary | Weather & Feelings | talk about the weather and how you feel |
| Elementary | Getting Around | take taxis, trains and planes |
| Elementary | Can, Did & Whose | say what you can do, what you did and what belongs to whom |
| Pre-intermediate | Hobbies & Sports | say what you like doing in your free time |
| Pre-intermediate | Describing Things | sizes, colours and what people and things look like |
| Pre-intermediate | Health & Body | say what hurts and talk to the doctor |
| Pre-intermediate | School & Work | exams, questions, introductions and help at work |
| Pre-intermediate | Comparisons | say what's faster, better or the same, and ask “A or B?” |
| Pre-intermediate | Experiences & Plans | say what you have done before and what you are going to do |
| Pre-intermediate | Directions & Travel | ask the way, and get to the airport and your hotel |
| Pre-intermediate | How, Why & Although | say how well you do things and join ideas with because, so and although |
| Intermediate | Work & Jobs | look for a job, talk about the office, and say what you're doing and in which order |
| Intermediate | Study & Exams | homework and mistakes, saying what you can and can't understand, and getting better and better |
| Intermediate | Feelings & Opinions | give your opinion, agree and disagree, talk about worries, and say what happens if… |
| Intermediate | City Life & Services | change money at the bank, send parcels, and rent and repair a flat |
| Intermediate | The Past & Telling Stories | say what just happened, tell a story in order, and use 一…就…, 就 and 才 |
| Intermediate | 把, 被 & Comparisons | put things somewhere with 把, say what was done with 被, and compare with 没有… and 除了 |
| Upper-intermediate | Culture & Festivals | Chinese festivals, family customs and good manners |
| Upper-intermediate | News & Society | read the news, talk about what happened and how society is changing |
| Upper-intermediate | The Environment | pollution, climate change and what everyone can do to protect the planet |
| Upper-intermediate | Technology & the Internet | life online, phones and apps, and the pros and cons of technology |
| Upper-intermediate | Health & Lifestyle | healthy habits, stress and balance, and choosing where and how to live |
| Upper-intermediate | Debating & Nuance | give opinions, push back politely and say exactly how sure you are |

### Inside a lesson

1. **Learn a word or a pattern.** A card shows the characters, pinyin, English meaning, a picture and a tip, and reads them aloud; the speaker button plays them again. Grammar tips come the same way, right before the exercises that use them.
2. **Practise it.** Pick the meaning, pick what you hear, pick the tone of a syllable, build a sentence from tiles, or write a character. The first time you meet a kind of exercise, a short "How this works" card explains it. Tap **💡 Hint** to see the word's card again.
3. **Feedback.** Every answer is checked straight away, with the right answer and, where the lesson has one, a short explanation. A wrong answer comes back at the end of the lesson.
4. **XP and streak.** Finishing a lesson earns XP, and finishing at least one lesson a day keeps your streak alive.

The arrows at the top go back to earlier steps and forward again, and **Start over** restarts the lesson. Answer sounds can be switched on or off with the speaker icon. The "How this works" tips can be shown again from the About page in the **Dictionary** tab. The system back button asks before leaving a lesson in progress.

### Coming back to a lesson

Close a lesson at any time: your place is saved, and opening the lesson again continues from there. Tapping a finished lesson offers three choices:

- **Continue practice** picks up an unfinished practice run where you left it.
- **Practise again** starts a new run.
- **Browse lesson** walks through every card and exercise with the answers shown, back and forward, without changing your progress.

## Review

Every word you learn in a lesson goes into your review deck. The **Review** card at the top of the **Learn** tab shows how many words are due today; tap it for a short session of up to 10 words, mixing meaning, character, listening and writing exercises.

Each word is scheduled with spaced repetition. After 1, 2, 3, 4 and 5 correct reviews in a row, it comes back in **1, 3, 7, 16 and 35 days**, and after that at ever longer intervals. A mistake, in a review or in a lesson, sends the word back to a 1-day interval. When nothing is due, the Review card practises your weakest words instead.

## Characters and pinyin

The **Characters** tab has three parts:

- **Pinyin:** a guide for beginners to the sounds of Mandarin: what pinyin is, the four tones and the neutral tone (with pitch drawings), initials and finals with English sound hints, the spelling rules, short "Test your ears" listening quizzes, and the full pinyin chart. Every example can be played.
- **汉字:** a grid of characters to practise writing on their own.
- **ni3 → nǐ:** type pinyin with tone numbers and see it with tone marks: `zhong1 guo2` becomes `zhōng guó`, and `lv4` becomes `lǜ`. Below it, how the numbers map to tones, how to type ü and where the mark goes.

Writing exercises and the writing practice show a character on a practice grid. Trace each stroke in the right order and direction: each correct stroke is drawn in, and after two misses the app hints at the next stroke. **Show me** draws the whole character in order, **Outline** shows or hides the faint guide, and **Restart** starts again.

The stroke shapes and stroke order come from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi).

## Dictionary

- **Search as you type:** results appear while you type, so `niha` already finds 你好. Search by pinyin with or without tones (`nihao`, `ni3hao3` or `nǐhǎo`), by English (`hello`, or the start of a word such as `appl`), or by Chinese characters.
- **Chinese → pinyin:** paste or type Chinese text and get its pinyin with tone marks, split into words with each word's meaning.
- **Saved words:** tap ☆ on a word to save it; saved words come up in your reviews and are listed under **Saved**.

The dictionary works offline from the bundled CC-CEDICT data and recordings: about 4,200 common words (the new HSK 1–5 lists) can be played, most of them recorded by native speakers and the rest as generated speech. The **About** page shows the version, the credits and links to the source code.

## Offline content & credits

Everything the app needs is inside the APK. The content is prepared in GitHub Actions by [`tools/build_content.py`](tools/build_content.py) from these open sources:

| Content | Source | Licence |
| --- | --- | --- |
| Dictionary (Dictionary tab) | [CC-CEDICT](https://cc-cedict.org/), via [MDBG](https://www.mdbg.net/chinese/dictionary?page=cedict) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| Stroke shapes and order | [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) by Shaunak Kishore; `graphics.txt` is derived from Arphic fonts | [Arphic Public License](https://github.com/skishore/makemeahanzi/blob/master/APL/english/ARPHICPL.TXT) |
| Syllable recordings, and word recordings for the course and the HSK words | [Audio-CMN](https://github.com/hugolpz/audio-cmn) (2015), Chen Wang, Yue Tan, Nicolas Vion, Hugo Pierre Lopez | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| Generated speech for course texts and HSK 1–5 words without a recording | [Piper](https://github.com/OHF-Voice/piper1-gpl) with the [`zh_CN-chaowen-medium`](https://huggingface.co/rhasspy/piper-voices/tree/main/zh/zh_CN/chaowen/medium) voice, trained on a CC0 dataset | see the voice's model card |
| Choice of which dictionary words get audio (the lists themselves are not bundled) | New HSK (3.0) word lists from [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary) by drkameleon | [MIT](https://github.com/drkameleon/complete-hsk-vocabulary/blob/main/LICENSE) |
| Pictures | [Google Noto Emoji](https://github.com/googlefonts/noto-emoji); flags from its `third_party/region-flags` | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0); flags public domain |

Answer sound effects are synthesized in the app, so they need no files. Because CC-CEDICT and Audio-CMN are share-alike, the bundled content is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Adding lessons

Lessons are JSON files in [`app/src/main/assets/course/`](app/src/main/assets/course). `course.json` lists the levels, then the units and their lessons in order. Each unit names its `level`, and units are listed level by level:

```json
{
  "levels": [
    { "id": "beginner", "title": "Beginner", "subtitle": "HSK 1", "description": "Pinyin, tones and your first words" }
  ],
  "units": [
    {
      "id": "greetings",
      "title": "Greetings",
      "level": "beginner",
      "description": "Say hello and goodbye",
      "lessons": [
        { "id": "greetings-1", "title": "Hello", "file": "greetings-1.json" }
      ]
    }
  ]
}
```

Each lesson file has an `id`, a `title`, optional `intro` cards and a list of `exercises`. Every lesson should teach both new words and at least one grammar point:

```json
{
  "id": "greetings-1",
  "title": "Hello",
  "intro": [
    { "hanzi": "你好", "pinyin": "nǐ hǎo", "english": "hello", "image": "👋", "note": "The most common greeting." }
  ],
  "exercises": [ ... ]
}
```

An intro card's `image` is an emoji or an asset path, and `audio` is an optional asset path. Every field of a card is optional; a grammar tip is usually a card with only an `image` (such as 💡) and a `note` that explains the pattern. Word cards are taught right before the first exercise that uses them.

Each exercise has a `type`, one of the five below. Every exercise may also have an `explain` note, shown after the answer.

**`choice`** — pick the right option. `answer` is the index of the correct option. `pinyin`, `image`, `speak`, `audio` and `instruction` are optional.

```json
{ "type": "choice", "prompt": "你好", "pinyin": "nǐ hǎo", "options": ["hello", "thank you", "goodbye"], "answer": 0 }
```

**`listen`** — hear `speak` and pick it. `audio` and `instruction` are optional.

```json
{ "type": "listen", "speak": "谢谢", "options": ["你好", "谢谢", "再见"], "answer": 1 }
```

**`tone`** — hear a syllable and pick its tone. `pinyin` is numbered; `hanzi` and `audio` are optional.

```json
{ "type": "tone", "pinyin": "ma3", "hanzi": "马" }
```

**`arrange`** — build the sentence for `english` from tiles. `answer` is the tiles in order; `distractors` are optional extra tiles.

```json
{ "type": "arrange", "english": "I am a student", "answer": ["我", "是", "学生"], "distractors": ["你", "不"] }
```

**`write`** — write a character stroke by stroke. `pinyin` and `english` are optional.

```json
{ "type": "write", "character": "人", "pinyin": "rén", "english": "person" }
```

Audio is found automatically when it is not given: words and sentences from `generated/audio/words/<hanzi>`, and single syllables from `generated/audio/syllables/<pinyin>` (numbered, with ü written as `v`, for example `lv4`). Without a recording, the phone's text-to-speech speaks the text. New words used in lessons get a recording or generated speech the next time the workflow runs.

Check your changes with `python3 tools/build_content.py --validate-only`; CI runs the same validation and shows each problem on the file it is in.

## Building & releases

Everything is built and tested in GitHub Actions; nothing has to be built locally. The single workflow, [`.github/workflows/build.yml`](.github/workflows/build.yml), runs on every push to `main` and every pull request:

1. **Test:** validates the course and builds the offline content with `tools/build_content.py` (downloads are cached between runs, so only new words are fetched or synthesized), then runs Android lint and the unit tests. Reports are uploaded if something fails.
2. **Release** (opt-in, on `main` only): reuses the content from the test job, builds the release APK and app bundle, and publishes them as a new GitHub release, version `0.1.<run number>`. The APK is always named `LearnChinese-Android-arm64.apk`, so the [download link](https://github.com/jmazyar/LearnChinese/releases/latest/download/LearnChinese-Android-arm64.apk) always points to the newest one.

Releases are opt-in. A push to `main` is only tested unless its commit message contains `[release]`:

```sh
git commit -m "Add family lessons [release]"
```

To build an APK for testing **without** a release or a new version, use `[build]` instead:

```sh
git commit -m "Try the new quiz [build]"
```

The test APK (version name `test-<run number>`, signed like releases, so it installs over the app) is attached to the workflow run: open the run under **Actions** and download it from **Artifacts** (kept for 14 days). It does not change the latest release or the download link.

You can also start the workflow by hand: **Actions → Build → Run workflow**, and choose **release** or **apk only (no release)**. Pull requests are tested but never released. To skip CI entirely, put `[skip ci]` in the commit message.

The repository has no Gradle wrapper on purpose: CI installs Gradle 8.11.1 with [`gradle/actions/setup-gradle`](https://github.com/gradle/actions). To build locally, use Gradle 8.11.1, JDK 17 and the Android SDK (API 35), for example `gradle lintDebug testDebugUnitTest assembleDebug` after building the content.

### Building the content locally

The generated content (`app/src/main/assets/generated/`) is not in git. To build it, use Python 3.10 or later:

```sh
pip install -r tools/requirements.txt          # Pillow and a bundled ffmpeg (both optional)
python3 tools/build_content.py                 # dictionary, strokes, recordings and pictures
python3 tools/build_content.py --tts           # also generate speech for words without a recording
python3 tools/build_content.py --help          # all options
```

Downloads are cached in `.cache/content/`, and outputs that did not change are left alone, so a second run is quick. Without the content the app still runs: the phone's text-to-speech speaks the words, emoji are drawn as text, and the tools say the dictionary is missing.

## Release signing setup

Android only installs an update over an app signed with the same key. Do this once so every release is signed with your own key:

1. Create a keystore (on any computer with a JDK):

   ```sh
   keytool -genkeypair -v -keystore release.jks -keyalg RSA -keysize 4096 -validity 10000 -alias learnchinese
   base64 -w0 release.jks > release.jks.base64
   ```

2. In the repository, open **Settings → Secrets and variables → Actions** and add four repository secrets:

   | Secret | Value |
   | --- | --- |
   | `KEYSTORE_BASE64` | the contents of `release.jks.base64` |
   | `KEYSTORE_PASSWORD` | the keystore password |
   | `KEY_ALIAS` | `learnchinese` |
   | `KEY_PASSWORD` | the key password |

> [!WARNING]
> Keep `release.jks` and its passwords safe and out of git (`.gitignore` already excludes `*.jks` and `*.jks.base64`). A lost key cannot be replaced: phones with the app would have to uninstall it (losing progress) to install a version signed with a new key. Without these secrets, releases are signed with a debug key and the workflow shows a warning.

## Project layout

```
app/src/main/kotlin/            the app, one package
  MainActivity.kt                 entry point, theme, navigation and shared UI
  HomeScreen.kt                   Learn tab: levels, the unit path and the Review card
  CourseLevels.kt                 levels and lesson unlocking
  LessonScreen.kt                 the lesson screen: cards, exercises, feedback, back/forward
  LessonPlan.kt                   lesson order, "How this works" tips, hints and explanations
  LessonResume.kt                 saving and continuing unfinished lessons
  Review.kt                       spaced-repetition scheduling
  Stories.kt                      Stories tab: stories, picture words and their quizzes
  WritingScreen.kt                Characters tab and the stroke-by-stroke writing pad
  PinyinLearn.kt                  the pinyin guide's screens and the ni3 → nǐ converter
  PinyinChart.kt                  pinyin syllable table and the guide's content
  ToolsScreen.kt                  Dictionary tab, the pinyin chart view and the About page
  Chinese.kt                      pinyin conversion, the dictionary and stroke matching
  Content.kt                      course model, loading, progress, audio and the app container
  Sounds.kt                       synthesized answer sounds
app/src/main/assets/course/     course.json and one JSON file per lesson
app/src/main/res/               launcher icon and themes
app/src/test/kotlin/            unit tests
tools/build_content.py          validates the course and builds the dictionary, strokes, audio and pictures
tools/characters.txt            extra characters for the Characters tab
tools/requirements.txt          optional Python packages for build_content.py
.github/workflows/build.yml     tests and releases
docs/icon.svg                   the app icon used in this README
```
