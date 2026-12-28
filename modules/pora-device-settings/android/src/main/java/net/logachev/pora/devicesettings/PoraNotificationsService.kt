package net.logachev.pora.devicesettings

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.model.NotificationResponse
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoSchedulingDelegate
import org.json.JSONObject

/**
 * Takes the place of the expo-notifications receiver, which leaves room for that: its own intent filter has the
 * lowest priority. Everything works as in the library, with three additions.
 *
 * A reminder sets up its own repeats when its time comes, so they do not end while the app stays closed.
 *
 * A reminder is checked against the recorded answers right before it is shown. Cancelling its alarm is not
 * enough: the app may be closed before the cancel goes through.
 *
 * A press on a reminder button is stored before the app has even started.
 */
class PoraNotificationsService : NotificationsService() {
  override fun onNotificationTriggered(context: Context, intent: Intent) {
    guarded(Unit) {
      intent.getStringExtra(IDENTIFIER_KEY)?.let { ReminderChain(context).goOn(it, System.currentTimeMillis()) }
    }
    super.onNotificationTriggered(context, intent)
  }

  override fun onPresentNotification(context: Context, intent: Intent) {
    @Suppress("DEPRECATION")
    val notification = intent.getParcelableExtra<Notification>(NOTIFICATION_KEY)
    // Its time has come, silent or not: a good moment to make sure the widget says the same.
    DoseWidget.refresh(context)
    if (notification != null && guarded(false) { isSilenced(context, notification) }) return
    super.onPresentNotification(context, intent)
  }

  override fun onReceiveNotificationResponse(context: Context, intent: Intent) {
    guarded(Unit) { rememberPress(context, getNotificationResponseFromBroadcastIntent(intent)) }
    DoseWidget.refresh(context)
    super.onReceiveNotificationResponse(context, intent)
  }

  /**
   * After an update from a version without this class. Its alarms are addressed to the library's receiver and
   * outlive the update, so together with the ones set up here every reminder would come twice.
   */
  override fun onSetupScheduledNotifications(context: Context, intent: Intent) {
    guarded(Unit) { cancelLibraryAlarms(context) }
    super.onSetupScheduledNotifications(context, intent)
  }

  private fun isSilenced(context: Context, notification: Notification): Boolean {
    val request = notification.notificationRequest
    val dose = ReminderDose.of(request.content.body, notification.originDate) ?: return false
    val scheduler = ExpoSchedulingDelegate(context)
    return DoseAnswers(context).silences(request.identifier, dose, System.currentTimeMillis()) {
      scheduler.getScheduledNotification(it) != null
    }
  }

  private fun rememberPress(context: Context, response: NotificationResponse) {
    val postpones = when (response.actionIdentifier) {
      "PORA_TAKEN", "PORA_SKIPPED" -> false
      "PORA_POSTPONED_10" -> true
      else -> return
    }
    val notification = response.notification
    val request = notification.notificationRequest
    val content = request.content
    val data = content.body ?: return
    val dose = ReminderDose.of(data, notification.originDate) ?: return
    val pressedAt = System.currentTimeMillis()
    val until = pressedAt + 10 * 60_000
    // A daily reminder names no day, and its snooze may be shown after midnight.
    data.put("scheduledDayKey", dose.dayKey)

    if (postpones) {
      // The app replaces it with its own wording once it runs.
      ExpoSchedulingDelegate(context).scheduleNotification(
        NotificationRequest(
          dose.snoozeIdentifier,
          content,
          DateTrigger(request.trigger?.getNotificationChannel(), until)
        )
      )
    }
    val delivered = notification.originDate.time
    DoseAnswers(context).remember(
      JSONObject()
        // The id of the event the app makes out of the same press, see notificationActions.ts.
        .put("id", "notification:${dose.doseId}:${dose.dayKey}:$delivered:${response.actionIdentifier}")
        .put("doseId", dose.doseId)
        .put("dayKey", dose.dayKey)
        .put("state", if (postpones) "postponed" else "answered")
        .apply { if (postpones) put("until", until) }
        .put("pressedAt", pressedAt)
        .put(
          "response",
          JSONObject()
            .put("actionIdentifier", response.actionIdentifier)
            .put(
              "notification",
              JSONObject()
                .put("date", delivered)
                .put(
                  "request",
                  JSONObject()
                    .put("identifier", request.identifier)
                    .put(
                      "content",
                      JSONObject().put("title", content.title).put("body", content.text).put("data", data)
                    )
                )
            )
        )
    )
    getPresentationDelegate(context).dismissNotifications(listOf(request.identifier))
  }

  private fun cancelLibraryAlarms(context: Context) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val receiver = NotificationsService::class.java.name
    for (request in ExpoSchedulingDelegate(context).getAllScheduledNotifications()) {
      // Mirrors NotificationsService.createNotificationTrigger.
      val trigger = Intent(
        NOTIFICATION_EVENT_ACTION,
        Uri.parse("expo-notifications://notifications/").buildUpon()
          .appendPath("scheduled").appendPath(request.identifier).appendPath("trigger").build()
      ).setComponent(ComponentName(context.packageName, receiver))
      PendingIntent.getBroadcast(
        context,
        receiver.hashCode(),
        trigger,
        PendingIntent.FLAG_NO_CREATE or
          (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
      )?.let(alarms::cancel)
    }
  }

  /** A failure here must never cost the person a reminder or a press: the library then goes on as usual. */
  private inline fun <T> guarded(fallback: T, block: () -> T): T = try {
    block()
  } catch (error: Exception) {
    Log.e("PoraNotifications", "Could not do the part of the app in a reminder", error)
    fallback
  }
}
