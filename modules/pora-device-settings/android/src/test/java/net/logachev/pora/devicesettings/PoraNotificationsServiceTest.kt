package net.logachev.pora.devicesettings

import android.app.AlarmManager
import android.app.Application
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationAction
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.ChannelAwareTrigger
import expo.modules.notifications.notifications.triggers.DailyTrigger
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoSchedulingDelegate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager
import java.util.Calendar
import java.util.Date

/** Alarms, broadcasts and the shade of the real expo-notifications library with this module on top of it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PoraNotificationsServiceTest {
  private val app = ApplicationProvider.getApplicationContext<Application>()
  private val alarms = app.getSystemService(AlarmManager::class.java)
  private val shade = app.getSystemService(NotificationManager::class.java)
  private val answers = DoseAnswers(app)
  private val day = "%1\$tY-%1\$tm-%1\$td".format(Calendar.getInstance())
  private val minutes = Calendar.getInstance().let { it[Calendar.HOUR_OF_DAY] * 60 + it[Calendar.MINUTE] }

  @Before
  fun allowEverything() {
    shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
    ShadowAlarmManager.setCanScheduleExactAlarms(true)
  }

  @Test
  fun theLibraryHandsItsWorkToThisModule() {
    val receiver = NotificationsService.findDesignatedBroadcastReceiver(
      app,
      Intent(NotificationsService.NOTIFICATION_EVENT_ACTION)
    )
    assertEquals(PoraNotificationsService::class.java.name, receiver?.name)
  }

  @Test
  fun aRepeatComesUntilTheDoseIsAnswered() {
    schedule("pora:c:d:$day:repeat-1", "repeat")
    schedule("pora:c:d:$day:repeat-2", "repeat")
    fire("pora:c:d:$day:repeat-1")
    assertEquals(listOf("pora:c:d:$day:repeat-1"), shown())

    // The alarm of the second one is still there, as when the app is closed right after the tap.
    answers.remember(JSONObject("""{"id":"1","doseId":"d","dayKey":"$day","state":"answered"}"""))
    fire("pora:c:d:$day:repeat-2")
    assertEquals(listOf("pora:c:d:$day:repeat-1"), shown())
  }

  @Test
  fun aDailyReminderIsSilentOnlyOnTheDayOfTheMark() {
    schedule("pora:c:d:daily", "dose", DailyTrigger(null, minutes / 60, minutes % 60))
    answers.settle(emptyList(), """[{"doseId":"d","dayKey":"$day","state":"answered"}]""")
    fire("pora:c:d:daily")
    assertEquals(emptyList<String>(), shown())
    // It is set for tomorrow again, and tomorrow is not answered.
    assertEquals(1, alarmsFor("pora:c:d:daily").size)
    answers.settle(emptyList(), """[{"doseId":"d","dayKey":"2020-01-01","state":"answered"}]""")
    fire("pora:c:d:daily")
    assertEquals(listOf("pora:c:d:daily"), shown())
  }

  @Test
  fun aReminderBringsItsRepeatsWithoutTheApp() {
    schedule("pora:c:d:daily", "dose", DailyTrigger(null, minutes / 60, minutes % 60))
    fire("pora:c:d:daily")
    assertEquals(listOf("pora:c:d:daily"), shown())
    assertEquals(List(3) { 1 }, List(3) { alarmsFor("pora:c:d:$day:repeat-${it + 1}").size })
    fire("pora:c:d:$day:repeat-1")
    assertEquals(setOf("pora:c:d:daily", "pora:c:d:$day:repeat-1"), shown().toSet())
    // A mark on the widget silences the ones that are left.
    answers.remember(JSONObject("""{"id":"1","doseId":"d","dayKey":"$day","state":"answered"}"""))
    fire("pora:c:d:$day:repeat-2")
    assertEquals(2, shown().size)
  }

  @Test
  fun aPressIsStoredWithoutTheAppAndSilencesTheDose() {
    val main = schedule("pora:c:d:daily", "dose", DailyTrigger(null, minutes / 60, minutes % 60))
    schedule("pora:c:d:$day:repeat-1", "repeat")
    fire("pora:c:d:daily")
    val deliveredAt = Date()
    press(Notification(main, deliveredAt), "PORA_TAKEN")

    val press = JSONArray(answers.pending()).getJSONObject(0)
    assertEquals("notification:d:$day:${deliveredAt.time}:PORA_TAKEN", press.getString("id"))
    assertEquals("answered", press.getString("state"))
    val response = press.getJSONObject("response")
    assertEquals("PORA_TAKEN", response.getString("actionIdentifier"))
    val request = response.getJSONObject("notification").getJSONObject("request")
    assertEquals("pora:c:d:daily", request.getString("identifier"))
    assertEquals("Пора: Золофт 100 мг", request.getJSONObject("content").getString("title"))
    assertEquals("d", request.getJSONObject("content").getJSONObject("data").getString("doseId"))
    // Gone from the shade, and the repeat does not come.
    assertEquals(emptyList<String>(), shown())
    fire("pora:c:d:$day:repeat-1")
    assertEquals(emptyList<String>(), shown())
    // The reminder itself is not tied to this day.
    val stored = ExpoSchedulingDelegate(app).getScheduledNotification("pora:c:d:daily")
    assertEquals(false, stored!!.content.body!!.has("scheduledDayKey"))
  }

  @Test
  fun aPostponedDoseComesBackWithoutTheApp() {
    val main = schedule("pora:c:d:daily", "dose", DailyTrigger(null, minutes / 60, minutes % 60))
    schedule("pora:c:d:$day:repeat-1", "repeat")
    press(Notification(main), "PORA_POSTPONED_10")
    val snooze = "pora:c:d:$day:snooze"
    val wait = alarmsFor(snooze).single().triggerAtMs - System.currentTimeMillis()
    assertTrue("$wait", wait in 9 * 60_000L..10 * 60_000L)
    fire("pora:c:d:$day:repeat-1")
    assertEquals(emptyList<String>(), shown())
    fire(snooze)
    assertEquals(listOf(snooze), shown())
  }

  @Test
  fun otherNotificationsAreLeftAlone() {
    answers.remember(JSONObject("""{"id":"1","doseId":"d","dayKey":"$day","state":"answered"}"""))
    schedule("pora:stock:c", "stock")
    fire("pora:stock:c")
    assertEquals(listOf("pora:stock:c"), shown())
  }

  @Test
  fun anUpdateDoesNotLeaveASecondAlarmBehind() {
    schedule("pora:c:d:daily", "dose", DailyTrigger(null, minutes / 60, minutes % 60))
    // The alarm as version 2.0.1 set it: addressed to the receiver of the library.
    val library = NotificationsService::class.java.name
    val old = PendingIntent.getBroadcast(
      app,
      library.hashCode(),
      Intent(
        NotificationsService.NOTIFICATION_EVENT_ACTION,
        Uri.parse("expo-notifications://notifications/scheduled").buildUpon()
          .appendPath("pora:c:d:daily").appendPath("trigger").build()
      ).setComponent(ComponentName(app.packageName, library)),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
    )
    alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + 60_000, old)
    assertEquals(2, alarmsFor("pora:c:d:daily").size)

    app.sendBroadcast(
      Intent(Intent.ACTION_MY_PACKAGE_REPLACED)
        .setComponent(ComponentName(app, PoraNotificationsService::class.java))
    )
    settle()
    val left = alarmsFor("pora:c:d:daily").single()
    assertEquals(
      PoraNotificationsService::class.java.name,
      shadowOf(left.operation).savedIntent.component?.className
    )
  }

  private fun schedule(
    identifier: String,
    kind: String,
    trigger: ChannelAwareTrigger = DateTrigger(null, System.currentTimeMillis() + 60_000)
  ): NotificationRequest {
    val data = JSONObject()
      .put("source", "pora-medication-reminder")
      .put("courseId", "c")
      .put("doseId", if (kind == "stock") "" else "d")
      .put("scheduledMinutes", minutes)
      .put("kind", kind)
    if (kind == "repeat") data.put("scheduledDayKey", day)
    if (kind == "dose") data.put("repeat", JSONObject().put("minutes", 5).put("title", "Не забудьте").put("body", "Прием"))
    val content = NotificationContent.Builder()
      .setTitle("Пора: Золофт 100 мг").setText("Прием").setBody(data).build()
    val request = NotificationRequest(identifier, content, trigger)
    NotificationsService.schedule(app, request)
    settle()
    return request
  }

  private fun alarmsFor(identifier: String) = shadowOf(alarms).scheduledAlarms.filter {
    shadowOf(it.operation).savedIntent.data?.pathSegments?.contains(identifier) == true
  }

  private fun fire(identifier: String) {
    alarmsFor(identifier).single().let {
      alarms.cancel(it.operation!!)
      it.operation!!.send()
    }
    settle()
  }

  private fun press(notification: Notification, action: String) {
    app.sendBroadcast(
      NotificationsService.createNotificationResponseBroadcastIntent(
        app,
        Intent()
          .putExtra(NotificationsService.NOTIFICATION_KEY, notification)
          .putExtra(
            NotificationsService.NOTIFICATION_ACTION_KEY,
            NotificationAction(action, action, true) as android.os.Parcelable
          )
      )
    )
    settle()
  }

  private fun shown() = shade.activeNotifications.map { it.tag }

  /** The library answers a broadcast on a thread of its own and passes the work on by further broadcasts. */
  private fun settle() = repeat(20) {
    shadowOf(Looper.getMainLooper()).idle()
    Thread.sleep(25)
  }
}
