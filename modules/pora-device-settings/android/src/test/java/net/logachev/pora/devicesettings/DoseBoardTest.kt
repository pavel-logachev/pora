package net.logachev.pora.devicesettings

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/** Which dose the widget is about and what it says. Every moment is on 28 December 2026 unless it says otherwise. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DoseBoardTest {
  private val today = Day.number("2026-12-28")
  private val answers = mutableMapOf<Pair<String, String>, JSONObject>()

  private fun at(hours: Int, minutes: Int = 0, day: Long = today) = Day.at(day, hours * 60 + minutes)

  private fun answer(doseId: String, state: String, until: Long? = null, day: Long = today) {
    answers[doseId to Day.key(day)] = JSONObject().put("state", state).apply { if (until != null) put("until", until) }
  }

  private fun course(name: String, vararg times: Pair<String, Int>, more: String = "") =
    """{"title":"$name","detail":"1 таблетка","startDay":"2026-12-01","endDay":null,"schedule":{"kind":"daily"},
      "times":[${times.joinToString { (id, minutes) -> """{"doseId":"$id","minutes":$minutes}""" }}]$more}"""

  private fun board(vararg courses: String) = DoseBoard(courses.joinToString(",", "[", "]"), answers)

  private fun DoseBoard.says(now: Long) = DoseWidgetFace.of(this, null, now).run {
    listOf(status, time, title, detail, more, (primary ?: quiet)?.label.orEmpty())
  }

  @Test
  fun hasTheDaysOfTheContract() {
    val contract = JSONObject(File("../contract/doseWidget.json").readText())
    val board = DoseBoard(contract.getJSONArray("schedule").toString(), emptyMap())
    val days = contract.getJSONObject("days")
    for (day in days.keys()) {
      val expected = days.getJSONArray(day).let { list: JSONArray -> List(list.length()) { list.getString(it) } }
      assertEquals(day, expected, board.plan(Day.number(day)).map { it.doseId })
    }
  }

  /** The «Сегодня» card is held to the same cases in medicationDay.test.ts. */
  @Test
  fun isAboutTheSameDoseAsTheApp() {
    val contract = JSONObject(File("../contract/doseWidget.json").readText())
    val moment = { text: String ->
      val (day, hours, minutes) = text.split("T", ":")
      Day.at(Day.number(day), hours.toInt() * 60 + minutes.toInt())
    }
    for (case in contract.getJSONArray("nearest").let { list -> List(list.length()) { list.getJSONObject(it) } }) {
      answers.clear()
      case.optJSONArray("answered")?.let { list ->
        for (index in 0 until list.length()) {
          val (doseId, dayKey) = list.getString(index).split(" ")
          answer(doseId, "answered", day = Day.number(dayKey))
        }
      }
      case.optJSONObject("postponed")?.let { list ->
        for (dose in list.keys()) {
          val (doseId, dayKey) = dose.split(" ")
          answer(doseId, "postponed", moment(list.getString(dose)), Day.number(dayKey))
        }
      }
      val dose = DoseBoard(contract.getJSONArray("schedule").toString(), answers).nearest(moment(case.getString("now")))
      assertEquals(
        case.getString("case"),
        if (case.isNull("dose")) null else case.getString("dose"),
        dose?.let { "${it.doseId} ${it.dayKey}" }
      )
    }
  }

  @Test
  fun goesThroughTheDayOfOneDose() {
    val board = board(course("Золофт 100 мг", "a" to 540))
    val dose = { status: String, button: String ->
      listOf(status, "09:00", "Золофт 100 мг", "1 таблетка", "", button)
    }
    assertEquals(dose("Следующий", "Отметить заранее"), board.says(at(8, 29)))
    assertEquals(dose("Сейчас", "Принял"), board.says(at(8, 30)))
    assertEquals(dose("Сейчас", "Принял"), board.says(at(9, 30)))
    assertEquals(dose("Просрочено", "Принял"), board.says(at(9, 31)))
    assertEquals(dose("Просрочено", "Принял"), board.says(at(23, 59)))
    // A new day, a new dose: yesterday's is history.
    assertEquals(dose("Следующий", "Отметить заранее"), board.says(at(0, 0, today + 1)))
  }

  @Test
  fun wakesUpExactlyWhenThePictureChanges() {
    val board = board(course("Золофт", "a" to 540))
    assertEquals(at(8, 30), board.nextChange(at(0)))
    assertEquals(at(9, 31), board.nextChange(at(8, 30)))
    assertEquals(at(0, 0, today + 1), board.nextChange(at(9, 31)))
  }

  @Test
  fun whatIsDueNowGoesBeforeWhatWasMissed() {
    val board = board(course("Магний", "m" to 540, "e" to 1260), course("Омега", "o" to 780))
    // Both missed: the last one, and the other is mentioned.
    assertEquals(listOf("Просрочено", "13:00", "Омега", "1 таблетка", "Еще не отмечено: 1", "Принял"), board.says(at(15)))
    assertEquals("e", board.nearest(at(20, 45))?.doseId)
    assertEquals("Еще не отмечено: 2", DoseWidgetFace.of(board, null, at(20, 45)).more)
    answer("e", "answered")
    answer("o", "answered")
    assertEquals("m", board(course("Магний", "m" to 540, "e" to 1260), course("Омега", "o" to 780)).nearest(at(21))?.doseId)
  }

  @Test
  fun dosesOfOneHourComeOneByOneInTheOrderOfTheApp() {
    val courses = arrayOf(course("Золофт", "a" to 540), course("Витамин D", "b" to 540))
    assertEquals("a", board(*courses).nearest(at(9))?.doseId)
    answer("a", "answered")
    assertEquals("b", board(*courses).nearest(at(9))?.doseId)
  }

  @Test
  fun aPostponedDoseIsShownAtItsNewTime() {
    // Pressed at 09:02:40, so the seconds must not show.
    answer("a", "postponed", at(10, 2) + 40_000)
    val board = board(course("Золофт", "a" to 540))
    assertEquals(listOf("Отложено", "10:02", "Золофт", "1 таблетка", "", "Отметить заранее"), board.says(at(9, 10)))
    assertEquals("Принял", board.says(at(9, 32)).last())
    assertEquals("Отложено", board.says(at(10, 32)).first())
    assertEquals("Просрочено", board.says(at(10, 33)).first())
  }

  @Test
  fun aLateDoseStaysAfterMidnightWhileItIsStillTime() {
    val board = board(course("Золофт", "late" to 1430))
    val dose = board.nearest(at(0, 10, today + 1))
    assertEquals("late" to "2026-12-28", dose?.doseId to dose?.dayKey)
    assertEquals("2026-12-29", board.nearest(at(0, 21, today + 1))?.dayKey)
    assertEquals(at(0, 21, today + 1), board.nextChange(at(0, 10, today + 1)))
  }

  @Test
  fun aMarkMadeAfterMidnightCanBeTakenBack() {
    val dose = board(course("Золофт", "late" to 1430)).nearest(at(0, 10, today + 1))!!
    answer("late", "answered")
    val step = WidgetStep(WidgetStep.MARKED, dose, at(0, 10, today + 1), "1")
    val face = DoseWidgetFace.of(board(course("Золофт", "late" to 1430)), step, at(0, 10, today + 1) + 1_000)
    assertEquals("Принято в 00:10", face.status)
    assertEquals("Отменить", face.quiet?.label)
  }

  @Test
  fun tellsApartTwoStrengthsOfOneMedicine() {
    val face = { strength: String, now: Long ->
      DoseWidgetFace.of(board(course("Золофт", "a" to 540, more = ""","strength":"$strength"""")), null, now)
    }
    assertEquals("50 мг · 1 таблетка", face("50 мг", at(9)).details)
    assertEquals("Принял: Золофт 100 мг, 1 таблетка, 09:00", face("100 мг", at(9)).primary?.spoken)
    answer("a", "answered")
    assertEquals("Золофт 100 мг", face("100 мг", at(10)).detail)
  }

  @Test
  fun saysWhatComesNextWhenTheDayIsOver() {
    answer("a", "answered")
    val daily = course("Золофт", "a" to 540)
    assertEquals(listOf("На сегодня все", "", "Завтра в 09:00", "Золофт", "", ""), board(daily).says(at(10)))
    // A skipped or an early mark of tomorrow is not offered again.
    answer("a", "answered", day = today + 1)
    assertEquals("30 декабря в 09:00", board(daily).says(at(10))[2])
    val weekly = daily.replace("""{"kind":"daily"}""", """{"kind":"weekdays","weekdays":[5]}""")
    assertEquals(listOf("Сегодня приемов нет", "", "1 января в 09:00", "Золофт", "", ""), board(weekly).says(at(10)))
    val rare = daily.replace("""{"kind":"daily"}""", """{"kind":"interval","everyDays":365}""")
    assertEquals("1 декабря в 09:00", board(rare).says(at(10))[2])
  }

  @Test
  fun hasSomethingToSayWithoutADose() {
    assertEquals(
      listOf("Приемов нет", "", "Добавьте лекарство", "Здесь появится ближайший прием", "", ""),
      board().says(at(10))
    )
    assertNull(board().nearest(at(10)))
    answer("a", "answered")
    val last = course("Золофт", "a" to 540).replace(""""endDay":null""", """"endDay":"2026-12-28"""")
    assertEquals("Дальше приемов нет", board(last).says(at(10))[2])
  }
}
