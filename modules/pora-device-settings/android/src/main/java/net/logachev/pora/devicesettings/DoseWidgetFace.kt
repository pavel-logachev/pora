package net.logachev.pora.devicesettings

import net.logachev.pora.devicesettings.BoardDose.Phase
import java.util.Calendar
import java.util.Locale

/** What the widget says at one moment, before it is turned into Android views. */
internal data class DoseWidgetFace(
  val mark: Mark,
  val status: String,
  val time: String = "",
  val title: String,
  val strength: String = "",
  val detail: String,
  /** Other doses that wait for an answer too. */
  val more: String = "",
  val quiet: Button? = null,
  val primary: Button? = null
) {
  /** The dot next to the status. The status always says the same in words. */
  enum class Mark { DUE, OVERDUE, AHEAD, DONE }

  data class Button(val label: String, val spoken: String, val action: String, val dose: BoardDose)

  /** The second line. The strength opens it: at the end of a line «1000 мг» could be cut to «100…». */
  val details get() = listOf(strength, detail).filter(String::isNotEmpty).joinToString(" · ")

  /** For a narrow widget. What the dropped button does happens by itself in a few seconds. */
  fun withOneButton() = when {
    quiet == null || primary == null -> this
    mark == Mark.DONE -> copy(primary = null)
    else -> copy(quiet = null)
  }

  companion object {
    private val MONTHS = listOf(
      "января", "февраля", "марта", "апреля", "мая", "июня",
      "июля", "августа", "сентября", "октября", "ноября", "декабря"
    )

    /** The app has not handed over the schedule yet: it was updated and not opened since. */
    val unknown = DoseWidgetFace(
      mark = Mark.AHEAD,
      status = "Пора",
      title = "Откройте приложение",
      detail = "Здесь появится ближайший прием"
    )

    fun of(board: DoseBoard, step: WidgetStep?, now: Long): DoseWidgetFace {
      val today = board.plan(Day.of(now))
      // Looked up in its own day: after midnight a dose just marked is neither open nor in the plan of today.
      val dose = step?.let { board.plan(Day.number(it.dayKey)).find(it::isAbout) }
      return when {
        dose != null && step.kind == WidgetStep.MARKED && dose.isAnswered -> marked(dose, step, board, now)
        dose != null && step.kind == WidgetStep.ASKED && !dose.isAnswered -> asked(dose)
        else -> board.nearest(now)?.let { waiting(it, board, now) } ?: finished(board, today, now)
      }
    }

    private fun waiting(dose: BoardDose, board: DoseBoard, now: Long): DoseWidgetFace {
      val phase = dose.phase(now)
      val others = board.open(now).count { it.phase(now) != Phase.AHEAD } - 1
      return DoseWidgetFace(
        mark = when (phase) {
          Phase.AHEAD -> Mark.AHEAD
          Phase.DUE -> Mark.DUE
          Phase.OVERDUE -> Mark.OVERDUE
        },
        status = when {
          phase == Phase.OVERDUE -> "Просрочено"
          dose.isPostponed -> "Отложено"
          phase == Phase.DUE -> "Сейчас"
          else -> "Следующий"
        },
        time = clock(dose.at),
        title = dose.title,
        strength = dose.strength,
        detail = dose.detail,
        more = if (phase != Phase.AHEAD && others > 0) "Еще не отмечено: $others" else "",
        // One touch only when it is time: a pocket must not answer for the evening dose at noon.
        quiet = if (phase == Phase.AHEAD) button("Отметить заранее", DoseWidget.TAKE, dose) else null,
        primary = if (phase == Phase.AHEAD) null else button("Принял", DoseWidget.TAKE, dose)
      )
    }

    private fun asked(dose: BoardDose) = DoseWidgetFace(
      mark = Mark.AHEAD,
      status = "Уже приняли?",
      time = clock(dose.at),
      title = dose.title,
      strength = dose.strength,
      detail = dose.detail,
      quiet = button("Нет", DoseWidget.CLOSE, dose),
      primary = button("Принял", DoseWidget.TAKE, dose)
    )

    private fun marked(dose: BoardDose, step: WidgetStep, board: DoseBoard, now: Long) = DoseWidgetFace(
      mark = Mark.DONE,
      status = "Принято в ${clock(step.at)}",
      title = dose.title,
      strength = dose.strength,
      detail = dose.detail,
      quiet = button("Отменить", DoseWidget.UNDO, dose),
      primary = if (board.open(now).any { it.phase(now) != Phase.AHEAD }) {
        button("Дальше", DoseWidget.CLOSE, dose)
      } else {
        null
      }
    )

    private fun finished(board: DoseBoard, today: List<BoardDose>, now: Long): DoseWidgetFace {
      val later = board.later(now)
      return DoseWidgetFace(
        mark = Mark.DONE,
        status = when {
          today.isNotEmpty() -> "На сегодня все"
          later != null -> "Сегодня приемов нет"
          else -> "Приемов нет"
        },
        title = later?.let { "${day(it, now)} в ${clock(it.at)}" }
          ?: if (today.isNotEmpty()) "Дальше приемов нет" else "Добавьте лекарство",
        detail = later?.name ?: "Здесь появится ближайший прием"
      )
    }

    private fun button(label: String, action: String, dose: BoardDose) =
      Button(label, "$label: ${dose.name}, ${dose.detail}, ${clock(dose.at)}", action, dose)

    private fun day(dose: BoardDose, now: Long): String {
      if (Day.number(dose.dayKey) == Day.of(now) + 1) return "Завтра"
      val (_, month, date) = dose.dayKey.split("-").map(String::toInt)
      return "$date ${MONTHS[month - 1]}"
    }

    private fun clock(moment: Long) = "%1\$tH:%1\$tM"
      .format(Locale.US, Calendar.getInstance().apply { timeInMillis = moment })
  }
}
