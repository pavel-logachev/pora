package net.logachev.pora.devicesettings

import android.app.AlarmManager
import android.app.Application
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.TextView
import androidx.test.core.app.ApplicationProvider
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.service.NotificationsService
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Most phones never get the widget: it must cost them nothing. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class NoDoseWidgetTest {
  @Test
  fun keepsNoAlarmWithoutAWidget() {
    val app = ApplicationProvider.getApplicationContext<Application>()
    val alarms = app.getSystemService(AlarmManager::class.java)
    ShadowAlarmManager.setCanScheduleExactAlarms(true)
    // Left from a widget that has just been removed.
    alarms.setExact(
      AlarmManager.RTC,
      System.currentTimeMillis() + 60_000,
      PendingIntent.getBroadcast(
        app, 0, Intent(app, PoraDoseWidget::class.java).setAction(DoseWidget.REFRESH), PendingIntent.FLAG_IMMUTABLE
      )
    )
    DoseWidget.setSchedule(app, "[]")
    DoseWidget.refresh(app)
    assertEquals(0, shadowOf(alarms).scheduledAlarms.size)
  }
}

/** The widget on a home screen: what is drawn, what a touch does and what reaches the reminders. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DoseWidgetTest {
  private val app = ApplicationProvider.getApplicationContext<Application>()
  private val alarms = app.getSystemService(AlarmManager::class.java)
  private val shade = app.getSystemService(NotificationManager::class.java)
  private val answers = DoseAnswers(app)
  private val day = Day.number("2026-12-28")
  private var now = at(9, 2)
  private var widget = 0

  @Before
  fun placeTheWidget() {
    DoseWidget.clock = { now }
    ShadowAlarmManager.setCanScheduleExactAlarms(true)
    shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
    widget = shadowOf(AppWidgetManager.getInstance(app)).createWidget(PoraDoseWidget::class.java, R.layout.pora_dose_widget)
    resize()
    plan("Золофт 100 мг" to 540)
  }

  @After
  fun giveTheClockBack() {
    DoseWidget.clock = System::currentTimeMillis
  }

  @Test
  fun asksToOpenTheAppUntilItKnowsTheSchedule() {
    app.getSharedPreferences("net.logachev.pora.doseWidget", 0).edit().clear().commit()
    DoseWidget.refresh(app)
    assertEquals("Откройте приложение", text(R.id.pora_widget_title))
    assertEquals(emptyList<String>(), buttons())
  }

  @Test
  fun oneTouchStoresTheMarkSilencesTheRepeatsAndClearsTheShade() {
    show("pora:c:Золофт 100 мг:daily", "Золофт 100 мг")
    show("pora:c:other:daily", "other")
    assertEquals(listOf("Принял"), buttons())
    tap("Принял")

    val mark = JSONArray(answers.pending()).getJSONObject(0)
    assertEquals(contract("taken", "Золофт 100 мг"), mark.toString().let(::JSONObject).toMap())
    assertTrue(silences("pora:c:Золофт 100 мг:2026-12-28:repeat-1"))
    assertEquals(listOf("pora:c:other:daily"), shade.activeNotifications.map { it.tag })
    assertEquals("Принято в 09:02", text(R.id.pora_widget_status))
    assertEquals(listOf("Отменить"), buttons())
    assertEquals(now + WidgetStep.LENGTH, nextAlarm())

    // The confirmation goes away by itself.
    now = nextAlarm()
    fireAlarm()
    assertEquals("На сегодня все", text(R.id.pora_widget_status))
    assertEquals("Завтра в 09:00", text(R.id.pora_widget_title))
    assertEquals(emptyList<String>(), buttons())
    assertEquals(at(9, 31), nextAlarm())
  }

  @Test
  fun aMistakeIsTakenBackInOneTouch() {
    tap("Принял")
    val taken = JSONArray(answers.pending()).getJSONObject(0).getString("id")
    now += 3_000
    tap("Отменить")
    val pending = JSONArray(answers.pending())
    assertEquals(2, pending.length())
    assertEquals(contract("undone", "Золофт 100 мг", taken), pending.getJSONObject(1).toMap())
    assertFalse(silences("pora:c:Золофт 100 мг:2026-12-28:repeat-1"))
    assertEquals(listOf("Принял"), buttons())
  }

  @Test
  @Config(sdk = [30])
  fun theSecondTapOfADoubleTapDoesNothing() {
    plan("Золофт" to 540, "Витамин D" to 540)
    tap("Принял")
    now += 200
    tap("Отменить")
    tap("Дальше")
    assertEquals("Принято в 09:02", text(R.id.pora_widget_status))
    now += 2_000
    tap("Дальше")
    assertEquals("Витамин D", text(R.id.pora_widget_title))
    now += 200
    tap("Принял")
    assertEquals(1, JSONArray(answers.pending()).length())
    now += 1_000
    tap("Принял")
    assertEquals(2, JSONArray(answers.pending()).length())
  }

  @Test
  @Config(sdk = [30])
  fun anEarlyMarkIsAskedAboutFirst() {
    plan("Вечернее" to 1260)
    tap("Отметить заранее")
    assertEquals("[]", answers.pending())
    assertEquals("Уже приняли?", text(R.id.pora_widget_status))
    assertEquals(listOf("Нет", "Принял"), buttons())
    now += 1_000
    tap("Нет")
    assertEquals(listOf("Отметить заранее"), buttons())
    now += 1_000
    tap("Отметить заранее")
    now += 1_000
    tap("Принял")
    assertEquals("answered", JSONArray(answers.pending()).getJSONObject(0).getString("state"))
    assertTrue(silences("pora:c:Вечернее:daily", "Вечернее"))
  }

  @Test
  fun theQuestionBeforeAnEarlyMarkExpires() {
    plan("Вечернее" to 1260)
    tap("Отметить заранее")
    now = nextAlarm()
    fireAlarm()
    assertEquals(listOf("Отметить заранее"), buttons())
    assertEquals(at(20, 30), nextAlarm())
  }

  @Test
  fun followsTheMarksMadeElsewhere() {
    answers.remember(JSONObject("""{"id":"1","doseId":"Золофт 100 мг","dayKey":"2026-12-28","state":"answered"}"""))
    DoseWidget.refresh(app)
    assertEquals("На сегодня все", text(R.id.pora_widget_status))
    // Taken back in the app while the widget still thanks for its own mark.
    answers.settle(listOf("1"), "[]")
    DoseWidget.refresh(app)
    tap("Принял")
    answers.remember(JSONObject("""{"id":"2","doseId":"Золофт 100 мг","dayKey":"2026-12-28","state":"open"}"""))
    DoseWidget.refresh(app)
    assertEquals(listOf("Принял"), buttons())
  }

  @Test
  fun anOutdatedPictureNeverMarksAnything() {
    val old = button("Принял")
    // The phone was off for two days, or the course has been paused meanwhile: the touch only redraws.
    now = at(9, 0, day + 2)
    old.performClick()
    idle()
    assertEquals("[]", answers.pending())
    DoseWidget.setSchedule(app, "[]")
    now += 5_000
    tap("Принял")
    assertEquals("[]", answers.pending())
    assertEquals("Добавьте лекарство", text(R.id.pora_widget_title))
  }

  @Test
  fun turnsWithTheClockWithoutTheApp() {
    now = at(8, 0)
    DoseWidget.refresh(app)
    val seen = mutableListOf<String>()
    repeat(5) {
      seen += "${"%1\$tH:%1\$tM".format(Date(now))} ${text(R.id.pora_widget_status)}"
      now = nextAlarm()
      fireAlarm()
    }
    assertEquals(
      listOf("08:00 Следующий", "08:30 Сейчас", "09:31 Просрочено", "00:00 Следующий", "08:30 Сейчас"),
      seen
    )
  }

  @Test
  fun followsAChangeOfTheClockAndTheTimeZone() {
    for (action in listOf(Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED)) {
      now = at(9, 2)
      DoseWidget.refresh(app)
      now = at(12)
      app.sendBroadcast(Intent(action).setComponent(ComponentName(app, PoraNotificationRecoveryReceiver::class.java)))
      idle()
      assertEquals("Просрочено", text(R.id.pora_widget_status))
    }
  }

  @Test
  @Config(sdk = [30])
  fun showsMoreInATallerWidgetOnOlderAndroid() {
    plan("Золофт" to 540, "Витамин D" to 540)
    for ((height, expected) in listOf(110 to listOf(false, false), 150 to listOf(true, false), 200 to listOf(true, true))) {
      resize(height = height)
      DoseWidget.refresh(app)
      assertEquals("$height", expected, listOf(R.id.pora_widget_detail, R.id.pora_widget_more).map(::isShown))
    }
  }

  @Test
  @Config(sdk = [30])
  fun showsTheStrengthAtEverySize() {
    for (strength in listOf("50 мг", "100 мг", "0.25 мг/г+50 мг/г+100 мг/г")) {
      for (height in listOf(110, 150, 200)) {
        resize(height = height)
        DoseWidget.setSchedule(app, "[${course("Золофт", 540, strength)}]")
        DoseWidget.refresh(app)
        val shown = listOf(R.id.pora_widget_title, R.id.pora_widget_strength, R.id.pora_widget_detail)
          .filter(::isShown).joinToString(" ", transform = ::text)
        assertTrue("$height: $shown", shown.startsWith("Золофт $strength"))
      }
    }
  }

  @Test
  @Config(sdk = [30])
  fun aMarkMadeRightAfterMidnightIsTakenBackInOneTouch() {
    plan("На ночь" to 1430)
    now = at(0, 10, day + 1)
    DoseWidget.refresh(app)
    tap("Принял")
    assertEquals("Принято в 00:10", text(R.id.pora_widget_status))
    now += 3_000
    tap("Отменить")
    assertEquals(listOf("Принял"), buttons())
    val pending = JSONArray(answers.pending())
    assertEquals(listOf("answered", "open"), List(2) { pending.getJSONObject(it).getString("state") })
    assertEquals("2026-12-28", pending.getJSONObject(1).getString("dayKey"))
  }

  @Test
  @Config(sdk = [30])
  fun keepsTheWordsOnTheButtonsWholeInANarrowWidget() {
    now = at(8, 0)
    val seen = listOf(200, 236).map { width ->
      resize(width = width)
      DoseWidget.refresh(app)
      tap("Отметить заранее")
      val asked = buttons()
      now += 5_000
      tap("Принял")
      val marked = buttons()
      now += 5_000
      tap("Отменить")
      now += 5_000
      asked to marked
    }
    assertEquals(
      listOf(listOf("Принял") to listOf("Отменить"), listOf("Нет", "Принял") to listOf("Отменить")),
      seen
    )
  }

  @Test
  fun hasAPaletteForEachSystemTheme() {
    val colours = listOf(Configuration.UI_MODE_NIGHT_NO, Configuration.UI_MODE_NIGHT_YES).map { night ->
      val configuration = Configuration(app.resources.configuration).apply {
        uiMode = uiMode and Configuration.UI_MODE_NIGHT_MASK.inv() or night
      }
      val themed = app.createConfigurationContext(configuration)
      listOf(
        R.color.pora_widget_surface, R.color.pora_widget_line, R.color.pora_widget_ink, R.color.pora_widget_muted,
        R.color.pora_widget_primary, R.color.pora_widget_on_primary, R.color.pora_widget_quiet, R.color.pora_widget_due,
        R.color.pora_widget_overdue, R.color.pora_widget_ahead, R.color.pora_widget_done
      ).map(themed::getColor)
    }
    colours[0].zip(colours[1]).forEach { (light, dark) -> assertTrue(light != dark) }
  }

  private fun at(hours: Int, minutes: Int = 0, on: Long = day) = Day.at(on, hours * 60 + minutes)

  /** Read by Android before 12. A newer one picks a picture by itself, and Robolectric takes the smallest. */
  private fun resize(width: Int = 236, height: Int = 200) =
    AppWidgetManager.getInstance(app).updateAppWidgetOptions(widget, Bundle().apply {
      putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, width)
      putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, height)
    })

  /** One course a day per name, which is also the id of its dose. */
  private fun plan(vararg doses: Pair<String, Int>) {
    DoseWidget.setSchedule(app, doses.map { (name, minutes) -> course(name, minutes) }.toString())
    DoseWidget.refresh(app)
  }

  private fun course(name: String, minutes: Int, strength: String = "") =
    """{"title":"$name","strength":"$strength","detail":"1 таблетка","startDay":"2026-12-01","endDay":null,
      "schedule":{"kind":"daily"},"times":[{"doseId":"$name","minutes":$minutes}]}"""

  private fun contract(kind: String, doseId: String, target: String = ""): Map<String, Any> {
    val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
      .apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(now))
    val values = mapOf("doseId" to doseId, "dayKey" to "2026-12-28", "ms" to "$now", "iso" to iso, "target" to target)
    val template = JSONObject(File("../contract/doseWidget.json").readText()).getJSONObject(kind).toString()
    return JSONObject(values.entries.fold(template) { text, (name, value) -> text.replace("{$name}", value) }).toMap()
  }

  private fun JSONObject.toMap(): Map<String, Any> =
    keys().asSequence().associateWith { key -> get(key).let { if (it is JSONObject) it.toMap() else it } }

  private fun silences(identifier: String, doseId: String = "Золофт 100 мг") =
    answers.silences(identifier, ReminderDose("c", doseId, "2026-12-28"), now) { false }

  private fun show(identifier: String, doseId: String) {
    val data = JSONObject().put("source", "pora-medication-reminder").put("courseId", "c").put("doseId", doseId)
      .put("scheduledMinutes", 540).put("scheduledDayKey", "2026-12-28").put("kind", "repeat")
    val content = NotificationContent.Builder().setTitle(doseId).setText("Прием").setBody(data).build()
    NotificationsService.present(app, Notification(NotificationRequest(identifier, content, null)))
    repeat(20) { idle(); Thread.sleep(25) }
    assertTrue(identifier, shade.activeNotifications.any { it.tag == identifier })
  }

  private fun view(): View = shadowOf(AppWidgetManager.getInstance(app)).getViewFor(widget)

  private fun isShown(id: Int) = view().findViewById<View>(id).visibility == View.VISIBLE

  private fun text(id: Int) = view().findViewById<TextView>(id).text.toString()

  private fun visibleButtons() = listOf(R.id.pora_widget_quiet, R.id.pora_widget_primary)
    .map { view().findViewById<Button>(it) }.filter { it.visibility == View.VISIBLE }

  private fun buttons() = visibleButtons().map { it.text.toString() }

  private fun button(label: String) = visibleButtons().single { it.text.toString() == label }

  private fun tap(label: String) {
    button(label).performClick()
    idle()
  }

  private fun idle() = shadowOf(Looper.getMainLooper()).idle()

  private fun widgetAlarms() = shadowOf(alarms).scheduledAlarms.filter {
    shadowOf(it.operation).savedIntent.action == DoseWidget.REFRESH
  }

  private fun nextAlarm() = widgetAlarms().single().run {
    assertEquals("the widget must not wake the phone", AlarmManager.RTC, type)
    triggerAtMs
  }

  private fun fireAlarm() {
    val operation: PendingIntent = widgetAlarms().single().operation!!
    alarms.cancel(operation)
    operation.send()
    idle()
  }
}
