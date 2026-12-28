package io.github.jmazyar.learnchinese

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// The Pinyin guide for beginners (Characters tab -> Pinyin): tones, initials, finals, spelling
// rules, small listening quizzes and the full chart; and the tone-number converter (Characters tab ->
// ni3 → nǐ). The data lives in PinyinGuide and ToneTyping (PinyinChart.kt).

private fun AudioPlayer.playExample(example: PinyinExample) = play(text = example.marked, syllable = example.numbered)

/** Holds one quiz's question and score; kept above the list so it survives scrolling. */
@Stable
private class QuizState(private val next: () -> PinyinQuestion) {
    var question by mutableStateOf<PinyinQuestion?>(null)
        private set
    var choice by mutableStateOf<PinyinExample?>(null)
        private set
    var right by mutableIntStateOf(0)
        private set
    var asked by mutableIntStateOf(0)
        private set

    fun start(): PinyinQuestion = next().also {
        question = it
        choice = null
    }

    /** Records the learner's pick; returns whether it was right, or null if already answered. */
    fun answer(option: PinyinExample): Boolean? {
        val q = question ?: return null
        if (choice != null) return null
        choice = option
        asked++
        return q.isCorrect(option).also { if (it) right++ }
    }
}

@Composable
fun PinyinGuideScreen(container: AppContainer, modifier: Modifier = Modifier) {
    var showChart by rememberSaveable { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val toneQuiz = remember { QuizState { PinyinQuiz.toneQuestion(PinyinGuide.TONE_QUIZ_SPELLINGS) } }
    val initialQuiz = remember {
        QuizState { PinyinQuiz.question(PinyinGuide.INITIAL_GROUPS.map { g -> g.sounds.map { it.example } }) }
    }
    val finalQuiz = remember {
        QuizState { PinyinQuiz.question(PinyinGuide.FINAL_GROUPS.map { g -> g.sounds.map { it.example } }) }
    }

    if (showChart) {
        BackHandler { showChart = false }
        Column(modifier) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { showChart = false }) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back to the guide")
                }
                Text("Pinyin chart", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            }
            PinyinChartView(container.audio, Modifier.weight(1f))
        }
    } else {
        PinyinGuideList(
            container = container,
            listState = listState,
            quizzes = Triple(toneQuiz, initialQuiz, finalQuiz),
            onOpenChart = { showChart = true },
            modifier = modifier,
        )
    }
}

@Composable
private fun PinyinGuideList(
    container: AppContainer,
    listState: LazyListState,
    quizzes: Triple<QuizState, QuizState, QuizState>,
    onOpenChart: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val soundOn by container.progress.soundOn.collectAsState(initial = true)
    val play: (PinyinExample) -> Unit = { container.audio.playExample(it) }
    val onResult: (Boolean) -> Unit = { ok -> if (soundOn) container.sounds.play(if (ok) Sfx.Correct else Sfx.Wrong) }

    LazyColumn(
        modifier,
        state = listState,
        contentPadding = PaddingValues(top = 12.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item { PinyinIntroCard() }
        item {
            OutlinedButton(onClick = onOpenChart, modifier = Modifier.fillMaxWidth()) {
                Text("Jump to the pinyin chart (all syllables)")
                Spacer(Modifier.width(4.dp))
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null)
            }
        }

        item { SectionHeader(1, "Tones", "The same syllable with a different tone is a different word. Tap a card to hear it.") }
        items(PinyinGuide.TONES) { ToneCard(it, onPlay = play) }
        items(PinyinGuide.TONE_RULES) { RuleCard(it, onPlay = play) }
        item { QuizCard("Which tone did you hear?", quizzes.first, play, onResult) }

        item {
            SectionHeader(
                2, "Initials",
                "The consonant at the start of a syllable. Several look like English letters but sound different.",
            )
        }
        PinyinGuide.INITIAL_GROUPS.forEach { group ->
            item { GroupHeader(group) }
            items(group.sounds) { SoundCard(it, onPlay = play) }
        }
        item { QuizCard("Which syllable did you hear?", quizzes.second, play, onResult) }

        item { SectionHeader(3, "Finals", "Everything after the initial: a vowel, maybe with a glide before it or n / ng after it.") }
        PinyinGuide.FINAL_GROUPS.forEach { group ->
            item { GroupHeader(group) }
            items(group.sounds) { SoundCard(it, onPlay = play) }
        }
        item { GroupTitle("Special rules") }
        items(PinyinGuide.FINAL_RULES) { RuleCard(it, onPlay = play) }
        item { QuizCard("Which syllable did you hear?", quizzes.third, play, onResult) }

        item { SectionHeader(4, "Spelling rules", "How i, u and ü are written when a syllable has no initial.") }
        item { ZeroInitialCard() }
        items(PinyinGuide.SPELLING_RULES) { RuleCard(it, onPlay = play) }

        item { SectionHeader(5, "Full chart", "Every syllable of Mandarin in one table.") }
        item { ChartLinkCard(onOpenChart) }
    }
}

