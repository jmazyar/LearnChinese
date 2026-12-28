package io.github.jmazyar.learnchinese

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

// Character writing: the stroke-by-stroke practice pad and the Characters tab.

/**
 * A 米字格 practice box. Stroke data (Make Me a Hanzi) uses a 1024-unit box with y pointing up
 * and a baseline at 900, so outlines are flipped when drawn; medians are flipped once up front.
 *
 * @param demoStrokes when >= 0, shows an animation frame with that many strokes instead of practice.
 */
@Composable
fun WritingPad(
    data: CharStrokes,
    modifier: Modifier = Modifier,
    showOutline: Boolean = true,
    demoStrokes: Int = -1,
    resetKey: Int = 0,
    onComplete: () -> Unit = {},
) {
    val paths = remember(data) { data.strokes.map { PathParser().parsePathString(it).toPath() } }
    val medians = remember(data) { data.medians.map { m -> m.map { Pt(it[0], 900f - it[1]) } } }
    var done by remember(data, resetKey) { mutableIntStateOf(0) }
    var misses by remember(data, resetKey) { mutableIntStateOf(0) }
    val current = remember(data, resetKey) { mutableStateListOf<Offset>() }
    val latestOnComplete by rememberUpdatedState(onComplete)

    val ink = MaterialTheme.colorScheme.onSurface
    val outline = MaterialTheme.colorScheme.outlineVariant
    val accent = MaterialTheme.colorScheme.primary
    val hint = AppColors.Gold
    val grid = MaterialTheme.colorScheme.outline.copy(alpha = 0.4f)

    Canvas(
        modifier
            .aspectRatio(1f)
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
            .pointerInput(data, resetKey) {
                // Read size on every event: the pad may be resized without restarting this block.
                fun toBox(o: Offset): Offset {
                    val unit = size.width / 1024f
                    return Offset(o.x / unit, o.y / unit)
                }
                detectDragGestures(
                    onDragStart = { current.clear(); current.add(toBox(it)) },
                    onDrag = { change, _ -> change.consume(); current.add(toBox(change.position)) },
                    onDragEnd = {
                        if (done < medians.size) {
                            if (StrokeMatcher.matches(current.map { Pt(it.x, it.y) }, medians[done])) {
                                done++
                                misses = 0
                                if (done == medians.size) latestOnComplete()
                            } else {
                                misses++
                            }
                        }
                        current.clear()
                    },
                    onDragCancel = { current.clear() },
                )
            },
    ) {
        val unit = size.width / 1024f
        drawGrid(grid)
        scale(unit, unit, pivot = Offset.Zero) {
            translate(0f, 900f) {
                scale(1f, -1f, pivot = Offset.Zero) {
                    paths.forEachIndexed { i, path ->
                        val color = when {
                            demoStrokes >= 0 -> if (i < demoStrokes) accent else if (showOutline) outline else null
                            i < done -> ink
                            i == done && misses >= 2 -> hint
                            showOutline -> outline
                            else -> null
                        }
                        if (color != null) drawPath(path, color)
                    }
                }
            }
            if (demoStrokes < 0 && done < medians.size && misses >= 2) {
                drawCircle(hint, radius = 28f, center = medians[done].first().let { Offset(it.x, it.y) })
            }
            if (current.size > 1) {
                val trail = Path().apply {
                    moveTo(current[0].x, current[0].y)
                    for (p in current.drop(1)) lineTo(p.x, p.y)
                }
                drawPath(trail, accent, style = Stroke(width = 44f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
    }
}

private fun DrawScope.drawGrid(color: Color) {
    val w = size.width
    val dashed = PathEffect.dashPathEffect(floatArrayOf(12f, 12f))
    drawLine(color, Offset(w / 2, 0f), Offset(w / 2, w), pathEffect = dashed)
    drawLine(color, Offset(0f, w / 2), Offset(w, w / 2), pathEffect = dashed)
    drawLine(color, Offset(0f, 0f), Offset(w, w), pathEffect = dashed)
    drawLine(color, Offset(w, 0f), Offset(0f, w), pathEffect = dashed)
}

/** The writing pad with "Show me", "Restart" and an outline toggle. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CharacterPractice(data: CharStrokes, onComplete: () -> Unit, modifier: Modifier = Modifier) {
    var resetKey by remember(data) { mutableIntStateOf(0) }
    var showOutline by remember { mutableStateOf(true) }
    var demoRunning by remember(data) { mutableStateOf(false) }
    var demo by remember(data) { mutableIntStateOf(-1) }

    LaunchedEffect(demoRunning) {
        if (!demoRunning) return@LaunchedEffect
        for (i in 0..data.strokes.size) {
            demo = i
            delay(550)
        }
        delay(400)
        demo = -1
        demoRunning = false
    }

    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        WritingPad(data, Modifier.weight(1f, fill = false), showOutline, demo, resetKey, onComplete)
        Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = { demoRunning = true }, enabled = !demoRunning) { Text("Show me") }
            OutlinedButton(onClick = { resetKey++ }) { Text("Restart") }
            FilterChip(selected = showOutline, onClick = { showOutline = !showOutline }, label = { Text("Outline") })
        }
    }
}

/** The Characters tab: the Pinyin guide for beginners (with the chart), the character grid and the tone-number converter. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CharacterListScreen(container: AppContainer, onOpen: (String) -> Unit) {
    var segment by rememberSaveable { mutableIntStateOf(0) }
    Column(Modifier.fillMaxSize().padding(start = 16.dp, top = 16.dp, end = 16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Characters", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            TextSizeButton(container)
        }
        PrimaryTabRow(selectedTabIndex = segment, modifier = Modifier.padding(top = 8.dp)) {
            Tab(selected = segment == 0, onClick = { segment = 0 }, text = { Text("Pinyin") })
            Tab(selected = segment == 1, onClick = { segment = 1 }, text = { Text("汉字") })
            Tab(selected = segment == 2, onClick = { segment = 2 }, text = { Text("ni3 → nǐ") })
        }
        when (segment) {
            0 -> PinyinGuideScreen(container, Modifier.weight(1f))
            1 -> CharacterGrid(container, onOpen, Modifier.weight(1f))
            else -> ToneTypingScreen(container, Modifier.weight(1f))
        }
    }
}

@Composable
private fun CharacterGrid(container: AppContainer, onOpen: (String) -> Unit, modifier: Modifier = Modifier) {
    val strokes by produceState<Map<String, CharStrokes>?>(null) { value = container.strokes.await() }
    Column(modifier.fillMaxWidth()) {
        Text(
            "Tap a character to practise its strokes",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(vertical = 12.dp),
        )
        val all = strokes
        val characters = remember(all) { all?.keys?.toList().orEmpty() }
        when {
            all == null -> Loading()
            all.isEmpty() -> Text("Stroke data is missing from this build.")
            else -> LazyVerticalGrid(
                columns = GridCells.Adaptive(68.dp),
                contentPadding = PaddingValues(bottom = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(characters, key = { it }) { ch ->
                    Card(onClick = { onOpen(ch) }) {
                        Text(ch, fontSize = 34.sp, modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp), textAlign = TextAlign.Center)
                    }
                }
            }
        }
    }
}

@Composable
fun WritingScreen(container: AppContainer, character: String, onBack: () -> Unit) {
    val strokes by produceState<Map<String, CharStrokes>?>(null) { value = container.strokes.await() }
    val dictionary by produceState<Dictionary?>(null) { value = container.dictionary.await() }
    var completed by remember { mutableStateOf(false) }
    val entry = remember(dictionary, character) { dictionary?.best(character) }

    Column(Modifier.fillMaxSize().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
            Text(character, fontSize = 44.sp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                entry?.let {
                    Text(it.pinyinMarked, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleMedium)
                    Text(it.definitions.take(3).joinToString("; "), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
                }
            }
            SpeakerButton(onClick = { container.audio.speakWord(character, entry?.pinyin) })
        }
        Spacer(Modifier.height(12.dp))
        val data = strokes?.get(character)
        when {
            strokes == null -> Loading(Modifier.weight(1f))
            data == null -> Text("No stroke data for $character.")
            else -> CharacterPractice(data, onComplete = { completed = true }, modifier = Modifier.weight(1f))
        }
        Text(
            if (completed) "Well done! 🎉" else " ",
            style = MaterialTheme.typography.titleLarge,
            color = AppColors.Correct,
            modifier = Modifier.padding(8.dp),
        )
    }
}
