package io.github.jmazyar.learnchinese

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// A lesson: short explanation cards, then exercises. Wrong answers come back at the end.

sealed interface LessonPhase {
    data object Loading : LessonPhase
    data class Intro(val index: Int) : LessonPhase
    data object Exercises : LessonPhase
    data class Finished(val xp: Int, val accuracy: Int) : LessonPhase
}

data class Feedback(val correct: Boolean, val correctAnswer: String)

class LessonViewModel(private val container: AppContainer, private val lessonId: String) : ViewModel() {
    var lesson by mutableStateOf<Lesson?>(null)
        private set
    var phase by mutableStateOf<LessonPhase>(LessonPhase.Loading)
        private set
    var feedback by mutableStateOf<Feedback?>(null)
        private set

    /** Changes for every exercise shown, so each attempt starts with fresh state. */
    var attempt by mutableIntStateOf(0)
        private set

    private val queue = mutableStateListOf<Exercise>()
    private var total = 0
    private var correctCount by mutableIntStateOf(0)
    private var mistakes = 0

    /** Words already graded for review in this session: only the first answer counts. */
    private val graded = mutableSetOf<String>()

    val isReview = lessonId == REVIEW_LESSON_ID

    val current: Exercise? get() = queue.firstOrNull()
    val progress: Float get() = if (total == 0) 0f else correctCount.toFloat() / total

    init {
        viewModelScope.launch {
            val loaded = withContext(Dispatchers.IO) { if (isReview) buildReview() else container.content.lesson(lessonId) }
            lesson = loaded
            queue.addAll(loaded.exercises)
            total = loaded.exercises.size
            phase = if (loaded.intro.isNotEmpty()) LessonPhase.Intro(0) else LessonPhase.Exercises
            if (queue.isEmpty() && loaded.intro.isEmpty()) finish()
        }
    }

    private suspend fun buildReview(): Lesson {
        val deck = container.progress.deck.first()
        val words = Scheduler.session(deck.values, LocalDate.now().toEpochDay()).map { it.word }
        val known = deck.values.map { it.word }
        // Distractors from the deck; with a small deck, add words from the whole course.
        val pool = if (known.size >= 8) known else known + container.content.vocabulary()
        return ReviewBuilder.build(words, pool)
    }

    fun nextIntro() {
        val p = phase as? LessonPhase.Intro ?: return
        val l = lesson ?: return
        when {
            p.index + 1 < l.intro.size -> phase = LessonPhase.Intro(p.index + 1)
            queue.isEmpty() -> finish()
            else -> phase = LessonPhase.Exercises
        }
    }

    fun submit(correct: Boolean, correctAnswer: String) {
        if (feedback != null) return
        if (correct) correctCount++ else mistakes++
        current?.let { exercise ->
            val words = Scheduler.testedWords(exercise).filter { graded.add(it) }
            if (words.isNotEmpty()) container.scope.launch { container.progress.recordAnswer(words, correct) }
        }
        feedback = Feedback(correct, correctAnswer)
    }

    fun continueAfterFeedback() {
        val fb = feedback ?: return
        val exercise = queue.removeAt(0)
        if (!fb.correct) queue.add(exercise)
        feedback = null
        attempt++
        if (queue.isEmpty()) finish()
    }

    private fun finish() {
        val xp = if (isReview && total == 0) 0 else 10 + (5 - mistakes).coerceAtLeast(0)
        val accuracy = if (total == 0) 100 else total * 100 / (total + mistakes)
        phase = LessonPhase.Finished(xp, accuracy)
        val words = lesson?.let(Scheduler::wordsOf).orEmpty()
        container.scope.launch {
            when {
                !isReview -> container.progress.completeLesson(lessonId, xp, words)
                xp > 0 -> container.progress.completeReview(xp)
            }
        }
    }
}

@Composable
fun LessonScreen(container: AppContainer, lessonId: String, onExit: () -> Unit) {
    val vm: LessonViewModel = viewModel(key = lessonId) { LessonViewModel(container, lessonId) }
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onExit) { Icon(Icons.Filled.Close, contentDescription = if (vm.isReview) "Close review" else "Close lesson") }
            LinearProgressIndicator(
                progress = { vm.progress },
                modifier = Modifier.weight(1f).height(14.dp).clip(RoundedCornerShape(7.dp)),
            )
        }
        Spacer(Modifier.height(16.dp))
        when (val phase = vm.phase) {
            LessonPhase.Loading -> Loading()
            is LessonPhase.Intro -> vm.lesson?.let { lesson ->
                key(phase.index) { IntroCardView(lesson.intro[phase.index], container.audio, vm::nextIntro) }
            }
            LessonPhase.Exercises -> vm.current?.let { exercise ->
                key(vm.attempt) {
                    ExerciseHost(exercise, container, vm.feedback, vm::submit, vm::continueAfterFeedback, Modifier.weight(1f))
                }
            }
            is LessonPhase.Finished -> FinishedView(phase, vm.isReview, onExit)
        }
    }
}

