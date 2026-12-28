import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import {
  asNeededForDay,
  lowStockCourses,
  summarizeDay,
  type DayMark,
} from '../../domain/adherence';
import { projectPlanFromCourses, type MedicationCourse } from '../../domain/medicationCourse';
import {
  asNeededDoseId,
  dosePhase,
  doseWindowMinutes,
  nearestDose,
  postponedUntil,
  projectMedicationDay,
  undoneEventIds,
  type MedicationDoseProjection,
  type MedicationEvent,
  type MedicationPlanItem,
} from '../../domain/medicationDay';
import { shiftDay, toLocalDayKey } from '../../domain/localDay';
import { formatDays, formatQuantity, pluralForm } from '../../domain/stock';
import { ActionSheet, type SheetAction } from '../../ui/ActionSheet';
import { PoraIcon } from '../../ui/PoraIcon';
import { font, radius, useStyles, useTheme, type Theme } from '../../ui/theme';

export interface TodayScreenProps {
  /** Today's plan. Other days are projected from `courses` when they are given. */
  plan: MedicationPlanItem[];
  /** All courses: lets the week strip open other days and shows «as needed» medicines and low stock. */
  courses?: MedicationCourse[];
  initialEvents?: MedicationEvent[];
  createEventId?: () => string;
  now?: () => Date;
  /** Rejects when the event could not be saved: the mark is then taken back. `undone` is the event an undo cancels. */
  onEvent?: (event: MedicationEvent, undone?: MedicationEvent) => void | Promise<void>;
  onAddMedication?: () => void;
  onOpenSettings?: () => void;
  onOpenCabinet?: () => void;
  /** Android has not allowed notifications: no reminder will be shown until the user enables them. */
  remindersOff?: boolean;
  onEnableReminders?: () => void;
  /** The moment is right to ask for a rating. Looked at when the screen opens, so nothing appears under a finger. */
  ratingDue?: boolean;
  /** The question is on the screen: it must not be asked again. */
  onRatingOffered?: () => void;
  onRate?: () => void;
  /** Initial day to select when jumped to from History calendar. */
  focusDayKey?: string;
}

const weekdayShort = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const weekdayLong = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
const monthGenitive = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

