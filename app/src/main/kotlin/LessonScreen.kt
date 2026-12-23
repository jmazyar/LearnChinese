package io.github.jmazyar.learnchinese

import androidx.activity.compose.BackHandler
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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// A lesson: new words are taught right before the exercises that use them. Wrong answers come back at the end.

sealed interface LessonPhase {
    data object Loading : LessonPhase
    data object Active : LessonPhase
    data class Finished(val xp: Int, val accuracy: Int) : LessonPhase
}

class LessonViewModel(private val container: AppContainer, private val lessonId: String) : ViewModel() {
    var phase by mutableStateOf<LessonPhase>(LessonPhase.Loading)
        private set

    /** The step on screen (live or looked back at), with its answer if it has one. */
    var viewed by mutableStateOf<ShownStep?>(null)
        private set

    /** The viewed position in this session; changes for every step shown, so each one starts fresh. */
    var position by mutableIntStateOf(0)
        private set
    var isLive by mutableStateOf(true)
        private set
    var canGoBack by mutableStateOf(false)
        private set
    var canGoForward by mutableStateOf(false)
        private set

    /** Progress of the live step, not the viewed one. */
    var progress by mutableFloatStateOf(0f)
        private set

    var soundOn by mutableStateOf(true)
        private set

    /** The word cards that hints and explanations come from: the lesson's intro, or the deck in a review. */
    var cards by mutableStateOf<List<IntroCard>>(emptyList())
        private set

    private var lesson: Lesson? = null
    private var session = LessonSession(emptyList())
    private var exerciseCount = 0

    /** Words already graded for review in this session: only the first answer counts. */
    private val graded = mutableSetOf<String>()

    val isReview = lessonId == REVIEW_LESSON_ID

    init {
        viewModelScope.launch { container.progress.soundOn.collect { soundOn = it } }
        viewModelScope.launch {
            val (loaded, teach) = withContext(Dispatchers.IO) {
                if (isReview) buildReview() else container.content.lesson(lessonId).let { it to it.intro }
            }
            val seen = container.progress.seenTips.first()
                .mapNotNull { name -> ExerciseKind.entries.firstOrNull { it.name == name } }
                .toSet()
            lesson = loaded
            cards = teach
            exerciseCount = loaded.exercises.size
            session = LessonSession(LessonPlan.steps(loaded, seen))
            sync()
            phase = LessonPhase.Active
            if (session.isFinished) finish()
        }
    }

    /** Copies the session into Compose state. */
    private fun sync() {
        viewed = session.viewed
        position = session.position
        isLive = session.isLive
        canGoBack = session.canGoBack
        canGoForward = session.canGoForward
        progress = session.progress
    }

    fun back() {
        if (session.back()) sync()
    }

    fun forward() {
        if (session.forward()) sync()
    }

    private suspend fun buildReview(): Pair<Lesson, List<IntroCard>> {
        val deck = container.progress.deck.first()
        val words = Scheduler.session(deck.values, LocalDate.now().toEpochDay()).map { it.word }
        val known = deck.values.map { it.word }
        // Distractors from the deck; with a small deck, add words from the whole course.
        val pool = if (known.size >= 8) known else known + container.content.vocabulary()
        return ReviewBuilder.build(words, pool) to LessonPlan.cardsOf(known)
    }

    /** Moves past a teaching or "How this works" card. */
    fun next() {
        val step = session.advance() ?: return
        if (step is LessonStep.Coach) container.scope.launch { container.progress.markTipSeen(step.kind.name) }
        sync()
        if (session.isFinished) finish()
    }

    fun submit(outcome: Outcome, correctAnswer: String, given: String?) {
        val exercise = (session.live as? LessonStep.Practice)?.exercise ?: return
        val feedback = Feedback(outcome, correctAnswer, LessonPlan.explanation(exercise, cards), given)
        if (!session.answer(feedback)) return
        val words = Scheduler.testedWords(exercise).filter { graded.add(it) }
        if (words.isNotEmpty()) container.scope.launch { container.progress.recordAnswer(words, outcome.countsAsCorrect) }
        sync()
        when (outcome) {
            Outcome.Correct -> sound(Sfx.Correct)
            Outcome.Wrong -> sound(Sfx.Wrong)
            Outcome.Skipped -> {}
        }
        // Let the learner hear the right answer after a mistake (and every built sentence).
        if (outcome == Outcome.Wrong) {
            speakAnswer(exercise, 450)
        } else if (exercise is ArrangeExercise) {
            speakAnswer(exercise, 250)
        }
    }

