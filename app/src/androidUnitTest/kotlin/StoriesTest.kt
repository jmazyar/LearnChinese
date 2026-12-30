package io.github.jmazyar.learnchinese

import java.io.File
import kotlin.random.Random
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

    // ---- Picture words ----

    private fun pictures(): List<PictureCategory> {
        val file = File(assets, PictureWords.ASSET)
        assertTrue("missing ${file.absolutePath}", file.isFile)
        return PictureWords.parse(file.readText())
    }

    @Test
    fun pictureCategoriesParseWithUniqueIds() {
        val categories = pictures()
        assertTrue("only ${categories.size} picture categories", categories.size >= 10)
        val ids = categories.map { it.id }
        assertEquals("duplicate category ids: $ids", ids.size, ids.toSet().size)
        for (c in categories) {
            assertTrue("category ${c.id} has a blank title", c.title.isNotBlank())
            assertTrue("category ${c.id} has no Chinese title", c.titleHanzi.hasHan())
            assertTrue("category ${c.id} has no picture", c.emoji.isNotBlank())
        }
    }

    @Test
    fun pictureItemsAreComplete() {
        for (c in pictures()) {
            assertTrue("category ${c.id} has only ${c.items.size} pictures", c.items.size >= 8)
            c.items.forEachIndexed { i, item ->
                val where = "category ${c.id} item ${i + 1}"
                assertTrue("$where: no picture", item.emoji.isNotBlank() && '/' !in item.emoji)
                assertTrue("$where: no Chinese", item.hanzi.hasHan())
                assertTrue("$where: no pinyin", item.pinyin.isNotBlank())
                assertTrue("$where: no English", item.english.isNotBlank())
            }
            val hanzi = c.items.map { it.hanzi }
            assertEquals("category ${c.id}: duplicate words $hanzi", hanzi.size, hanzi.toSet().size)
            val emoji = c.items.map { it.emoji }
            assertEquals("category ${c.id}: duplicate pictures $emoji", emoji.size, emoji.toSet().size)
        }
    }

    @Test
    fun pictureQuizRoundsHaveFourDistinctOptionsWithTheAnswer() {
        for (c in pictures()) {
            for (seed in 0L until 20L) {
                val rounds = PictureQuiz.rounds(c.items, Random(seed))
                assertEquals("category ${c.id}", PictureQuiz.ROUNDS, rounds.size)
                rounds.forEachIndexed { i, round ->
                    val where = "category ${c.id} seed $seed round ${i + 1}"
                    assertEquals("$where: options", PictureQuiz.OPTIONS, round.options.size)
                    assertEquals("$where: duplicate words", PictureQuiz.OPTIONS, round.options.map { it.hanzi }.toSet().size)
                    assertEquals("$where: duplicate pictures", PictureQuiz.OPTIONS, round.options.map { it.emoji }.toSet().size)
                    assertTrue("$where: answer missing", round.answerIndex in round.options.indices)
                    if (i > 0) assertFalse("$where: same word twice in a row", round.answer == rounds[i - 1].answer)
                }
                assertTrue(rounds.any { it.kind == PictureRoundKind.PickPicture })
                assertTrue(rounds.any { it.kind == PictureRoundKind.PickWord })
            }
        }
    }

    @Test
    fun pictureQuizAsksEveryWordBeforeRepeating() {
        val items = (1..8).map { PictureWord("e$it", "字$it", "zì", "word $it") }
        val answers = PictureQuiz.rounds(items, Random(7)).map { it.answer.hanzi }
        assertEquals(8, answers.take(8).toSet().size)
    }

    @Test
    fun pictureQuizNeedsFourItems() {
        val items = (1..3).map { PictureWord("e$it", "字$it", "zì", "word $it") }
        assertTrue(PictureQuiz.rounds(items, Random(1)).isEmpty())
    }
}
