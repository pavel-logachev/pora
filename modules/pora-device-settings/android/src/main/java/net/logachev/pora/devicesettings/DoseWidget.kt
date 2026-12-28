package net.logachev.pora.devicesettings

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** The home screen widget as Android knows it. Its name is stored by launchers: renaming it removes the widget. */
class PoraDoseWidget : AppWidgetProvider() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      DoseWidget.TAKE, DoseWidget.UNDO, DoseWidget.CLOSE -> DoseWidget.press(context, intent)
      DoseWidget.REFRESH -> DoseWidget.refresh(context)
      else -> super.onReceive(context, intent)
    }
  }

  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = DoseWidget.refresh(context)

  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
    DoseWidget.refresh(context)

  override fun onDisabled(context: Context) = DoseWidget.refresh(context)
}

/** What the widget shows for a few seconds after a touch: the mark it made, or the question before an early one. */
internal class WidgetStep(private val json: JSONObject) {
  constructor(kind: String, dose: BoardDose, at: Long, eventId: String = "") : this(
    JSONObject().put("kind", kind).put("doseId", dose.doseId).put("dayKey", dose.dayKey)
      .put("at", at).put("eventId", eventId)
  )

  val kind: String get() = json.optString("kind")
  val dayKey: String get() = json.optString("dayKey")
  val at get() = json.optLong("at")
  val eventId: String get() = json.optString("eventId")
  val until get() = at + LENGTH

  fun isAbout(dose: BoardDose) = dose.doseId == json.optString("doseId") && dose.dayKey == dayKey

  override fun toString() = json.toString()

  companion object {
    const val MARKED = "marked"
    const val ASKED = "asked"
    const val LENGTH = 8_000L
  }
}

/**
 * The widget: the nearest dose and «Принял» in one touch. It reads the same answers as the check before a
 * reminder, so whichever of the app, the reminder and the widget takes the mark, the other two know at once.
 *
 * A touch goes to disk as an event of its own. The app writes it to the database the next time it opens,
 * which is also when the stock goes down, see `recoverPendingAnswers`.
 */
internal object DoseWidget {
  const val TAKE = "net.logachev.pora.widget.TAKE"
  const val UNDO = "net.logachev.pora.widget.UNDO"
  const val CLOSE = "net.logachev.pora.widget.CLOSE"
  const val REFRESH = "net.logachev.pora.widget.REFRESH"

  /** The second tap of a double tap lands on whatever button has taken the place of the first. */
  private const val DOUBLE_TAP = 700L
  private const val SCHEDULE = "schedule"
  private const val STEP = "step"
  private const val TOUCHED = "touched"
  private val lock = Any()

  /** Tests set the hour. */
  internal var clock: () -> Long = System::currentTimeMillis

  private fun preferences(context: Context) =
    context.getSharedPreferences("net.logachev.pora.doseWidget", Context.MODE_PRIVATE)

  /** The courses as src/notifications/widgetSchedule.ts describes them. */
  fun setSchedule(context: Context, schedule: String) {
    synchronized(lock) { preferences(context).edit().putString(SCHEDULE, schedule).commit() }
  }

  /** Draws the current state. A failure must never cost the person a reminder or a mark. */
  fun refresh(context: Context) = guarded { draw(context, clock()) }

  fun press(context: Context, intent: Intent) = guarded {
    val now = clock()
    val preferences = preferences(context)
    if (now - preferences.getLong(TOUCHED, 0) !in 0 until DOUBLE_TAP) {
      val dose = intent.data?.pathSegments.orEmpty()
      val next = if (dose.size == 2) handle(context, intent.action, dose[0], dose[1], now) else null
      preferences.edit().putLong(TOUCHED, now).putString(STEP, next?.toString()).commit()
    }
    draw(context, now)
  }

