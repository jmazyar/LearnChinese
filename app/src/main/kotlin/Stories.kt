package io.github.jmazyar.learnchinese

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlin.random.Random

// Stories: short dialogues and narrated stories for reading and listening, with comprehension
// questions. Content lives in app/src/main/assets/stories/stories.json.

@Serializable
data class StorySpeaker(val name: String, val emoji: String = "")

/** One line of a story. [speaker] is a [StorySpeaker.name] in a dialogue, null in a narrated story. */
@Serializable
data class StoryLine(
    val speaker: String? = null,
    val hanzi: String,
    val pinyin: String = "",
    val english: String = "",
)

@Serializable
data class StoryQuestion(val question: String, val options: List<String>, val answer: Int, val explain: String? = null)

@Serializable
data class Story(
    val id: String,
    val title: String,
    val titleHanzi: String = "",
    /** A [CourseLevel.id]. */
    val level: String = "",
    val emoji: String = "",
    val description: String = "",
    val speakers: List<StorySpeaker> = emptyList(),
    val lines: List<StoryLine>,
    val questions: List<StoryQuestion> = emptyList(),
) {
    val isDialogue: Boolean get() = speakers.isNotEmpty()
}

@Serializable
data class StoryCollection(val stories: List<Story>)

object Stories {
    const val ASSET = "stories/stories.json"

    fun parse(text: String): List<Story> = ContentJson.json.decodeFromString<StoryCollection>(text).stories

    @Volatile private var cache: List<Story>? = null

    /** The bundled stories; empty if the file is missing or broken. Call from a background thread. */
    fun load(context: Context): List<Story> = cache ?: try {
        parse(context.assets.open(ASSET).bufferedReader().use { it.readText() }).also { cache = it }
    } catch (e: Exception) {
        emptyList()
    }

    /** Stories grouped by course level, in the order of [levels]; unknown levels go to a final "More" group. */
    fun groups(stories: List<Story>, levels: List<CourseLevel>): List<Pair<CourseLevel, List<Story>>> {
        val known = levels.map { it.id }.toSet()
        val groups = levels.map { level -> level to stories.filter { it.level == level.id } }
        val rest = stories.filter { it.level !in known }
        return (groups + (CourseLevels.More to rest)).filter { it.second.isNotEmpty() }
    }
}

// ---- Stories tab: stories and picture words ----

private enum class StoriesSection { Stories, Pictures }

