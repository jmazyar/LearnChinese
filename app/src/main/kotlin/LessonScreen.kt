package io.github.jmazyar.learnchinese

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.toMutableStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.input.pointer.pointerInput
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// A lesson: new words are taught right before the exercises that use them. Wrong answers come back at the end.

/** How a lesson is opened. [route] is its value in the navigation route. */
enum class LessonMode {
    /** Continue a saved run if there is one, else start one. */
    Resume,

    /** Start a new scored run, dropping any saved one. */
    Fresh,

    /** Walk through a finished lesson with the answers shown; records nothing. */
    Browse,
    ;

    val route: String get() = name.lowercase()

    companion object {
        fun of(route: String?): LessonMode = entries.firstOrNull { it.route == route } ?: Resume
    }
}

sealed interface LessonPhase {
    data object Loading : LessonPhase
    data object Active : LessonPhase

    /** The lesson could not be loaded (unknown id or unreadable file). */
    data object Failed : LessonPhase
    data class Finished(val xp: Int, val accuracy: Int) : LessonPhase
}

class LessonViewModel(
    private val container: AppContainer,
    private val lessonId: String,
    mode: LessonMode = LessonMode.Resume,
) : ViewModel() {
    var phase by mutableStateOf<LessonPhase>(LessonPhase.Loading)
        private set

    /** The step on screen (live or looked back at), with its answer if it has one. */
    var viewed by mutableStateOf<ShownStep?>(null)
        private set

    /** The viewed position in this session; changes for every step shown, so each one starts fresh. */
    var position by mutableIntStateOf(0)
        private set
    /** Changes when the lesson starts over, so the first step starts fresh too. */
    var runId by mutableIntStateOf(0)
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

    /** Pinyin under question prompts; when off, a "Show pinyin" button reveals it. Word cards always show it. */
    var pinyinInQuestions by mutableStateOf(true)
        private set

    /** The word cards that hints and explanations come from: the lesson's intro, or the deck in a review. */
    var cards by mutableStateOf<List<IntroCard>>(emptyList())
        private set

    private var lesson: Lesson? = null

    /** [SessionSnapshots.fingerprint] of [lesson], computed once rather than on every save. */
    private var fingerprint = 0
    private var session = LessonSession(emptyList())
    private var exerciseCount = 0

    /** Words already graded for review in this session: only the first answer counts. */
    private val graded = mutableSetOf<String>()

    /** A review session: of the deck, or of the saved words ([SAVED_LESSON_ID]). */
    val isReview = lessonId == REVIEW_LESSON_ID || lessonId == SAVED_LESSON_ID

    /** Browsing a finished lesson: free back and forward, answers shown, nothing recorded. */
    val isBrowse = mode == LessonMode.Browse && !isReview

    /** Unfinished runs of path lessons are saved, so they can be continued later. */
    val isSaved = !isReview && !isBrowse

    /** The newest state to save (null clears it); read by the write itself, see [ProgressRepository.writeSession]. */
    @Volatile private var pendingSave: String? = null
    private var ready = false

    init {
        viewModelScope.launch {
            container.progress.pinyinInQuestions.collect { pinyinInQuestions = it }
        }
        viewModelScope.launch {
            container.progress.soundOn.collect {
                soundOn = it
                container.audio.muted = !it // mutes pronunciations and speech too, not just effects
            }
        }
        viewModelScope.launch {
            val (loaded, teach) = try {
                withContext(Dispatchers.IO) {
                    if (isReview) buildReview() else container.content.lesson(lessonId).let { it to it.intro }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A missing or broken lesson file shows a message instead of crashing.
                phase = LessonPhase.Failed
                return@launch
            }
            if (isSaved) fingerprint = withContext(Dispatchers.Default) { SessionSnapshots.fingerprint(loaded) }
            lesson = loaded
            cards = teach
            exerciseCount = loaded.exercises.size
            session = when {
                isBrowse -> LessonSession.browse(LessonPlan.browseSteps(loaded))
                else -> {
                    val saved = if (isSaved && mode == LessonMode.Resume) container.progress.savedSession(lessonId) else null
                    // A save that no longer fits the lesson is dropped (and overwritten below).
                    val restored = saved?.let { SessionSnapshots.restore(loaded, it) }
                    restored?.let { graded.addAll(it.graded) }
                    restored?.session ?: LessonSession(LessonPlan.steps(loaded, seenKinds()))
                }
            }
            ready = true
            sync()
            phase = LessonPhase.Active
            if (!isBrowse && session.isFinished) finish()
        }
    }

    private suspend fun seenKinds(): Set<ExerciseKind> = container.progress.seenTips.first()
        .mapNotNull { name -> ExerciseKind.entries.firstOrNull { it.name == name } }
        .toSet()

    /** Copies the session into Compose state and saves it. */
    private fun sync() {
        viewed = session.viewed
        position = session.position
        isLive = session.isLive
        canGoBack = session.canGoBack
        canGoForward = session.canGoForward
        progress = session.progress
        save()
    }

    private fun save() {
        if (!isSaved || !ready) return
        val current = lesson ?: return
        pendingSave = SessionSnapshots.capture(current, session, graded, fingerprint)?.let(SessionSnapshots::encode)
        container.scope.launch { container.progress.writeSession(lessonId) { pendingSave } }
    }

    /** Drops this run, saved state included, and starts the lesson again. */
    fun restart() {
        val current = lesson ?: return
        if (!isSaved) return
        viewModelScope.launch {
            session = LessonSession(LessonPlan.steps(current, seenKinds()))
            graded.clear()
            runId++
            sync()
            phase = LessonPhase.Active
            if (session.isFinished) finish()
        }
    }

    fun back() {
        if (session.back()) sync()
    }

    fun forward() {
        if (session.forward()) sync()
    }

    private suspend fun buildReview(): Pair<Lesson, List<IntroCard>> {
        val deck = container.progress.deck.first()
        val today = LocalDate.now().toEpochDay()
        val saved = if (lessonId == SAVED_LESSON_ID) container.progress.saved.first().values.toList() else null
        val words = saved?.let { ReviewBuilder.savedSession(it, deck, today) }
            ?: Scheduler.session(deck.values, today).map { it.word }
        val known = (deck.values.map { it.word } + saved.orEmpty()).distinctBy { it.hanzi }
        // Distractors from the deck; with a small deck, add words from the whole course.
        val pool = if (known.size >= 8) known else known + container.content.vocabulary()
        val title = if (saved != null) "Saved words" else "Review"
        return ReviewBuilder.build(words, pool, id = lessonId, title = title) to LessonPlan.cardsOf(known)
    }

    /** Moves past a teaching or "How this works" card. */
    fun next() {
        val step = session.advance() ?: return
        if (step is LessonStep.Coach) container.scope.launch { container.progress.markTipSeen(step.kind.name) }
        sync()
        if (session.isFinished) finish()
    }

    /** Records the answer to the live exercise; [given] is what the learner answered, if anything. */
    fun submit(outcome: Outcome, given: String?) {
        val exercise = (session.live as? LessonStep.Practice)?.exercise ?: return
        val feedback = Feedback(outcome, LessonPlan.correctAnswer(exercise), LessonPlan.explanation(exercise, cards), given)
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

    fun togglePinyin() {
        val on = !pinyinInQuestions
        pinyinInQuestions = on
        container.scope.launch { container.progress.setPinyinInQuestions(on) }
    }

    fun toggleSound() {
        val on = !soundOn
        soundOn = on
        container.audio.muted = !on
        container.scope.launch { container.progress.setSoundOn(on) }
    }

    override fun onCleared() {
        // The mute switch belongs to lessons: leaving one restores sound for the other screens.
        container.audio.muted = false
        super.onCleared()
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
                        answer != null && answer.hasHan() -> audio.play(answer)
                        speak != null -> audio.play(speak, exercise.audio)
                        exercise.prompt.hasHan() -> audio.play(exercise.prompt)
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
        if (isBrowse) return
        pendingSave = null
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
fun LessonScreen(container: AppContainer, lessonId: String, mode: LessonMode, onExit: () -> Unit) {
    // After the app was killed in the background, this screen comes back with the mode it was opened
    // with. A "fresh" run started then has been saved since, so it must be continued, not restarted.
    var opened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) { opened = true }
    val vm: LessonViewModel = viewModel(key = "$lessonId/${mode.route}") {
        LessonViewModel(container, lessonId, if (opened && mode == LessonMode.Fresh) LessonMode.Resume else mode)
    }
    val active = vm.phase == LessonPhase.Active
    var confirmRestart by remember { mutableStateOf(false) }
    var confirmExit by remember { mutableStateOf(false) }
    // System back asks before leaving a lesson in progress; swipes move between steps.
    BackHandler(enabled = active && !vm.isBrowse) { confirmExit = true }

    // Swipes: right = previous step, left = next step. Going forward is allowed where the
    // → button or Continue would go: an earlier step, a card, or an answered question.
    val shownStep = vm.viewed
    val swipeBack: (() -> Unit)? = if (active && vm.canGoBack) ({ vm.back() }) else null
    val swipeForward: (() -> Unit)? = when {
        !active || shownStep == null -> null
        !vm.isLive -> if (vm.canGoForward) ({ vm.forward() }) else null
        shownStep.step is LessonStep.Practice -> if (shownStep.feedback != null) ({ vm.continueAfterFeedback() }) else null
        else -> ({ vm.next() })
    }
    val latestSwipeBack by rememberUpdatedState(swipeBack)
    val latestSwipeForward by rememberUpdatedState(swipeForward)

    Column(
        Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                // Children that drag themselves (the writing pad) consume their events, so they
                // never turn into swipes.
                var total = 0f
                detectHorizontalDragGestures(
                    onDragStart = { total = 0f },
                    onDragCancel = { total = 0f },
                    onDragEnd = {
                        val threshold = 72.dp.toPx()
                        when {
                            total > threshold -> latestSwipeBack?.invoke()
                            total < -threshold -> latestSwipeForward?.invoke()
                        }
                        total = 0f
                    },
                ) { change, dragAmount ->
                    total += dragAmount
                    change.consume()
                }
            }
            .padding(16.dp),
    ) {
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
            val soundLabel = if (vm.soundOn) "Mute all sounds" else "Turn sounds on"
            IconButton(onClick = vm::toggleSound, modifier = Modifier.semantics { contentDescription = soundLabel }) {
                Text(if (vm.soundOn) "🔊" else "🔇", fontSize = 20.sp)
            }
            val pinyinLabel = if (vm.pinyinInQuestions) "Hide pinyin in questions" else "Show pinyin in questions"
            IconButton(onClick = vm::togglePinyin, modifier = Modifier.semantics { contentDescription = pinyinLabel }) {
                Text(
                    "拼",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary.copy(alpha = if (vm.pinyinInQuestions) 1f else 0.35f),
                    textDecoration = if (vm.pinyinInQuestions) null else TextDecoration.LineThrough,
                )
            }
            if (vm.isSaved) {
                IconButton(onClick = { confirmRestart = true }, enabled = active) {
                    Icon(Icons.Filled.Refresh, contentDescription = "Start over")
                }
            }
        }
        Spacer(Modifier.height(16.dp))
        when (val phase = vm.phase) {
            LessonPhase.Loading -> Loading()
            LessonPhase.Failed -> Column(
                Modifier.fillMaxSize(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text("This lesson couldn't be opened.", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
                Spacer(Modifier.height(24.dp))
                PrimaryButton("Back", onExit)
            }
            LessonPhase.Active -> vm.viewed?.let { shown ->
                val live = vm.isLive
                if (!live) {
                    Text(
                        if (vm.isBrowse) "Browsing · answers are shown" else "Looking back · answers can't be changed",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.secondary,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                }
                // On an earlier step, Continue walks forward again towards the live step;
                // at the end of a browsed lesson it closes it.
                val onNext: () -> Unit = when {
                    live -> vm::next
                    vm.canGoForward -> vm::forward
                    else -> onExit
                }
                key(vm.runId, vm.position) {
                    CompositionLocalProvider(LocalPinyinInQuestions provides vm.pinyinInQuestions) {
                        when (val step = shown.step) {
                            is LessonStep.Teach -> IntroCardView(step.card, container, onNext)
                            is LessonStep.Coach -> CoachView(step.kind, container, onNext)
                            is LessonStep.Practice -> ExerciseHost(
                                step.exercise,
                                container,
                                vm.cards,
                                shown.feedback,
                                vm::submit,
                                if (live) vm::continueAfterFeedback else onNext,
                                Modifier.weight(1f),
                            )
                        }
                    }
                }
            }
            is LessonPhase.Finished -> FinishedView(phase, vm.isReview, onExit)
        }
    }
    if (confirmExit) {
        AlertDialog(
            onDismissRequest = { confirmExit = false },
            title = { Text(if (vm.isReview) "Leave this review?" else "Leave this lesson?") },
            text = {
                Text(
                    if (vm.isSaved) "Your progress is saved: you can continue where you left off."
                    else "Answers so far still count for your review schedule.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmExit = false
                    onExit()
                }) { Text("Leave") }
            },
            dismissButton = { TextButton(onClick = { confirmExit = false }) { Text("Stay") } },
        )
    }
    if (confirmRestart) {
        AlertDialog(
            onDismissRequest = { confirmRestart = false },
            title = { Text("Start over?") },
            text = { Text("Your answers in this lesson so far will be cleared and the lesson starts from the beginning.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmRestart = false
                    vm.restart()
                }) { Text("Start over") }
            },
            dismissButton = { TextButton(onClick = { confirmRestart = false }) { Text("Cancel") } },
        )
    }
}

/**
 * A word's picture, characters, pinyin, meaning, play button and note. The Chinese and pinyin in
 * the note play when tapped; a tip (no characters) with any gets a Listen button for all of them.
 */
@Composable
private fun WordCardContent(card: IntroCard, container: AppContainer, imageSize: Dp = 120.dp, hanziSize: TextUnit = 64.sp) {
    val audio = container.audio
    LessonImage(card.image, imageSize)
    card.hanzi?.let { Text(it, fontSize = hanziSize) }
    card.pinyin?.let { Text(it, style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.primary) }
    card.english?.let { Text(it, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center) }
    card.hanzi?.let { hanzi -> SpeakerButton(onClick = { audio.play(hanzi, card.audio) }, size = 72.dp) }
    card.note?.let { note ->
        SpeakableText(note, container, style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
        if (card.hanzi == null) {
            // Readings right after their characters (马 mǎ) are not played twice.
            val pieces = remember(note) { Speakable.parse(note).filter { it !is Speakable.Plain && !(it is Speakable.PinyinWord && it.isReading) } }
            if (pieces.isNotEmpty()) {
                val speaker = rememberPieceSpeaker(container)
                TextButton(onClick = { speaker.speak(pieces) }) { Text("▶ Listen") }
            }
        }
    }
}

@Composable
private fun ColumnScope.IntroCardView(card: IntroCard, container: AppContainer, onNext: () -> Unit) {
    val audio = container.audio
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
            WordCardContent(card, container)
        }
    }
    Spacer(Modifier.height(16.dp))
    PrimaryButton("Continue", onNext)
}

@Composable
private fun ColumnScope.CoachView(kind: ExerciseKind, container: AppContainer, onNext: () -> Unit) {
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
            SpeakableText(coaching.body, container, style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
            if (coaching.points.isNotEmpty()) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        coaching.points.forEach { SpeakableText("•  $it", container, style = MaterialTheme.typography.bodyLarge) }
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
private fun HintSheet(cards: List<IntroCard>, container: AppContainer, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("💡 Hint", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            cards.forEachIndexed { i, card ->
                if (i > 0) HorizontalDivider(Modifier.padding(vertical = 8.dp))
                WordCardContent(card, container, imageSize = 72.dp, hanziSize = 48.sp)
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
    onSubmit: (Outcome, String?) -> Unit,
    onContinue: () -> Unit,
    modifier: Modifier,
) {
    val locked = feedback != null
    val hints = remember(exercise, cards) { LessonPlan.focusCards(exercise, cards) }
    var showHint by rememberSaveable { mutableStateOf(false) }
    val answer: Answer = { ok, given -> onSubmit(if (ok) Outcome.Correct else Outcome.Wrong, given) }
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
                    is WriteExercise -> WriteView(exercise, container, locked, answer) { onSubmit(Outcome.Skipped, null) }
                }
            }
        }
        if (feedback != null) FeedbackBar(feedback, container, onContinue, Modifier.align(Alignment.BottomCenter))
    }
    if (showHint) HintSheet(hints, container) { showHint = false }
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

/** Reports an answer: whether it was right and what the learner gave, if anything. */
private typealias Answer = (ok: Boolean, given: String?) -> Unit

@Composable
private fun OptionCard(text: String, selected: Boolean, enabled: Boolean, correct: Boolean = false, onClick: () -> Unit) {
    OutlinedCard(
        onClick = onClick,
        enabled = enabled,
        border = BorderStroke(
            if (selected || correct) 3.dp else 1.dp,
            when {
                correct -> AppColors.Correct
                selected -> MaterialTheme.colorScheme.primary
                else -> MaterialTheme.colorScheme.outlineVariant
            },
        ),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text,
            fontSize = if (text.hasHan()) 26.sp else 18.sp,
            modifier = Modifier.fillMaxWidth().padding(18.dp),
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun ChoiceView(ex: ChoiceExercise, audio: AudioPlayer, locked: Boolean, onSubmit: Answer) {
    var selected by rememberSaveable { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) { ex.speak?.let { audio.play(it, ex.audio) } }
    ExerciseLayout(ex.instruction, selected != null && !locked, { onSubmit(selected == ex.answer, selected?.let { ex.options.getOrNull(it) }) }) {
        LessonImage(ex.image, 96.dp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            ex.speak?.let { s -> SpeakerButton(onClick = { audio.play(s, ex.audio) }, size = 72.dp); Spacer(Modifier.width(12.dp)) }
            Column {
                Text(ex.prompt, fontSize = if (ex.prompt.hasHan()) 44.sp else 26.sp)
                ex.pinyin?.let { QuestionPinyin(it, revealed = locked) }
            }
        }
        Spacer(Modifier.height(8.dp))
        ex.options.forEachIndexed { i, option -> OptionCard(option, selected == i, !locked, correct = locked && i == ex.answer) { selected = i } }
    }
}

/** Pinyin under a question; with pinyin turned off it stays hidden until tapped or answered. */
@Composable
private fun QuestionPinyin(pinyin: String, revealed: Boolean) {
    var shown by remember(pinyin) { mutableStateOf(false) }
    if (LocalPinyinInQuestions.current || revealed || shown) {
        Text(pinyin, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleMedium)
    } else {
        TextButton(onClick = { shown = true }, contentPadding = PaddingValues(0.dp)) { Text("Show pinyin") }
    }
}

/** Whether question prompts show their pinyin; provided by the lesson screen. */
val LocalPinyinInQuestions = compositionLocalOf { true }

@Composable
private fun ListenView(ex: ListenExercise, audio: AudioPlayer, locked: Boolean, onSubmit: Answer) {
    var selected by rememberSaveable { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) { audio.play(ex.speak, ex.audio) }
    ExerciseLayout(ex.instruction, selected != null && !locked, { onSubmit(selected == ex.answer, selected?.let { ex.options.getOrNull(it) }) }) {
        SpeakerButton(onClick = { audio.play(ex.speak, ex.audio) }, modifier = Modifier.padding(16.dp), size = 96.dp)
        ex.options.forEachIndexed { i, option -> OptionCard(option, selected == i, !locked, correct = locked && i == ex.answer) { selected = i } }
    }
}

@Composable
private fun ToneView(ex: ToneExercise, audio: AudioPlayer, locked: Boolean, onSubmit: Answer) {
    var selected by rememberSaveable { mutableStateOf<Int?>(null) }
    val base = Pinyin.stripTones(ex.pinyin)
    val correct = Pinyin.toneOf(ex.pinyin)
    val play = { audio.play(ex.hanzi ?: Pinyin.toMarked(ex.pinyin), ex.audio, syllable = ex.pinyin) }
    LaunchedEffect(Unit) { play() }
    ExerciseLayout("Which tone do you hear?", selected != null && !locked, {
        onSubmit(selected == correct, selected?.let { Pinyin.syllableToMarked("$base$it") })
    }) {
        SpeakerButton(onClick = play, modifier = Modifier.padding(8.dp), size = 96.dp)
        Text(base, fontSize = 32.sp, fontWeight = FontWeight.Bold)
        for (tone in 1..4) {
            OptionCard(
                "${Pinyin.syllableToMarked("$base$tone")}   ${PinyinChart.TONE_DESCRIPTIONS[tone - 1]}",
                selected == tone,
                !locked,
                correct = locked && tone == correct,
            ) { selected = tone }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ArrangeView(ex: ArrangeExercise, locked: Boolean, onSubmit: Answer) {
    // Saved, so turning the phone keeps the tile order and the tiles already picked.
    val bank = rememberSaveable { ArrayList((ex.answer + ex.distractors).shuffled()) }
    val chosen = rememberSaveable(saver = indexListSaver) { mutableStateListOf<Int>() } // indexes into bank, in answer order
    ExerciseLayout("Translate this sentence", chosen.isNotEmpty() && !locked, {
        val words = chosen.map { bank[it] }
        onSubmit(words == ex.answer, words.joinToString(""))
    }) {
        Text(ex.english, style = MaterialTheme.typography.headlineSmall, modifier = Modifier.fillMaxWidth())
        Surface(
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp),
        ) {
            FlowRow(Modifier.padding(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (locked && chosen.isEmpty()) {
                    // Looking back or browsing: show the right sentence.
                    ex.answer.forEach { word -> WordTile(word, enabled = false) {} }
                } else {
                    chosen.forEach { i -> WordTile(bank[i], enabled = !locked) { chosen.remove(i) } }
                }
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

private val indexListSaver = listSaver<SnapshotStateList<Int>, Int>(
    save = { it.toList() },
    restore = { it.toMutableStateList() },
)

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
                PrimaryButton("Continue", { onSubmit(true, null) }, enabled = !locked)
            }
            else -> {
                CharacterPractice(data, onComplete = { if (!locked) onSubmit(true, null) }, modifier = Modifier.weight(1f))
                TextButton(onClick = onSkip, enabled = !locked) { Text("Can't write now — skip") }
            }
        }
    }
}

@Composable
private fun FeedbackBar(feedback: Feedback, container: AppContainer, onContinue: () -> Unit, modifier: Modifier) {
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
                when {
                    feedback.revealed -> "Answer:"
                    feedback.outcome == Outcome.Correct -> "Nice work! 🎉"
                    feedback.outcome == Outcome.Wrong -> "Correct answer:"
                    else -> "Skipped — you'll practise ${feedback.correctAnswer} later"
                },
                color = accent,
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.titleLarge,
            )
            if (feedback.revealed || feedback.outcome == Outcome.Wrong) {
                Text(feedback.correctAnswer, style = MaterialTheme.typography.headlineSmall)
                feedback.given?.takeIf { it.isNotBlank() }?.let { Text("You answered: $it", style = MaterialTheme.typography.bodyLarge) }
            }
            feedback.explanation?.let { text ->
                Column(Modifier.padding(top = 6.dp).heightIn(max = 120.dp).verticalScroll(rememberScrollState())) {
                    SpeakableText(text, container, style = MaterialTheme.typography.bodyLarge)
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
