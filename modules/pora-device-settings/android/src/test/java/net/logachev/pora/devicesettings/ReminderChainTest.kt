package net.logachev.pora.devicesettings

import android.app.AlarmManager
import android.app.Application
import androidx.test.core.app.ApplicationProvider
import expo.modules.notifications.notifications.enums.NotificationPriority
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.ChannelAwareTrigger
import expo.modules.notifications.notifications.triggers.DailyTrigger
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.delegates.ExpoSchedulingDelegate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager
import java.io.File

/** What a reminder sets up while the app stays closed, against what the app would have planned itself. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ReminderChainTest {
  private val app = ApplicationProvider.getApplicationContext<Application>()
  private val scheduler = ExpoSchedulingDelegate(app)
  private val answers = DoseAnswers(app)
  private val contract = JSONObject(File("../contract/reminderChain.json").readText())
  /** Ahead of the real clock: the library drops what is already past. */
  private val day = Day.of(System.currentTimeMillis()) + 3
  private val fired = alarm(contract.getJSONObject("fired"))
  private val adds = contract.getJSONArray("adds").let { list -> List(list.length()) { alarm(list.getJSONObject(it)) } }

  /** An alarm of the contract with its dates filled in. */
  private data class Alarm(val id: String, val at: Long, val title: String, val body: String, val data: Map<String, Any>)

  @Before
  fun handOverTheSchedule() {
    ShadowAlarmManager.setCanScheduleExactAlarms(true)
    DoseWidget.setSchedule(app, fill(contract.getJSONArray("schedule").toString(), day))
  }

  @Test
  fun addsWhatTheAppWouldHavePlanned() {
    schedule(fired)
    ReminderChain(app).goOn(fired.id, fired.at)
    assertEquals(adds.sortedBy { it.id }, added())

    val repeat = scheduler.getScheduledNotification(adds.first().id)!!
    assertEquals("reminders", repeat.trigger.getNotificationChannel())
    assertEquals("intake", repeat.content.categoryId)
    assertEquals(NotificationPriority.MAX, repeat.content.priority)
    assertEquals(0x0F6B58, repeat.content.color)
    assertTrue(repeat.content.isAutoDismiss && repeat.content.shouldPlayDefaultSound)
    assertTrue(repeat.content.shouldUseDefaultVibrationPattern)
  }

  @Test
  fun theNextOneGoesOnFromThere() {
    schedule(fired)
    ReminderChain(app).goOn(fired.id, fired.at)
    val next = adds.first { it.data["kind"] == "dose" }
    ReminderChain(app).goOn(next.id, next.at)
    val days = added().filter { it.data["kind"] == "dose" }.map { Day.number(it.data["scheduledDayKey"] as String) - day }
    assertEquals(listOf(2L, 4, 6, 8, 10, 12, 14, 16), days)
    assertEquals(3, added().count { it.id.startsWith("${next.id}:repeat-") })
  }

  @Test
  fun aRareDoseStillHasTheNextOnes() {
    DoseWidget.setSchedule(app, fill(contract.getJSONArray("schedule").toString(), day).replace(""""everyDays":2""", """"everyDays":8"""))
    schedule(fired)
    ReminderChain(app).goOn(fired.id, fired.at)
    assertEquals(
      listOf(8L, 16),
      added().filter { it.data["kind"] == "dose" }.map { Day.number(it.data["scheduledDayKey"] as String) - day }
    )
  }

  @Test
  fun aDailyReminderBringsOnlyItsRepeats() {
    schedule(fired.copy(id = "pora:c:d:daily", data = fired.data - "scheduledDayKey"), DailyTrigger("reminders", 23, 50))
    ReminderChain(app).goOn("pora:c:d:daily", fired.at)
    assertEquals(adds.filter { it.data["kind"] == "repeat" }, added("pora:c:d:daily"))
  }

  @Test
  fun anAnswerDecidesAboutTheRepeats() {
    fun repeats(): List<String> {
      schedule(fired)
      ReminderChain(app).goOn(fired.id, fired.at)
      return added().filter { it.data["kind"] == "repeat" }.map { it.id.takeLast(1) }
        .also { scheduler.removeAllScheduledNotifications() }
    }
    val known = { state: String, until: Long ->
      answers.settle(emptyList(), """[{"doseId":"d","dayKey":"${Day.key(day)}","state":"$state","until":$until}]""")
    }
    assertEquals(listOf("1", "2", "3"), repeats())
    // Postponed ahead of time to 00:00: the next repeat not sooner than a full interval later, as in the app.
    known("postponed", fired.at + 10 * 60_000)
    assertEquals(listOf("2", "3"), repeats())
    known("answered", 0)
    assertEquals(emptyList<String>(), repeats())
    // Marked on the widget a moment ago, it may still be taken back there.
    answers.settle(emptyList(), "[]")
    answers.remember(JSONObject("""{"id":"1","doseId":"d","dayKey":"${Day.key(day)}","state":"answered"}"""))
    assertEquals(listOf("1", "2", "3"), repeats())
  }

  @Test
  fun aSnoozeMadeFromAReminderBringsNothing() {
    val snooze = fired.copy(id = "${fired.id}:snooze")
    schedule(snooze)
    ReminderChain(app).goOn(snooze.id, fired.at)
    assertEquals(emptyList<Alarm>(), added(snooze.id))
  }

  private fun fill(template: String, onDay: Long, at: Long = 0) = template
    .replace("{day-8}", Day.key(day - 8)).replace("{day}", Day.key(onDay)).replace("{seconds}", "${at / 1000}")

  private fun alarm(entry: JSONObject): Alarm {
    val onDay = day + entry.getInt("day")
    val at = Day.at(onDay, entry.getInt("minutes"))
    val content = JSONObject(fill(contract.getJSONObject("content").getJSONObject(entry.getString("kind")).toString(), onDay, at))
    return Alarm(
      fill(entry.getString("id"), onDay), at, content.getString("title"), content.getString("body"), content.getJSONObject("data").toMap()
    )
  }

  /** As the app schedules it, see expoNotificationAdapter in notificationService.ts. */
  private fun schedule(alarm: Alarm, trigger: ChannelAwareTrigger = DateTrigger("reminders", alarm.at)) {
    val content = NotificationContent.Builder().setTitle(alarm.title).setText(alarm.body).setBody(JSONObject(alarm.data))
      .setPriority(NotificationPriority.MAX).setColor(0x0F6B58).setCategoryId("intake").setAutoDismiss(true).build()
    scheduler.scheduleNotification(NotificationRequest(alarm.id, content, trigger))
  }

  private fun added(except: String = fired.id) = scheduler.getAllScheduledNotifications()
    .filter { it.identifier != except }
    .map {
      val trigger = it.trigger as DateTrigger
      Alarm(it.identifier, trigger.nextTriggerDate()!!.time, it.content.title!!, it.content.text!!, it.content.body!!.toMap())
    }
    .sortedBy { it.id }

  private fun JSONObject.toMap(): Map<String, Any> = keys().asSequence().associateWith { key ->
    when (val value = get(key)) {
      is JSONObject -> value.toMap()
      is JSONArray -> value.toString()
      else -> value
    }
  }
}
