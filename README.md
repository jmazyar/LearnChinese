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
- [Review](#review)
- [Writing characters](#writing-characters)
- [Tools](#tools)
- [Offline content & credits](#offline-content--credits)
- [Adding lessons](#adding-lessons)
- [Building & releases](#building--releases)
- [Release signing setup](#release-signing-setup)
- [Project layout](#project-layout)

## Features

- **13 units and 34 lessons** covering HSK 1 and the core of HSK 2: from pinyin and tones for beginners to greetings, numbers, family, food, time, places, daily life, shopping, weather, transport and basic grammar. Each lesson starts with a few short explanation cards and then tests you.
- **Exercises of several kinds:** multiple choice, listening, tone recognition, building sentences from word tiles, and writing characters.
- **Spaced-repetition review** of every word you have learned, so words come back just before you would forget them.
- **Characters tab** for practising characters on their own, stroke by stroke.
- **Tools:** a Chinese to pinyin converter with a word-by-word breakdown, a pinyin to Chinese dictionary search, a converter from tone numbers to tone marks (`ni3 hao3` → `nǐ hǎo`), and a pinyin chart of every syllable with all four tones.
- **Pronunciation audio and pictures** bundled in the app.
- **XP and a daily streak** to keep you going.
- **Completely offline.** No account and no ads; everything is inside the app.

## Download & install

[Download the latest APK](https://github.com/jmazyar/LearnChinese/releases/latest/download/LearnChinese-Android-arm64.apk). The link always downloads the newest version; older versions are under [all releases](https://github.com/jmazyar/LearnChinese/releases).

The app needs Android 8.0 or later on a 64-bit ARM (arm64) phone or tablet, which is almost every device sold in recent years.

Open the downloaded APK to install it. Learn Chinese is not in the Play Store, so your phone may ask you to allow installing apps from your browser or file manager ("Install unknown apps"). Allow it for that app, then go back and tap **Install**. Newer versions install over the old one and keep your progress.

## How lessons work

The **Learn** tab shows the course as a path of units, each with a few lessons. Lessons unlock in order.

1. **Explanation.** A lesson opens with short cards: the character, its pinyin, the English meaning, a picture, and a tip. Each card is read aloud, and the speaker button plays it again.
2. **Exercises.** Then come the tests: pick the meaning, pick what you hear, pick the tone of a syllable, build a sentence from tiles, or write a character.
3. **Feedback.** Every answer is checked straight away, with the correct answer shown if you got it wrong.
4. **XP and streak.** Finishing a lesson earns XP, and finishing at least one lesson a day keeps your streak alive.

Beginners can start with pinyin and the four tones before moving on to characters.

The course has 13 units and 34 lessons, covering HSK 1 and the core of HSK 2:

| Unit | Topics |
| --- | --- |
| Pinyin & Tones | the four tones and the neutral tone |
| Greetings | hello, goodbye, thank you and sorry |
| People | introducing yourself and asking someone's name |
| Numbers | counting from 1 to 99 and talking about age |
| Family | the people in your family |
| Food & Drink | ordering food and drinks |
| Time & Dates | days, dates and the time |
| Places | where people and things are |
| Daily Life | work, study and your day |
| Shopping | prices, counting things and buying what you need |
| Weather & Feelings | the weather and how you feel |
| Getting Around | taxis, trains and planes |
| Can, Did & Whose | what you can do, what you did and what belongs to whom |

## Review

Every word you learn in a lesson goes into your review deck. The **Review** card at the top of the **Learn** tab shows how many words are due today; tap it for a short session of up to 10 words, mixing meaning, character, listening and writing exercises.

Each word is scheduled with spaced repetition. After 1, 2, 3, 4 and 5 correct reviews in a row, it comes back in **1, 3, 7, 16 and 35 days**, and after that at ever longer intervals. A mistake, in a review or in a lesson, sends the word back to a 1-day interval. When nothing is due, the Review card practises your weakest words instead.

## Writing characters

Writing exercises and the **Characters** tab show a character on a practice grid. Trace each stroke in the right order and direction: each correct stroke is drawn in, and after two misses the app hints at the next stroke. **Show me** draws the whole character in order, **Outline** shows or hides the faint guide, and **Restart** starts again.

The stroke shapes and stroke order come from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi).

## Tools

- **Chinese → pinyin:** paste or type Chinese text and get its pinyin with tone marks, split into words with each word's meaning.
- **Pinyin → Chinese:** search the dictionary by pinyin, with or without tones (for example `nihao`, `ni3hao3` or `nǐhǎo`), and find the Chinese words with their meanings.
- **Tone numbers → tone marks:** turns `zhong1 guo2` into `zhōng guó`, and `lv4` into `lǜ`.
- **Pinyin chart:** every Mandarin syllable, grouped by initial. Tap a syllable to hear it in all four tones.

All tools work offline from the bundled dictionary and recordings.

## Offline content & credits

Everything the app needs is inside the APK. The content is prepared in GitHub Actions by `tools/build_content.py` from these open sources:

- **Dictionary:** [CC-CEDICT](https://cc-cedict.org/), licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Stroke shapes and order:** [Make Me a Hanzi](https://github.com/skishore/makemeahanzi). Its `graphics.txt` is derived from Arphic fonts and is under the [Arphic Public License](https://github.com/skishore/makemeahanzi/blob/master/APL/english/ARPHICPL.TXT).
- **Syllable recordings:** Audio-CMN (CCBYSA-4.0, 2015), Chen Wang, Yue Tan, Nicolas Vion, Hugo Pierre Lopez.
- **Generated speech** for words and sentences: [Piper](https://github.com/rhasspy/piper) with the `zh_CN-chaowen` voice, trained on a CC0 dataset.
- **Pictures:** [Google Noto Emoji](https://github.com/googlefonts/noto-emoji), licensed [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0).

Because CC-CEDICT and Audio-CMN are share-alike, the bundled content is therefore distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Adding lessons

Lessons are JSON files in [`app/src/main/assets/course/`](app/src/main/assets/course). `course.json` lists the units and their lessons in order:

```json
{
  "units": [
    {
      "id": "greetings",
      "title": "Greetings",
      "description": "Say hello and goodbye",
      "lessons": [
        { "id": "greetings-1", "title": "Hello", "file": "greetings-1.json" }
      ]
    }
  ]
}
```

Each lesson file has an `id`, a `title`, optional `intro` cards and a list of `exercises`:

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

An intro card's `image` is an emoji or an asset path, and `audio` is an optional asset path. Every field of a card is optional.

Each exercise has a `type`, one of:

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

Audio is found automatically when it is not given: words and sentences from `generated/audio/words/<hanzi>`, and single syllables from `generated/audio/syllables/<pinyin>` (numbered, with ü written as `v`, for example `lv4`). Without a recording, the phone's text-to-speech speaks the text. New words used in lessons get generated speech the next time the workflow runs.

## Building & releases

Everything is built and tested in GitHub Actions; nothing has to be built locally. The single workflow, [`.github/workflows/build.yml`](.github/workflows/build.yml), runs on every push and pull request:

1. **Test:** builds the offline content with `tools/build_content.py`, then runs Android lint and the unit tests. Reports are uploaded if something fails.
2. **Release** (opt-in, on `main` only): builds the release APK and app bundle and publishes them as a new GitHub release, version `0.1.<run number>`. The APK is always named `LearnChinese-Android-arm64.apk`, so the [download link](https://github.com/jmazyar/LearnChinese/releases/latest/download/LearnChinese-Android-arm64.apk) always points to the newest one.

Releases are opt-in. A push to `main` is only tested unless its commit message contains `[release]`:

```sh
git commit -m "Add family lessons [release]"
```

You can also release the current `main` by starting the workflow by hand: **Actions → Build → Run workflow**. Pull requests are tested but never released. To skip CI entirely, put `[skip ci]` in the commit message.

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
> Keep `release.jks` and its passwords safe and out of git. A lost key cannot be replaced: phones with the app would have to uninstall it (losing progress) to install a version signed with a new key. Without these secrets, releases are signed with a debug key and the workflow shows a warning.

## Project layout

```
app/src/main/kotlin/          the app: 9 Kotlin files in one package
app/src/main/assets/course/   course and lesson JSON
tools/build_content.py        builds the dictionary, strokes, audio and pictures in CI
.github/workflows/build.yml   tests and releases
```