/** Pinyin with its tone-marked vowels in the primary colour. */
@Composable
private fun PinyinText(text: String, fontSize: TextUnit, modifier: Modifier = Modifier, fontWeight: FontWeight = FontWeight.Bold) {
    val accent = MaterialTheme.colorScheme.primary
    val styled = remember(text, accent) { toneColored(text, accent) }
    Text(styled, fontSize = fontSize, fontWeight = fontWeight, modifier = modifier)
}

private fun toneColored(text: String, accent: Color): AnnotatedString = buildAnnotatedString {
    for (c in text) {
        if (Pinyin.isToneMarked(c)) withStyle(SpanStyle(color = accent)) { append(c) } else append(c)
    }
}

@Composable
private fun PinyinIntroCard(modifier: Modifier = Modifier) {
    Card(
        modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text("What is pinyin?", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(6.dp))
            Text(
                "Pinyin writes the sounds of Mandarin with Latin letters. Learn it first: it tells you how to say every character. " +
                    "Each syllable has an initial, a final and a tone.",
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(16.dp))
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PartBox("m", "initial")
                Text("+", fontSize = 22.sp)
                PartBox("a", "final")
                Text("+", fontSize = 22.sp)
                PartBox("ˉ", "tone")
                Text("=", fontSize = 22.sp)
                PartBox("mā", "mother", highlight = true)
            }
        }
    }
}

