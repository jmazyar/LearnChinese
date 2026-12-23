package io.github.jmazyar.learnchinese

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Tools tab (pinyin converters, dictionary search) and the About page.

private enum class ToolMode(val label: String) {
    HanziToPinyin("汉字 → Pinyin"),
    PinyinToHanzi("Pinyin → 汉字"),
    ToneMarks("ni3 → nǐ"),
    Chart("Pinyin chart"),
}

private sealed interface DictState {
    data object Loading : DictState
    data object Missing : DictState
    data class Ready(val dictionary: Dictionary) : DictState
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ToolsScreen(container: AppContainer, onAbout: () -> Unit) {
    var mode by rememberSaveable { mutableStateOf(ToolMode.HanziToPinyin) }
    var input by rememberSaveable { mutableStateOf("") }
    val state by produceState<DictState>(DictState.Loading) {
        value = container.dictionary.await()?.let { DictState.Ready(it) } ?: DictState.Missing
    }

    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Tools", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            IconButton(onClick = onAbout) { Icon(Icons.Filled.Info, contentDescription = "About") }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ToolMode.entries.forEach { m ->
                FilterChip(selected = mode == m, onClick = { mode = m }, label = { Text(m.label) })
            }
        }
        if (mode != ToolMode.Chart) OutlinedTextField(
            value = input,
            onValueChange = { input = it },
            label = {
                Text(
                    when (mode) {
                        ToolMode.HanziToPinyin -> "Chinese text, e.g. 我爱学中文"
                        ToolMode.PinyinToHanzi -> "Pinyin, e.g. nihao or ni3hao3"
                        ToolMode.ToneMarks -> "Numbered pinyin, e.g. ni3 hao3"
                        ToolMode.Chart -> ""
                    },
                )
            },
            trailingIcon = {
                if (input.isNotEmpty()) IconButton(onClick = { input = "" }) { Icon(Icons.Filled.Clear, contentDescription = "Clear") }
            },
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
        )
        Column(Modifier.weight(1f)) {
            when {
                mode == ToolMode.Chart -> PinyinChartView(container.audio, Modifier.fillMaxSize())
                mode == ToolMode.ToneMarks -> ResultCard(Pinyin.toMarked(input))
                else -> when (val s = state) {
                    DictState.Loading -> Loading()
                    DictState.Missing -> Text("The dictionary is missing from this build.")
                    is DictState.Ready ->
                        if (mode == ToolMode.HanziToPinyin) HanziToPinyin(s.dictionary, input, container.audio)
                        else PinyinSearch(s.dictionary, input, container.audio)
                }
            }
        }
    }
}

/**
 * The syllable table, grouped by initial, with a chip row to jump between initials.
 * Used by the Tools tab and the Pinyin guide in the Characters tab.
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

@Composable
private fun HanziToPinyin(dictionary: Dictionary, input: String, audio: AudioPlayer) {
    var marks by rememberSaveable { mutableStateOf(true) }
    val pinyin = remember(dictionary, input, marks) { dictionary.toPinyin(input, marks) }
    val segments = remember(dictionary, input) { dictionary.segment(input) }
    val words = remember(segments) { segments.filter { it.entry != null } }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Tone marks", modifier = Modifier.weight(1f))
        Switch(checked = marks, onCheckedChange = { marks = it })
    }
    ResultCard(pinyin, onSpeak = { audio.speakSentence(segments, input) })
    LazyColumn {
        items(words) { seg ->
            val e = seg.entry ?: return@items
            ListItem(
                overlineContent = { Text(e.pinyinMarked) },
                headlineContent = { Text(seg.text, fontSize = 22.sp) },
                supportingContent = { Text(e.definitions.take(3).joinToString("; ")) },
                trailingContent = { SpeakerButton(onClick = { playEntry(audio, seg.text, e) }) },
            )
            HorizontalDivider()
        }
    }
}

@Composable
private fun PinyinSearch(dictionary: Dictionary, input: String, audio: AudioPlayer) {
    // Off the main thread: the first search builds the dictionary's pinyin index. Null while searching.
    var results by remember(dictionary, input) { mutableStateOf<List<DictEntry>?>(null) }
    LaunchedEffect(dictionary, input) {
        results = withContext(Dispatchers.Default) { dictionary.searchByPinyin(input) }
    }
    val list = results
    if (list == null && input.isNotBlank()) {
        Loading()
        return
    }
    if (input.isNotBlank() && list.isNullOrEmpty()) {
        Text("No matches. Type pinyin without spaces, with or without tones: nihao, ni3hao3, nǐhǎo.")
    }
    LazyColumn {
        items(list.orEmpty()) { e ->
            ListItem(
                overlineContent = { Text(e.pinyinMarked) },
                headlineContent = {
                    Text(if (e.traditional != e.simplified) "${e.simplified}  (${e.traditional})" else e.simplified, fontSize = 22.sp)
                },
                supportingContent = { Text(e.definitions.take(3).joinToString("; ")) },
                trailingContent = { SpeakerButton(onClick = { playEntry(audio, e.simplified, e) }) },
            )
            HorizontalDivider()
        }
    }
}

/**
 * Pronounces a dictionary word: its recording if the app has one, otherwise its syllable
 * recordings chained with tone sandhi, otherwise the phone's text-to-speech.
 */
private fun playEntry(audio: AudioPlayer, word: String, entry: DictEntry) = audio.speakWord(word, entry.pinyin)

private const val REPO_URL = "https://github.com/jmazyar/LearnChinese"

private val credits = listOf(
    "CC-CEDICT" to "Chinese–English dictionary, MDBG. CC BY-SA 4.0.",
    "Make Me a Hanzi" to "Stroke order data by Shaunak Kishore, from Arphic fonts. Arphic Public License.",
    "Audio-CMN" to "Audio-CMN (CC BY-SA 4.0, 2015), Chen Wang, Yue Tan, Nicolas Vion, Hugo Pierre Lopez.",
    "Piper" to "Generated speech: Piper voice zh_CN-chaowen (CC0 dataset).",
    "Noto Emoji" to "Pictures by Google Noto Emoji. Apache License 2.0.",
)

@Composable
fun AboutScreen(onBack: () -> Unit, onReplayTips: () -> Unit) {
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