@Composable
private fun ColumnScope.IntroCardView(card: IntroCard, audio: AudioPlayer, onNext: () -> Unit) {
    LaunchedEffect(card) { card.hanzi?.let { audio.play(it, card.audio) } }
    Text(
        if (card.hanzi != null) "New word" else "Tip",
        style = MaterialTheme.typography.titleMedium,
        color = MaterialTheme.colorScheme.primary,
        fontWeight = FontWeight.Bold,
    )
    Spacer(Modifier.height(8.dp))
    ElevatedCard(Modifier.fillMaxWidth().weight(1f)) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            LessonImage(card.image, 120.dp)
            card.hanzi?.let { Text(it, fontSize = 64.sp) }
            card.pinyin?.let { Text(it, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary) }
            card.english?.let { Text(it, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center) }
            card.hanzi?.let { hanzi -> SpeakerButton(onClick = { audio.play(hanzi, card.audio) }) }
            card.note?.let { Text(it, style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center) }
        }
    }
    Spacer(Modifier.height(16.dp))
    PrimaryButton("Continue", onNext)
}

@Composable
private fun ExerciseHost(
    exercise: Exercise,
    container: AppContainer,
    feedback: Feedback?,
    onSubmit: (Boolean, String) -> Unit,
    onContinue: () -> Unit,
    modifier: Modifier,
) {
    val locked = feedback != null
    Box(modifier.fillMaxWidth()) {
        when (exercise) {
            is ChoiceExercise -> ChoiceView(exercise, container.audio, locked, onSubmit)
            is ListenExercise -> ListenView(exercise, container.audio, locked, onSubmit)
            is ToneExercise -> ToneView(exercise, container.audio, locked, onSubmit)
            is ArrangeExercise -> ArrangeView(exercise, container.audio, locked, onSubmit)
            is WriteExercise -> WriteView(exercise, container, locked, onSubmit)
        }
        if (feedback != null) FeedbackBar(feedback, onContinue, Modifier.align(Alignment.BottomCenter))
    }
}

@Composable
private fun ExerciseLayout(
    instruction: String,
    checkEnabled: Boolean,
    onCheck: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        Text(instruction, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(16.dp))
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
            content = content,
        )
        Spacer(Modifier.height(12.dp))
        PrimaryButton("Check", onCheck, enabled = checkEnabled)
    }
}

private fun String.isChinese() = any { Character.UnicodeScript.of(it.code) == Character.UnicodeScript.HAN }

@Composable
private fun OptionCard(text: String, selected: Boolean, enabled: Boolean, onClick: () -> Unit) {
    OutlinedCard(
        onClick = onClick,
        enabled = enabled,
        border = BorderStroke(
            if (selected) 3.dp else 1.dp,
            if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
        ),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text,
            fontSize = if (text.isChinese()) 26.sp else 18.sp,
            modifier = Modifier.fillMaxWidth().padding(18.dp),
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun ChoiceView(ex: ChoiceExercise, audio: AudioPlayer, locked: Boolean, onSubmit: (Boolean, String) -> Unit) {
    var selected by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) { ex.speak?.let { audio.play(it, ex.audio) } }
    ExerciseLayout(ex.instruction, selected != null && !locked, { onSubmit(selected == ex.answer, ex.options[ex.answer]) }) {
        LessonImage(ex.image, 96.dp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            ex.speak?.let { s -> SpeakerButton(onClick = { audio.play(s, ex.audio) }); Spacer(Modifier.width(12.dp)) }
            Column {
                Text(ex.prompt, fontSize = if (ex.prompt.isChinese()) 44.sp else 26.sp)
                ex.pinyin?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleMedium) }
            }
        }
        Spacer(Modifier.height(8.dp))
        ex.options.forEachIndexed { i, option -> OptionCard(option, selected == i, !locked) { selected = i } }
    }
}

@Composable
private fun ListenView(ex: ListenExercise, audio: AudioPlayer, locked: Boolean, onSubmit: (Boolean, String) -> Unit) {
    var selected by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) { audio.play(ex.speak, ex.audio) }
    ExerciseLayout(ex.instruction, selected != null && !locked, { onSubmit(selected == ex.answer, ex.options[ex.answer]) }) {
        SpeakerButton(onClick = { audio.play(ex.speak, ex.audio) }, modifier = Modifier.padding(16.dp))
        ex.options.forEachIndexed { i, option -> OptionCard(option, selected == i, !locked) { selected = i } }
    }
}

private val toneNames = listOf("1st · high & flat", "2nd · rising", "3rd · dip & rise", "4th · falling")

