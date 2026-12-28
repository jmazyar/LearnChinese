package io.github.jmazyar.learnchinese

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Info
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Dictionary tab (search and saved words; route "tools"), the pinyin chart and the About page.

private enum class ToolMode(val label: String) {
    Dictionary("Dictionary"),
    Saved("Saved"),
}

private sealed interface DictState {
    data object Loading : DictState
    data object Missing : DictState
    data class Ready(val dictionary: Dictionary) : DictState
}

/** Typing pauses this long before the dictionary searches; short, so results follow the typing. */
private const val SEARCH_DEBOUNCE_MS = 150L

/** Detail views open on top of each other (word -> character); keys are `hanzi<TAB>pinyin`, one per line. */
private fun detailKey(hanzi: String, pinyin: String?) = hanzi + "\t" + pinyin.orEmpty()

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ToolsScreen(
    container: AppContainer,
    onAbout: () -> Unit,
    onOpenLesson: (String, LessonMode) -> Unit = { _, _ -> },
    onWrite: ((String) -> Unit)? = null,
) {
    var mode by rememberSaveable { mutableStateOf(ToolMode.Dictionary) }
    var input by rememberSaveable { mutableStateOf("") }
    var details by rememberSaveable { mutableStateOf("") }
    val state by produceState<DictState>(DictState.Loading) {
        value = container.dictionary.await()?.let { DictState.Ready(it) } ?: DictState.Missing
    }
    val saved by container.progress.saved.collectAsState(initial = emptyMap())
    val dictionary = (state as? DictState.Ready)?.dictionary

    // Build the pinyin and English indexes early, so the first searches are quick.
    LaunchedEffect(dictionary) {
        dictionary?.let {
            withContext(Dispatchers.Default) {
                it.preparePinyin()
                it.prepareEnglish()
            }
        }
    }

    val toggleSave: (Word, Boolean) -> Unit = { word, on ->
        container.scope.launch { container.progress.setSaved(word, on) }
    }
    val openDetail: (String) -> Unit = { key ->
        details = (details.split('\n').filter { it.isNotEmpty() } + key).takeLast(20).joinToString("\n")
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Dictionary", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                TextSizeButton(container)
                IconButton(onClick = onAbout) { Icon(Icons.Filled.Info, contentDescription = "About") }
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ToolMode.entries.forEach { m ->
                    FilterChip(
                        selected = mode == m,
                        onClick = { mode = m },
                        label = { Text(if (m == ToolMode.Saved && saved.isNotEmpty()) "Saved (${saved.size})" else m.label) },
                    )
                }
            }
            if (mode == ToolMode.Dictionary) OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                label = { Text("Search: 你好, nihao, ni3hao3 or hello") },
                singleLine = true,
                trailingIcon = {
                    if (input.isNotEmpty()) IconButton(onClick = { input = "" }) { Icon(Icons.Filled.Clear, contentDescription = "Clear") }
                },
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
            )
            Column(Modifier.weight(1f)) {
                when (mode) {
                    ToolMode.Saved -> SavedWordsView(
                        saved = saved,
                        dictionary = dictionary,
                        audio = container.audio,
                        onToggleSave = toggleSave,
                        onOpen = openDetail,
                        onPractise = { onOpenLesson(SAVED_LESSON_ID, LessonMode.Fresh) },
                    )
                    ToolMode.Dictionary -> when (val s = state) {
                        DictState.Loading -> Loading()
                        DictState.Missing -> Text("The dictionary is missing from this build.")
                        is DictState.Ready -> DictionarySearch(s.dictionary, input, saved, container.audio, toggleSave, openDetail)
                    }
                }
            }
        }

        // The word detail covers the tab; the search stays composed underneath, so going back keeps it as it was.
        val stack = details.split('\n').filter { it.isNotEmpty() }
        val top = stack.lastOrNull()
        if (top != null) {
            BackHandler { details = stack.dropLast(1).joinToString("\n") }
            Surface(Modifier.fillMaxSize()) {
                if (state == DictState.Loading) {
                    Loading()
                } else {
                    val hanzi = top.substringBefore('\t')
                    val pinyin = top.substringAfter('\t', "").ifEmpty { null }
                    val entry = remember(dictionary, top) { dictionary?.find(hanzi, pinyin) }
                    EntryDetail(
                        word = hanzi,
                        entry = entry,
                        fallback = saved[hanzi] ?: Word(hanzi, pinyin),
                        dictionary = dictionary,
                        saved = (entry?.simplified ?: hanzi) in saved,
                        onToggleSave = toggleSave,
                        audio = container.audio,
                        onOpen = openDetail,
                        onWrite = onWrite,
                        onBack = { details = stack.dropLast(1).joinToString("\n") },
                    )
                }
            }
        }
    }
}