  /** Does what the button says and returns what the widget shows next. */
  private fun handle(context: Context, action: String?, doseId: String, dayKey: String, now: Long): WidgetStep? {
    val answers = DoseAnswers(context)
    val step = step(context, now)
    if (action == UNDO) {
      if (step?.kind == WidgetStep.MARKED) {
        val id = "widget:$doseId:$dayKey:$now:undo"
        val event = event(id, "undone", dayKey, now).put("targetEventId", step.eventId)
        answers.remember(answer(id, doseId, dayKey, "open", event))
      }
      return null
    }
    if (action != TAKE) return null
    // Not found when the picture was out of date: answered elsewhere, paused, or left from another day. The
    // redraw then shows what is true now, and the person decides again.
    val dose = board(context, answers)?.open(now)?.find { it.doseId == doseId && it.dayKey == dayKey } ?: return null
    val confirmed = step?.kind == WidgetStep.ASKED && step.isAbout(dose)
    if (dose.phase(now) == BoardDose.Phase.AHEAD && !confirmed) return WidgetStep(WidgetStep.ASKED, dose, now)

    val id = "widget:$doseId:$dayKey:$now"
    val event = event(id, "taken", dayKey, now).put("doseId", doseId)
    if (!answers.remember(answer(id, doseId, dayKey, "answered", event))) {
      answers.settle(listOf(id), null)
      return null
    }
    guarded { dismissReminders(context, dose) }
    return WidgetStep(WidgetStep.MARKED, dose, now, id)
  }

  private fun answer(id: String, doseId: String, dayKey: String, state: String, event: JSONObject) = JSONObject()
    .put("id", id).put("doseId", doseId).put("dayKey", dayKey).put("state", state).put("event", event)

  /** A `MedicationEvent` from src/domain/medicationDay.ts. */
  private fun event(id: String, type: String, dayKey: String, now: Long): JSONObject {
    val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
      .apply { timeZone = TimeZone.getTimeZone("UTC") }
    return JSONObject().put("id", id).put("type", type).put("dayKey", dayKey)
      .put("recordedAt", iso.format(Date(now)))
  }

  private fun dismissReminders(context: Context, dose: BoardDose) {
    val shade = ExpoPresentationDelegate(context)
    shade.dismissNotifications(
      shade.getAllPresentedNotifications().filter {
        val about = ReminderDose.of(it.notificationRequest.content.body, it.originDate)
        about?.doseId == dose.doseId && about.dayKey == dose.dayKey
      }.map { it.notificationRequest.identifier }
    )
  }

  private fun step(context: Context, now: Long) = preferences(context).getString(STEP, null)
    ?.let { WidgetStep(JSONObject(it)) }
    ?.takeIf { now in it.at until it.until }

  /** Null until the app has handed over the schedule. */
  fun board(context: Context, answers: DoseAnswers = DoseAnswers(context)) =
    preferences(context).getString(SCHEDULE, null)?.let { DoseBoard(it, answers.latest()) }

