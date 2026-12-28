package net.logachev.pora.devicesettings

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** The dose of one day that a reminder is about. */
internal data class ReminderDose(val courseId: String, val doseId: String, val dayKey: String) {
  /** The same identifiers as in src/notifications/notificationPlan.ts. */
  val identifier get() = "pora:$courseId:$doseId:$dayKey"
  val snoozeIdentifier get() = "$identifier:snooze"

  companion object {
    /** Null for everything that is not about a dose: the stock warning, the test reminder. */
    fun of(data: JSONObject?, deliveredAt: Date): ReminderDose? {
      if (data == null || data.optString("source") != "pora-medication-reminder") return null
      val courseId = data.optString("courseId")
      val doseId = data.optString("doseId")
      if (doseId.isEmpty() || data.optString("kind") == "stock") return null
      return ReminderDose(courseId, doseId, dayKey(data, deliveredAt))
    }

    /** `reminderDayKey` from notificationPlan.ts: a late evening dose delivered after midnight is yesterday's. */
    private fun dayKey(data: JSONObject, deliveredAt: Date): String {
      data.optString("scheduledDayKey").takeIf { it.isNotEmpty() }?.let { return it }
      val day = Calendar.getInstance().apply { time = deliveredAt }
      val deliveredMinutes = day[Calendar.HOUR_OF_DAY] * 60 + day[Calendar.MINUTE]
      if (data.optInt("scheduledMinutes") - deliveredMinutes > 12 * 60) day.add(Calendar.DATE, -1)
      return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(day.time)
    }
  }
}

/**
 * Answers about doses, kept where Android can check them before it shows a reminder, app or no app.
 *
 * `known` is what the database says, `pending` is what may not have reached it yet. The app's own database is
 * not opened from here on purpose: a second SQLite library working on the same file in one process breaks its
 * locks and can corrupt it.
 */
internal class DoseAnswers(context: Context) {
  private val preferences =
    context.getSharedPreferences("net.logachev.pora.doseAnswers", Context.MODE_PRIVATE)

  /** On disk when it returns true. The same answer remembered twice stays single. */
  fun remember(answer: JSONObject): Boolean = synchronized(lock) {
    val others = read(PENDING).filter { it.optString("id") != answer.optString("id") }
    preferences.edit().putString(PENDING, JSONArray(others + answer).toString()).commit()
  }

  fun pending(): String = synchronized(lock) { JSONArray(read(PENDING)).toString() }

  fun settle(ids: Collection<String>, known: String?) = synchronized(lock) {
    val left = read(PENDING).filter { it.optString("id") !in ids }
    val editor = preferences.edit().putString(PENDING, JSONArray(left).toString())
    if (known != null) editor.putString(KNOWN, known)
    editor.commit()
  }

  /** The last word on every dose, by dose and day. What is pending was said after what the database knows. */
  fun latest(): Map<Pair<String, String>, JSONObject> = synchronized(lock) { read(KNOWN) + read(PENDING) }
    .associateBy { it.optString("doseId") to it.optString("dayKey") }

  /**
   * Whether a reminder must stay silent. A postponed dose is silent only while its snooze is really scheduled:
   * an extra reminder is better than none.
   */
  fun silences(
    identifier: String,
    dose: ReminderDose,
    now: Long,
    isScheduled: (String) -> Boolean
  ): Boolean {
    val answer = latest()[dose.doseId to dose.dayKey]
    return when (answer?.optString("state")) {
      "answered" -> true
      "postponed" ->
        identifier != dose.snoozeIdentifier &&
          now < answer.optLong("until") &&
          isScheduled(dose.snoozeIdentifier)
      else -> false
    }
  }

  private fun read(key: String): List<JSONObject> = try {
    val array = JSONArray(preferences.getString(key, null) ?: "[]")
    List(array.length()) { array.getJSONObject(it) }
  } catch (_: JSONException) {
    emptyList()
  }

  private companion object {
    const val KNOWN = "known"
    const val PENDING = "pending"
    val lock = Any()
  }
}
