package io.github.jmazyar.learnchinese

import java.io.File
import kotlinx.serialization.decodeFromString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Validates the bundled course JSON. Unit tests run with the app module as working directory. */
class ContentTest {

    private val dir = File("src/main/assets/course")

    private fun course(): Course {
        val file = File(dir, "course.json")
        assertTrue("missing ${file.absolutePath}", file.isFile)
        return ContentJson.json.decodeFromString<Course>(file.readText())
    }

    /** Every lesson listed in the course, paired with its reference. */
    private fun lessons(): List<Pair<LessonRef, Lesson>> =
        course().units.flatMap { it.lessons }.map { ref ->
            val file = File(dir, ref.file)
            assertTrue("lesson ${ref.id}: missing ${file.path}", file.isFile)
            val lesson = try {
                ContentJson.json.decodeFromString<Lesson>(file.readText())
            } catch (e: Exception) {
                fail("lesson ${ref.id} (${ref.file}) does not parse: ${e.message}")
                throw e
            }
            ref to lesson
        }

    @Test
    fun courseHasUnitsAndLessons() {
        val course = course()
        assertFalse("course has no units", course.units.isEmpty())
        for (unit in course.units) {
            assertFalse("unit ${unit.id} has no lessons", unit.lessons.isEmpty())
            assertTrue("unit ${unit.id} has a blank title", unit.title.isNotBlank())
        }
    }

    @Test
    fun levelsAreValid() {
        val course = course()
        assertFalse("course has no levels", course.levels.isEmpty())
        val levelIds = course.levels.map { it.id }
        assertEquals("duplicate level ids: $levelIds", levelIds.size, levelIds.toSet().size)
        for (level in course.levels) {
            assertTrue("level has a blank id", level.id.isNotBlank())
            assertTrue("level ${level.id} has a blank title", level.title.isNotBlank())
            assertTrue("level ${level.id} has no units", course.units.any { it.level == level.id })
        }
        for (unit in course.units) {
            assertTrue("unit ${unit.id}: unknown level '${unit.level}'", unit.level in levelIds)
        }
        // Units are listed level by level, so the path reads in course order.
        val order = course.units.map { levelIds.indexOf(it.level) }
        assertEquals("units are not ordered by level: $order", order.sorted(), order)
        assertEquals(levelIds, CourseLevels.groups(course).map { it.level.id })
    }

    @Test
    fun idsAreUniqueAndMatch() {
        val course = course()
        val unitIds = course.units.map { it.id }
        assertEquals("duplicate unit ids: $unitIds", unitIds.size, unitIds.toSet().size)
        val lessonIds = course.units.flatMap { it.lessons }.map { it.id }
        assertEquals("duplicate lesson ids: $lessonIds", lessonIds.size, lessonIds.toSet().size)
        val files = course.units.flatMap { it.lessons }.map { it.file }
        assertEquals("duplicate lesson files: $files", files.size, files.toSet().size)
        for ((ref, lesson) in lessons()) {
            assertEquals("lesson id in ${ref.file}", ref.id, lesson.id)
        }
    }

    @Test
    fun everyLessonHasExercises() {
        for ((ref, lesson) in lessons()) {
            assertFalse("lesson ${ref.id} has no exercises", lesson.exercises.isEmpty())
        }
    }

