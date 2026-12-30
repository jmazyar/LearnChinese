package io.github.jmazyar.learnchinese

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.withContext

// The learning path: levels of units with lessons that unlock one after another.

@Composable
fun HomeScreen(container: AppContainer, onOpenLesson: (String, LessonMode) -> Unit, onAbout: () -> Unit) {
    // An unreadable course.json gives an empty course and a message, not a crash.
    val course by produceState<Course?>(null) {
        value = withContext(ioDispatcher) { runCatching { container.content.course() }.getOrElse { Course(units = emptyList()) } }
    }
    val progress by container.progress.progress.collectAsState(initial = Progress())
    val deck by container.progress.deck.collectAsState(initial = emptyMap())
    val saved by container.progress.sessionProgress.collectAsState(initial = emptyMap())
    // A finished lesson asks whether to practise it again or browse it (lesson id).
    var chooserId by rememberSaveable { mutableStateOf<String?>(null) }
    // The level the learner picked; until then, the level of their next lesson.
    var pickedLevel by rememberSaveable { mutableStateOf<String?>(null) }
    val today = todayEpochDay()
    val groups = remember(course) { course?.let { CourseLevels.groups(it) }.orEmpty() }
    val unlockAll by container.progress.unlockAll.collectAsState(initial = false)
    val states = remember(groups, progress.completed, unlockAll) { CourseLevels.lessonStates(groups, progress.completed, unlockAll) }
    val selected = groups.indexOfFirst { it.level.id == pickedLevel }.takeIf { it >= 0 }
        ?: CourseLevels.defaultGroup(groups, progress.completed)

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item { Header(progress, container, onAbout) }
        item { ReviewBanner(deck.size, Scheduler.dueCount(deck.values, today)) { onOpenLesson(REVIEW_LESSON_ID, LessonMode.Resume) } }
        if (course != null && groups.isEmpty()) {
            item { Text("The course couldn't be loaded. Try reinstalling the app.", style = MaterialTheme.typography.bodyLarge) }
        }
        val group = groups.getOrNull(selected) ?: return@LazyColumn
        if (groups.size > 1) {
            item(key = "level-selector") {
                LevelSelector(groups, selected, progress.completed) { pickedLevel = groups[it].level.id }
            }
        }
        item(key = "level-info:${group.level.id}") {
            LevelInfo(group.level, reached = unlockAll || CourseLevels.isReached(groups, selected, progress.completed))
        }
        val lessons = group.lessons
        group.units.forEach { unit ->
            item(key = "unit:${unit.id}") { UnitBanner(unit) }
            items(unit.lessons, key = { it.id }) { lesson ->
                val state = states[lesson.id] ?: NodeState.Locked
                LessonNode(lesson, lessons.indexOf(lesson), state, saved[lesson.id]) {
                    if (state == NodeState.Done) {
                        chooserId = lesson.id
                    } else {
                        onOpenLesson(lesson.id, LessonMode.Resume)
                    }
                }
            }
        }
        item(key = "unlock-all") { UnlockAllControl(container, Modifier.fillMaxWidth().padding(top = 8.dp)) }
    }
    val chooser = chooserId?.let { id -> groups.firstNotNullOfOrNull { g -> g.lessons.firstOrNull { it.id == id } } }
    chooser?.let { lesson ->
        LessonChooser(lesson, saved[lesson.id], onDismiss = { chooserId = null }) { mode ->
            chooserId = null
            onOpenLesson(lesson.id, mode)
        }
    }
}