/**
 * The syllable table, grouped by initial, with a chip row to jump between initials.
 * Used by the Characters tab (the chart and the Pinyin guide).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PinyinChartView(audio: AudioPlayer, modifier: Modifier = Modifier) {
    val sections = remember { PinyinChart.INITIALS.map { it to PinyinChart.withInitial(it) } }
    // Grid index of each initial's header.
    val headerIndex = remember(sections) {
        var index = 0
        sections.associate { (initial, list) -> (initial to index).also { index += 1 + list.size } }
    }
    val gridState = rememberLazyGridState()
    val scope = rememberCoroutineScope()
    val current by remember(headerIndex) {
        derivedStateOf {
            val first = gridState.firstVisibleItemIndex
            headerIndex.entries.lastOrNull { it.value <= first }?.key ?: ""
        }
    }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }

    Column(modifier) {
        Text(
            "Tap a syllable to hear its four tones. Rows show the initial; the small label is the final.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(vertical = 8.dp),
        )
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            PinyinChart.INITIALS.forEach { initial ->
                FilterChip(
                    selected = current == initial,
                    onClick = { scope.launch { gridState.animateScrollToItem(headerIndex.getValue(initial)) } },
                    label = { Text(PinyinChart.initialLabel(initial), fontWeight = FontWeight.Bold) },
                )
            }
        }
        LazyVerticalGrid(
            columns = GridCells.Adaptive(minSize = 72.dp),
            state = gridState,
            modifier = Modifier.fillMaxSize().padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            sections.forEach { (initial, list) ->
                item(key = "header-$initial", span = { GridItemSpan(maxLineSpan) }) {
                    Row(Modifier.padding(top = 12.dp, bottom = 2.dp), verticalAlignment = Alignment.Bottom) {
                        Text(
                            "Initial ${PinyinChart.initialLabel(initial)}",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        if (initial.isEmpty()) {
                            Text(
                                "  no initial: written with y / w",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
                gridItems(list, key = { it.spelling }) { syllable ->
                    Card(
                        onClick = { selected = syllable.spelling },
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                    ) {
                        Column(
                            Modifier.fillMaxWidth().padding(vertical = 8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text(syllable.spelling, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                            Text(
                                syllable.final,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
    }

    val syllable = selected?.let { PinyinChart.find(it) }
    if (syllable != null) {
        ModalBottomSheet(onDismissRequest = { selected = null }) {
            ToneSheet(syllable, audio)
        }
    }
}

@Composable
private fun ToneSheet(syllable: PinyinSyllable, audio: AudioPlayer) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
        Text(syllable.spelling, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(
            "Initial ${PinyinChart.initialLabel(syllable.initial)} · final ${syllable.final}",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(12.dp))
        listOf(listOf(1, 2), listOf(3, 4)).forEach { pair ->
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { tone ->
                    val marked = syllable.marked(tone)
                    FilledTonalButton(
                        onClick = { audio.play(text = marked, syllable = syllable.numbered(tone)) },
                        modifier = Modifier.weight(1f).height(104.dp),
                        contentPadding = PaddingValues(8.dp),
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(marked, fontSize = 32.sp, fontWeight = FontWeight.Bold)
                            Text(
                                PinyinChart.TONE_DESCRIPTIONS[tone - 1],
                                style = MaterialTheme.typography.labelSmall,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ResultCard(text: String, onSpeak: (() -> Unit)? = null) {
    if (text.isBlank()) return
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            SelectionContainer(Modifier.weight(1f)) { Text(text, style = MaterialTheme.typography.headlineSmall) }
            onSpeak?.let { SpeakerButton(onClick = it) }
        }
    }
}

/** One search box for characters, pinyin and English; the kind of input is detected. */
@Composable
private fun DictionarySearch(
    dictionary: Dictionary,
    input: String,
    saved: Map<String, Word>,
    audio: AudioPlayer,
    onToggleSave: (Word, Boolean) -> Unit,
    onOpen: (String) -> Unit,
) {
    // The query lags the input while typing, so not every keystroke searches.
    var query by remember { mutableStateOf(input.trim()) }
    LaunchedEffect(input) {
        val q = input.trim()
        if (q.isNotEmpty()) delay(SEARCH_DEBOUNCE_MS)
        query = q
    }
    // Searched off the main thread (the first searches build indexes); the last results stay
    // on screen until the new ones are ready.
    var result by remember(dictionary) { mutableStateOf<DictSearch?>(null) }
    LaunchedEffect(dictionary, query) {
        result = withContext(Dispatchers.Default) { dictionary.search(query) }
    }
    var marks by rememberSaveable { mutableStateOf(true) }
    val r = result
    val searching = input.isNotBlank() && (r == null || r.query != input.trim())

    if (searching) LinearProgressIndicator(Modifier.fillMaxWidth()) else Spacer(Modifier.height(4.dp))
    if (r == null || r.kind == QueryKind.Empty) {
        if (input.isBlank()) {
            Text(
                "Look up a word in Chinese characters (你好), pinyin with or without tones (nihao, ni3hao3, nǐhǎo) " +
                    "or English (hello). Results appear as you type: \"niha\" already finds 你好. " +
                    "Tap a result for details, ☆ to save it for practice.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(vertical = 8.dp),
            )
        }
        return
    }
    if (r.isEmpty && !searching) {
        Text(
            "No matches. Type pinyin without spaces (nihao, ni3hao3), Chinese characters or an English word.",
            modifier = Modifier.padding(vertical = 8.dp),
        )
        return
    }

    LazyColumn(Modifier.fillMaxSize()) {
        if (r.kind == QueryKind.Han) {
            val breakdownFirst = r.showBreakdown && !r.hasExact
            val words = r.segments.filter { it.entry != null }
            val breakdown: () -> Unit = {
                item(key = "breakdown") {
                    Column {
                        SectionHeader("Word by word")
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Tone marks", modifier = Modifier.weight(1f))
                            Switch(checked = marks, onCheckedChange = { marks = it })
                        }
                        val pinyin = remember(dictionary, r.query, marks) { dictionary.toPinyin(r.query, marks) }
                        ResultCard(pinyin, onSpeak = { audio.speakSentence(r.segments, r.query) })
                    }
                }
                items(words) { seg -> seg.entry?.let { DictRow(it, seg.text, saved, audio, onToggleSave, onOpen) } }
            }
            if (breakdownFirst) breakdown()
            if (r.han.isNotEmpty()) {
                if (r.showBreakdown) item(key = "matches") { SectionHeader(if (r.hasExact) "Dictionary" else "Words with ${r.query}") }
                items(r.han) { DictRow(it, it.simplified, saved, audio, onToggleSave, onOpen) }
            }
            if (r.showBreakdown && !breakdownFirst) breakdown()
        } else {
            val sections = listOf("Pinyin" to r.pinyin, "English" to r.english)
                .let { if (r.englishFirst) it.reversed() else it }
                .filter { it.second.isNotEmpty() }
            sections.forEach { (title, list) ->
                if (sections.size > 1) item(key = "header-$title") { SectionHeader(title) }
                items(list) { DictRow(it, it.simplified, saved, audio, onToggleSave, onOpen) }
            }
        }
    }
}

