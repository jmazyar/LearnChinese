package io.github.jmazyar.learnchinese

import java.io.File
import kotlinx.serialization.decodeFromString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Validates the bundled stories. Unit tests run with the app module as working directory. */
class StoriesTest {

    private val assets = File("src/main/assets")

    private fun stories(): List<Story> {
        val file = File(assets, Stories.ASSET)
        assertTrue("missing ${file.absolutePath}", file.isFile)
        return Stories.parse(file.readText())
    }

    private fun levelIds(): Set<String> =
        ContentJson.json.decodeFromString<Course>(File(assets, "course/course.json").readText()).levels.map { it.id }.toSet()

    @Test
    fun storiesParseWithUniqueIds() {
        val stories = stories()
        assertFalse("no stories", stories.isEmpty())
        val ids = stories.map { it.id }
        assertEquals("duplicate story ids: $ids", ids.size, ids.toSet().size)
        stories.forEach { assertTrue("story ${it.id} has a blank title", it.title.isNotBlank()) }
    }

    @Test
    fun levelsAreCourseLevels() {
        val levels = levelIds()
        for (story in stories()) {
            assertTrue("story ${story.id}: unknown level '${story.level}'", story.level in levels)
        }
    }

    @Test
    fun linesAreComplete() {
        for (story in stories()) {
            assertTrue("story ${story.id} has only ${story.lines.size} lines", story.lines.size >= 6)
            val speakers = story.speakers.map { it.name }.toSet()
            story.lines.forEachIndexed { i, line ->
                val where = "story ${story.id} line ${i + 1}"
                assertTrue("$where: no Chinese", line.hanzi.hasHan())
                assertTrue("$where: no pinyin", line.pinyin.isNotBlank())
                assertTrue("$where: no English", line.english.isNotBlank())
                if (story.isDialogue) {
                    assertTrue("$where: unknown speaker '${line.speaker}'", line.speaker in speakers)
                }
            }
        }
    }

    @Test
    fun questionsHaveValidAnswers() {
        for (story in stories()) {
            assertEquals("story ${story.id} should have 3 questions", 3, story.questions.size)
            story.questions.forEachIndexed { i, q ->
                val where = "story ${story.id} question ${i + 1}"
                assertTrue("$where: blank question", q.question.isNotBlank())
                assertTrue("$where: needs at least 2 options", q.options.size >= 2)
                assertEquals("$where: duplicate options", q.options.size, q.options.toSet().size)
                assertTrue("$where: answer ${q.answer} out of range", q.answer in q.options.indices)
            }
        }
    }

    @Test
    fun groupsFollowCourseLevels() {
        val levels = listOf(CourseLevel("a", "A"), CourseLevel("b", "B"))
        val stories = listOf(
            Story("1", "One", level = "b", lines = emptyList()),
            Story("2", "Two", level = "a", lines = emptyList()),
            Story("3", "Three", level = "zzz", lines = emptyList()),
        )
        val groups = Stories.groups(stories, levels)
        assertEquals(listOf("a", "b", ""), groups.map { it.first.id })
        assertEquals(listOf("3"), groups.last().second.map { it.id })
    }
}
