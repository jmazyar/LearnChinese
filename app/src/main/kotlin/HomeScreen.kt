package io.github.jmazyar.learnchinese

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// The learning path: units with lessons that unlock one after another.

private enum class NodeState { Done, Open, Locked }

@Composable
fun HomeScreen(container: AppContainer, onOpenLesson: (String) -> Unit, onAbout: () -> Unit) {
    val course by produceState<Course?>(null) { value = withContext(Dispatchers.IO) { container.content.course() } }
    val progress by container.progress.progress.collectAsState(initial = Progress())
    val deck by container.progress.deck.collectAsState(initial = emptyMap())
    val today = LocalDate.now().toEpochDay()

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item { Header(progress, onAbout) }
        item { ReviewBanner(deck.size, Scheduler.dueCount(deck.values, today)) { onOpenLesson(REVIEW_LESSON_ID) } }
        val c = course ?: return@LazyColumn
        val all = c.units.flatMap { it.lessons }
        c.units.forEach { unit ->
            item(key = unit.id) { UnitBanner(unit) }
            items(unit.lessons, key = { it.id }) { lesson ->
                val i = all.indexOf(lesson)
                val state = when {
                    lesson.id in progress.completed -> NodeState.Done
                    i == 0 || all[i - 1].id in progress.completed -> NodeState.Open
                    else -> NodeState.Locked
                }
                LessonNode(lesson, i, state) { onOpenLesson(lesson.id) }
            }
        }
    }
}

@Composable
private fun Header(progress: Progress, onAbout: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("学中文", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            Text("Learn Chinese", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Stat("🔥", progress.streak.toString())
        Spacer(Modifier.width(12.dp))
        Icon(Icons.Filled.Star, contentDescription = "XP", tint = AppColors.Gold)
        Text(progress.xp.toString(), fontWeight = FontWeight.Bold)
        IconButton(onClick = onAbout) { Icon(Icons.Filled.Info, contentDescription = "About") }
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
                        else -> "All caught up · practice your weakest words"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            if (learned > 0) Icon(Icons.Filled.PlayArrow, contentDescription = null)
        }
    }
}

@Composable
private fun Stat(emoji: String, value: String) {
    Text(emoji)
    Text(value, fontWeight = FontWeight.Bold)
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
private fun LessonNode(lesson: LessonRef, index: Int, state: NodeState, onClick: () -> Unit) {
    val color = when (state) {
        NodeState.Done -> AppColors.Gold
        NodeState.Open -> MaterialTheme.colorScheme.primary
        NodeState.Locked -> MaterialTheme.colorScheme.surfaceVariant
    }
    Column(
        Modifier.fillMaxWidth().offset(x = zigzag[index % zigzag.size].dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Surface(
            onClick = onClick,
            enabled = state != NodeState.Locked,
            shape = CircleShape,
            color = color,
            shadowElevation = 4.dp,
            modifier = Modifier.size(76.dp),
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
        Text(lesson.title, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 6.dp))
    }
}