function defaultEventId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function formatMinutes(minutes: number) {
  const normalized = ((minutes % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const rest = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function parseDay(dayKey: string) {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function dayTitle(dayKey: string, todayKey: string) {
  const date = parseDay(dayKey);
  const tail = `${date.getDate()} ${monthGenitive[date.getMonth()]}`;
  if (dayKey === todayKey) return `Сегодня, ${tail}`;
  if (dayKey === shiftDay(todayKey, -1)) return `Вчера, ${tail}`;
  if (dayKey === shiftDay(todayKey, 1)) return `Завтра, ${tail}`;
  return `${weekdayLong[(date.getDay() + 6) % 7]}, ${tail}`;
}

function weekOf(dayKey: string) {
  const date = parseDay(dayKey);
  const monday = shiftDay(dayKey, -((date.getDay() + 6) % 7));
  return weekdayShort.map((weekday, index) => {
    const key = shiftDay(monday, index);
    return { weekday, dayKey: key, date: parseDay(key).getDate() };
  });
}

function displayMedication(item: Pick<MedicationPlanItem, 'medicationName' | 'strength'>) {
  return [item.medicationName, item.strength?.replace(/ /g, '\u00a0')].filter(Boolean).join(' ');
}

function doseDetails(...parts: (string | undefined)[]) {
  return parts
    .filter(Boolean)
    .map((part) => (part as string).replace(/ /g, '\u00a0'))
    .join(' · ');
}

function describeDoseTiming(dose: MedicationDoseProjection, currentMinutes: number) {
  const phase = dosePhase(dose, currentMinutes);
  if (phase === 'overdue') return `Просрочено · ${formatMinutes(dose.displayMinutes)}`;
  if (dose.status === 'postponed') return `Отложено · ${formatMinutes(dose.displayMinutes)}`;
  if (phase === 'ahead') return 'Следующий прием';
  return `Сейчас · до ${formatMinutes(dose.displayMinutes + doseWindowMinutes)}`;
}

function answeredTime(dose: MedicationDoseProjection) {
  if (!dose.answeredAt) return '';
  const date = new Date(dose.answeredAt);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatPostponeLabel(minutes: number) {
  if (minutes === 60) return 'Напомним через 1 час';
  return `Напомним через ${minutes} минут`;
}

type RowState = 'taken' | 'skipped' | 'overdue' | 'now' | 'later' | 'missed' | 'future';

const rowStateLabel: Record<RowState, string> = {
  taken: 'Принято',
  skipped: 'Пропущено',
  overdue: 'Просрочено',
  now: 'Сейчас',
  later: 'Ожидается',
  missed: 'Не отмечено',
  future: '',
};

const NOTICE_TIMEOUT_MS = 5000;
/** One array for every render: a new one each time would restart the effect that follows it. */
const noEvents: MedicationEvent[] = [];

export function TodayScreen({
  plan,
  courses,
  initialEvents = noEvents,
  createEventId = defaultEventId,
  now = () => new Date(),
  onEvent,
  onAddMedication,
  onOpenSettings,
  onOpenCabinet,
  remindersOff = false,
  onEnableReminders,
  ratingDue = false,
  onRatingOffered,
  onRate,
  focusDayKey,
}: TodayScreenProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  const [events, setEvents] = useState(initialEvents);
  const [lastAction, setLastAction] = useState<MedicationEvent>();
  const [notice, setNotice] = useState<string>();
  const [sheetDose, setSheetDose] = useState<MedicationDoseProjection>();
  const [earlyDose, setEarlyDose] = useState<MedicationDoseProjection>();
  const [, setClockTick] = useState(0);

  // Keep TodayScreen's relative time («Сейчас», «Просрочено») fresh without re-rendering forms.
  useEffect(() => {
    const timer = setInterval(() => setClockTick((value) => value + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const currentDate = now();
  const currentMinutes = currentDate.getHours() * 60 + currentDate.getMinutes();
  const todayKey = toLocalDayKey(currentDate);
  const [selectedDay, setSelectedDay] = useState(focusDayKey ?? todayKey);
  const prevTodayKey = useRef(todayKey);

  // If the user left the app open overnight on Today, follow the calendar into the new morning.
  useEffect(() => {
    if (prevTodayKey.current !== todayKey) {
      if (selectedDay === prevTodayKey.current) setSelectedDay(todayKey);
      prevTodayKey.current = todayKey;
    }
  }, [selectedDay, todayKey]);

  useEffect(() => {
    if (focusDayKey) setSelectedDay(focusDayKey);
  }, [focusDayKey]);

  const isToday = selectedDay === todayKey;
  const isFuture = selectedDay > todayKey;

  useEffect(() => {
    setEvents(initialEvents);
  }, [initialEvents]);

  // Auto-hide the undo snackbar so it never lingers permanently over the schedule.
  useEffect(() => {
    if (!notice || !lastAction) return;
    const timer = setTimeout(() => {
      setNotice(undefined);
      setLastAction(undefined);
    }, NOTICE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [lastAction, notice]);

  const dayPlan = useMemo(
    () => (!courses || isToday ? plan : projectPlanFromCourses(courses, selectedDay)),
    [courses, isToday, plan, selectedDay],
  );
  const day = useMemo(
    () => projectMedicationDay(dayPlan, events, selectedDay),
    [dayPlan, events, selectedDay],
  );
  const nextDose = isToday
    ? nearestDose(
        (dayKey) =>
          dayKey === todayKey ? plan : courses ? projectPlanFromCourses(courses, dayKey) : [],
        events,
        currentDate,
      )
    : undefined;
  const nextDosePhase = nextDose && dosePhase(nextDose, currentMinutes);
  const nextDoseOverdue = nextDosePhase === 'overdue';
  const nextDoseDue = nextDoseOverdue || nextDosePhase === 'due';

  // The question is there when the screen opens or not at all, so it never comes up under a finger. For the same
  // reason one hidden by a dose does not come back. It counts as asked only when the person could see it.
  const [ratingOpen, setRatingOpen] = useState(ratingDue && isToday && !nextDoseDue && !remindersOff);
  useEffect(() => {
    if (ratingOpen) onRatingOffered?.();
    // Once, for the question the screen has opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (nextDoseDue) setRatingOpen(false);
  }, [nextDoseDue]);

  const week = useMemo(() => weekOf(selectedDay), [selectedDay]);
  const marks = useMemo(() => {
    const result = new Map<string, DayMark>();
    if (!courses) return result;
    for (const weekDay of week) {
      result.set(weekDay.dayKey, summarizeDay(courses, events, weekDay.dayKey, todayKey).mark);
    }
    return result;
  }, [courses, events, todayKey, week]);
  const asNeeded = useMemo(
    () => (courses ? asNeededForDay(courses, events, selectedDay) : []),
    [courses, events, selectedDay],
  );
  const lowStock = useMemo(
    () => (courses && isToday ? lowStockCourses(courses, todayKey) : []),
    [courses, isToday, todayKey],
  );

  /** Shows the event at once and takes it back if it could not be saved. */
  function record(event: MedicationEvent, undone?: MedicationEvent) {
    setEvents((current) => [...current, event]);
    Promise.resolve(undone ? onEvent?.(event, undone) : onEvent?.(event)).catch(() => {
      setEvents((current) => current.filter(({ id }) => id !== event.id));
      setLastAction((current) => (current?.id === event.id ? undefined : current));
    });
  }

  function appendEvent(event: MedicationEvent, message: string) {
    setLastAction(event);
    setNotice(message);
    record(event);
  }

  function recordedAtFor(dose: MedicationDoseProjection) {
    if (isToday) return now().toISOString();
    const date = parseDay(dose.dayKey ?? selectedDay);
    date.setHours(Math.floor(dose.scheduledMinutes / 60), dose.scheduledMinutes % 60, 0, 0);
    return date.toISOString();
  }

  function markDose(dose: MedicationDoseProjection, type: 'taken' | 'skipped') {
    appendEvent(
      {
        id: createEventId(),
        type,
        doseId: dose.id,
        dayKey: dose.dayKey ?? selectedDay,
        recordedAt: recordedAtFor(dose),
      },
      type === 'taken' ? 'Прием отмечен' : 'Прием пропущен',
    );
  }

  function postponeDose(dose: MedicationDoseProjection, minutes = 10) {
    const pressedAt = now();
    const dayKey = dose.dayKey ?? selectedDay;
    const event: MedicationEvent = {
      id: createEventId(),
      type: 'postponed',
      doseId: dose.id,
      dayKey,
      recordedAt: pressedAt.toISOString(),
      minutes,
    };
    const until = postponedUntil([event], dose, dayKey);
    // Postponed before its time, a dose moves from the plan, not from now.
    const ahead = until !== null && until.getTime() > pressedAt.getTime() + minutes * 60_000;
    appendEvent(
      event,
      ahead
        ? `Напомним в ${formatMinutes(until.getHours() * 60 + until.getMinutes())}`
        : formatPostponeLabel(minutes),
    );
  }

  function pushUndo(target: MedicationEvent) {
    setLastAction(undefined);
    setNotice(undefined);
    record(
      {
        id: createEventId(),
        type: 'undone',
        targetEventId: target.id,
        // The day of the mark, not the day on screen: midnight may have passed in between.
        dayKey: target.dayKey ?? selectedDay,
        recordedAt: now().toISOString(),
      },
      target,
    );
  }

  function clearMark(dose: MedicationDoseProjection) {
    const undone = undoneEventIds(events);
    const target = [...events]
      .reverse()
      .find(
        (event) =>
          (event.type === 'taken' || event.type === 'skipped') &&
          event.doseId === dose.id &&
          (!event.dayKey || event.dayKey === (dose.dayKey ?? selectedDay)) &&
          !undone.has(event.id),
      );
    if (target) pushUndo(target);
  }

  function takeAsNeeded(course: MedicationCourse) {
    appendEvent(
      {
        id: createEventId(),
        type: 'taken',
        doseId: asNeededDoseId(course.id),
        courseId: course.id,
        dayKey: selectedDay,
        recordedAt: isToday ? now().toISOString() : parseDay(selectedDay).toISOString(),
      },
      `${course.medicationName}: прием записан`,
    );
  }

  function undoLastAction() {
    if (lastAction) pushUndo(lastAction);
  }

  function rowState(dose: MedicationDoseProjection): RowState {
    if (dose.status === 'taken') return 'taken';
    if (dose.status === 'skipped') return 'skipped';
    if (isFuture) return 'future';
    if (!isToday) return 'missed';
    if (dosePhase(dose, currentMinutes) === 'overdue') return 'overdue';
    // Yesterday's dose on the card after midnight has the same id as today's in the list.
    const onCard = dose.id === nextDose?.id && dose.dayKey === nextDose.dayKey;
    return onCard && nextDoseDue ? 'now' : 'later';
  }

  function sheetActions(dose: MedicationDoseProjection): SheetAction[] {
    const state = rowState(dose);
    if (state === 'taken' || state === 'skipped') {
      return [
        {
          label: state === 'taken' ? 'Снять отметку о приеме' : 'Снять отметку о пропуске',
          onPress: () => clearMark(dose),
        },
      ];
    }
    const actions: SheetAction[] = [
      { label: 'Отметить прием', tone: 'primary', onPress: () => markDose(dose, 'taken') },
    ];
    if (isToday) {
      actions.push(
        { label: 'Отложить на 10 минут', onPress: () => postponeDose(dose, 10) },
        { label: 'Отложить на 30 минут', onPress: () => postponeDose(dose, 30) },
        { label: 'Отложить на 1 час', onPress: () => postponeDose(dose, 60) },
      );
    }
    actions.push({
      label: 'Пропустить прием',
      tone: 'danger',
      onPress: () => markDose(dose, 'skipped'),
    });
    return actions;
  }

  function sheetSubtitle(dose: MedicationDoseProjection) {
    const what = doseDetails(dose.dose, dose.foodRelation);
    const planText = `По плану в ${formatMinutes(dose.scheduledMinutes)}${what ? ` · ${what}` : ''}`;
    const state = rowState(dose);
    if (state === 'taken') {
      return `${planText}\nПринято${answeredTime(dose) ? ` в ${answeredTime(dose)}` : ''}`;
    }
    if (state === 'skipped') return `${planText}\nПропущено`;
    return planText;
  }

  const plannedCount = day.doses.length;
  const hasAnyCourse = courses ? courses.length > 0 : plan.length > 0;
  const segmentStates = useMemo(() => {
    if (plannedCount === 0) return [] as Array<'done' | 'skipped' | 'pending'>;
    if (plannedCount <= 10) {
      return day.doses.map((dose) =>
        dose.status === 'taken' ? 'done' : dose.status === 'skipped' ? 'skipped' : 'pending',
      );
    }
    const totalSlots = 10;
    const doneSlots = Math.round((day.completedCount / plannedCount) * totalSlots);
    const skippedSlots = Math.min(
      totalSlots - doneSlots,
      Math.round((day.skippedCount / plannedCount) * totalSlots),
    );
    return Array.from({ length: totalSlots }, (_, idx) =>
      idx < doneSlots ? 'done' : idx < doneSlots + skippedSlots ? 'skipped' : 'pending',
    );
  }, [day.completedCount, day.doses, day.skippedCount, plannedCount]);

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Text style={styles.wordmark}>пора</Text>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityLabel="Добавить лекарство"
              accessibilityRole="button"
              accessibilityState={{ disabled: !onAddMedication }}
              disabled={!onAddMedication}
              onPress={onAddMedication}
              style={({ pressed }) => [styles.headerButton, pressed && styles.headerButtonPressed]}
            >
              <PoraIcon color={theme.ink} name="plus" size={24} />
            </Pressable>
            <Pressable
              accessibilityLabel="Настройки"
              accessibilityRole="button"
              accessibilityState={{ disabled: !onOpenSettings }}
              disabled={!onOpenSettings}
              onPress={onOpenSettings}
              style={({ pressed }) => [styles.headerButton, pressed && styles.headerButtonPressed]}
            >
              <PoraIcon color={theme.ink} name="cog-outline" size={22} />
            </Pressable>
          </View>
        </View>

        <View style={styles.dayBar}>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.dayTitle}>
            {dayTitle(selectedDay, todayKey)}
          </Text>
          {!isToday ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setSelectedDay(todayKey)}
              style={({ pressed }) => [styles.backToToday, pressed && styles.pressed]}
            >
              <Text style={styles.backToTodayText}>Сегодня</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.weekRow}>
          {courses ? (
            <Pressable
              accessibilityLabel="Предыдущая неделя"
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => setSelectedDay(shiftDay(selectedDay, -7))}
              style={({ pressed }) => [styles.weekArrow, pressed && styles.pressed]}
            >
              <PoraIcon color={theme.muted} name="chevron-left" size={18} />
            </Pressable>
          ) : null}
          <View style={styles.weekStrip}>
            {week.map((weekDay) => {
              const selected = weekDay.dayKey === selectedDay;
              const today = weekDay.dayKey === todayKey;
              const mark = marks.get(weekDay.dayKey) ?? 'none';
              return (
                <Pressable
                  key={weekDay.dayKey}
                  accessibilityLabel={dayTitle(weekDay.dayKey, todayKey)}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: !courses }}
                  disabled={!courses}
                  onPress={() => setSelectedDay(weekDay.dayKey)}
                  style={({ pressed }) => [
                    styles.dayCell,
                    today && !selected && styles.dayCellToday,
                    selected && styles.dayCellSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.dayLabel, selected && styles.dayLabelSelected]}>
                    {weekDay.weekday}
                  </Text>
                  <Text style={[styles.dayDate, selected && styles.dayDateSelected]}>
                    {weekDay.date}
                  </Text>
                  <View
                    style={[
                      styles.dayMark,
                      mark === 'done' && styles.dayMarkDone,
                      mark === 'partial' && styles.dayMarkPartial,
                      mark === 'missed' && styles.dayMarkMissed,
                      selected &&
                        (mark === 'done' || mark === 'partial' || mark === 'missed') &&
                        styles.dayMarkOnSelected,
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>
          {courses ? (
            <Pressable
              accessibilityLabel="Следующая неделя"
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => setSelectedDay(shiftDay(selectedDay, 7))}
              style={({ pressed }) => [styles.weekArrow, pressed && styles.pressed]}
            >
              <PoraIcon color={theme.muted} name="chevron-right" size={18} />
            </Pressable>
          ) : null}
        </View>

        {remindersOff && isToday && hasAnyCourse ? (
          <Pressable
            accessibilityHint="Откроет настройку уведомлений"
            accessibilityRole="button"
            disabled={!onEnableReminders}
            onPress={onEnableReminders}
            style={({ pressed }) => [styles.alertCard, styles.remindersAlert, pressed && styles.pressed]}
          >
            <View style={styles.alertIcon}>
              <PoraIcon color={theme.warning} name="bell-off-outline" size={20} />
            </View>
            <View style={styles.alertCopy}>
              <Text style={styles.alertTitle}>Напоминания выключены</Text>
              <Text style={styles.alertText}>Разрешите уведомления, чтобы не пропустить прием</Text>
            </View>
            <PoraIcon color={theme.warning} name="chevron-right" size={20} />
          </Pressable>
        ) : null}

        {isToday ? (
          <View style={styles.hero}>
            {nextDose ? (
              <>
                <View style={styles.heroTopRow}>
                  <View style={styles.kickerRow}>
                    <View
                      style={[
                        styles.liveDot,
                        nextDoseOverdue && styles.overdueDot,
                        !nextDoseDue && styles.upcomingDot,
                      ]}
                    />
                    <Text style={styles.kickerText}>
                      {describeDoseTiming(nextDose, currentMinutes)}
                    </Text>
                  </View>
                  {!nextDoseDue || nextDose.dayKey !== todayKey ? (
                    <Text style={styles.heroCornerTime}>
                      {formatMinutes(nextDose.displayMinutes)}
                    </Text>
                  ) : plannedCount > 0 ? (
                    <View style={styles.heroCounterPill}>
                      <Text style={styles.heroCounterText}>
                        {Math.min(day.completedCount + 1, plannedCount)} из {plannedCount}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.doseTitle}>{displayMedication(nextDose)}</Text>
                {doseDetails(nextDose.dose, nextDose.foodRelation) ? (
                  <Text style={styles.doseMeta}>
                    {doseDetails(nextDose.dose, nextDose.foodRelation)}
                  </Text>
                ) : null}

                {nextDoseDue ? (
                  <View style={styles.heroButtons}>
                    <Pressable
                      accessibilityLabel={`Отметить прием ${formatMinutes(nextDose.displayMinutes)}`}
                      accessibilityRole="button"
                      onPress={() => markDose(nextDose, 'taken')}
                      style={({ pressed }) => [styles.confirmButton, pressed && styles.pressed]}
                    >
                      <Text style={styles.confirmText}>Отметить прием</Text>
                    </Pressable>
                    <View style={styles.heroSecondaryRow}>
                      <Pressable
                        accessibilityLabel="Отложить на 10 минут"
                        accessibilityRole="button"
                        onPress={() => postponeDose(nextDose, 10)}
                        style={({ pressed }) => [styles.heroSecondaryBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.heroSecondaryText}>+10 мин</Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel="Пропустить этот прием"
                        accessibilityRole="button"
                        onPress={() => markDose(nextDose, 'skipped')}
                        style={({ pressed }) => [styles.heroSecondaryBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.heroSecondaryText}>Пропустить</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <View style={styles.upcomingFooter}>
                    <Text style={styles.laterNote}>
                      {`Напомним в ${formatMinutes(nextDose.displayMinutes)}`}
                    </Text>
                    <Pressable
                      accessibilityLabel={`Уже приняли? Отметить прием: ${displayMedication(nextDose)}, ${formatMinutes(nextDose.displayMinutes)}`}
                      accessibilityRole="button"
                      onPress={() => setEarlyDose(nextDose)}
                      style={({ pressed }) => [styles.earlyButton, pressed && styles.pressed]}
                    >
                      <Text style={styles.earlyButtonText}>Отметить заранее</Text>
                    </Pressable>
                  </View>
                )}
              </>
            ) : !hasAnyCourse ? (
              <View>
                <Text style={styles.emptyTitle}>Добавьте первое лекарство</Text>
                <Text style={styles.emptyText}>
                  Название, дозировка и время. «Пора» напомнит вовремя, посчитает остаток и сохранит историю.
                </Text>
                <Pressable
                  accessibilityLabel="Добавить первое лекарство"
                  accessibilityRole="button"
                  onPress={onAddMedication}
                  style={({ pressed }) => [styles.emptyPrimaryButton, pressed && styles.pressed]}
                >
                  <PoraIcon color={theme.hero} name="plus" size={20} />
                  <Text style={styles.confirmText}>Добавить лекарство</Text>
                </Pressable>
              </View>
            ) : plannedCount === 0 ? (
              <View>
                <Text style={styles.emptyTitle}>Сегодня по расписанию пусто</Text>
                <Text style={styles.emptyText}>
                  {asNeeded.length > 0
                    ? 'Лекарства «по необходимости» можно отметить ниже.'
                    : 'Ближайшие приемы видны в календаре недели.'}
                </Text>
              </View>
            ) : (
              <View style={styles.finishedRow}>
                <View style={styles.finishedIcon}>
                  <PoraIcon color="#08090C" name="check" size={22} />
                </View>
                <View style={styles.finishedCopy}>
                  <Text style={styles.emptyTitle}>На сегодня все</Text>
                  <Text style={styles.emptyText}>
                    {day.skippedCount > 0
                      ? `Принято ${day.completedCount} из ${plannedCount}, пропущено ${day.skippedCount}.`
                      : plannedCount === 1
                        ? 'Прием отмечен.'
                        : `Все ${plannedCount} ${pluralForm(plannedCount, ['прием отмечен', 'приема отмечены', 'приемов отмечены'])}.`}
                  </Text>
                </View>
              </View>
            )}
          </View>
        ) : null}

        {ratingOpen && isToday && !nextDoseDue ? (
          <View style={styles.ratingCard}>
            <Text style={styles.ratingTitle}>Как вам «Пора»?</Text>
            <Text style={styles.ratingText}>
              Если приложение помогает не пропускать приемы, оцените его в RuStore. Спросим только один раз.
            </Text>
            <View style={styles.ratingActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setRatingOpen(false);
                  onRate?.();
                }}
                style={({ pressed }) => [styles.ratingButton, pressed && styles.pressed]}
              >
                <Text style={styles.ratingButtonText}>Оценить</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setRatingOpen(false)}
                style={({ pressed }) => [styles.ratingLater, pressed && styles.pressed]}
              >
                <Text style={styles.ratingLaterText}>Не сейчас</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {plannedCount > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleGroup}>
                <Text style={styles.sectionTitle}>Расписание</Text>
                {!isFuture ? (
                  <Text style={styles.sectionCount}>
                    {day.completedCount} из {plannedCount} принято
                    {day.skippedCount > 0 ? `, ${day.skippedCount} пропущено` : ''}
                  </Text>
                ) : null}
              </View>
              {!isFuture && segmentStates.length > 0 ? (
                <View style={styles.segmentTrack}>
                  {segmentStates.map((seg, i) => (
                    <View
                      key={i}
                      style={[
                        styles.segmentTick,
                        seg === 'done' && styles.segmentTickDone,
                        seg === 'skipped' && styles.segmentTickSkipped,
                      ]}
                    />
                  ))}
                </View>
              ) : null}
            </View>

            <View style={styles.timeline}>
              {day.doses.map((dose, index) => {
                const state = rowState(dose);
                const interactive = state !== 'future';
                const isFirst = index === 0;
                const isLast = index === day.doses.length - 1;
                return (
                  <View key={dose.id} style={styles.timelineRow}>
                    <View style={styles.timelineRail}>
                      <View style={[styles.spineLine, isFirst && styles.spineLineHidden]} />
                      {state === 'taken' ? (
                        <View style={styles.nodeTaken}>
                          <PoraIcon
                            color={theme.scheme === 'dark' ? '#08090C' : '#FFFFFF'}
                            name="check"
                            size={11}
                          />
                        </View>
                      ) : state === 'overdue' || state === 'missed' ? (
                        <View style={styles.nodeDanger} />
                      ) : state === 'now' ? (
                        <View style={styles.nodeNow} />
                      ) : state === 'skipped' ? (
                        <View style={styles.nodeSkipped} />
                      ) : (
                        <View style={styles.nodePending} />
                      )}
                      <View style={[styles.spineLine, isLast && styles.spineLineHidden]} />
                    </View>

                    <Text
                      numberOfLines={1}
                      style={[
                        styles.timelineTime,
                        state === 'now' && styles.timelineTimeNow,
                        (state === 'overdue' || state === 'missed') && styles.timelineTimeDanger,
                      ]}
                    >
                      {formatMinutes(dose.displayMinutes)}
                    </Text>

                    <Pressable
                      accessibilityHint={interactive ? 'Открыть действия с приемом' : undefined}
                      accessibilityLabel={`${formatMinutes(dose.displayMinutes)}, ${displayMedication(dose)}, ${rowStateLabel[state] || 'запланировано'}`}
                      accessibilityRole="button"
                      disabled={!interactive}
                      onPress={() => setSheetDose(dose)}
                      style={({ pressed }) => [
                        styles.doseCard,
                        state === 'now' && styles.doseCardNow,
                        pressed && styles.rowPressed,
                      ]}
                    >
                      <View style={styles.rowCopy}>
                        <Text
                          numberOfLines={1}
                          style={[styles.rowName, state === 'skipped' && styles.rowNameMuted]}
                        >
                          {dose.medicationName}
                        </Text>
                        {doseDetails(dose.strength, dose.dose, dose.foodRelation) ? (
                          <Text numberOfLines={2} style={styles.rowMeta}>
                            {doseDetails(dose.strength, dose.dose, dose.foodRelation)}
                          </Text>
                        ) : null}
                      </View>
                      {state === 'taken' ? (
                        <View style={styles.statusBlock}>
                          <View style={[styles.statusPill, styles.statusPillTaken]}>
                            <Text style={[styles.statusPillText, styles.rowStatusTaken]}>
                              Принято
                            </Text>
                          </View>
                          {answeredTime(dose) ? (
                            <Text style={styles.rowStatusTime}>в {answeredTime(dose)}</Text>
                          ) : null}
                        </View>
                      ) : state === 'overdue' || state === 'missed' ? (
                        <View style={[styles.statusPill, styles.statusPillDanger]}>
                          <Text style={[styles.statusPillText, styles.rowStatusDanger]}>
                            {rowStateLabel[state]}
                          </Text>
                        </View>
                      ) : state === 'now' ? (
                        <View style={[styles.statusPill, styles.statusPillNow]}>
                          <Text style={[styles.statusPillText, styles.rowStatusNow]}>
                            {rowStateLabel[state]}
                          </Text>
                        </View>
                      ) : rowStateLabel[state] ? (
                        <Text style={[styles.rowStatus, styles.rowStatusMuted]}>
                          {rowStateLabel[state]}
                        </Text>
                      ) : null}
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ) : !isToday ? (
          <View style={styles.section}>
            <View style={styles.quietCard}>
              <Text style={styles.quietText}>В этот день приемов по расписанию нет.</Text>
            </View>
          </View>
        ) : null}

        {lowStock.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            disabled={!onOpenCabinet}
            onPress={onOpenCabinet}
            style={({ pressed }) => [styles.alertCard, pressed && styles.pressed]}
          >
            <View style={styles.alertIcon}>
              <PoraIcon color={theme.warning} name="package-variant" size={20} />
            </View>
            <View style={styles.alertCopy}>
              {lowStock.slice(0, 2).map(({ course, daysLeft }) => (
                <View key={course.id}>
                  <Text style={styles.alertTitle}>{course.medicationName} заканчивается</Text>
                  <Text style={styles.alertText}>
                    {`Осталось ${formatQuantity(course.stockQuantity ?? 0, course.stockUnit)}`}
                    {daysLeft !== null ? ` · хватит на ${formatDays(daysLeft)}` : ''}
                  </Text>
                </View>
              ))}
              {lowStock.length > 2 ? (
                <Text style={styles.alertText}>И еще {lowStock.length - 2} в аптечке</Text>
              ) : null}
            </View>
            <PoraIcon color={theme.warning} name="chevron-right" size={20} />
          </Pressable>
        ) : null}

        {asNeeded.length > 0 && !isFuture ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>По необходимости</Text>
            </View>
            <View style={styles.listCard}>
              {asNeeded.map(({ course, takenToday }, index) => {
                const last = takenToday[takenToday.length - 1];
                const lastTime = last
                  ? new Date(last.recordedAt).toLocaleTimeString('ru-RU', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '';
                const count = takenToday.length;
                return (
                  <View key={course.id} style={[styles.doseRow, index > 0 && styles.doseRowBorder]}>
                    <View style={styles.rowCopy}>
                      <Text style={styles.rowName}>{displayMedication(course)}</Text>
                      <Text style={styles.rowMeta}>
                        {doseDetails(course.dose, course.foodRelation)}
                      </Text>
                      <Text style={styles.rowSubMeta}>
                        {count === 0
                          ? isToday
                            ? 'Сегодня не принимали'
                            : 'Не принимали'
                          : count === 1
                            ? `Принято ${isToday ? 'в ' + lastTime : '1 раз'}`
                            : `Принято ${count} ${pluralForm(count, ['раз', 'раза', 'раз'])}${isToday ? `, последний в ${lastTime}` : ''}`}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityLabel={`${count > 0 ? 'Записать еще прием' : 'Отметить прием'}: ${course.medicationName}`}
                      accessibilityRole="button"
                      onPress={() => takeAsNeeded(course)}
                      style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
                    >
                      <PoraIcon color={theme.primaryInk} name="plus" size={16} />
                      <Text style={styles.smallButtonText}>
                        {count > 0 ? 'Еще' : 'Принять'}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}
      </ScrollView>

      {notice && lastAction ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{notice}</Text>
          <Pressable
            accessibilityLabel="Отменить последнее действие"
            accessibilityRole="button"
            onPress={undoLastAction}
            style={({ pressed }) => [styles.undoButton, pressed && styles.pressed]}
          >
            <Text style={styles.undoText}>Отменить</Text>
          </Pressable>
        </View>
      ) : null}

      <ActionSheet
        actions={sheetDose ? sheetActions(sheetDose) : []}
        onClose={() => setSheetDose(undefined)}
        subtitle={sheetDose ? sheetSubtitle(sheetDose) : undefined}
        title={sheetDose ? displayMedication(sheetDose) : ''}
        visible={Boolean(sheetDose)}
      />
      <ActionSheet
        actions={
          earlyDose
            ? [
                {
                  label: 'Да, отметить прием',
                  tone: 'primary',
                  onPress: () => markDose(earlyDose, 'taken'),
                },
              ]
            : []
        }
        onClose={() => setEarlyDose(undefined)}
        subtitle={
          earlyDose
            ? `${doseDetails(earlyDose.dose, earlyDose.foodRelation)}\nЕсли отметили случайно, отметку всегда можно снять.`
            : ''
        }
        title={
          earlyDose
            ? `${displayMedication(earlyDose)}, по плану в ${formatMinutes(earlyDose.displayMinutes)}`
            : ''
        }
        visible={Boolean(earlyDose)}
      />
    </View>
  );
}

const createStyles = (theme: Theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.bg,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 108,
  },
  header: {
    height: 52,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
  },
  wordmark: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '800' as const,
    letterSpacing: -1.5,
  },
  headerActions: {
    flexDirection: 'row' as const,
    gap: 4,
  },
  headerButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  headerButtonPressed: {
    backgroundColor: theme.surfaceAlt,
  },
  dayBar: {
    marginTop: 4,
    height: 32,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 10,
  },
  dayTitle: {
    flex: 1,
    minWidth: 0,
    color: theme.ink,
    fontFamily: font,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700' as const,
    letterSpacing: -0.3,
  },
  backToToday: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
  },
  backToTodayText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '700' as const,
  },
  weekRow: {
    marginTop: 10,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 2,
  },
  weekArrow: {
    width: 22,
    height: 58,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  weekStrip: {
    flex: 1,
    flexDirection: 'row' as const,
    gap: 4,
  },
  dayCell: {
    flex: 1,
    minWidth: 0,
    height: 58,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 3,
    backgroundColor: 'transparent',
  },
  dayCellToday: {
    borderWidth: 1,
    borderColor: theme.inputLine,
  },
  dayCellSelected: {
    backgroundColor: theme.primary,
  },
  dayLabel: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600' as const,
  },
  dayLabelSelected: {
    color: theme.onPrimary,
    opacity: 0.72,
  },
  dayDate: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  dayDateSelected: {
    color: theme.onPrimary,
  },
  dayMark: {
    width: 16,
    height: 2.5,
    borderRadius: 1.5,
    marginTop: 1,
    backgroundColor: 'transparent',
  },
  dayMarkDone: {
    backgroundColor: theme.success,
  },
  dayMarkPartial: {
    backgroundColor: theme.amber,
  },
  dayMarkMissed: {
    backgroundColor: theme.danger,
  },
  dayMarkOnSelected: {
    width: 12,
    backgroundColor: theme.onPrimary,
    opacity: 0.75,
  },
  hero: {
    marginTop: 14,
    backgroundColor: theme.hero,
    borderWidth: 1,
    borderColor: theme.heroBorder,
    paddingHorizontal: 18,
    paddingTop: 17,
    paddingBottom: 17,
    borderRadius: 20,
  },
  heroTopRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 10,
  },
  kickerRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 7,
    flexShrink: 1,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.danger,
  },
  overdueDot: {
    backgroundColor: theme.danger,
  },
  upcomingDot: {
    backgroundColor: theme.success,
  },
  kickerText: {
    color: theme.onHeroMuted,
    fontFamily: font,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '700' as const,
    letterSpacing: 0.7,
    textTransform: 'uppercase' as const,
    fontVariant: ['tabular-nums' as const],
  },
  heroCounterPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.heroLine,
    backgroundColor: theme.heroSurface,
  },
  heroCounterText: {
    color: theme.onHeroMuted,
    fontFamily: font,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  heroCornerTime: {
    color: theme.onHero,
    fontFamily: font,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '800' as const,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums' as const],
  },
  doseTitle: {
    marginTop: 11,
    color: theme.onHero,
    fontFamily: font,
    fontSize: 26,
    lineHeight: 31,
    fontWeight: '800' as const,
    letterSpacing: -0.6,
  },
  doseMeta: {
    marginTop: 4,
    color: theme.onHeroMuted,
    fontFamily: font,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '500' as const,
  },
  heroButtons: {
    marginTop: 16,
    gap: 9,
  },
  confirmButton: {
    minHeight: 50,
    paddingHorizontal: 16,
    borderRadius: 13,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.onHero,
  },
  emptyPrimaryButton: {
    marginTop: 16,
    minHeight: 50,
    paddingHorizontal: 18,
    borderRadius: 13,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 8,
    backgroundColor: theme.onHero,
  },
  confirmText: {
    color: theme.hero,
    fontFamily: font,
    fontSize: 15.5,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  heroSecondaryRow: {
    flexDirection: 'row' as const,
    gap: 9,
  },
  heroSecondaryBtn: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.heroLine,
    backgroundColor: theme.heroSurface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  heroSecondaryText: {
    color: theme.onHero,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '600' as const,
  },
  upcomingFooter: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: theme.heroLine,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 12,
  },
  laterNote: {
    flex: 1,
    color: theme.onHeroMuted,
    fontFamily: font,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '500' as const,
  },
  earlyButton: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: theme.heroLine,
    backgroundColor: theme.heroSurface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  earlyButtonText: {
    color: theme.onHero,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700' as const,
  },
  finishedRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 14,
  },
  finishedIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.success,
  },
  finishedCopy: {
    flex: 1,
  },
  emptyTitle: {
    color: theme.onHero,
    fontFamily: font,
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '800' as const,
    letterSpacing: -0.4,
  },
  emptyText: {
    marginTop: 4,
    color: theme.onHeroMuted,
    fontFamily: font,
    fontSize: 14.5,
    lineHeight: 20,
  },
  alertCard: {
    marginTop: 14,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.scheme === 'dark' ? 'rgba(245, 165, 36, 0.25)' : 'rgba(185, 107, 0, 0.20)',
    backgroundColor: theme.warningSoft,
  },
  remindersAlert: {
    marginTop: 14,
  },
  alertIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.scheme === 'dark' ? 'rgba(245, 165, 36, 0.14)' : 'rgba(185, 107, 0, 0.10)',
  },
  alertCopy: {
    flex: 1,
    gap: 3,
  },
  alertTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700' as const,
  },
  alertText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
  },
  ratingCard: {
    marginTop: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
  },
  ratingTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '700' as const,
  },
  ratingText: {
    marginTop: 3,
    color: theme.muted,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 20,
  },
  ratingActions: {
    marginTop: 12,
    flexDirection: 'row' as const,
    gap: 8,
  },
  ratingButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.primarySoft,
  },
  ratingButtonText: {
    color: theme.primaryInk,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  ratingLater: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  ratingLaterText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600' as const,
  },
  section: {
    marginTop: 22,
  },
  sectionHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: 10,
    gap: 12,
  },
  sectionTitleGroup: {
    flexShrink: 1,
    gap: 2,
  },
  sectionTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 19,
    lineHeight: 23,
    fontWeight: '800' as const,
    letterSpacing: -0.3,
  },
  sectionCount: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '600' as const,
  },
  segmentTrack: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    width: 112,
  },
  segmentTick: {
    flex: 1,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: theme.surfaceAlt,
  },
  segmentTickDone: {
    backgroundColor: theme.success,
  },
  segmentTickSkipped: {
    backgroundColor: theme.danger,
    opacity: 0.65,
  },
  timeline: {
    gap: 0,
  },
  timelineRow: {
    flexDirection: 'row' as const,
    alignItems: 'stretch' as const,
  },
  timelineRail: {
    width: 20,
    alignItems: 'center' as const,
  },
  spineLine: {
    width: 1.5,
    flex: 1,
    backgroundColor: theme.line,
  },
  spineLineHidden: {
    backgroundColor: 'transparent',
  },
  nodeTaken: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.success,
  },
  nodeDanger: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.danger,
  },
  nodeNow: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2.5,
    borderColor: theme.ink,
    backgroundColor: theme.bg,
  },
  nodeSkipped: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.placeholder,
  },
  nodePending: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: theme.inputLine,
    backgroundColor: theme.bg,
  },
  timelineTime: {
    width: 48,
    alignSelf: 'center' as const,
    paddingLeft: 5,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  timelineTimeNow: {
    color: theme.ink,
  },
  timelineTimeDanger: {
    color: theme.danger,
  },
  doseCard: {
    flex: 1,
    minHeight: 62,
    marginVertical: 5,
    marginLeft: 6,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
    paddingHorizontal: 13,
    paddingVertical: 11,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
  },
  doseCardNow: {
    borderColor: theme.inputLine,
  },
  listCard: {
    borderRadius: 18,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.line,
    overflow: 'hidden' as const,
  },
  doseRow: {
    minHeight: 66,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  doseRowBorder: {
    borderTopWidth: 1,
    borderTopColor: theme.line,
  },
  rowPressed: {
    backgroundColor: theme.surfaceAlt,
  },
  rowCopy: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15.5,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  rowNameMuted: {
    color: theme.muted,
  },
  rowMeta: {
    marginTop: 2,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '500' as const,
  },
  rowSubMeta: {
    marginTop: 2,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
  },
  statusBlock: {
    alignItems: 'flex-end' as const,
    gap: 2,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusPillTaken: {
    backgroundColor: theme.successSoft,
  },
  statusPillDanger: {
    backgroundColor: theme.dangerSoft,
  },
  statusPillNow: {
    backgroundColor: theme.primarySoft,
  },
  statusPillText: {
    fontFamily: font,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '700' as const,
  },
  rowStatusTime: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 11,
    lineHeight: 14,
    fontVariant: ['tabular-nums' as const],
  },
  rowStatus: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600' as const,
  },
  rowStatusTaken: {
    color: theme.success,
  },
  rowStatusMuted: {
    color: theme.muted,
    fontWeight: '600' as const,
  },
  rowStatusDanger: {
    color: theme.danger,
  },
  rowStatusNow: {
    color: theme.ink,
  },
  quietCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
    padding: 16,
  },
  quietText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 14.5,
    lineHeight: 20,
  },
  smallButton: {
    minHeight: 38,
    paddingHorizontal: 13,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: theme.line,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 5,
    backgroundColor: theme.surfaceAlt,
  },
  smallButtonText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 13.5,
    lineHeight: 17,
    fontWeight: '700' as const,
  },
  notice: {
    position: 'absolute' as const,
    left: 16,
    right: 16,
    bottom: 84,
    minHeight: 50,
    borderRadius: 14,
    paddingLeft: 16,
    paddingRight: 6,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    backgroundColor: theme.inverse,
    elevation: 6,
  },
  noticeText: {
    flex: 1,
    color: theme.onInverse,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600' as const,
  },
  undoButton: {
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: 'center' as const,
  },
  undoText: {
    color: theme.inverseAccent,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700' as const,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
});
