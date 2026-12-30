package io.github.jmazyar.learnchinese

// Course levels and lesson unlocking, as pure functions so they can be unit tested.

/** How a lesson on the path looks: finished, ready to start, or not yet available. */
enum class NodeState { Done, Open, Locked }

/** One level of the course with its units, in course order. */
data class LevelGroup(val level: CourseLevel, val units: List<CourseUnit>) {
    val lessons: List<LessonRef> get() = units.flatMap { it.lessons }
}

object CourseLevels {
    /** The group for units without a known level; also the only group of a course without levels. */
    val More = CourseLevel(id = "", title = "More")

    /**
     * Groups the units by level, in the order of [Course.levels], keeping the course order of the
     * units. Units with an empty or unknown level go to a final "More" group. Levels without units
     * are left out. Without levels, the whole course is one group.
     */
    fun groups(course: Course): List<LevelGroup> {
        if (course.levels.isEmpty()) {
            return if (course.units.isEmpty()) emptyList() else listOf(LevelGroup(More, course.units))
        }
        val known = course.levels.map { it.id }.toSet()
        val groups = course.levels.map { level -> LevelGroup(level, course.units.filter { it.level == level.id }) }
        val rest = course.units.filter { it.level !in known }
        return (groups + LevelGroup(More, rest)).filter { it.units.isNotEmpty() }
    }

    /**
     * The state of every lesson. Within a level, lessons unlock one after another; the first lesson
     * of every level is always open, so learners can start at the level that suits them. With
     * [unlockAll], every unfinished lesson is open.
     */
    fun lessonStates(course: Course, completed: Set<String>, unlockAll: Boolean = false): Map<String, NodeState> =
        lessonStates(groups(course), completed, unlockAll)

    fun lessonStates(groups: List<LevelGroup>, completed: Set<String>, unlockAll: Boolean = false): Map<String, NodeState> = buildMap {
        for (group in groups) {
            val lessons = group.lessons
            lessons.forEachIndexed { i, lesson ->
                put(
                    lesson.id,
                    when {
                        lesson.id in completed -> NodeState.Done
                        unlockAll || i == 0 || lessons[i - 1].id in completed -> NodeState.Open
                        else -> NodeState.Locked
                    },
                )
            }
        }
    }

    /**
     * The index of the group to show first: the one with the learner's next unfinished lesson, that
     * is the first unfinished lesson after the furthest finished one (or else the first unfinished
     * lesson). With everything finished, the last group.
     */
    fun defaultGroup(groups: List<LevelGroup>, completed: Set<String>): Int {
        val all = groups.flatMap { it.lessons }
        val furthest = all.indexOfLast { it.id in completed }
        val next = all.drop(furthest + 1).firstOrNull { it.id !in completed }
            ?: all.firstOrNull { it.id !in completed }
            ?: return groups.lastIndex.coerceAtLeast(0)
        return groups.indexOfFirst { group -> group.lessons.any { it.id == next.id } }.coerceAtLeast(0)
    }

    /**
     * Whether the learner has reached group [index]: it is the first group, they finished a lesson
     * in it, or they finished every lesson of the group before it.
     */
    fun isReached(groups: List<LevelGroup>, index: Int, completed: Set<String>): Boolean {
        if (index <= 0) return true
        val group = groups.getOrNull(index) ?: return false
        return group.lessons.any { it.id in completed } || groups[index - 1].lessons.all { it.id in completed }
    }
}

/** The learner's experience level from total XP: [level] from 1, [into] XP earned within it, [needed] for the next. */
data class XpLevel(val level: Int, val into: Int, val needed: Int) {
    val fraction: Float get() = if (needed <= 0) 0f else into.toFloat() / needed

    companion object {
        /** XP from level [level] to the next: 50, 75, 100, … (a lesson gives 10–15). */
        fun step(level: Int): Int = 50 + 25 * (level - 1)

        fun of(xp: Int): XpLevel {
            var level = 1
            var rest = xp.coerceAtLeast(0)
            while (rest >= step(level)) {
                rest -= step(level)
                level++
            }
            return XpLevel(level, rest, step(level))
        }
    }
}
