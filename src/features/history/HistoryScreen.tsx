import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { shiftDay, summarizeAdherence, summarizeDay, type DayMark } from '../../domain/adherence';
import {
  courseSchedule,
  projectPlanFromCourses,
  type MedicationCourse,
} from '../../domain/medicationCourse';
import { projectMedicationDay, type MedicationEvent } from '../../domain/medicationDay';
import { toLocalDayKey } from '../../domain/localDay';
import { pluralForm } from '../../domain/stock';
import { ActionSheet } from '../../ui/ActionSheet';
import { PoraIcon } from '../../ui/PoraIcon';
import { font, radius, useStyles, useTheme, type Theme } from '../../ui/theme';

interface HistoryRow {
  id: string;
  dayKey: string;
  medicationLabel: string;
  detail: string;
  status: string;
  tone: 'success' | 'warning' | 'danger' | 'muted';
  recordedTime: string;
}

export interface HistoryScreenProps {
  courses: MedicationCourse[];
  events: MedicationEvent[];
  onExport: () => void;
  onShareSummary?: (periodDays: number) => void;
  onOpenDay?: (dayKey: string) => void;
  now?: () => Date;
}

const periods = [
  { days: 7, label: '7 дней' },
  { days: 30, label: '30 дней' },
  { days: 90, label: '90 дней' },
];

function historyDoseId(event: MedicationEvent, events: MedicationEvent[]) {
  if (event.type !== 'undone') return event.doseId;
  const target = events.find(({ id }) => id === event.targetEventId);
  return target && target.type !== 'undone' ? target.doseId : undefined;
}

function eventStatus(event: MedicationEvent) {
  switch (event.type) {
    case 'taken':
      return { status: 'Принято', tone: 'success' as const };
    case 'postponed':
      return { status: `Отложено на ${event.minutes} мин`, tone: 'warning' as const };
    case 'skipped':
      return { status: 'Пропущено', tone: 'danger' as const };
    case 'undone':
      return { status: 'Отменено', tone: 'muted' as const };
  }
}

export function buildHistoryRows(
  courses: MedicationCourse[],
  events: MedicationEvent[],
): HistoryRow[] {
  const courseByTimeId = new Map<string, MedicationCourse>();
  for (const course of courses) {
    for (const time of course.scheduledTimes) courseByTimeId.set(time.id, course);
    courseByTimeId.set(`as-needed:${course.id}`, course);
  }

  return [...events]
    .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))
    .map((event) => {
      const sourceEvent =
        event.type === 'undone' ? events.find(({ id }) => id === event.targetEventId) : event;
      const course = courseByTimeId.get(historyDoseId(event, events) ?? '');
      const snapshot = sourceEvent && sourceEvent.type !== 'undone' ? sourceEvent : undefined;
      const outcome = eventStatus(event);
      const recorded = new Date(event.recordedAt);
      return {
        id: event.id,
        dayKey:
          event.dayKey ?? (Number.isNaN(recorded.getTime()) ? 'unknown' : toLocalDayKey(recorded)),
        medicationLabel: snapshot?.medicationName
          ? `${snapshot.medicationName}${snapshot.strength ? ` ${snapshot.strength}` : ''}`
          : course
            ? `${course.medicationName}${course.strength ? ` ${course.strength}` : ''}`
            : 'Лекарство из истории',
        detail: snapshot?.dose ?? course?.dose ?? 'Назначение изменено или удалено',
        ...outcome,
        recordedTime: Number.isNaN(recorded.getTime())
          ? ''
          : recorded.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
      };
    });
}

function formatDay(dayKey: string) {
  const date = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(date.getTime())) return dayKey;
  const text = date.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function markLabel(mark: DayMark) {
  switch (mark) {
    case 'done':
      return 'все приемы отмечены';
    case 'partial':
      return 'часть приемов';
    case 'missed':
      return 'приемы пропущены';
    case 'open':
      return 'день еще идет';
    default:
      return 'приемов не было';
  }
}