    fun continueAfterFeedback() {
        if (!session.continueAfterFeedback()) return
        sync()
        if (session.isFinished) finish()
    }

    fun toggleSound() {
        val on = !soundOn
        soundOn = on
        container.scope.launch { container.progress.setSoundOn(on) }
    }

    private fun sound(sfx: Sfx) {
        if (soundOn) container.sounds.play(sfx)
    }

    private fun speakAnswer(exercise: Exercise, delayMs: Long) {
        viewModelScope.launch {
            delay(delayMs)
            val audio = container.audio
            when (exercise) {
                is ChoiceExercise -> {
                    val answer = exercise.options.getOrNull(exercise.answer)
                    val speak = exercise.speak
                    when {
                        answer != null && answer.isChinese() -> audio.play(answer)
                        speak != null -> audio.play(speak, exercise.audio)
                        exercise.prompt.isChinese() -> audio.play(exercise.prompt)
                    }
                }
                is ListenExercise -> audio.play(exercise.speak, exercise.audio)
                is ToneExercise -> audio.play(exercise.hanzi ?: Pinyin.toMarked(exercise.pinyin), exercise.audio, syllable = exercise.pinyin)
                is ArrangeExercise -> audio.play(exercise.answer.joinToString(""))
                is WriteExercise -> audio.play(exercise.character)
            }
        }
    }

    private fun finish() {
        val xp = if (isReview && exerciseCount == 0) 0 else LessonPlan.xp(session.mistakes, session.skipped)
        val accuracy = LessonPlan.accuracy(session.correct, session.mistakes, session.skipped)
        phase = LessonPhase.Finished(xp, accuracy)
        sound(Sfx.Complete)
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
    val active = vm.phase == LessonPhase.Active
    // System back steps back through the lesson first; with no history it leaves as before.
    BackHandler(enabled = active && vm.canGoBack) { vm.back() }
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onExit) { Icon(Icons.Filled.Close, contentDescription = if (vm.isReview) "Close review" else "Close lesson") }
            IconButton(onClick = vm::back, enabled = active && vm.canGoBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Previous step")
            }
            LinearProgressIndicator(
                progress = { vm.progress },
                modifier = Modifier.weight(1f).height(14.dp).clip(RoundedCornerShape(7.dp)),
            )
            IconButton(onClick = vm::forward, enabled = active && vm.canGoForward) {
                Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = "Next step")
            }
            val soundLabel = if (vm.soundOn) "Turn sound effects off" else "Turn sound effects on"
            IconButton(onClick = vm::toggleSound, modifier = Modifier.semantics { contentDescription = soundLabel }) {
                Text(if (vm.soundOn) "🔊" else "🔇", fontSize = 20.sp)
            }
        }
        Spacer(Modifier.height(16.dp))
        when (val phase = vm.phase) {
            LessonPhase.Loading -> Loading()
            LessonPhase.Active -> vm.viewed?.let { shown ->
                val live = vm.isLive
                if (!live) {
                    Text(
                        "Looking back · answers can't be changed",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.secondary,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                }
                // On an earlier step, Continue walks forward again towards the live step.
                val onNext: () -> Unit = if (live) vm::next else vm::forward
                key(vm.position) {
                    when (val step = shown.step) {
                        is LessonStep.Teach -> IntroCardView(step.card, container.audio, onNext)
                        is LessonStep.Coach -> CoachView(step.kind, onNext)
                        is LessonStep.Practice -> ExerciseHost(
                            step.exercise,
                            container,
                            vm.cards,
                            shown.feedback,
                            vm::submit,
                            if (live) vm::continueAfterFeedback else vm::forward,
                            Modifier.weight(1f),
                        )
                    }
                }
            }
            is LessonPhase.Finished -> FinishedView(phase, vm.isReview, onExit)
        }
    }
}

