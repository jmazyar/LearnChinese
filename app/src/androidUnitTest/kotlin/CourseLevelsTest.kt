package io.github.jmazyar.learnchinese

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Grouping units by level and unlocking lessons. */
class CourseLevelsTest {

    private fun unit(id: String, level: String, lessons: Int) =
        CourseUnit(id, id, lessons = (1..lessons).map { LessonRef("$id-$it", "$id $it", "$id-$it.json") }, level = level)

    private val beginner = CourseLevel("beginner", "Beginner", "HSK 1")
    private val elementary = CourseLevel("elementary", "Elementary", "HSK 1–2")

    // a1, a2 | b1 | c1, c2 (elementary) | x1 (unknown level) | y1 (no level)
    private val course = Course(
        levels = listOf(beginner, elementary),
        units = listOf(
            unit("a", "beginner", 2),
            unit("c", "elementary", 2),
            unit("x", "advanced", 1),
            unit("b", "beginner", 1),
            unit("y", "", 1),
        ),
    )

    @Test
    fun groupsUnitsByLevelInCourseOrder() {
        val groups = CourseLevels.groups(course)
        assertEquals(listOf("beginner", "elementary", ""), groups.map { it.level.id })
        assertEquals(listOf("a", "b"), groups[0].units.map { it.id })
        assertEquals(listOf("c"), groups[1].units.map { it.id })
        assertEquals("More", groups[2].level.title)
        assertEquals(listOf("x", "y"), groups[2].units.map { it.id })
        assertEquals(listOf("a-1", "a-2", "b-1"), groups[0].lessons.map { it.id })
    }

    @Test
    fun withoutLevelsEverythingIsOneGroup() {
        val plain = Course(units = listOf(unit("a", "", 1), unit("b", "beginner", 1)))
        val groups = CourseLevels.groups(plain)
        assertEquals(1, groups.size)
        assertEquals(listOf("a", "b"), groups.single().units.map { it.id })
    }

    @Test
    fun levelsWithoutUnitsAndAnEmptyMoreGroupAreLeftOut() {
        val c = Course(levels = listOf(beginner, elementary), units = listOf(unit("a", "beginner", 1)))
        assertEquals(listOf("beginner"), CourseLevels.groups(c).map { it.level.id })
    }

    @Test
    fun firstLessonOfEveryLevelIsOpen() {
        val states = CourseLevels.lessonStates(course, emptySet())
        assertEquals(NodeState.Open, states["a-1"])
        assertEquals(NodeState.Locked, states["a-2"])
        assertEquals(NodeState.Locked, states["b-1"])
        assertEquals(NodeState.Open, states["c-1"])
        assertEquals(NodeState.Locked, states["c-2"])
        assertEquals(NodeState.Open, states["x-1"])
        assertEquals(NodeState.Locked, states["y-1"])
        assertEquals(7, states.size)
    }

    @Test
    fun lessonsUnlockInOrderWithinALevel() {
        val states = CourseLevels.lessonStates(course, setOf("a-1", "a-2", "c-1"))
        assertEquals(NodeState.Done, states["a-1"])
        assertEquals(NodeState.Done, states["a-2"])
        assertEquals(NodeState.Open, states["b-1"]) // across units of the same level
        assertEquals(NodeState.Done, states["c-1"])
        assertEquals(NodeState.Open, states["c-2"])
    }

    @Test
    fun startingAtALaterLevelUnlocksOnlyThatLevel() {
        val states = CourseLevels.lessonStates(course, setOf("c-1"))
        assertEquals(NodeState.Open, states["c-2"])
        assertEquals(NodeState.Open, states["a-1"])
        assertEquals(NodeState.Locked, states["a-2"])
    }

    @Test
    fun unlockAllOpensEveryUnfinishedLesson() {
        val states = CourseLevels.lessonStates(course, setOf("a-1"), unlockAll = true)
        assertEquals(NodeState.Done, states["a-1"])
        assertTrue(states.filterKeys { it != "a-1" }.values.all { it == NodeState.Open })
        assertEquals(7, states.size)
    }

    @Test
    fun defaultGroupHoldsTheNextUnfinishedLesson() {
        val groups = CourseLevels.groups(course)
        assertEquals(0, CourseLevels.defaultGroup(groups, emptySet()))
        assertEquals(0, CourseLevels.defaultGroup(groups, setOf("a-1")))
        assertEquals(1, CourseLevels.defaultGroup(groups, setOf("a-1", "a-2", "b-1")))
        // A learner who started at Elementary stays there rather than going back to Beginner.
        assertEquals(1, CourseLevels.defaultGroup(groups, setOf("c-1")))
        // After the last lesson, back to the first unfinished one.
        assertEquals(0, CourseLevels.defaultGroup(groups, setOf("y-1")))
        val all = groups.flatMap { it.lessons }.map { it.id }.toSet()
        assertEquals(2, CourseLevels.defaultGroup(groups, all))
        assertEquals(0, CourseLevels.defaultGroup(emptyList(), emptySet()))
    }

    @Test
    fun levelIsReachedAfterFinishingThePreviousOneOrStartingIt() {
        val groups = CourseLevels.groups(course)
        assertTrue(CourseLevels.isReached(groups, 0, emptySet()))
        assertFalse(CourseLevels.isReached(groups, 1, emptySet()))
        assertFalse(CourseLevels.isReached(groups, 1, setOf("a-1")))
        assertTrue(CourseLevels.isReached(groups, 1, setOf("a-1", "a-2", "b-1")))
        assertTrue(CourseLevels.isReached(groups, 1, setOf("c-1")))
        assertFalse(CourseLevels.isReached(groups, 5, emptySet()))
    }

    @Test
    fun xpLevelsGrowByTwentyFiveEachTime() {
        assertEquals(XpLevel(1, 0, 50), XpLevel.of(0))
        assertEquals(XpLevel(1, 49, 50), XpLevel.of(49))
        assertEquals(XpLevel(2, 0, 75), XpLevel.of(50))
        assertEquals(XpLevel(3, 5, 100), XpLevel.of(130))
        assertEquals(XpLevel(1, 0, 50), XpLevel.of(-10))
        assertEquals(0.5f, XpLevel.of(25).fraction, 0.0001f)
    }

    @Test
    fun textScaleStepsStayInRange() {
        assertEquals(1.15f, TextScale.step(1f, 1), 0.0001f)
        assertEquals(0.85f, TextScale.step(1f, -1), 0.0001f)
        assertEquals(0.85f, TextScale.step(0.85f, -1), 0.0001f)
        assertEquals(1.75f, TextScale.step(1.75f, 1), 0.0001f)
        assertEquals(1.3f, TextScale.clamp(1.28f), 0.0001f)
        assertEquals(115, TextScale.percent(1.15f))
    }
}