  private fun draw(context: Context, now: Long) {
    val manager: AppWidgetManager = AppWidgetManager.getInstance(context) ?: return
    val ids = manager.getAppWidgetIds(ComponentName(context, PoraDoseWidget::class.java))
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val alarm = intent(context, REFRESH)
    if (ids.isEmpty()) return alarms.cancel(alarm)

    val board = board(context)
    val step = step(context, now)
    val face = board?.let { DoseWidgetFace.of(it, step, now) } ?: DoseWidgetFace.unknown
    for (id in ids) manager.updateAppWidget(id, views(context, face, manager.getAppWidgetOptions(id)))

    // Does not wake the phone: a dark screen shows no widget, and the alarm comes when it lights up.
    val next = listOfNotNull(step?.until, board?.nextChange(now)).minOrNull() ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
      alarms.setExact(AlarmManager.RTC, next, alarm)
    } else {
      alarms.set(AlarmManager.RTC, next, alarm)
    }
  }

  private fun views(context: Context, face: DoseWidgetFace, options: Bundle): RemoteViews {
    // Heights at which one more line fits, in dp. Text grows with the font size set on the phone.
    val scale = context.resources.configuration.fontScale.coerceAtLeast(1f)
    val heights = listOf(0f, 148f * scale, 188f * scale)
    // The width at which two buttons stand side by side with their words whole.
    val twoButtons = 150f * scale + 62f
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      return RemoteViews(
        listOf(MIN_SIZE to face.withOneButton(), twoButtons to face).flatMap { (width, fitting) ->
          heights.mapIndexed { room, height ->
            SizeF(width, maxOf(height, MIN_SIZE)) to views(context, fitting, room)
          }
        }.toMap()
      )
    }
    val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
    val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
    return views(
      context,
      if (width < twoButtons) face.withOneButton() else face,
      heights.indexOfLast { height >= it }
    )
  }

  private const val MIN_SIZE = 110f

  /** Characters of the strength that fit in the narrowest widget: next to a name and in a line of their own. */
  private const val SHORT_STRENGTH = 12
  private const val LINE_STRENGTH = 20

  /**
   * `fits` is how much there is room for: 0 – the medicine in one line, 1 – how to take it as well, 2 –
   * everything. The strength is there in any of them: 50 and 100 mg of one medicine must never look the same.
   */
  private fun views(context: Context, face: DoseWidgetFace, fits: Int): RemoteViews {
    // Without buttons the smallest widget has enough room for all the words.
    val room = if (face.quiet == null && face.primary == null) 2 else fits
    val resources = context.resources
    // «0.25 мг/г+50 мг/г+100 мг/г» has no room next to a name: in the smallest widget the two go in small lines,
    // in a larger one it takes the place of the least important words.
    val length = face.strength.length * resources.configuration.fontScale
    val isStacked = room == 0 && length > SHORT_STRENGTH
    val isLong = length > LINE_STRENGTH
    return RemoteViews(context.packageName, R.layout.pora_dose_widget).apply {
      val side = resources.getDimensionPixelSize(R.dimen.pora_widget_padding)
      val edge = if (room == 0) resources.getDimensionPixelSize(R.dimen.pora_widget_padding_small) else side
      setViewPadding(android.R.id.background, side, edge, side, edge)
      setImageViewResource(
        R.id.pora_widget_mark,
        when (face.mark) {
          DoseWidgetFace.Mark.DUE -> R.drawable.pora_widget_mark_due
          DoseWidgetFace.Mark.OVERDUE -> R.drawable.pora_widget_mark_overdue
          DoseWidgetFace.Mark.AHEAD -> R.drawable.pora_widget_mark_ahead
          DoseWidgetFace.Mark.DONE -> R.drawable.pora_widget_mark_done
        }
      )
      line(R.id.pora_widget_status, face.status)
      // Stays in place when empty: it is the tallest in the row, and without it everything would shift.
      setTextViewText(R.id.pora_widget_time, face.time)
      line(R.id.pora_widget_title, face.title)
      setInt(R.id.pora_widget_title, "setMaxLines", if (room == 2) 2 else 1)
      size(R.id.pora_widget_title, if (isStacked) 15f else 18f, isFixed = isStacked)
      line(R.id.pora_widget_strength, if (room == 0 && !isStacked) face.strength else "")
      line(R.id.pora_widget_detail, if (room > 0) face.details else if (isStacked) face.strength else "")
      val isSmall = isStacked || isLong
      size(R.id.pora_widget_detail, if (isSmall) 12f else 14f, isFixed = isSmall)
      val more = if (room == 2 && !isLong) face.more else ""
      setInt(R.id.pora_widget_detail, "setMaxLines", if (room == 2 && more.isEmpty()) 2 else 1)
      line(R.id.pora_widget_more, more)
      button(context, R.id.pora_widget_quiet, face.quiet)
      button(context, R.id.pora_widget_primary, face.primary)
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        setOnClickPendingIntent(
          android.R.id.background,
          PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        )
      }
    }
  }

  /** `isFixed` text does not follow the font size of the phone: cut digits are worse than small ones. */
  private fun RemoteViews.size(id: Int, size: Float, isFixed: Boolean) =
    setTextViewTextSize(id, if (isFixed) TypedValue.COMPLEX_UNIT_DIP else TypedValue.COMPLEX_UNIT_SP, size)

  private fun RemoteViews.line(id: Int, text: String) {
    setTextViewText(id, text)
    setViewVisibility(id, if (text.isEmpty()) View.GONE else View.VISIBLE)
  }

  private fun RemoteViews.button(context: Context, id: Int, button: DoseWidgetFace.Button?) {
    line(id, button?.label.orEmpty())
    if (button == null) return
    setContentDescription(id, button.spoken)
    setOnClickPendingIntent(id, intent(context, button.action, button.dose))
  }

  private fun intent(context: Context, action: String, dose: BoardDose? = null): PendingIntent {
    val intent = Intent(context, PoraDoseWidget::class.java)
      .setAction(action)
      .addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
    if (dose != null) {
      intent.data = Uri.Builder().scheme("pora-widget").authority("dose")
        .appendPath(dose.doseId).appendPath(dose.dayKey).build()
    }
    return PendingIntent.getBroadcast(
      context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
  }

  private fun guarded(block: () -> Unit) {
    try {
      synchronized(lock) { block() }
    } catch (error: Exception) {
      Log.e("PoraWidget", "Could not update the widget", error)
    }
  }
}
