import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform, Share } from 'react-native';

import { summarizeAdherence } from '../../domain/adherence';
import { describeSchedule } from '../../domain/courseSchedule';
import { toLocalDayKey } from '../../domain/localDay';
import { courseSchedule, type MedicationCourse } from '../../domain/medicationCourse';
import type { MedicationEvent } from '../../domain/medicationDay';
import { pluralForm } from '../../domain/stock';
import { buildHistoryRows } from './HistoryScreen';

function csvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

export function buildHistoryCsv(
  courses: MedicationCourse[],
  events: MedicationEvent[],
) {
  const header = ['Дата', 'Время записи', 'Лекарство', 'Назначение', 'Действие'];
  const rows = buildHistoryRows(courses, events).map((row) => [
    row.dayKey,
    row.recordedTime,
    row.medicationLabel,
    row.detail,
    row.status,
  ]);
  return `\uFEFF${[header, ...rows]
    .map((row) => row.map(csvCell).join(';'))
    .join('\r\n')}\r\n`;
}

function formatMinutes(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Plain-text adherence summary easy to send to a doctor in Telegram/WhatsApp. */
export function buildDoctorSummary(
  courses: MedicationCourse[],
  events: MedicationEvent[],
  periodDays = 30,
  todayKey = toLocalDayKey(new Date()),
) {
  const scheduled = courses.filter((course) => courseSchedule(course).kind !== 'asNeeded');
  const overall = summarizeAdherence(scheduled, events, todayKey, periodDays);
  const lines: string[] = [
    `Отчет о приеме лекарств за ${periodDays} ${pluralForm(periodDays, ['день', 'дня', 'дней'])} (по ${todayKey})`,
  ];

  if (overall.rate !== null) {
    lines.push(
      `Общая дисциплина: ${Math.round(overall.rate * 100)}% (${overall.taken} из ${overall.planned} приемов по расписанию)`,
    );
  }

  if (courses.length > 0) {
    lines.push('');
    lines.push('Курсы:');
    for (const course of courses) {
      const title = `${course.medicationName}${course.strength ? ` ${course.strength}` : ''}`;
      const schedule = courseSchedule(course);
      const times = course.scheduledTimes.map((t) => formatMinutes(t.scheduledMinutes)).join(', ');
      const scheduleText =
        schedule.kind === 'asNeeded'
          ? 'по необходимости'
          : `${describeSchedule(schedule).toLowerCase()}${times ? ` в ${times}` : ''}`;
      const itemSummary =
        schedule.kind === 'asNeeded'
          ? null
          : summarizeAdherence([course], events, todayKey, periodDays);
      const ratePart =
        itemSummary && itemSummary.planned > 0 && itemSummary.rate !== null
          ? ` – принято ${itemSummary.taken}/${itemSummary.planned} (${Math.round(itemSummary.rate * 100)}%)`
          : '';
      lines.push(`• ${title}, ${course.dose} (${scheduleText})${ratePart}`);
    }
  }

  lines.push('');
  lines.push('Сформировано в приложении «Пора»');
  return lines.join('\n');
}

export async function shareDoctorSummary(
  courses: MedicationCourse[],
  events: MedicationEvent[],
  periodDays = 30,
) {
  const message = buildDoctorSummary(courses, events, periodDays);
  await Share.share({
    title: 'Сводка приема лекарств «Пора»',
    message,
  });
}

export async function shareHistoryCsv(
  courses: MedicationCourse[],
  events: MedicationEvent[],
) {
  const content = buildHistoryCsv(courses, events);
  const fileName = `pora-history-${new Date().toISOString().slice(0, 10)}.csv`;

  if (Platform.OS === 'web') {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    return;
  }

  const file = new File(Paths.cache, fileName);
  file.create({ overwrite: true, intermediates: true });
  file.write(content);
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Системный экспорт недоступен на этом устройстве');
  }
  await Sharing.shareAsync(file.uri, {
    dialogTitle: 'Экспорт истории «Пора»',
    mimeType: 'text/csv',
    UTI: 'public.comma-separated-values-text',
  });
}