@Composable
private fun ToneView(ex: ToneExercise, audio: AudioPlayer, locked: Boolean, onSubmit: (Boolean, String) -> Unit) {
    var selected by remember { mutableStateOf<Int?>(null) }
    val base = Pinyin.stripTones(ex.pinyin)
    val correct = Pinyin.toneOf(ex.pinyin)
    val play = { audio.play(ex.hanzi ?: Pinyin.toMarked(ex.pinyin), ex.audio, syllable = ex.pinyin) }
    LaunchedEffect(Unit) { play() }
    ExerciseLayout("Which tone do you hear?", selected != null && !locked, {
        onSubmit(selected == correct, Pinyin.syllableToMarked(ex.pinyin) + (ex.hanzi?.let { "  $it" } ?: ""))
    }) {
        SpeakerButton(onClick = play, modifier = Modifier.padding(8.dp))
        Text(base, fontSize = 32.sp, fontWeight = FontWeight.Bold)
        for (tone in 1..4) {
            OptionCard("${Pinyin.syllableToMarked("$base$tone")}   ${toneNames[tone - 1]}", selected == tone, !locked) { selected = tone }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ArrangeView(ex: ArrangeExercise, audio: AudioPlayer, locked: Boolean, onSubmit: (Boolean, String) -> Unit) {
    val bank = remember { (ex.answer + ex.distractors).shuffled() }
    val chosen = remember { mutableStateListOf<Int>() } // indexes into bank, in answer order
    ExerciseLayout("Translate this sentence", chosen.isNotEmpty() && !locked, {
        onSubmit(chosen.map { bank[it] } == ex.answer, ex.answer.joinToString(""))
        audio.play(ex.answer.joinToString(""))
    }) {
        Text(ex.english, style = MaterialTheme.typography.headlineSmall, modifier = Modifier.fillMaxWidth())
        Surface(
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp),
        ) {
            FlowRow(Modifier.padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                chosen.forEach { i -> WordTile(bank[i], enabled = !locked) { chosen.remove(i) } }
            }
        }
        Spacer(Modifier.height(16.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            bank.forEachIndexed { i, word ->
                WordTile(word, enabled = !locked && i !in chosen, used = i in chosen) { chosen.add(i) }
            }
        }
    }
}

@Composable
private fun WordTile(word: String, enabled: Boolean, used: Boolean = false, onClick: () -> Unit) {
    OutlinedCard(onClick = onClick, enabled = enabled) {
        Text(
            word,
            fontSize = 24.sp,
            color = if (used) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
        )
    }
}

@Composable
private fun WriteView(ex: WriteExercise, container: AppContainer, locked: Boolean, onSubmit: (Boolean, String) -> Unit) {
    val strokes by produceState<Map<String, CharStrokes>?>(null) { value = container.strokes.await() }
    val label = listOfNotNull(ex.pinyin, ex.english).joinToString(" · ")
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        Text("Write the character", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth())
        Text("${ex.character}  $label", style = MaterialTheme.typography.titleMedium, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp))
        val all = strokes
        val data = all?.get(ex.character)
        when {
            all == null -> Loading(Modifier.weight(1f))
            data == null -> {
                Text("Stroke data for ${ex.character} is not bundled.", modifier = Modifier.weight(1f))
                PrimaryButton("Continue", { onSubmit(true, ex.character) }, enabled = !locked)
            }
            else -> {
                CharacterPractice(data, onComplete = { if (!locked) onSubmit(true, ex.character) }, modifier = Modifier.weight(1f))
                TextButton(onClick = { onSubmit(true, ex.character) }, enabled = !locked) { Text("Can't write now — skip") }
            }
        }
    }
}

@Composable
private fun FeedbackBar(feedback: Feedback, onContinue: () -> Unit, modifier: Modifier) {
    val accent = if (feedback.correct) AppColors.Correct else AppColors.Wrong
    Surface(
        color = lerp(MaterialTheme.colorScheme.surface, accent, 0.18f),
        shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text(
                if (feedback.correct) "Nice work! 🎉" else "Correct answer:",
                color = accent,
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.titleLarge,
            )
            if (!feedback.correct) Text(feedback.correctAnswer, style = MaterialTheme.typography.headlineSmall)
            Spacer(Modifier.height(12.dp))
            PrimaryButton("Continue", onContinue, color = accent)
        }
    }
}

@Composable
private fun FinishedView(phase: LessonPhase.Finished, review: Boolean, onExit: () -> Unit) {
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Text("🎉", fontSize = 96.sp)
        Text(if (review) "Review complete!" else "Lesson complete!", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(16.dp))
        Text("+${phase.xp} XP", style = MaterialTheme.typography.titleLarge, color = AppColors.Gold, fontWeight = FontWeight.Bold)
        Text("Accuracy ${phase.accuracy}%", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(32.dp))
        PrimaryButton("Continue", onExit)
    }
}