/**
 * The Stories tab: a switch between the stories and the picture dictionary. The picture words
 * navigate inside this screen (category, then quiz), with system back going up one level.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoriesScreen(container: AppContainer, onOpen: (String) -> Unit) {
    val context = LocalContext.current
    var section by rememberSaveable { mutableStateOf(StoriesSection.Stories) }
    // The open picture category (its id) and, while a quiz runs, the seed of its rounds.
    var categoryId by rememberSaveable { mutableStateOf<String?>(null) }
    var quizSeed by rememberSaveable { mutableStateOf<Long?>(null) }
    var pictures by remember { mutableStateOf<List<PictureCategory>?>(null) }
    LaunchedEffect(Unit) { pictures = withContext(Dispatchers.IO) { PictureWords.load(context.applicationContext) } }

    val openId = categoryId
    if (section == StoriesSection.Pictures && openId != null) {
        BackHandler { if (quizSeed != null) quizSeed = null else categoryId = null }
        val all = pictures ?: return Loading()
        val category = all.firstOrNull { it.id == openId }
        if (category == null) {
            LaunchedEffect(openId) {
                quizSeed = null
                categoryId = null
            }
            return
        }
        val seed = quizSeed
        if (seed != null) {
            PictureQuizScreen(container, category, seed, onRestart = { quizSeed = Random.nextLong() }, onBack = { quizSeed = null })
        } else {
            PictureCategoryScreen(container, category, onQuiz = { quizSeed = Random.nextLong() }, onBack = { categoryId = null })
        }
        return
    }

    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Stories", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextSizeButton(container)
            }
            Spacer(Modifier.height(8.dp))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                val sections = StoriesSection.entries
                sections.forEachIndexed { i, s ->
                    SegmentedButton(
                        selected = section == s,
                        onClick = { section = s },
                        shape = SegmentedButtonDefaults.itemShape(index = i, count = sections.size),
                        label = { Text(if (s == StoriesSection.Stories) "Stories" else "Picture words") },
                    )
                }
            }
        }
        when (section) {
            StoriesSection.Stories -> StoryList(container, onOpen, Modifier.weight(1f))
            StoriesSection.Pictures -> PictureCategoryList(
                categories = pictures,
                onOpen = { categoryId = it },
                onQuiz = {
                    categoryId = it
                    quizSeed = Random.nextLong()
                },
                modifier = Modifier.weight(1f),
            )
        }
    }
}

// ---- Story list ----

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun StoryList(container: AppContainer, onOpen: (String) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var stories by remember { mutableStateOf<List<Story>?>(null) }
    var levels by remember { mutableStateOf<List<CourseLevel>>(emptyList()) }
    LaunchedEffect(Unit) {
        val (loadedLevels, loadedStories) = withContext(Dispatchers.IO) {
            runCatching { container.content.course().levels }.getOrDefault(emptyList()) to Stories.load(context.applicationContext)
        }
        levels = loadedLevels
        stories = loadedStories
    }
    val finished by container.progress.finishedStories.collectAsState(initial = emptySet())
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val all = stories ?: return Loading(modifier)
    val groups = remember(all, levels) { Stories.groups(all, levels) }
    // The level the learner picked; until then, the first level with an unread story.
    val selected = groups.indexOfFirst { it.first.id == picked }.takeIf { it >= 0 }
        ?: groups.indexOfFirst { (_, list) -> list.any { it.id !in finished } }.takeIf { it >= 0 }
        ?: 0

    LazyColumn(modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Text(
                "Short dialogues and stories to read and listen to. Tap a word for its meaning.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (groups.isEmpty()) {
            item { Text("The stories couldn't be loaded. Try reinstalling the app.", style = MaterialTheme.typography.bodyLarge) }
            return@LazyColumn
        }
        if (groups.size > 1) {
            item(key = "levels") {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    groups.forEachIndexed { i, (level, list) ->
                        FilterChip(
                            selected = i == selected,
                            onClick = { picked = level.id },
                            label = { Text("${level.title}  ${list.count { it.id in finished }}/${list.size}") },
                        )
                    }
                }
            }
        }
        val list = groups.getOrNull(selected)?.second.orEmpty()
        items(list, key = { it.id }) { story -> StoryCard(story, story.id in finished) { onOpen(story.id) } }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun StoryCard(story: Story, done: Boolean, onClick: () -> Unit) {
    ElevatedCard(onClick = onClick, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            LessonImage(story.emoji, 48.dp)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(story.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                if (story.titleHanzi.isNotBlank()) {
                    Text(story.titleHanzi, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                }
                if (story.description.isNotBlank()) Text(story.description, style = MaterialTheme.typography.bodyMedium)
                Text(
                    "${if (story.isDialogue) "Dialogue" else "Story"} · ${story.lines.size} lines",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (done) {
                Spacer(Modifier.width(8.dp))
                Text("✓", color = AppColors.Correct, fontSize = 26.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

// ---- Reading a story ----

private enum class StoryStage { Reading, Questions, Finished }

/** A tapped word: its text and dictionary entry. */
private class PickedWord(val text: String, val entry: DictEntry)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoryScreen(container: AppContainer, storyId: String, onBack: () -> Unit) {
    val context = LocalContext.current
    var stories by remember { mutableStateOf<List<Story>?>(null) }
    LaunchedEffect(Unit) { stories = withContext(Dispatchers.IO) { Stories.load(context.applicationContext) } }
    val dictionary by produceState<Dictionary?>(null) { value = container.dictionary.await() }
    val audio = container.audio
    // Leaving the screen stops whatever is playing.
    DisposableEffect(Unit) { onDispose { audio.stop() } }

    val all = stories ?: return Loading()
    val story = all.firstOrNull { it.id == storyId }
    if (story == null) {
        Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text("This story couldn't be opened.", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
            Spacer(Modifier.height(24.dp))
            PrimaryButton("Back", onBack)
        }
        return
    }

