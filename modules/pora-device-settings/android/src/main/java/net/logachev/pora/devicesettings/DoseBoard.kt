package net.logachev.pora.devicesettings

import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/** Calendar days as whole numbers, so that days can be counted without a time zone getting in the way. */
internal object Day {
  private const val LENGTH = 86_400_000L

  fun number(key: String): Long {
    val (year, month, day) = key.split("-").map(String::toInt)
    return utc(year, month - 1, day).timeInMillis / LENGTH
  }

  fun key(number: Long): String =
    "%1\$tY-%1\$tm-%1\$td".format(Locale.US, utc(1970, 0, 1).apply { timeInMillis = number * LENGTH })

  /** The local day of a moment. */
  fun of(moment: Long): Long = Calendar.getInstance().run {
    timeInMillis = moment
    utc(get(Calendar.YEAR), get(Calendar.MONTH), get(Calendar.DATE)).timeInMillis / LENGTH
  }

  /** `localTime` from src/domain/localDay.ts: the moment that is `minutes` after the local midnight. */
  fun at(number: Long, minutes: Int): Long {
    val (year, month, day) = key(number).split("-").map(String::toInt)
    return Calendar.getInstance().run {
      clear()
      set(year, month - 1, day, minutes / 60, minutes % 60)
      timeInMillis
    }
  }

  private fun utc(year: Int, month: Int, day: Int) =
    Calendar.getInstance(TimeZone.getTimeZone("UTC"), Locale.US).apply {
      clear()
      set(year, month, day)
    }
}

/** A course as src/notifications/widgetSchedule.ts hands it over. */
private class PlannedCourse(json: JSONObject) {
  val title: String = json.getString("title")
  val strength: String = json.optString("strength")
  val detail: String = json.optString("detail")
  val times = json.getJSONArray("times").objects().map { it.getString("doseId") to it.getInt("minutes") }
  private val start = Day.number(json.getString("startDay"))
  private val end = if (json.isNull("endDay")) null else Day.number(json.getString("endDay"))
  private val schedule: JSONObject = json.getJSONObject("schedule")

  /** `isScheduledOn` from src/domain/courseSchedule.ts. Both are held to contract/doseWidget.json. */
  fun isOn(day: Long): Boolean {
    val offset = day - start
    if (offset < 0 || (end != null && day > end)) return false
    return when (schedule.getString("kind")) {
      "daily" -> true
      // 1 January 1970 was a Thursday, the fourth day of the week.
      "weekdays" -> (day + 3) % 7 + 1 in schedule.getJSONArray("weekdays").run { List(length()) { getLong(it) } }
      "interval" -> offset % schedule.getLong("everyDays") == 0L
      "cycle" -> schedule.getLong("onDays").let { offset % (it + schedule.getLong("offDays")) < it }
      else -> false
    }
  }
}

/** One dose of one day. `at` is when it is due: by the plan, or the moment it was postponed to. */
internal data class BoardDose(
  val doseId: String,
  val dayKey: String,
  val title: String,
  val strength: String,
  val detail: String,
  val at: Long,
  val isPostponed: Boolean,
  val isAnswered: Boolean
) {
  val name get() = listOf(title, strength).filter(String::isNotEmpty).joinToString(" ")

  /** `dosePhase` from src/domain/medicationDay.ts. */
  fun phase(now: Long) = when {
    now < at - WINDOW -> Phase.AHEAD
    now < at + WINDOW + MINUTE -> Phase.DUE
    else -> Phase.OVERDUE
  }

  /** The moments at which the phase changes. */
  val changes get() = listOf(at - WINDOW, at + WINDOW + MINUTE)

  enum class Phase { AHEAD, DUE, OVERDUE }

  companion object {
    const val MINUTE = 60_000L
    private const val WINDOW = 30 * MINUTE
  }
}

/**
 * The plan and the answers put together: which dose is the nearest one at a given moment. Works for any day, so
 * the widget goes on for weeks without the app being opened.
 */
internal class DoseBoard(schedule: String, private val answers: Map<Pair<String, String>, JSONObject>) {
  private val courses = JSONArray(schedule).objects().map(::PlannedCourse)

  /** Every dose of a day in the order of the plan, answered ones included. */
  fun plan(day: Long): List<BoardDose> {
    val dayKey = Day.key(day)
    return courses.filter { it.isOn(day) }
      .flatMap { course -> course.times.map { course to it } }
      .sortedBy { (_, time) -> time.second }
      .map { (course, time) ->
        val (doseId, minutes) = time
        val answer = answers[doseId to dayKey]
        val until = answer?.takeIf { it.optString("state") == "postponed" }?.optLong("until")
        BoardDose(
          doseId = doseId,
          dayKey = dayKey,
          title = course.title,
          strength = course.strength,
          detail = course.detail,
          // The screen shows whole minutes, and the phases are counted from what it shows.
          at = until?.let { it / BoardDose.MINUTE * BoardDose.MINUTE } ?: Day.at(day, minutes),
          isPostponed = until != null,
          isAnswered = answer?.optString("state") == "answered"
        )
      }
  }

  /** Unanswered doses of today, and the late ones of yesterday until their time is out. */
  fun open(now: Long): List<BoardDose> {
    val today = Day.of(now)
    return plan(today - 1).filter { !it.isAnswered && it.phase(now) != BoardDose.Phase.OVERDUE } +
      plan(today).filter { !it.isAnswered }
  }

  /**
   * The dose the widget is about, the same one as on the «Сегодня» card: `nearestDose` from
   * src/domain/medicationDay.ts, where the order is explained. Both are held to contract/doseWidget.json.
   */
  fun nearest(now: Long): BoardDose? {
    val byPhase = open(now).groupBy { it.phase(now) }
    return byPhase[BoardDose.Phase.DUE]?.minByOrNull { it.at }
      ?: byPhase[BoardDose.Phase.OVERDUE]?.maxByOrNull { it.at }
      ?: byPhase[BoardDose.Phase.AHEAD]?.minByOrNull { it.at }
  }

  /** The first dose after today. */
  fun later(now: Long): BoardDose? {
    val today = Day.of(now)
    return (today + 1..today + HORIZON).firstNotNullOfOrNull { day ->
      if (courses.none { it.isOn(day) }) null else plan(day).firstOrNull { !it.isAnswered }
    }
  }

  /** Days after `day` on which the course has this dose at the same time, as far as a schedule can pause. */
  fun daysOf(doseId: String, minutes: Int, day: Long): Sequence<Long> {
    val course = courses.find { doseId to minutes in it.times } ?: return emptySequence()
    return (day + 1..day + HORIZON).asSequence().filter(course::isOn)
  }

  /** When the answer to «which dose is the nearest and is it time» may change by itself. */
  fun nextChange(now: Long): Long {
    val today = Day.of(now)
    return ((plan(today - 1) + plan(today)).flatMap { it.changes } + Day.at(today + 1, 0))
      .filter { it > now }
      .min()
  }

  private companion object {
    /** The longest pause a schedule can have: every 365 days, or a year on and a year off. */
    const val HORIZON = 366L
  }
}

private fun JSONArray.objects() = List(length()) { getJSONObject(it) }