/** A word's picture, characters, pinyin, meaning, play button and note. */
@Composable
private fun WordCardContent(card: IntroCard, audio: AudioPlayer, imageSize: Dp = 120.dp, hanziSize: TextUnit = 64.sp) {
    LessonImage(card.image, imageSize)
    card.hanzi?.let { Text(it, fontSize = hanziSize) }
    card.pinyin?.let { Text(it, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary) }
    card.english?.let { Text(it, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center) }
    card.hanzi?.let { hanzi -> SpeakerButton(onClick = { audio.play(hanzi, card.audio) }) }
    card.note?.let { Text(it, style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center) }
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
            WordCardContent(card, audio)
        }
    }
    Spacer(Modifier.height(16.dp))
    PrimaryButton("Continue", onNext)
}

@Composable
private fun ColumnScope.CoachView(kind: ExerciseKind, onNext: () -> Unit) {
    val coaching = LessonPlan.coaching(kind)
    Text(
        "How this works",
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
            Text(coaching.emoji, fontSize = 56.sp)
            Text(coaching.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Text(coaching.body, style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
            if (coaching.points.isNotEmpty()) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        coaching.points.forEach { Text("•  $it", style = MaterialTheme.typography.bodyLarge) }
                    }
                }
            }
        }
    }
    Spacer(Modifier.height(16.dp))
    PrimaryButton("Got it", onNext)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HintSheet(cards: List<IntroCard>, audio: AudioPlayer, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("💡 Hint", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            cards.forEachIndexed { i, card ->
                if (i > 0) HorizontalDivider(Modifier.padding(vertical = 8.dp))
                WordCardContent(card, audio, imageSize = 72.dp, hanziSize = 48.sp)
            }
        }
    }
}

@Composable
private fun ExerciseHost(
    exercise: Exercise,
    container: AppContainer,
    cards: List<IntroCard>,
    feedback: Feedback?,
    onSubmit: (Outcome, String, String?) -> Unit,
    onContinue: () -> Unit,
    modifier: Modifier,
) {
    val locked = feedback != null
    val hints = remember(exercise, cards) { LessonPlan.focusCards(exercise, cards) }
    var showHint by remember { mutableStateOf(false) }
    val answer: Answer = { ok, correctAnswer, given -> onSubmit(if (ok) Outcome.Correct else Outcome.Wrong, correctAnswer, given) }
    Box(modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxSize()) {
            if (hints.isNotEmpty()) {
                TextButton(onClick = { showHint = true }, modifier = Modifier.align(Alignment.End)) { Text("💡 Hint") }
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when (exercise) {
                    is ChoiceExercise -> ChoiceView(exercise, container.audio, locked, answer)
                    is ListenExercise -> ListenView(exercise, container.audio, locked, answer)
                    is ToneExercise -> ToneView(exercise, container.audio, locked, answer)
                    is ArrangeExercise -> ArrangeView(exercise, locked, answer)
                    is WriteExercise -> WriteView(exercise, container, locked, answer) { onSubmit(Outcome.Skipped, exercise.character, null) }
                }
            }
        }
        if (feedback != null) FeedbackBar(feedback, onContinue, Modifier.align(Alignment.BottomCenter))
    }
    if (showHint) HintSheet(hints, container.audio) { showHint = false }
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