    @Test
    fun exercisesAreValid() {
        for ((ref, lesson) in lessons()) {
            lesson.exercises.forEachIndexed { i, exercise ->
                val where = "lesson ${ref.id}, exercise $i"
                when (exercise) {
                    is ChoiceExercise -> {
                        checkOptions(where, exercise.options, exercise.answer)
                        checkImage(where, exercise.image)
                    }
                    is ListenExercise -> {
                        checkOptions(where, exercise.options, exercise.answer)
                        assertTrue("$where: blank speak", exercise.speak.isNotBlank())
                    }
                    is ToneExercise -> {
                        assertTrue(
                            "$where: bad tone pinyin '${exercise.pinyin}'",
                            TONE_PINYIN.matches(exercise.pinyin),
                        )
                        assertTrue("$where: tone out of range", Pinyin.toneOf(exercise.pinyin) in 1..4)
                    }
                    is ArrangeExercise -> {
                        assertFalse("$where: empty answer", exercise.answer.isEmpty())
                        assertTrue("$where: blank tile", exercise.answer.all { it.isNotBlank() })
                    }
                    is WriteExercise -> {
                        assertEquals("$where: '${exercise.character}' is not one character", 1, exercise.character.length)
                    }
                    else -> {} // a newly added exercise type has no checks yet
                }
            }
        }
    }

    @Test
    fun introImagesAreNotBlank() {
        for ((ref, lesson) in lessons()) {
            lesson.intro.forEachIndexed { i, card ->
                checkImage("lesson ${ref.id}, intro $i", card.image)
            }
        }
    }

    @Test
    fun decodesEveryExerciseType() {
        val json = """
            [
              {"type": "choice", "prompt": "你好", "pinyin": "nǐ hǎo", "image": "👋",
               "options": ["hello", "goodbye", "thanks"], "answer": 0, "extra": "ignored"},
              {"type": "listen", "speak": "谢谢", "options": ["谢谢", "再见"], "answer": 0},
              {"type": "tone", "pinyin": "ma3", "hanzi": "马"},
              {"type": "arrange", "english": "I love China", "answer": ["我", "爱", "中国"], "distractors": ["你"]},
              {"type": "write", "character": "人", "pinyin": "rén", "english": "person"}
            ]
        """.trimIndent()
        val exercises = ContentJson.json.decodeFromString<List<Exercise>>(json)
        assertEquals(5, exercises.size)

        val choice = exercises[0] as ChoiceExercise
        assertEquals("你好", choice.prompt)
        assertEquals(listOf("hello", "goodbye", "thanks"), choice.options)
        assertEquals(0, choice.answer)
        assertEquals("Select the correct meaning", choice.instruction)
        assertEquals("👋", choice.image)

        val listen = exercises[1] as ListenExercise
        assertEquals("谢谢", listen.speak)
        assertEquals("What do you hear?", listen.instruction)

        val tone = exercises[2] as ToneExercise
        assertEquals("ma3", tone.pinyin)
        assertEquals("马", tone.hanzi)

        val arrange = exercises[3] as ArrangeExercise
        assertEquals(listOf("我", "爱", "中国"), arrange.answer)
        assertEquals(listOf("你"), arrange.distractors)

        val write = exercises[4] as WriteExercise
        assertEquals("人", write.character)
        assertEquals("person", write.english)
    }

    @Test
    fun decodesLessonWithIntro() {
        val json = """
            {"id": "l1", "title": "Hello",
             "intro": [{"hanzi": "你好", "pinyin": "nǐ hǎo", "english": "hello", "image": "👋"}],
             "exercises": [{"type": "tone", "pinyin": "ni3"}]}
        """.trimIndent()
        val lesson = ContentJson.json.decodeFromString<Lesson>(json)
        assertEquals("l1", lesson.id)
        assertEquals("你好", lesson.intro.single().hanzi)
        assertEquals(ToneExercise(pinyin = "ni3"), lesson.exercises.single())
    }

    private fun checkOptions(where: String, options: List<String>, answer: Int) {
        assertTrue("$where: needs at least 2 options", options.size >= 2)
        assertTrue("$where: answer $answer out of range", answer in options.indices)
        assertEquals("$where: duplicate options $options", options.size, options.toSet().size)
        assertTrue("$where: blank option", options.all { it.isNotBlank() })
    }

    private fun checkImage(where: String, image: String?) {
        if (image != null) assertTrue("$where: blank image", image.isNotBlank())
    }

    private companion object {
        val TONE_PINYIN = Regex("^[a-zv]+[1-4]$")
    }
}
