package net.logachev.pora.devicesettings

import android.app.AlarmManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

class PoraDeviceSettingsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PoraDeviceSettings")

    Function("canScheduleExactAlarms") {
      val context = requireNotNull(appContext.reactContext)
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        true
      } else {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarmManager.canScheduleExactAlarms()
      }
    }

    Function("isIgnoringBatteryOptimizations") {
      val context = requireNotNull(appContext.reactContext)
      val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      powerManager.isIgnoringBatteryOptimizations(context.packageName)
    }

    Function("openExactAlarmSettings") {
      val context = requireNotNull(appContext.reactContext)
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Intent(
          Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
          Uri.parse("package:${context.packageName}")
        )
      } else {
        Intent(
          Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
          Uri.parse("package:${context.packageName}")
        )
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    Function("openBatteryOptimizationSettings") {
      val context = requireNotNull(appContext.reactContext)
      val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    // Synchronous on purpose: the answer has to be on disk before the screen shows it.
    Function("rememberAnswer") { answer: String ->
      answers().remember(JSONObject(answer))
      DoseWidget.refresh(context())
    }

    Function("pendingAnswers") {
      answers().pending()
    }

    Function("settleAnswers") { ids: List<String>, known: String? ->
      answers().settle(ids, known)
      DoseWidget.refresh(context())
    }

    // Comes together with `settleAnswers`, which draws the widget.
    Function("setWidgetSchedule") { schedule: String ->
      DoseWidget.setSchedule(context(), schedule)
    }

    Function("canPinWidget") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && widgets()?.isRequestPinAppWidgetSupported == true
    }

    // Android asks where to put it.
    Function("pinWidget") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        widgets()?.requestPinAppWidget(ComponentName(context(), PoraDoseWidget::class.java), null, null)
      }
      Unit
    }
  }

  private fun context() = requireNotNull(appContext.reactContext)

  private fun answers() = DoseAnswers(context())

  /** Null on a device without home screen widgets. */
  private fun widgets(): AppWidgetManager? = AppWidgetManager.getInstance(context())
}
