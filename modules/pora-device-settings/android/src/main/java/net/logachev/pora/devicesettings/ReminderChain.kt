package net.logachev.pora.devicesettings

import android.content.Context
import expo.modules.notifications.notifications.interfaces.INotificationContent
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.delegates.ExpoSchedulingDelegate
import org.json.JSONObject
import java.util.Date

/**
 * What a reminder sets up for later when its time comes. The app plans repeats a day and a half ahead and dated
 * reminders two months ahead. Someone who marks everything on the widget does not open the app for longer than
 * that, so every reminder brings its own repeats with it, and a dated one also the next ones of its dose.
 *
 * What it adds is what `buildNotificationPlan` from src/notifications/notificationPlan.ts would have added, down
 * to the identifiers, so the app finds nothing to correct later. Both are held to contract/reminderChain.json.
 */
internal class ReminderChain(private val context: Context) {
  private val scheduler = ExpoSchedulingDelegate(context)

  fun goOn(identifier: String, now: Long) {
    val request = scheduler.getScheduledNotification(identifier) ?: return
    val data = request.content.body ?: return
    val dose = ReminderDose.of(data, Date(now)) ?: return
    // A repeat has nothing to bring, and neither has a snooze: it is a copy of the reminder it was made from.
    if (data.optString("kind") != "dose" || identifier == dose.snoozeIdentifier) return
    addRepeats(request, data, dose, now)
    if (data.has("scheduledDayKey")) addNextDays(request, data, dose)
  }

  private fun addRepeats(request: NotificationRequest, data: JSONObject, dose: ReminderDose, now: Long) {
    val repeat = data.optJSONObject("repeat") ?: return
    val interval = repeat.getInt("minutes")
    val answer = DoseAnswers(context).latest()[dose.doseId to dose.dayKey]
    var after = now
    when (answer?.optString("state")) {
      // With an id it is still on its way to the database, and the widget may be about to take it back. The
      // check before showing keeps the repeats silent as long as it stands.
      "answered" -> if (!answer.has("id")) return
      "postponed" -> after = maxOf(now, answer.getLong("until") + (interval - 1) * BoardDose.MINUTE)
    }
    for (index in 1..REPEATS) {
      val at = Day.at(Day.number(dose.dayKey), data.getInt("scheduledMinutes") + index * interval)
      if (at <= after) continue
      add(
        request,
        "${dose.identifier}:repeat-$index",
        at,
        repeat.getString("title"),
        repeat.getString("body"),
        JSONObject(data.toString()).put("kind", "repeat").put("scheduledDayKey", dose.dayKey).apply { remove("repeat") }
      )
    }
  }

  private fun addNextDays(request: NotificationRequest, data: JSONObject, dose: ReminderDose) {
    val day = Day.number(dose.dayKey)
    val minutes = data.getInt("scheduledMinutes")
    val next = DoseWidget.board(context)?.daysOf(dose.doseId, minutes, day) ?: return
    for ((index, nextDay) in next.withIndex()) {
      if (index >= AT_LEAST && nextDay > day + DAYS_AHEAD) break
      val dayKey = Day.key(nextDay)
      add(
        request,
        dose.copy(dayKey = dayKey).identifier,
        Day.at(nextDay, minutes),
        request.content.title.orEmpty(),
        request.content.text.orEmpty(),
        JSONObject(data.toString()).put("scheduledDayKey", dayKey)
      )
    }
  }

  private fun add(like: NotificationRequest, id: String, at: Long, title: String, body: String, data: JSONObject) {
    if (scheduler.getScheduledNotification(id) != null) return
    // `notificationJobSignature`: by it the app tells an alarm that has to be replaced.
    val repeat = data.optJSONObject("repeat")?.let { "|r:${it.getInt("minutes")}" }.orEmpty()
    data.put("planSig", "${data.getString("kind")}|t:${at / 1000}|$title|$body$repeat")
    scheduler.scheduleNotification(
      NotificationRequest(id, like.content.with(title, body, data), DateTrigger(like.trigger?.getNotificationChannel(), at))
    )
  }

  /** The sound and the vibration are the default ones, as in every reminder of the app. */
  private fun INotificationContent.with(title: String, text: String, data: JSONObject) =
    NotificationContent.Builder()
      .setTitle(title)
      .setText(text)
      .setBody(data)
      .setPriority(priority)
      .setColor(color)
      .setCategoryId(categoryId)
      .setAutoDismiss(isAutoDismiss)
      .setSticky(isSticky)
      .build()

  private companion object {
    /** `repeatCount` from notificationPlan.ts. */
    const val REPEATS = 3

    /** So many days without the phone, or at least so many doses, do not break the chain. */
    const val DAYS_AHEAD = 14
    const val AT_LEAST = 2
  }
}