/** One card per level with its title, subtitle and how many of its lessons are finished. */
@Composable
private fun LevelSelector(groups: List<LevelGroup>, selected: Int, completed: Set<String>, onSelect: (Int) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        groups.forEachIndexed { i, group ->
            val total = group.lessons.size
            val done = group.lessons.count { it.id in completed }
            val isSelected = i == selected
            Surface(
                selected = isSelected,
                onClick = { onSelect(i) },
                shape = RoundedCornerShape(14.dp),
                color = if (isSelected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                contentColor = if (isSelected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                border = if (isSelected) BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else null,
                modifier = Modifier.weight(1f).fillMaxHeight(),
            ) {
                Column(
                    Modifier.padding(horizontal = 8.dp, vertical = 10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        group.level.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                    )
                    if (group.level.subtitle.isNotEmpty()) {
                        Text(group.level.subtitle, style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
                    }
                    Spacer(Modifier.weight(1f))
                    Text("$done/$total", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 4.dp))
                    LinearProgressIndicator(
                        progress = { if (total == 0) 0f else done.toFloat() / total },
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                        trackColor = MaterialTheme.colorScheme.surface,
                    )
                }
            }
        }
    }
}

/** The selected level's description, with a note when the learner has not reached it yet. */
@Composable
private fun LevelInfo(level: CourseLevel, reached: Boolean) {
    if (level.description.isEmpty() && reached) return
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (level.description.isNotEmpty()) {
            Text(level.description, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (!reached) {
            Surface(
                color = MaterialTheme.colorScheme.tertiaryContainer,
                contentColor = MaterialTheme.colorScheme.onTertiaryContainer,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    "Already know the basics? You can start here.",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(12.dp),
                )
            }
        }
    }
}

@Composable
private fun LessonChooser(lesson: LessonRef, saved: Float?, onDismiss: () -> Unit, onChoose: (LessonMode) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(lesson.title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("You finished this lesson.", style = MaterialTheme.typography.bodyMedium)
                if (saved != null) {
                    Button(onClick = { onChoose(LessonMode.Resume) }, modifier = Modifier.fillMaxWidth()) {
                        Text("Continue practice · ${(saved * 100).toInt()}%")
                    }
                }
                FilledTonalButton(onClick = { onChoose(LessonMode.Fresh) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Practise again")
                }
                OutlinedButton(onClick = { onChoose(LessonMode.Browse) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Browse lesson")
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun Header(progress: Progress, container: AppContainer, onAbout: () -> Unit) {
    val xp = remember(progress.xp) { XpLevel.of(progress.xp) }
    Column {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("学中文", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text("Learn Chinese", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            TextSizeButton(container)
            IconButton(onClick = onAbout) { Icon(Icons.Filled.Info, contentDescription = "About") }
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(top = 8.dp).semantics(mergeDescendants = true) {
                contentDescription = "Level ${xp.level}, ${xp.into} of ${xp.needed} XP to the next level"
            },
        ) {
            Text("Level ${xp.level}", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
            LinearProgressIndicator(
                progress = { xp.fraction },
                modifier = Modifier.weight(1f).padding(horizontal = 12.dp).height(10.dp).clip(RoundedCornerShape(5.dp)),
            )
            Text("${xp.into} / ${xp.needed} XP", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun ReviewBanner(learned: Int, due: Int, onClick: () -> Unit) {
    val active = due > 0
    ElevatedCard(
        onClick = onClick,
        enabled = learned > 0,
        colors = if (active) {
            CardDefaults.elevatedCardColors(
                containerColor = MaterialTheme.colorScheme.secondaryContainer,
                contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
            )
        } else {
            CardDefaults.elevatedCardColors()
        },
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("🔁", fontSize = 32.sp)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text("Review", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(
                    when {
                        learned == 0 -> "Finish a lesson to start reviewing its words"
                        due == 1 -> "1 word due"
                        active -> "$due words due"
                        else -> "All caught up · practise your weakest words"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            if (learned > 0) Icon(Icons.Filled.PlayArrow, contentDescription = null)
        }
    }
}

@Composable
private fun UnitBanner(unit: CourseUnit) {
    Surface(color = MaterialTheme.colorScheme.primary, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(unit.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            if (unit.description.isNotEmpty()) Text(unit.description, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

private val zigzag = listOf(0, 48, 72, 48, 0, -48, -72, -48)

@Composable
private fun LessonNode(lesson: LessonRef, index: Int, state: NodeState, saved: Float?, onClick: () -> Unit) {
    val color = when (state) {
        NodeState.Done -> AppColors.Gold
        NodeState.Open -> MaterialTheme.colorScheme.primary
        NodeState.Locked -> MaterialTheme.colorScheme.surfaceVariant
    }
    Column(
        Modifier.fillMaxWidth().offset(x = zigzag[index % zigzag.size].dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // An unfinished run shows how far it got as a ring around the node.
        Box(Modifier.size(90.dp), contentAlignment = Alignment.Center) {
            if (saved != null && state != NodeState.Locked) {
                CircularProgressIndicator(
                    progress = { saved },
                    modifier = Modifier.fillMaxSize(),
                    strokeWidth = 5.dp,
                    trackColor = MaterialTheme.colorScheme.surfaceVariant,
                )
            }
            LessonNodeButton(lesson.title, state, color, onClick)
        }
        Text(lesson.title, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 6.dp))
        if (saved != null && state != NodeState.Locked) {
            Text(
                "Continue · ${(saved * 100).toInt()}%",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}

@Composable
private fun LessonNodeButton(title: String, state: NodeState, color: Color, onClick: () -> Unit) {
    val description = when (state) {
        NodeState.Done -> "$title, finished"
        NodeState.Open -> "Start $title"
        NodeState.Locked -> "$title, locked"
    }
    Surface(
        onClick = onClick,
        enabled = state != NodeState.Locked,
        shape = CircleShape,
        color = color,
        shadowElevation = 4.dp,
        modifier = Modifier.size(76.dp).semantics { contentDescription = description },
    ) {
        Box(contentAlignment = Alignment.Center) {
            Icon(
                when (state) {
                    NodeState.Done -> Icons.Filled.Star
                    NodeState.Open -> Icons.Filled.PlayArrow
                    NodeState.Locked -> Icons.Filled.Lock
                },
                contentDescription = null,
                tint = if (state == NodeState.Locked) MaterialTheme.colorScheme.onSurfaceVariant else Color.White,
                modifier = Modifier.size(36.dp),
            )
        }
    }
}