@Composable
private fun PartBox(text: String, label: String, modifier: Modifier = Modifier, highlight: Boolean = false) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier
                .clip(RoundedCornerShape(12.dp))
                .background(if (highlight) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface)
                .padding(horizontal = 8.dp, vertical = 6.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text,
                fontSize = 26.sp,
                fontWeight = FontWeight.Bold,
                color = if (highlight) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
            )
        }
        Text(label, style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
private fun SectionHeader(number: Int, title: String, subtitle: String, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(top = 20.dp, bottom = 2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(32.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary),
                contentAlignment = Alignment.Center,
            ) {
                Text("$number", color = MaterialTheme.colorScheme.onPrimary, fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.width(12.dp))
            Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(6.dp))
        Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun GroupTitle(title: String, modifier: Modifier = Modifier) {
    Text(
        title,
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.primary,
        modifier = modifier.padding(top = 10.dp),
    )
}

@Composable
private fun GroupHeader(group: GuideGroup, modifier: Modifier = Modifier) {
    Column(modifier) {
        GroupTitle(group.title)
        Text(group.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A drawn pitch line on the 1 (low) to 5 (high) scale; a single level is drawn as a short dot. */
@Composable
private fun PitchContour(contour: List<Int>, modifier: Modifier = Modifier) {
    val line = MaterialTheme.colorScheme.primary
    val guide = MaterialTheme.colorScheme.outlineVariant
    Canvas(modifier) {
        val stroke = 4.dp.toPx()
        val top = stroke
        val bottom = size.height - stroke
        fun y(level: Int) = bottom - (level - 1) / 4f * (bottom - top)
        for (level in listOf(1, 3, 5)) {
            drawLine(guide, Offset(0f, y(level)), Offset(size.width, y(level)), strokeWidth = 1.dp.toPx())
        }
        if (contour.size == 1) {
            drawCircle(line, radius = stroke * 1.3f, center = Offset(size.width / 2, y(contour.first())))
            return@Canvas
        }
        val left = stroke
        val right = size.width - stroke
        val points = contour.mapIndexed { i, level -> Offset(left + i * (right - left) / (contour.size - 1), y(level)) }
        val path = Path().apply {
            moveTo(points[0].x, points[0].y)
            if (points.size == 3) {
                // A quadratic curve that passes through the middle point.
                val (a, m, b) = points
                quadraticTo(m.x, 2 * m.y - (a.y + b.y) / 2, b.x, b.y)
            } else {
                points.drop(1).forEach { lineTo(it.x, it.y) }
            }
        }
        drawPath(path, line, style = Stroke(width = stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

@Composable
private fun ToneCard(tone: ToneInfo, onPlay: (PinyinExample) -> Unit, modifier: Modifier = Modifier) {
    Card(onClick = { onPlay(tone.example) }, modifier = modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            PitchContour(tone.contour, Modifier.size(width = 56.dp, height = 44.dp))
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(tone.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(tone.description, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.width(12.dp))
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                PinyinText(tone.example.marked, fontSize = 32.sp)
                Text("${tone.example.hanzi} ${tone.example.meaning}", style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable
private fun ExampleChip(example: PinyinExample, onPlay: (PinyinExample) -> Unit, modifier: Modifier = Modifier) {
    OutlinedCard(onClick = { onPlay(example) }, modifier = modifier) {
        Column(
            Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            PinyinText(example.marked, fontSize = 22.sp)
            if (example.hanzi.isNotEmpty()) {
                Text("${example.hanzi} ${example.meaning}", style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
            }
        }
    }
}

@Composable
private fun SoundCard(sound: GuideSound, onPlay: (PinyinExample) -> Unit, modifier: Modifier = Modifier) {
    Card(modifier.fillMaxWidth()) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .size(60.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    sound.letter,
                    fontSize = if (sound.letter.length > 3) 20.sp else 28.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                )
            }
            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                Text(sound.sound, style = MaterialTheme.typography.bodyLarge)
                if (sound.note.isNotEmpty()) {
                    Text(sound.note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)
                }
            }
            ExampleChip(sound.example, onPlay)
        }
    }
}

@Composable
private fun RuleCard(rule: GuideRule, onPlay: (PinyinExample) -> Unit, modifier: Modifier = Modifier) {
    OutlinedCard(modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(rule.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(4.dp))
            Text(rule.text, style = MaterialTheme.typography.bodyMedium)
            if (rule.examples.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    rule.examples.forEach { ExampleChip(it, onPlay) }
                }
            }
        }
    }
}

@Composable
private fun ZeroInitialCard(modifier: Modifier = Modifier) {
    val accent = MaterialTheme.colorScheme.primary
    OutlinedCard(modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Final  →  written alone", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            PinyinGuide.zeroInitialSpellings.chunked(3).forEach { row ->
                Row(Modifier.fillMaxWidth()) {
                    row.forEach { (final, spelling) ->
                        Text(
                            buildAnnotatedString {
                                append("$final → ")
                                withStyle(SpanStyle(color = accent, fontWeight = FontWeight.Bold)) { append(spelling) }
                            },
                            fontSize = 17.sp,
                            modifier = Modifier.weight(1f),
                        )
                    }
                    repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun ChartLinkCard(onOpenChart: () -> Unit, modifier: Modifier = Modifier) {
    Card(
        onClick = onOpenChart,
        modifier = modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
    ) {
        Row(Modifier.padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Open the pinyin chart", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text(
                    "All ${PinyinChart.syllables.size} syllables. Tap one to hear its four tones.",
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null)
        }
    }
}

@Composable
private fun QuizCard(
    prompt: String,
    state: QuizState,
    onPlay: (PinyinExample) -> Unit,
    onResult: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    Card(
        modifier.fillMaxWidth().padding(top = 6.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
    ) {
        Column(Modifier.padding(16.dp)) {
            val question = state.question
            if (question == null) {
                Text("Test your ears", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Text("Listen to a syllable and pick what you heard.", style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.height(12.dp))
                Button(onClick = { onPlay(state.start().answer) }) { Text("Quiz me") }
                return@Column
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(prompt, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text("Score ${state.right} / ${state.asked}", style = MaterialTheme.typography.bodySmall)
                }
                SpeakerButton(onClick = { onPlay(question.answer) })
            }
            Spacer(Modifier.height(12.dp))
            val choice = state.choice
            question.options.chunked(2).forEach { row ->
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { option ->
                        val color = when {
                            choice == null -> null
                            question.isCorrect(option) -> AppColors.Correct
                            option == choice -> AppColors.Wrong
                            else -> null
                        }
                        val onClick: () -> Unit = {
                            if (choice == null) state.answer(option)?.let(onResult) else onPlay(option)
                        }
                        val buttonModifier = Modifier.weight(1f).height(64.dp)
                        if (color != null) {
                            Button(
                                onClick = onClick,
                                modifier = buttonModifier,
                                colors = ButtonDefaults.buttonColors(containerColor = color, contentColor = Color.White),
                            ) {
                                Text(option.marked, fontSize = 26.sp, fontWeight = FontWeight.Bold)
                            }
                        } else {
                            OutlinedButton(onClick = onClick, modifier = buttonModifier) {
                                PinyinText(option.marked, fontSize = 26.sp)
                            }
                        }
                    }
                    if (row.size == 1) Spacer(Modifier.weight(1f))
                }
            }
            if (choice != null) {
                Spacer(Modifier.height(8.dp))
                val ok = question.isCorrect(choice)
                Text(
                    if (ok) "Correct!" else "It was ${question.answer.marked}. Tap any option to compare.",
                    color = if (ok) AppColors.Correct else AppColors.Wrong,
                    fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.height(8.dp))
                Button(onClick = { onPlay(state.start().answer) }) { Text("Next") }
            }
        }
    }
}

// ---- Tone typing: numbered pinyin -> tone marks (Characters tab -> ni3 → nǐ) ----

@Composable
fun ToneTypingScreen(container: AppContainer, modifier: Modifier = Modifier) {
    var input by rememberSaveable { mutableStateOf("ni3 hao3") }
    val marked = remember(input) { ToneTyping.convert(input) }
    val syllables = remember(input) { ToneTyping.syllables(input) }
    val play: (PinyinExample) -> Unit = { container.audio.playExample(it) }
    val speak: (String, List<String>) -> Unit = { text, numbered ->
        if (numbered.isNotEmpty()) container.audio.speakWord(text, numbered.joinToString(" "))
    }

    LazyColumn(
        modifier,
        contentPadding = PaddingValues(top = 12.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Text(
                "Type pinyin with a tone number after each syllable and see it with tone marks.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        item {
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                label = { Text("Numbered pinyin, e.g. ni3 hao3 or lv4") },
                singleLine = true,
                trailingIcon = {
                    if (input.isNotEmpty()) IconButton(onClick = { input = "" }) { Icon(Icons.Filled.Clear, contentDescription = "Clear") }
                },
                supportingText = { Text("1 ā   2 á   3 ǎ   4 à   5, 0 or none = neutral   v = ü") },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        item { ToneTypingResult(marked, onPlay = if (syllables.isEmpty()) null else ({ speak(marked, syllables) })) }
        item {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ToneTyping.EXAMPLES.forEach { example ->
                    TypingExampleChip(example) {
                        input = example.typed
                        speak(example.marked, ToneTyping.syllables(example.typed))
                    }
                }
            }
        }

        item { SectionHeader(1, "What the numbers mean", "The number after a syllable is its tone. Tap ▶ to hear each one.") }
        item { ToneNumbersCard(onPlay = play) }

        item { SectionHeader(2, "Typing rules", "How to write ü, where the mark goes, and why numbers are used.") }
        items(PinyinGuide.TONE_TYPING_RULES) { RuleCard(it, onPlay = play) }
    }
}

@Composable
private fun ToneTypingResult(marked: String, onPlay: (() -> Unit)?, modifier: Modifier = Modifier) {
    Card(
        modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
    ) {
        Row(Modifier.padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
            if (marked.isBlank()) {
                Text(
                    "Type above, or tap an example below.",
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.weight(1f),
                )
            } else {
                PinyinText(marked, fontSize = 36.sp, modifier = Modifier.weight(1f))
            }
            if (onPlay != null) {
                Spacer(Modifier.width(12.dp))
                SpeakerButton(onClick = onPlay, size = 64.dp)
            }
        }
    }
}

@Composable
private fun TypingExampleChip(example: ToneTypingExample, modifier: Modifier = Modifier, onClick: () -> Unit) {
    OutlinedCard(onClick = onClick, modifier = modifier) {
        Column(
            Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(example.typed, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            PinyinText(example.marked, fontSize = 18.sp, fontWeight = FontWeight.Normal)
            Text(example.meaning, style = MaterialTheme.typography.labelSmall)
        }
    }
}

/** Tones 1-5 as rows: number, pitch drawing, name, ma1 -> mā, the character and a play button. */
@Composable
private fun ToneNumbersCard(onPlay: (PinyinExample) -> Unit, modifier: Modifier = Modifier) {
    Card(modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            PinyinGuide.TONES.forEachIndexed { i, tone ->
                if (i > 0) Spacer(Modifier.height(4.dp))
                ToneNumberRow(tone, onPlay)
            }
        }
    }
}

@Composable
private fun ToneNumberRow(tone: ToneInfo, onPlay: (PinyinExample) -> Unit, modifier: Modifier = Modifier) {
    val neutral = tone.tone == 5
    Row(modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .size(width = 44.dp, height = 36.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.primary),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                if (neutral) "5 / 0" else "${tone.tone}",
                color = MaterialTheme.colorScheme.onPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = if (neutral) 13.sp else 18.sp,
            )
        }
        Spacer(Modifier.width(10.dp))
        PitchContour(tone.contour, Modifier.size(width = 36.dp, height = 30.dp))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${tone.example.numbered} → ", style = MaterialTheme.typography.bodyMedium)
                PinyinText(tone.example.marked, fontSize = 22.sp)
            }
            Text(tone.name, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
            Text(
                if (neutral) tone.description else "Pitch ${tone.contour.joinToString("")} · ${tone.description}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(tone.example.hanzi, fontSize = 26.sp)
            Text(tone.example.meaning, style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
        }
        Spacer(Modifier.width(4.dp))
        SpeakerButton(onClick = { onPlay(tone.example) }, size = 44.dp)
    }
}