export function HistoryScreen({
  courses,
  events,
  onExport,
  onShareSummary,
  onOpenDay,
  now = () => new Date(),
}: HistoryScreenProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  const [periodDays, setPeriodDays] = useState(30);
  const [inspectDay, setInspectDay] = useState<string>();
  const todayKey = toLocalDayKey(now());
  const firstDay = shiftDay(todayKey, -(periodDays - 1));

  const scheduledCourses = useMemo(
    () => courses.filter((course) => courseSchedule(course).kind !== 'asNeeded'),
    [courses],
  );
  const summary = useMemo(
    () => summarizeAdherence(scheduledCourses, events, todayKey, periodDays),
    [events, periodDays, scheduledCourses, todayKey],
  );
  const perCourse = useMemo(
    () =>
      scheduledCourses
        .map((course) => ({
          course,
          summary: summarizeAdherence([course], events, todayKey, periodDays),
        }))
        .filter(({ summary: item }) => item.planned > 0),
    [events, periodDays, scheduledCourses, todayKey],
  );

  const calendar = useMemo(() => {
    const first = new Date(`${firstDay}T12:00:00`);
    const start = shiftDay(firstDay, -((first.getDay() + 6) % 7));
    const today = new Date(`${todayKey}T12:00:00`);
    const end = shiftDay(todayKey, 6 - ((today.getDay() + 6) % 7));
    const cells: { dayKey: string; mark: DayMark; inPeriod: boolean; date: number }[] = [];
    for (let dayKey = start; dayKey <= end; dayKey = shiftDay(dayKey, 1)) {
      const inPeriod = dayKey >= firstDay && dayKey <= todayKey;
      cells.push({
        dayKey,
        inPeriod,
        date: Number(dayKey.slice(8, 10)),
        mark: inPeriod ? summarizeDay(scheduledCourses, events, dayKey, todayKey).mark : 'none',
      });
    }
    const weeks: (typeof cells)[] = [];
    for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
    return weeks;
  }, [events, firstDay, scheduledCourses, todayKey]);

  const rows = useMemo(
    () =>
      buildHistoryRows(courses, events).filter(
        (row) => row.dayKey >= firstDay && row.dayKey <= todayKey,
      ),
    [courses, events, firstDay, todayKey],
  );
  const groups = useMemo(() => {
    const grouped = new Map<string, HistoryRow[]>();
    for (const row of rows) grouped.set(row.dayKey, [...(grouped.get(row.dayKey) ?? []), row]);
    return [...grouped.entries()];
  }, [rows]);

  const inspectedProjection = useMemo(() => {
    if (!inspectDay) return null;
    const plan = projectPlanFromCourses(scheduledCourses, inspectDay);
    return projectMedicationDay(plan, events, inspectDay);
  }, [events, inspectDay, scheduledCourses]);

  const hasData = events.length > 0 || summary.planned > 0;
  const unmarkedCount = Math.max(0, summary.planned - summary.taken - summary.skipped);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>ФАКТИЧЕСКИЕ ОТМЕТКИ</Text>
          <Text accessibilityRole="header" style={styles.title}>
            История
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Экспортировать историю в CSV"
          accessibilityRole="button"
          onPress={onExport}
          style={({ pressed }) => [styles.exportButton, pressed && styles.pressed]}
        >
          <PoraIcon color={theme.primaryInk} name="tray-arrow-up" size={18} />
          <Text style={styles.exportText}>CSV</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View accessibilityRole="tablist" style={styles.segmented}>
          {periods.map((period) => {
            const active = period.days === periodDays;
            return (
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                key={period.days}
                onPress={() => setPeriodDays(period.days)}
                style={[styles.segment, active && styles.segmentActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {period.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!hasData ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>История пока пуста</Text>
            <Text style={styles.emptyText}>
              Отмечайте приемы на главном экране или прямо из уведомления. Здесь появятся календарь,
              процент выполнения и сводка для врача.
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.summaryCard}>
              {summary.rate !== null ? (
                <>
                  <View style={styles.summaryTop}>
                    <View>
                      <Text style={styles.summaryValue}>{Math.round(summary.rate * 100)}%</Text>
                      <Text style={styles.summaryLabel}>
                        {`Принято ${summary.taken} из ${summary.planned}`}
                      </Text>
                    </View>
                    <View style={styles.summaryStats}>
                      {summary.streak > 1 ? (
                        <View style={styles.statBadge}>
                          <PoraIcon color={theme.success} name="fire" size={14} />
                          <Text style={styles.statBadgeText}>
                            {summary.streak}{' '}
                            {pluralForm(summary.streak, ['день', 'дня', 'дней'])} подряд
                          </Text>
                        </View>
                      ) : null}
                      {summary.skipped > 0 ? (
                        <Text style={styles.statLine}>Пропущено: {summary.skipped}</Text>
                      ) : null}
                      {unmarkedCount > 0 ? (
                        <Text style={styles.statLine}>Без отметки: {unmarkedCount}</Text>
                      ) : null}
                      {summary.skipped === 0 && unmarkedCount === 0 ? (
                        <Text style={styles.statGood}>Без пропусков</Text>
                      ) : null}
                    </View>
                  </View>
                  <View style={styles.bar}>
                    <View
                      style={[styles.barFill, { width: `${Math.round(summary.rate * 100)}%` }]}
                    />
                  </View>
                </>
              ) : (
                <Text style={styles.summaryLabel}>За этот период приемов по расписанию не было.</Text>
              )}

              <View style={styles.calendar}>
                <View style={styles.calendarHeadRow}>
                  <Text style={styles.calendarTitle}>{monthRange(firstDay, todayKey)}</Text>
                  <Text style={styles.calendarHint}>Нажмите на день</Text>
                </View>
                <View style={styles.calendarRow}>
                  {['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((label) => (
                    <Text key={label} style={styles.calendarHead}>
                      {label}
                    </Text>
                  ))}
                </View>
                {calendar.map((week) => (
                  <View key={week[0].dayKey} style={styles.calendarRow}>
                    {week.map((cell) => {
                      const isTodayCell = cell.dayKey === todayKey;
                      const isDone = cell.mark === 'done';
                      const isPartial = !isTodayCell && cell.mark === 'partial';
                      const isMissed = !isTodayCell && cell.mark === 'missed';
                      return (
                        <Pressable
                          accessibilityLabel={`${formatDay(cell.dayKey)}: ${markLabel(cell.mark)}`}
                          accessibilityRole="button"
                          disabled={!cell.inPeriod}
                          key={cell.dayKey}
                          onPress={() => setInspectDay(cell.dayKey)}
                          style={({ pressed }) => [
                            styles.calendarCell,
                            !cell.inPeriod && styles.cellOut,
                            isDone && styles.cellDone,
                            isPartial && styles.cellPartial,
                            isMissed && styles.cellMissed,
                            isTodayCell && !isDone && styles.cellToday,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.calendarDate,
                              !cell.inPeriod && styles.calendarDateOut,
                              isDone && styles.calendarDateDone,
                              isPartial && styles.calendarDatePartial,
                              isMissed && styles.calendarDateMissed,
                              isTodayCell && !isDone && styles.calendarDateToday,
                            ]}
                          >
                            {cell.date}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
                <View style={styles.legend}>
                  <Legend kind="done" label="Все приняты" />
                  <Legend kind="partial" label="Частично" />
                  <Legend kind="missed" label="Пропуск" />
                  <Legend kind="today" label="Сегодня" />
                </View>
              </View>

              {onShareSummary ? (
                <Pressable
                  accessibilityLabel="Отправить текстовую сводку врачу"
                  accessibilityRole="button"
                  onPress={() => onShareSummary(periodDays)}
                  style={({ pressed }) => [styles.summaryShareBtn, pressed && styles.pressed]}
                >
                  <PoraIcon color={theme.primaryInk} name="share-variant-outline" size={18} />
                  <Text style={styles.summaryShareText}>Поделиться сводкой для врача</Text>
                </Pressable>
              ) : null}
            </View>

            {perCourse.length > 1 ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>По лекарствам</Text>
                <View style={styles.listCard}>
                  {perCourse.map(({ course, summary: item }, index) => {
                    const pct = Math.round((item.rate ?? 0) * 100);
                    return (
                      <View key={course.id} style={[styles.courseRow, index > 0 && styles.rowBorder]}>
                        <View style={styles.courseRowTop}>
                          <Text numberOfLines={1} style={styles.courseName}>
                            {course.medicationName}
                            {course.strength ? ` ${course.strength}` : ''}
                          </Text>
                          <Text style={styles.courseRate}>
                            {item.taken}/{item.planned} · {pct}%
                          </Text>
                        </View>
                        <View style={styles.barSmall}>
                          <View style={[styles.barSmallFill, { width: `${pct}%` }]} />
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {groups.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Журнал отметок</Text>
                {groups.map(([dayKey, dayRows]) => (
                  <View key={dayKey} style={styles.group}>
                    <Text style={styles.dayTitle}>{formatDay(dayKey)}</Text>
                    <View style={styles.listCard}>
                      {dayRows.map((row, index) => (
                        <View key={row.id} style={[styles.row, index > 0 && styles.rowBorder]}>
                          <View style={[styles.toneDot, styles[`dot_${row.tone}`]]} />
                          <View style={styles.rowCopy}>
                            <Text style={styles.medicineName}>{row.medicationLabel}</Text>
                            <Text style={styles.detail}>{row.detail}</Text>
                          </View>
                          <View style={styles.rowRight}>
                            <Text style={[styles.status, styles[`status_${row.tone}`]]}>
                              {row.status}
                            </Text>
                            {row.recordedTime ? (
                              <Text style={styles.time}>{row.recordedTime}</Text>
                            ) : null}
                          </View>
                        </View>
                      ))}
                    </View>
                  </View>
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      <ActionSheet
        actions={
          inspectDay && onOpenDay
            ? [
                {
                  label: 'Открыть этот день',
                  tone: 'primary',
                  onPress: () => onOpenDay(inspectDay),
                },
              ]
            : []
        }
        onClose={() => setInspectDay(undefined)}
        subtitle={
          inspectedProjection && inspectedProjection.doses.length > 0
            ? `Принято ${inspectedProjection.completedCount} из ${inspectedProjection.doses.length}`
            : 'Приемов по расписанию не было'
        }
        title={inspectDay ? formatDay(inspectDay) : ''}
        visible={Boolean(inspectDay)}
      >
        {inspectedProjection && inspectedProjection.doses.length > 0 ? (
          <View style={styles.inspectList}>
            {inspectedProjection.doses.map((dose) => (
              <View key={dose.id} style={styles.inspectRow}>
                <Text style={styles.inspectTime}>{formatMinutes(dose.scheduledMinutes)}</Text>
                <Text numberOfLines={1} style={styles.inspectName}>
                  {dose.medicationName}
                </Text>
                <Text
                  style={[
                    styles.inspectStatus,
                    dose.status === 'taken' && styles.status_success,
                    dose.status === 'skipped' && styles.status_danger,
                    dose.status !== 'taken' && dose.status !== 'skipped' && styles.status_warning,
                  ]}
                >
                  {dose.status === 'taken'
                    ? 'Принято'
                    : dose.status === 'skipped'
                      ? 'Пропущено'
                      : 'Не отмечено'}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </ActionSheet>
    </View>
  );
}

const monthNames = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

export function monthRange(fromDay: string, toDay: string) {
  const [fromYear, fromMonth] = fromDay.split('-').map(Number);
  const [toYear, toMonth] = toDay.split('-').map(Number);
  const to = `${monthNames[toMonth - 1]} ${toYear}`;
  if (fromYear === toYear && fromMonth === toMonth) return to;
  const from = monthNames[fromMonth - 1] + (fromYear === toYear ? '' : ` ${fromYear}`);
  return `${from} – ${to.toLowerCase()}`;
}

function Legend({ kind, label }: { kind: 'done' | 'partial' | 'missed' | 'today'; label: string }) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.legendItem}>
      <View
        style={[
          styles.legendDot,
          kind === 'done' && styles.legendDotDone,
          kind === 'partial' && styles.legendDotPartial,
          kind === 'missed' && styles.legendDotMissed,
          kind === 'today' && styles.cellToday,
        ]}
      />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const createStyles = (theme: Theme) => ({
  screen: { flex: 1, backgroundColor: theme.bg },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
  },
  eyebrow: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700' as const,
    letterSpacing: 1,
  },
  title: {
    marginTop: 2,
    color: theme.ink,
    fontFamily: font,
    fontSize: 28,
    lineHeight: 33,
    fontWeight: '800' as const,
    letterSpacing: -0.7,
  },
  exportButton: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.line,
  },
  exportText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 13.5,
    fontWeight: '700' as const,
  },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 108, gap: 16 },
  segmented: {
    flexDirection: 'row' as const,
    padding: 3,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surfaceAlt,
  },
  segment: {
    flex: 1,
    minHeight: 36,
    borderRadius: 10,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  segmentActive: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.line,
  },
  segmentText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13.5,
    fontWeight: '600' as const,
  },
  segmentTextActive: { color: theme.ink, fontWeight: '700' as const },
  emptyCard: {
    borderRadius: 18,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 20,
  },
  emptyTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700' as const,
  },
  emptyText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 14.5,
    lineHeight: 20,
    marginTop: 6,
  },
  summaryCard: {
    borderRadius: 20,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 18,
  },
  summaryTop: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 12,
  },
  summaryValue: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 44,
    lineHeight: 48,
    fontWeight: '800' as const,
    letterSpacing: -1.8,
    fontVariant: ['tabular-nums' as const],
  },
  summaryLabel: {
    marginTop: 2,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600' as const,
  },
  summaryStats: {
    alignItems: 'flex-end' as const,
    gap: 4,
  },
  statBadge: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: theme.successSoft,
  },
  statBadgeText: {
    color: theme.success,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700' as const,
  },
  statLine: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500' as const,
  },
  statGood: {
    color: theme.success,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700' as const,
  },
  bar: {
    height: 6,
    marginTop: 14,
    borderRadius: 3,
    overflow: 'hidden' as const,
    backgroundColor: theme.surfaceAlt,
  },
  barFill: { height: 6, borderRadius: 3, backgroundColor: theme.success },
  calendar: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: theme.line,
    gap: 6,
  },
  calendarHeadRow: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    justifyContent: 'space-between' as const,
    marginBottom: 4,
  },
  calendarTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  calendarHint: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
  },
  calendarRow: { flexDirection: 'row' as const, gap: 6 },
  calendarHead: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    textAlign: 'center' as const,
    color: theme.muted,
    fontFamily: font,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600' as const,
  },
  calendarCell: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    height: 36,
    borderRadius: 9,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  cellOut: {
    backgroundColor: 'transparent',
  },
  cellDone: {
    backgroundColor: theme.scheme === 'dark' ? '#169C72' : '#0E9F6E',
  },
  cellPartial: {
    backgroundColor: theme.warningSoft,
  },
  cellMissed: {
    backgroundColor: theme.dangerSoft,
  },
  cellToday: {
    backgroundColor: theme.surfaceAlt,
    borderWidth: 1.5,
    borderColor: theme.ink,
  },
  calendarDate: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 13,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  calendarDateOut: { color: theme.placeholder, fontWeight: '500' as const, opacity: 0.45 },
  calendarDateDone: { color: '#FFFFFF' },
  calendarDatePartial: { color: theme.warning },
  calendarDateMissed: { color: theme.danger },
  calendarDateToday: { color: theme.ink, fontWeight: '800' as const },
  legend: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 12,
    marginTop: 8,
  },
  legendItem: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5 },
  legendDot: { width: 10, height: 10, borderRadius: 3 },
  legendDotDone: { backgroundColor: theme.scheme === 'dark' ? '#169C72' : '#0E9F6E' },
  legendDotPartial: { backgroundColor: theme.amber },
  legendDotMissed: { backgroundColor: theme.danger },
  legendText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500' as const,
  },
  summaryShareBtn: {
    marginTop: 14,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.inputLine,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 8,
    backgroundColor: theme.surfaceAlt,
  },
  summaryShareText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    fontWeight: '700' as const,
  },
  section: { gap: 10 },
  sectionTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '800' as const,
    letterSpacing: -0.3,
  },
  listCard: {
    overflow: 'hidden' as const,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
  },
  courseRow: { paddingHorizontal: 16, paddingVertical: 13 },
  courseRowTop: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    justifyContent: 'space-between' as const,
    gap: 12,
  },
  courseName: {
    flex: 1,
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  courseRate: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  barSmall: {
    height: 5,
    marginTop: 8,
    borderRadius: 3,
    overflow: 'hidden' as const,
    backgroundColor: theme.surfaceAlt,
  },
  barSmallFill: { height: 5, borderRadius: 3, backgroundColor: theme.success },
  group: { gap: 8, marginTop: 4 },
  dayTitle: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700' as const,
  },
  row: {
    minHeight: 62,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: theme.line },
  toneDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  dot_success: { backgroundColor: theme.success },
  dot_warning: { backgroundColor: theme.warning },
  dot_danger: { backgroundColor: theme.danger },
  dot_muted: { backgroundColor: theme.placeholder },
  rowCopy: { flex: 1, minWidth: 0 },
  medicineName: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  detail: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 1,
  },
  rowRight: {
    alignItems: 'flex-end' as const,
    gap: 2,
  },
  status: {
    fontFamily: font,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700' as const,
    textAlign: 'right' as const,
  },
  status_success: { color: theme.success },
  status_warning: { color: theme.warning },
  status_danger: { color: theme.danger },
  status_muted: { color: theme.muted },
  time: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  inspectList: {
    borderRadius: 16,
    backgroundColor: theme.surfaceAlt,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  inspectRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    paddingVertical: 9,
  },
  inspectTime: {
    minWidth: 44,
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  inspectName: {
    flex: 1,
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    fontWeight: '600' as const,
  },
  inspectStatus: {
    fontFamily: font,
    fontSize: 13,
    fontWeight: '700' as const,
  },
  pressed: { opacity: 0.78 },
});