/** A search result row; [text] is the word as written in the input (simplified or traditional). */
@Composable
private fun DictRow(
    e: DictEntry,
    text: String,
    saved: Map<String, Word>,
    audio: AudioPlayer,
    onToggleSave: (Word, Boolean) -> Unit,
    onOpen: (String) -> Unit,
) {
    val isSaved = e.simplified in saved
    EntryRow(
        entry = e,
        text = text,
        saved = isSaved,
        onToggleSave = { onToggleSave(e.toWord(), !isSaved) },
        onPlay = { audio.speakWord(text, e.pinyin) },
        onClick = { onOpen(detailKey(e.simplified, e.pinyin)) },
    )
}

@Composable
private fun SectionHeader(title: String) {
    Text(
        title,
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier.padding(top = 12.dp, bottom = 4.dp),
    )
}

/** A ☆ / ★ toggle for saving a word to practise. */
@Composable
private fun SaveButton(saved: Boolean, onClick: () -> Unit) {
    val description = if (saved) "Remove from saved words" else "Save word to practise"
    IconButton(onClick = onClick, modifier = Modifier.semantics { contentDescription = description }) {
        Text(
            if (saved) "★" else "☆",
            fontSize = 26.sp,
            color = if (saved) AppColors.Gold else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun EntryRow(
    entry: DictEntry,
    text: String,
    saved: Boolean,
    onToggleSave: () -> Unit,
    onPlay: () -> Unit,
    onClick: () -> Unit,
) {
    val traditional = entry.traditional.takeIf { it != entry.simplified && text == entry.simplified }
    ListItem(
        modifier = Modifier.clickable(onClick = onClick),
        overlineContent = { PinyinLine(entry.pinyinMarked) },
        headlineContent = { Text(if (traditional != null) "$text  ($traditional)" else text, fontSize = 24.sp) },
        supportingContent = {
            Text(entry.definitions.take(3).joinToString("; "), maxLines = 2, overflow = TextOverflow.Ellipsis)
        },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                SaveButton(saved, onToggleSave)
                SpeakerButton(onClick = onPlay, size = 44.dp)
            }
        },
    )
    HorizontalDivider()
}

/** Pinyin above or beside the characters in a list: large enough to read the tone marks. */
@Composable
private fun PinyinLine(pinyin: String) {
    Text(
        pinyin,
        style = MaterialTheme.typography.titleMedium,
        fontSize = 18.sp,
        color = MaterialTheme.colorScheme.primary,
    )
}

/** A dictionary word: characters, pinyin, every meaning, its characters and other readings. */
@Composable
private fun EntryDetail(
    word: String,
    entry: DictEntry?,
    fallback: Word,
    dictionary: Dictionary?,
    saved: Boolean,
    onToggleSave: (Word, Boolean) -> Unit,
    audio: AudioPlayer,
    onOpen: (String) -> Unit,
    onWrite: ((String) -> Unit)?,
    onBack: () -> Unit,
) {
    val simplified = entry?.simplified ?: word
    val traditional = entry?.traditional?.takeIf { it != simplified }
    val pinyin = entry?.pinyinMarked ?: fallback.pinyin.orEmpty()
    val definitions = entry?.definitions ?: listOfNotNull(fallback.english)
    val asWord = entry?.toWord() ?: fallback
    val others = remember(dictionary, entry, simplified) {
        dictionary?.lookup(simplified).orEmpty().filter { it !== entry }
    }
    // Each character with the reading it has in this word, when the syllables line up.
    val characters = remember(dictionary, entry, simplified) {
        val syllables = entry?.pinyin?.split(' ')?.filter { it.isNotEmpty() }
        if (dictionary == null || simplified.length < 2) {
            emptyList<Pair<String, DictEntry?>>()
        } else {
            simplified.mapIndexedNotNull { i, c ->
                if (!c.isHan()) null else c.toString() to dictionary.find(c.toString(), syllables?.takeIf { it.size == simplified.length }?.get(i))
            }
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
            Spacer(Modifier.weight(1f))
            SaveButton(saved) { onToggleSave(asWord, !saved) }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                SelectionContainer { Text(simplified, fontSize = 56.sp) }
                if (traditional != null) {
                    Text("Traditional: $traditional", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (pinyin.isNotEmpty()) {
                    SelectionContainer {
                        Text(pinyin, fontSize = 28.sp, fontWeight = FontWeight.Medium, color = MaterialTheme.colorScheme.primary)
                    }
                }
            }
            SpeakerButton(onClick = { audio.speakWord(simplified, entry?.pinyin) }, size = 72.dp)
        }
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton(onClick = { onToggleSave(asWord, !saved) }) {
                Text(if (saved) "★ Saved" else "☆ Save to practise")
            }
            if (onWrite != null && simplified.length == 1 && simplified[0].isHan()) {
                OutlinedButton(onClick = { onWrite(simplified) }) { Text("Practise writing") }
            }
        }
        if (definitions.isNotEmpty()) {
            SectionHeader("Meanings")
            definitions.forEachIndexed { i, d ->
                Row(Modifier.padding(vertical = 3.dp)) {
                    Text("${i + 1}.", modifier = Modifier.width(32.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    SelectionContainer(Modifier.weight(1f)) { Text(d, style = MaterialTheme.typography.bodyLarge) }
                }
            }
        }
        if (characters.isNotEmpty()) {
            SectionHeader("Characters")
            characters.forEach { (c, e) ->
                ListItem(
                    modifier = Modifier.clickable { onOpen(detailKey(c, e?.pinyin)) },
                    leadingContent = { Text(c, fontSize = 32.sp) },
                    headlineContent = { PinyinLine(e?.pinyinMarked.orEmpty()) },
                    supportingContent = { Text(e?.shortEnglish.orEmpty(), maxLines = 2, overflow = TextOverflow.Ellipsis) },
                )
            }
        }
        if (others.isNotEmpty()) {
            SectionHeader("Other readings")
            others.forEach { o ->
                ListItem(
                    modifier = Modifier.clickable { onOpen(detailKey(o.simplified, o.pinyin)) },
                    headlineContent = { PinyinLine(o.pinyinMarked) },
                    supportingContent = { Text(o.shortEnglish, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                )
            }
        }
    }
}

/** Saved words, newest first, with a button to practise them. */
@Composable
private fun SavedWordsView(
    saved: Map<String, Word>,
    dictionary: Dictionary?,
    audio: AudioPlayer,
    onToggleSave: (Word, Boolean) -> Unit,
    onOpen: (String) -> Unit,
    onPractise: () -> Unit,
) {
    val words = remember(saved) { saved.values.reversed() }
    if (words.isEmpty()) {
        Text(
            "No saved words yet. Tap ☆ next to a word in the dictionary to save it; saved words can be " +
                "practised here and also come up in your reviews.",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(vertical = 12.dp),
        )
        return
    }
    Spacer(Modifier.height(8.dp))
    PrimaryButton("Practise saved words", onClick = onPractise)
    Text(
        "${words.size} saved. They also come up in your reviews. Tap ★ to remove a word.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(vertical = 8.dp),
    )
    LazyColumn(Modifier.fillMaxSize()) {
        items(words, key = { it.hanzi }) { w ->
            ListItem(
                modifier = Modifier.clickable { onOpen(detailKey(w.hanzi, w.pinyin)) },
                overlineContent = { PinyinLine(w.pinyin.orEmpty()) },
                headlineContent = { Text(w.hanzi, fontSize = 24.sp) },
                supportingContent = { Text(w.english.orEmpty(), maxLines = 2, overflow = TextOverflow.Ellipsis) },
                trailingContent = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        SaveButton(saved = true) { onToggleSave(w, false) }
                        SpeakerButton(
                            onClick = { audio.speakWord(w.hanzi, dictionary?.find(w.hanzi, w.pinyin)?.pinyin) },
                            size = 44.dp,
                        )
                    }
                },
            )
            HorizontalDivider()
        }
    }
}

private const val REPO_URL = "https://github.com/jmazyar/LearnChinese"

private val credits = listOf(
    "CC-CEDICT" to "Chinese–English dictionary, MDBG. CC BY-SA 4.0.",
    "Make Me a Hanzi" to "Stroke order data by Shaunak Kishore, from Arphic fonts. Arphic Public License.",
    "Audio-CMN" to "Audio-CMN (CC BY-SA 4.0, 2015), Chen Wang, Yue Tan, Nicolas Vion, Hugo Pierre Lopez.",
    "Piper" to "Generated speech: Piper voice zh_CN-chaowen (CC0 dataset).",
    "Noto Emoji" to "Pictures by Google Noto Emoji. Apache License 2.0.",
)

@Composable
fun AboutScreen(onBack: () -> Unit, onReplayTips: () -> Unit, settings: @Composable () -> Unit = {}) {
    val context = LocalContext.current
    var tipsReset by remember { mutableStateOf(false) }
    fun open(url: String) = runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth()) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
        }
        Text("学", fontSize = 72.sp, color = MaterialTheme.colorScheme.primary)
        Text("Learn Chinese", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text("Version ${BuildConfig.VERSION_NAME}", color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(16.dp))
        Text("Built with ❤ by Javad Mazyar", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Text(
            "Free, open source and completely offline.",
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { open(REPO_URL) }) { Text("Source code") }
            OutlinedButton(onClick = { open("https://github.com/sponsors/jmazyar") }) { Text("Sponsor") }
            OutlinedButton(onClick = { open("https://paypal.me/JMazyar") }) { Text("PayPal") }
        }
        Spacer(Modifier.height(16.dp))
        settings()
        Spacer(Modifier.height(12.dp))
        OutlinedButton(onClick = { onReplayTips(); tipsReset = true }, enabled = !tipsReset) {
            Text(if (tipsReset) "Tips will show again ✓" else "Replay \"How this works\" tips")
        }
        Spacer(Modifier.height(24.dp))
        Text("Credits", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth())
        credits.forEach { (name, text) ->
            ListItem(headlineContent = { Text(name) }, supportingContent = { Text(text) })
        }
    }
}