/** Reports an answer: whether it was right, the right answer and what the learner gave, if anything. */
private typealias Answer = (ok: Boolean, correctAnswer: String, given: String?) -> Unit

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
private fun ChoiceView(ex: ChoiceExercise, audio: AudioPlayer, locked: Boolean, onSubmit: Answer) {
    var selected by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) { ex.speak?.let { audio.play(it, ex.audio) } }
    ExerciseLayout(ex.instruction, selected != null && !locked, { onSubmit(selected == ex.answer, ex.options[ex.answer], selected?.let { ex.options.getOrNull(it) }) }) {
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
private fun ListenView(ex: ListenExercise, audio: AudioPlayer, locked: Boolean, onSubmit: Answer) {
    var selected by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) { audio.play(ex.speak, ex.audio) }
    ExerciseLayout(ex.instruction, selected != null && !locked, { onSubmit(selected == ex.answer, ex.options[ex.answer], selected?.let { ex.options.getOrNull(it) }) }) {
        SpeakerButton(onClick = { audio.play(ex.speak, ex.audio) }, modifier = Modifier.padding(16.dp))
        ex.options.forEachIndexed { i, option -> OptionCard(option, selected == i, !locked) { selected = i } }
    }
}

private val toneNames = listOf("1st · high & flat", "2nd · rising", "3rd · dip & rise", "4th · falling")

@Composable
private fun ToneView(ex: ToneExercise, audio: AudioPlayer, locked: Boolean, onSubmit: Answer) {
    var selected by remember { mutableStateOf<Int?>(null) }
    val base = Pinyin.stripTones(ex.pinyin)
    val correct = Pinyin.toneOf(ex.pinyin)
    val play = { audio.play(ex.hanzi ?: Pinyin.toMarked(ex.pinyin), ex.audio, syllable = ex.pinyin) }
    LaunchedEffect(Unit) { play() }
    ExerciseLayout("Which tone do you hear?", selected != null && !locked, {
        val given = selected?.let { Pinyin.syllableToMarked("$base$it") }
        onSubmit(selected == correct, Pinyin.syllableToMarked(ex.pinyin) + (ex.hanzi?.let { "  $it" } ?: ""), given)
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
private fun ArrangeView(ex: ArrangeExercise, locked: Boolean, onSubmit: Answer) {
    val bank = remember { (ex.answer + ex.distractors).shuffled() }
    val chosen = remember { mutableStateListOf<Int>() } // indexes into bank, in answer order
    ExerciseLayout("Translate this sentence", chosen.isNotEmpty() && !locked, {
        val words = chosen.map { bank[it] }
        onSubmit(words == ex.answer, ex.answer.joinToString(""), words.joinToString(""))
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
private fun WriteView(
    ex: WriteExercise,
    container: AppContainer,
    locked: Boolean,
    onSubmit: Answer,
    onSkip: () -> Unit,
) {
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
                PrimaryButton("Continue", { onSubmit(true, ex.character, null) }, enabled = !locked)
            }
            else -> {
                CharacterPractice(data, onComplete = { if (!locked) onSubmit(true, ex.character, null) }, modifier = Modifier.weight(1f))
                TextButton(onClick = onSkip, enabled = !locked) { Text("Can't write now — skip") }
            }
        }
    }
}

@Composable
private fun FeedbackBar(feedback: Feedback, onContinue: () -> Unit, modifier: Modifier) {
    val accent = when (feedback.outcome) {
        Outcome.Correct -> AppColors.Correct
        Outcome.Wrong -> AppColors.Wrong
        Outcome.Skipped -> AppColors.Neutral
    }
    Surface(
        color = lerp(MaterialTheme.colorScheme.surface, accent, 0.18f),
        shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text(
                when (feedback.outcome) {
                    Outcome.Correct -> "Nice work! 🎉"
                    Outcome.Wrong -> "Correct answer:"
                    Outcome.Skipped -> "Skipped — you'll practise ${feedback.correctAnswer} later"
                },
                color = accent,
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.titleLarge,
            )
            if (feedback.outcome == Outcome.Wrong) {
                Text(feedback.correctAnswer, style = MaterialTheme.typography.headlineSmall)
                feedback.given?.takeIf { it.isNotBlank() }?.let { Text("You answered: $it", style = MaterialTheme.typography.bodyLarge) }
            }
            feedback.explanation?.let { text ->
                Column(Modifier.padding(top = 6.dp).heightIn(max = 120.dp).verticalScroll(rememberScrollState())) {
                    Text(text, style = MaterialTheme.typography.bodyLarge)
                }
            }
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