    var stage by rememberSaveable { mutableStateOf(StoryStage.Reading) }
    var questionIndex by rememberSaveable { mutableIntStateOf(0) }
    var correctCount by rememberSaveable { mutableIntStateOf(0) }
    val soundOn by container.progress.soundOn.collectAsState(initial = true)
    val finish = {
        stage = StoryStage.Finished
        if (soundOn) container.sounds.play(Sfx.Complete)
        container.scope.launch { container.progress.markStoryFinished(story.id) }
        Unit
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.padding(start = 4.dp, end = 16.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back to stories") }
            Column(Modifier.weight(1f)) {
                Text(story.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                if (story.titleHanzi.isNotBlank()) {
                    Text(story.titleHanzi, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                }
            }
            LessonImage(story.emoji, 40.dp)
        }
        when (stage) {
            StoryStage.Reading -> StoryReader(story, container, dictionary) {
                audio.stop()
                questionIndex = 0
                correctCount = 0
                stage = StoryStage.Questions
                if (story.questions.isEmpty()) finish()
            }
            StoryStage.Questions -> story.questions.getOrNull(questionIndex)?.let { q ->
                QuestionView(q, questionIndex, story.questions.size, soundOn, container, key = "${story.id}/$questionIndex") { correct ->
                    if (correct) correctCount += 1
                    if (questionIndex + 1 < story.questions.size) {
                        questionIndex += 1
                    } else {
                        finish()
                    }
                }
            }
            StoryStage.Finished -> StoryFinished(story, correctCount, onReadAgain = { stage = StoryStage.Reading }, onBack = onBack)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun StoryReader(story: Story, container: AppContainer, dictionary: Dictionary?, onDone: () -> Unit) {
    val audio = container.audio
    var showPinyin by rememberSaveable { mutableStateOf(true) }
    var showEnglish by rememberSaveable { mutableStateOf(false) }
    // Lines whose English the learner revealed by tapping them (indexes).
    var revealed by rememberSaveable { mutableStateOf(setOf<Int>()) }
    var picked by remember { mutableStateOf<PickedWord?>(null) }
    var playingIndex by remember { mutableStateOf<Int?>(null) }
    // Bumped by every start or stop of "Play all", so an older run's cleanup leaves a newer one alone.
    var playRun by remember { mutableIntStateOf(0) }
    var playJob by remember { mutableStateOf<Job?>(null) }
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val segments = remember(story, dictionary) {
        story.lines.map { line -> dictionary?.segment(line.hanzi) ?: listOf(Segment(line.hanzi, null)) }
    }
    val speakers = remember(story) { story.speakers.withIndex().associate { (i, s) -> s.name to (i to s) } }

    val speakLine = { i: Int ->
        val line = story.lines[i]
        // A recording of the whole line (generated in CI) is used when there is one.
        if (dictionary != null) audio.speakSentence(segments[i], line.hanzi) else audio.play(line.hanzi)
    }
    val stopAll = {
        playRun += 1
        playJob?.cancel()
        playJob = null
        playingIndex = null
        audio.stop()
    }
    val playAll = {
        playJob?.cancel()
        playRun += 1
        val runId = playRun
        playJob = scope.launch {
            try {
                for (i in story.lines.indices) {
                    if (runId != playRun) break
                    playingIndex = i
                    // The first item is the hint text, so line i is item i + 1.
                    launch { runCatching { listState.animateScrollToItem(i + 1) } }
                    speakLine(i)
                    awaitPlayback(audio)
                    delay(LINE_PAUSE_MS)
                }
            } finally {
                if (runId == playRun) {
                    playingIndex = null
                    playJob = null
                }
            }
        }
        Unit
    }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FilterChip(selected = showPinyin, onClick = { showPinyin = !showPinyin }, label = { Text("Pinyin") })
            FilterChip(selected = showEnglish, onClick = { showEnglish = !showEnglish; revealed = emptySet() }, label = { Text("English") })
            Spacer(Modifier.weight(1f))
            if (playingIndex != null) {
                FilledTonalButton(onClick = stopAll) { Text("■ Stop") }
            } else {
                FilledTonalButton(onClick = playAll) { Text("▶ Play all") }
            }
        }
        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Text(
                    "Tap a word for its meaning, a line for its English, or ▶ to hear it.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            itemsIndexed(story.lines) { i, line ->
                val speaker = line.speaker?.let { speakers[it] }
                StoryLineView(
                    line = line,
                    segments = segments[i],
                    speaker = speaker?.second,
                    // In a dialogue, the first speaker is on the left and the others on the right.
                    rightSide = story.isDialogue && (speaker?.first ?: 0) % 2 == 1,
                    showPinyin = showPinyin,
                    showEnglish = showEnglish || i in revealed,
                    playing = playingIndex == i,
                    onToggleEnglish = { revealed = if (i in revealed) revealed - i else revealed + i },
                    onPlay = {
                        if (playingIndex != null) stopAll()
                        speakLine(i)
                    },
                    onWord = { picked = it },
                )
            }
            item {
                Spacer(Modifier.height(8.dp))
                PrimaryButton(if (story.questions.isEmpty()) "Finish" else "Questions →", onDone)
            }
        }
    }

    picked?.let { word ->
        WordSheet(word, container, onDismiss = { picked = null })
    }
}

private const val LINE_PAUSE_MS = 350L
private const val START_GRACE_MS = 500L
private const val POLL_MS = 120L
private const val MAX_LINE_MS = 20_000L

/**
 * Waits until the line just started has finished playing. Playback can take a moment to start
 * (and text-to-speech to load), and a chain of recordings has short gaps, so it waits for the
 * player to be idle twice in a row. Never waits more than [MAX_LINE_MS].
 */
private suspend fun awaitPlayback(audio: AudioPlayer) {
    delay(START_GRACE_MS)
    var idle = 0
    var waited = START_GRACE_MS
    while (idle < 2 && waited < MAX_LINE_MS) {
        idle = if (audio.isBusy) 0 else idle + 1
        delay(POLL_MS)
        waited += POLL_MS
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun StoryLineView(
    line: StoryLine,
    segments: List<Segment>,
    speaker: StorySpeaker?,
    rightSide: Boolean,
    showPinyin: Boolean,
    showEnglish: Boolean,
    playing: Boolean,
    onToggleEnglish: () -> Unit,
    onPlay: () -> Unit,
    onWord: (PickedWord) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val bubbleColor = when {
        playing -> colors.primaryContainer
        rightSide -> lerp(colors.surface, colors.secondaryContainer, 0.6f)
        else -> colors.surfaceVariant
    }
    val shape = when {
        speaker == null -> RoundedCornerShape(16.dp)
        rightSide -> RoundedCornerShape(topStart = 16.dp, topEnd = 4.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
        else -> RoundedCornerShape(topStart = 4.dp, topEnd = 16.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
    }
    val bubble: @Composable (Modifier) -> Unit = { modifier ->
        Surface(
            onClick = onToggleEnglish,
            shape = shape,
            color = bubbleColor,
            border = if (playing) BorderStroke(2.dp, colors.primary) else null,
            modifier = modifier,
        ) {
            Row(Modifier.padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f, fill = false)) {
                    if (showPinyin && line.pinyin.isNotBlank()) {
                        Text(line.pinyin, style = MaterialTheme.typography.bodyLarge, color = colors.primary)
                    }
                    FlowRow {
                        segments.forEach { seg ->
                            val entry = seg.entry
                            if (entry != null && seg.text.hasHan()) {
                                Text(
                                    seg.text,
                                    fontSize = 26.sp,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable { onWord(PickedWord(seg.text, entry)) }
                                        .padding(horizontal = 1.dp, vertical = 2.dp),
                                )
                            } else {
                                Text(seg.text, fontSize = 26.sp, modifier = Modifier.padding(vertical = 2.dp))
                            }
                        }
                    }
                    if (showEnglish && line.english.isNotBlank()) {
                        Text(line.english, style = MaterialTheme.typography.bodyMedium, fontStyle = FontStyle.Italic)
                    }
                }
                Spacer(Modifier.width(4.dp))
                SpeakerButton(onClick = onPlay, size = 48.dp)
            }
        }
    }

    if (speaker == null) {
        bubble(Modifier.fillMaxWidth())
        return
    }
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = if (rightSide) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Top,
    ) {
        if (!rightSide) {
            SpeakerAvatar(speaker)
            Spacer(Modifier.width(8.dp))
        }
        bubble(Modifier.widthIn(max = 320.dp).weight(1f, fill = false))
        if (rightSide) {
            Spacer(Modifier.width(8.dp))
            SpeakerAvatar(speaker)
        }
    }
}

@Composable
private fun SpeakerAvatar(speaker: StorySpeaker) {
    Column(Modifier.width(52.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(speaker.emoji.ifBlank { "🙂" }, fontSize = 28.sp)
        Text(speaker.name, style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun WordSheet(word: PickedWord, container: AppContainer, onDismiss: () -> Unit) {
    val meaning = word.entry.definitions.take(3).joinToString("; ")
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(word.text, fontSize = 48.sp)
            Text(word.entry.pinyinMarked, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary)
            Text(meaning, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            PlayAndSave(
                container,
                Word(word.text, word.entry.pinyinMarked, meaning),
                onPlay = { container.audio.speakWord(word.text, word.entry.pinyin) },
            )
        }
    }
}

/** The ▶ and ⭐ Save buttons of a word sheet; saving adds [word] to the saved words for review. */
@Composable
private fun PlayAndSave(container: AppContainer, word: Word, onPlay: () -> Unit) {
    val savedWords by container.progress.saved.collectAsState(initial = emptyMap())
    val isSaved = word.hanzi in savedWords
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        SpeakerButton(onClick = onPlay, size = 64.dp)
        val toggle = {
            container.scope.launch { container.progress.setSaved(word, !isSaved) }
            Unit
        }
        if (isSaved) {
            OutlinedButton(onClick = toggle, modifier = Modifier.height(52.dp)) { Text("✓ Saved") }
        } else {
            FilledTonalButton(onClick = toggle, modifier = Modifier.height(52.dp)) { Text("⭐ Save") }
        }
    }
    if (!isSaved) {
        Text(
            "Saved words come up in your reviews.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

// ---- Questions ----

@Composable
private fun QuestionView(
    question: StoryQuestion,
    index: Int,
    total: Int,
    soundOn: Boolean,
    container: AppContainer,
    key: String,
    onNext: (correct: Boolean) -> Unit,
) {
    var selected by rememberSaveable(key) { mutableStateOf<Int?>(null) }
    var checked by rememberSaveable(key) { mutableStateOf(false) }
    val correct = selected == question.answer
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text("Question ${index + 1} of $total", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary)
        Spacer(Modifier.height(8.dp))
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(question.question, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(6.dp))
            question.options.forEachIndexed { i, option ->
                StoryOptionCard(
                    option,
                    selected = selected == i,
                    enabled = !checked,
                    correct = checked && i == question.answer,
                    wrong = checked && selected == i && i != question.answer,
                ) { selected = i }
            }
        }
        Spacer(Modifier.height(12.dp))
        if (checked) {
            val accent = if (correct) AppColors.Correct else AppColors.Wrong
            Surface(
                color = lerp(MaterialTheme.colorScheme.surface, accent, 0.18f),
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(20.dp)) {
                    Text(
                        if (correct) "Nice work! 🎉" else "Correct answer: ${question.options.getOrNull(question.answer).orEmpty()}",
                        color = accent,
                        fontWeight = FontWeight.Bold,
                        style = MaterialTheme.typography.titleLarge,
                    )
                    question.explain?.let {
                        SpeakableText(it, container, Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyLarge)
                    }
                    Spacer(Modifier.height(12.dp))
                    PrimaryButton("Continue", { onNext(correct) }, color = accent)
                }
            }
        } else {
            PrimaryButton("Check", {
                checked = true
                if (soundOn) container.sounds.play(if (correct) Sfx.Correct else Sfx.Wrong)
            }, enabled = selected != null)
        }
    }
}

@Composable
private fun StoryOptionCard(text: String, selected: Boolean, enabled: Boolean, correct: Boolean, wrong: Boolean, onClick: () -> Unit) {
    QuizOptionCard(selected, enabled, correct, wrong, onClick) {
        Text(
            text,
            fontSize = if (text.isMostlyHan()) 24.sp else 18.sp,
            modifier = Modifier.fillMaxWidth().padding(18.dp),
            textAlign = TextAlign.Center,
        )
    }
}

/** An answer card of a quiz: its border shows whether it is selected, correct or wrong. */
@Composable
private fun QuizOptionCard(
    selected: Boolean,
    enabled: Boolean,
    correct: Boolean,
    wrong: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    OutlinedCard(
        onClick = onClick,
        enabled = enabled,
        border = BorderStroke(
            if (selected || correct) 3.dp else 1.dp,
            when {
                correct -> AppColors.Correct
                wrong -> AppColors.Wrong
                selected -> MaterialTheme.colorScheme.primary
                else -> MaterialTheme.colorScheme.outlineVariant
            },
        ),
        modifier = modifier.fillMaxWidth(),
        content = content,
    )
}

@Composable
private fun StoryFinished(story: Story, correct: Int, onReadAgain: () -> Unit, onBack: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text("🎉", fontSize = 96.sp)
        Text("Story complete!", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        if (story.questions.isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            Text(
                "$correct of ${story.questions.size} questions right",
                style = MaterialTheme.typography.titleLarge,
                color = if (correct == story.questions.size) AppColors.Correct else MaterialTheme.colorScheme.onSurface,
            )
        }
        Spacer(Modifier.height(32.dp))
        PrimaryButton("Back to stories", onBack)
        Spacer(Modifier.height(12.dp))
        OutlinedButton(onClick = onReadAgain, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text("Read again") }
    }
}

// ---- Picture words: a picture dictionary by topic, with a quiz per topic ----
// Content lives in app/src/main/assets/stories/pictures.json; the emoji are drawn from the bundled
// Noto pictures and every word gets a recording in CI (tools/build_content.py).

@Serializable
data class PictureWord(val emoji: String, val hanzi: String, val pinyin: String = "", val english: String = "") {
    /** As a [Word] to save for review, with its picture. */
    fun toWord(): Word = Word(hanzi, pinyin.ifBlank { null }, english.ifBlank { null }, emoji)
}

@Serializable
data class PictureCategory(
    val id: String,
    val title: String,
    val titleHanzi: String = "",
    val emoji: String = "",
    val items: List<PictureWord> = emptyList(),
)

@Serializable
data class PictureCollection(val categories: List<PictureCategory>)

object PictureWords {
    const val ASSET = "stories/pictures.json"

    fun parse(text: String): List<PictureCategory> = ContentJson.json.decodeFromString<PictureCollection>(text).categories

    @Volatile private var cache: List<PictureCategory>? = null

    /** The bundled picture words; empty if the file is missing or broken. Call from a background thread. */
    fun load(context: Context): List<PictureCategory> = cache ?: try {
        parse(context.assets.open(ASSET).bufferedReader().use { it.readText() }).also { cache = it }
    } catch (e: Exception) {
        emptyList()
    }
}

enum class PictureRoundKind {
    /** The word is shown and spoken; pick its picture. */
    PickPicture,

    /** A picture is shown; pick its word. */
    PickWord,
}

class PictureRound(val kind: PictureRoundKind, val answer: PictureWord, val options: List<PictureWord>) {
    val answerIndex: Int get() = options.indexOf(answer)
}

object PictureQuiz {
    const val ROUNDS = 10
    const val OPTIONS = 4

    /**
     * [count] rounds over [items], alternating "which picture is …?" and "what is this?". Each word
     * is asked once before any is asked again (never twice in a row), and each round has [OPTIONS]
     * distinct options (by picture and by word) including the answer. Empty if there are too few items.
     */
    fun rounds(items: List<PictureWord>, random: Random, count: Int = ROUNDS): List<PictureRound> {
        val pool = items.distinctBy { it.hanzi }.distinctBy { it.emoji }
        if (pool.size < OPTIONS || count <= 0) return emptyList()
        val answers = ArrayList<PictureWord>(count + pool.size)
        while (answers.size < count) {
            val next = pool.shuffled(random).toMutableList()
            if (answers.isNotEmpty() && next.first() == answers.last()) {
                val first = next.first()
                next[0] = next[next.lastIndex]
                next[next.lastIndex] = first
            }
            answers += next
        }
        return answers.take(count).mapIndexed { i, answer ->
            val others = pool.filter { it != answer }.shuffled(random).take(OPTIONS - 1)
            PictureRound(
                kind = if (i % 2 == 0) PictureRoundKind.PickPicture else PictureRoundKind.PickWord,
                answer = answer,
                options = (others + answer).shuffled(random),
            )
        }
    }
}

/** Says a picture word: its recording, else its syllables (with the dictionary's reading), else text-to-speech. */
private fun speakPicture(audio: AudioPlayer, dictionary: Dictionary?, item: PictureWord) {
    audio.speakWord(item.hanzi, dictionary?.find(item.hanzi, item.pinyin)?.pinyin)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PictureCategoryList(
    categories: List<PictureCategory>?,
    onOpen: (String) -> Unit,
    onQuiz: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val all = categories ?: return Loading(modifier)
    LazyVerticalGrid(
        columns = GridCells.Adaptive(minSize = 156.dp),
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "hint", span = { GridItemSpan(maxLineSpan) }) {
            Text(
                if (all.isEmpty()) {
                    "The picture words couldn't be loaded. Try reinstalling the app."
                } else {
                    "Learn everyday words from pictures: numbers, animals, food, the home and more. " +
                        "Pick a topic, tap a picture to hear it, then test yourself with a quiz."
                },
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        items(all.size, key = { all[it].id }) { i ->
            val category = all[i]
            ElevatedCard(onClick = { onOpen(category.id) }, modifier = Modifier.fillMaxWidth()) {
                Column(
                    Modifier.fillMaxWidth().padding(12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    LessonImage(category.emoji, 56.dp)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        category.title,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                    )
                    if (category.titleHanzi.isNotBlank()) {
                        Text(category.titleHanzi, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                    }
                    Text(
                        "${category.items.size} words",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(8.dp))
                    FilledTonalButton(onClick = { onQuiz(category.id) }, modifier = Modifier.fillMaxWidth()) { Text("🎯 Quiz") }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PictureCategoryScreen(container: AppContainer, category: PictureCategory, onQuiz: () -> Unit, onBack: () -> Unit) {
    val dictionary by produceState<Dictionary?>(null) { value = container.dictionary.await() }
    val savedWords by container.progress.saved.collectAsState(initial = emptyMap())
    var picked by remember { mutableStateOf<PictureWord?>(null) }
    val audio = container.audio
    DisposableEffect(Unit) { onDispose { audio.stop() } }

    Column(Modifier.fillMaxSize()) {
        PictureHeader(category, title = category.title, backLabel = "Back to picture words", onBack = onBack) {
            FilledTonalButton(onClick = onQuiz) { Text("🎯 Quiz") }
        }
        LazyVerticalGrid(
            columns = GridCells.Adaptive(minSize = 112.dp),
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            item(key = "hint", span = { GridItemSpan(maxLineSpan) }) {
                Text(
                    "Tap a picture to hear the word. ⭐ Save it to practise it in your reviews.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            items(category.items.size, key = { category.items[it].hanzi }) { i ->
                val item = category.items[i]
                PictureCard(item, saved = item.hanzi in savedWords) {
                    speakPicture(audio, dictionary, item)
                    picked = item
                }
            }
            item(key = "quiz", span = { GridItemSpan(maxLineSpan) }) {
                PrimaryButton("🎯 Quiz: test yourself", onQuiz, modifier = Modifier.padding(top = 8.dp))
            }
        }
    }

    picked?.let { item ->
        PictureWordSheet(item, container, onPlay = { speakPicture(audio, dictionary, item) }, onDismiss = { picked = null })
    }
}

/** The top bar of the picture screens: back, the topic's picture and titles, and [actions]. */
@Composable
private fun PictureHeader(
    category: PictureCategory,
    title: String,
    backLabel: String,
    onBack: () -> Unit,
    actions: @Composable () -> Unit = {},
) {
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = backLabel) }
        LessonImage(category.emoji, 36.dp)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            if (category.titleHanzi.isNotBlank()) {
                Text(category.titleHanzi, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
            }
        }
        actions()
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PictureCard(item: PictureWord, saved: Boolean, onClick: () -> Unit) {
    ElevatedCard(onClick = onClick, modifier = Modifier.fillMaxWidth()) {
        Box(Modifier.fillMaxWidth()) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                LessonImage(item.emoji, 80.dp)
                Spacer(Modifier.height(4.dp))
                Text(item.hanzi, fontSize = 24.sp, textAlign = TextAlign.Center)
                Text(item.pinyin, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary, textAlign = TextAlign.Center)
                Text(
                    item.english,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (saved) {
                Text("⭐", fontSize = 14.sp, modifier = Modifier.align(Alignment.TopEnd).padding(6.dp))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PictureWordSheet(item: PictureWord, container: AppContainer, onPlay: () -> Unit, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            LessonImage(item.emoji, 120.dp)
            Text(item.hanzi, fontSize = 48.sp)
            Text(item.pinyin, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary)
            Text(item.english, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            PlayAndSave(container, item.toWord(), onPlay)
        }
    }
}

// ---- Picture quiz ----

@Composable
private fun PictureQuizScreen(container: AppContainer, category: PictureCategory, seed: Long, onRestart: () -> Unit, onBack: () -> Unit) {
    val rounds = remember(category, seed) { PictureQuiz.rounds(category.items, Random(seed)) }
    var index by rememberSaveable(seed) { mutableIntStateOf(0) }
    var score by rememberSaveable(seed) { mutableIntStateOf(0) }
    val dictionary by produceState<Dictionary?>(null) { value = container.dictionary.await() }
    val soundOn by container.progress.soundOn.collectAsState(initial = true)
    val audio = container.audio
    DisposableEffect(Unit) { onDispose { audio.stop() } }

    Column(Modifier.fillMaxSize()) {
        PictureHeader(category, title = "Quiz · ${category.title}", backLabel = "Back to the pictures", onBack = onBack)
        val round = rounds.getOrNull(index)
        when {
            rounds.isEmpty() -> Text(
                "This topic needs at least ${PictureQuiz.OPTIONS} pictures for a quiz.",
                style = MaterialTheme.typography.bodyLarge,
                modifier = Modifier.padding(24.dp),
            )
            round == null -> PictureQuizFinished(score, rounds.size, onRestart, onBack)
            else -> {
                LinearProgressIndicator(
                    progress = { index.toFloat() / rounds.size },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                )
                PictureRoundView(
                    round = round,
                    index = index,
                    total = rounds.size,
                    key = "$seed/$index",
                    soundOn = soundOn,
                    sounds = container.sounds,
                    speak = { speakPicture(audio, dictionary, it) },
                ) { correct ->
                    if (correct) score += 1
                    index += 1
                    if (index >= rounds.size && soundOn) container.sounds.play(Sfx.Complete)
                }
            }
        }
    }
}

@Composable
private fun PictureRoundView(
    round: PictureRound,
    index: Int,
    total: Int,
    key: String,
    soundOn: Boolean,
    sounds: SoundEffects,
    speak: (PictureWord) -> Unit,
    onNext: (correct: Boolean) -> Unit,
) {
    var selected by rememberSaveable(key) { mutableStateOf<Int?>(null) }
    val checked = selected != null
    val correct = selected == round.answerIndex
    val answer = round.answer
    // "Which picture is …?" says the word as the round starts.
    LaunchedEffect(key) {
        if (round.kind == PictureRoundKind.PickPicture && selected == null) speak(answer)
    }
    val choose = { i: Int ->
        if (selected == null) {
            selected = i
            if (soundOn) sounds.play(if (i == round.answerIndex) Sfx.Correct else Sfx.Wrong)
            if (round.kind == PictureRoundKind.PickWord) speak(answer)
        }
        Unit
    }

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
        Text("Round ${index + 1} of $total", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary)
        Spacer(Modifier.height(8.dp))
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when (round.kind) {
                PictureRoundKind.PickPicture -> {
                    Text("Which picture is", style = MaterialTheme.typography.titleMedium)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(answer.hanzi, fontSize = 44.sp, fontWeight = FontWeight.Bold)
                            Text(answer.pinyin, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.primary)
                        }
                        Spacer(Modifier.width(16.dp))
                        SpeakerButton(onClick = { speak(answer) }, size = 56.dp)
                    }
                    round.options.chunked(2).forEachIndexed { r, row ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            row.forEachIndexed { c, option ->
                                val i = r * 2 + c
                                QuizOptionCard(
                                    selected = selected == i,
                                    enabled = !checked,
                                    correct = checked && i == round.answerIndex,
                                    wrong = checked && selected == i && i != round.answerIndex,
                                    onClick = { choose(i) },
                                    modifier = Modifier.weight(1f),
                                ) {
                                    Column(
                                        Modifier.fillMaxWidth().padding(vertical = 14.dp, horizontal = 6.dp),
                                        horizontalAlignment = Alignment.CenterHorizontally,
                                    ) {
                                        LessonImage(option.emoji, 88.dp)
                                        // After answering, every picture shows its word, so the wrong ones teach too.
                                        if (checked) {
                                            Text(option.hanzi, fontSize = 20.sp, textAlign = TextAlign.Center)
                                            Text(
                                                option.pinyin,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.primary,
                                                textAlign = TextAlign.Center,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                PictureRoundKind.PickWord -> {
                    Text("What is this?", style = MaterialTheme.typography.titleMedium)
                    LessonImage(answer.emoji, 120.dp)
                    round.options.forEachIndexed { i, option ->
                        QuizOptionCard(
                            selected = selected == i,
                            enabled = !checked,
                            correct = checked && i == round.answerIndex,
                            wrong = checked && selected == i && i != round.answerIndex,
                            onClick = { choose(i) },
                        ) {
                            Column(
                                Modifier.fillMaxWidth().padding(vertical = 10.dp, horizontal = 12.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Text(option.hanzi, fontSize = 26.sp, textAlign = TextAlign.Center)
                                Text(
                                    if (checked) "${option.pinyin} · ${option.english}" else option.pinyin,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                    textAlign = TextAlign.Center,
                                )
                            }
                        }
                    }
                }
            }
        }
        if (checked) {
            Spacer(Modifier.height(12.dp))
            val accent = if (correct) AppColors.Correct else AppColors.Wrong
            Surface(
                color = lerp(MaterialTheme.colorScheme.surface, accent, 0.18f),
                shape = RoundedCornerShape(20.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(Modifier.padding(20.dp)) {
                    Text(
                        if (correct) "Nice work! 🎉" else "Not quite",
                        color = accent,
                        fontWeight = FontWeight.Bold,
                        style = MaterialTheme.typography.titleLarge,
                    )
                    Text(
                        "${answer.hanzi}  ${answer.pinyin}  ·  ${answer.english}",
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                    Spacer(Modifier.height(12.dp))
                    PrimaryButton(if (index + 1 < total) "Continue" else "See my score", { onNext(correct) }, color = accent)
                }
            }
        }
    }
}

@Composable
private fun PictureQuizFinished(score: Int, total: Int, onRestart: () -> Unit, onBack: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            when {
                score == total -> "🏆"
                score * 2 >= total -> "🎉"
                else -> "💪"
            },
            fontSize = 96.sp,
        )
        Text("Quiz complete!", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        Text(
            "$score of $total right",
            style = MaterialTheme.typography.titleLarge,
            color = if (score == total) AppColors.Correct else MaterialTheme.colorScheme.onSurface,
        )
        Spacer(Modifier.height(32.dp))
        PrimaryButton("Try again", onRestart)
        Spacer(Modifier.height(12.dp))
        OutlinedButton(onClick = onBack, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text("Back to the pictures") }
    }
}
