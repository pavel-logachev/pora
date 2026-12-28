package net.logachev.pora.devicesettings

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.Calendar

/** The rules shared with the JavaScript tests, whose fake phone follows the same file. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DoseAnswersTest {
  private val context = ApplicationProvider.getApplicationContext<Context>()
  private val answers = DoseAnswers(context)

  @Test
  fun followsTheContract() {
    val cases = JSONArray(File("../contract/doseAnswers.json").readText())
    for (index in 0 until cases.length()) {
      val case = cases.getJSONObject(index)
      answers.settle(ids(), answersOf(case, "known").toString())
      answersOf(case, "pending").let { list ->
        for (at in 0 until list.length()) answers.remember(list.getJSONObject(at))
      }
      val now = moment(case.getJSONArray("now"))
      val reminder = case.getJSONObject("reminder")
      val data = JSONObject("""{"source":"pora-medication-reminder","courseId":"c","doseId":"d"}""")
      reminder.getJSONObject("data").let { given -> given.keys().forEach { data.put(it, given[it]) } }
      val scheduled = case.optJSONArray("scheduled")?.toString() ?: ""

      val dose = ReminderDose.of(data, now.time)
      val silent = dose != null &&
        answers.silences(reminder.getString("identifier"), dose, now.timeInMillis) { it in scheduled }
      assertEquals(case.getString("name"), case.getBoolean("silent"), silent)
    }
  }

  @Test
  fun survivesTheProcessAndKeepsAnAnswerOnce() {
    val answer = { state: String -> JSONObject("""{"id":"1","doseId":"d","dayKey":"2026-12-28","state":"$state"}""") }
    answers.remember(answer("answered"))
    answers.remember(answer("open"))
    assertEquals("""["open"]""", JSONArray(JSONArray(DoseAnswers(context).pending()).let { list ->
      List(list.length()) { list.getJSONObject(it).getString("state") }
    }).toString())
    DoseAnswers(context).settle(listOf("1"), null)
    assertEquals("[]", answers.pending())
  }

  private fun ids() = JSONArray(answers.pending()).let { list ->
    List(list.length()) { list.getJSONObject(it).getString("id") }
  }

  private fun answersOf(case: JSONObject, key: String) = (case.optJSONArray(key) ?: JSONArray()).also { list ->
    for (at in 0 until list.length()) {
      val answer = list.getJSONObject(at)
      answer.optJSONArray("until")?.let { answer.put("until", moment(it).timeInMillis) }
    }
  }

  private fun moment(parts: JSONArray): Calendar = Calendar.getInstance().apply {
    clear()
    set(parts.getInt(0), parts.getInt(1) - 1, parts.getInt(2), parts.getInt(3), parts.getInt(4))
  }
}
