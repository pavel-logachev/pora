import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { sentenceCase, shortForm, titleCase } from '../../catalog/medicationCatalog';
import { describeSchedule } from '../../domain/courseSchedule';
import { toLocalDayKey } from '../../domain/localDay';
import { courseSchedule, type MedicationCourse } from '../../domain/medicationCourse';
import { formatDays, formatQuantity, stockDaysLeft } from '../../domain/stock';
import { ActionSheet } from '../../ui/ActionSheet';
import { PoraIcon, type PoraIconName } from '../../ui/PoraIcon';
import { font, radius, useStyles, useTheme, type Theme } from '../../ui/theme';

export interface CabinetScreenProps {
  courses: MedicationCourse[];
  onAdd: () => void;
  /** `stock` when the person wants to say how much is left. */
  onEdit: (course: MedicationCourse, field?: 'stock') => void;
  onTogglePause: (course: MedicationCourse) => void;
  onChangeStock: (course: MedicationCourse, quantity: number) => void;
  onDelete: (course: MedicationCourse) => void;
  now?: () => Date;
}

const months = [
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

const refillPresets = [10, 20, 30, 50];

function iconForCourse(course: MedicationCourse): PoraIconName {
  const form = `${course.form ?? ''} ${course.stockUnit ?? ''} ${course.dose}`.toLowerCase();
  if (/капл|раствор|сироп|суспенз|мл/.test(form)) return 'water-outline';
  if (/ингал|спрей|аэрозол/.test(form)) return 'spray';
  if (/шприц|ампул|инъек/.test(form)) return 'needle';
  return 'pill';
}

function formatMinutes(value: number) {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatDay(dayKey: string, withYear = false) {
  const [year, month, day] = dayKey.split('-').map(Number);
  if (!year || !month || !day) return dayKey;
  return `${day} ${months[month - 1]}${withYear ? ` ${year}` : ''}`;
}

function joinTimes(times: string[]) {
  if (times.length <= 1) return times.join('');
  return `${times.slice(0, -1).join(', ')} и ${times[times.length - 1]}`;
}

export function scheduleLine(course: MedicationCourse) {
  const schedule = courseSchedule(course);
  if (schedule.kind === 'asNeeded') return 'По необходимости, без напоминаний';
  const times = joinTimes(
    course.scheduledTimes.map(({ scheduledMinutes }) => formatMinutes(scheduledMinutes)),
  );
  return `${describeSchedule(schedule)} в ${times}`;
}

function periodLine(course: MedicationCourse, todayKey: string) {
  const thisYear = todayKey.slice(0, 4);
  const withYear = (dayKey: string) => dayKey.slice(0, 4) !== thisYear;
  if (course.endDay) {
    if (course.endDay < todayKey) {
      return `Курс завершен ${formatDay(course.endDay, withYear(course.endDay))}`;
    }
    return `До ${formatDay(course.endDay, withYear(course.endDay))} включительно`;
  }
  if (course.startDay > todayKey) {
    return `Начнется ${formatDay(course.startDay, withYear(course.startDay))}`;
  }
  return `С ${formatDay(course.startDay, withYear(course.startDay))}, без даты окончания`;
}

function catalogLine(course: MedicationCourse) {
  return [
    course.inn ? sentenceCase(course.inn) : '',
    course.form ? shortForm(course.form).toLowerCase() : '',
    course.manufacturer ? titleCase(course.manufacturer) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function CabinetScreen({
  courses,
  onAdd,
  onEdit,
  onTogglePause,
  onChangeStock,
  onDelete,
  now = () => new Date(),
}: CabinetScreenProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  // By id: the widget may lower the stock while a sheet is open.
  const [menuCourseId, setMenuCourseId] = useState<string>();
  const [refillCourseId, setRefillCourseId] = useState<string>();
  const menuCourse = courses.find(({ id }) => id === menuCourseId);
  const refillCourse = courses.find(({ id }) => id === refillCourseId);
  const [refillAmount, setRefillAmount] = useState('');
  const todayKey = toLocalDayKey(now());

  const groups = useMemo(() => {
    const isFinished = (course: MedicationCourse) =>
      course.endDay !== null && course.endDay < todayKey;
    return [
      { title: '', items: courses.filter((course) => !course.isPaused && !isFinished(course)) },
      { title: 'На паузе', items: courses.filter((course) => course.isPaused && !isFinished(course)) },
      { title: 'Завершенные курсы', items: courses.filter(isFinished) },
    ].filter(({ items }) => items.length > 0);
  }, [courses, todayKey]);

  function openRefill(course: MedicationCourse) {
    setRefillCourseId(course.id);
    setRefillAmount('');
  }

  function applyRefill(delta: number) {
    if (!refillCourse || !Number.isFinite(delta) || delta <= 0) return;
    const base = refillCourse.stockQuantity ?? 0;
    onChangeStock(refillCourse, Math.round((base + delta) * 100) / 100);
    setRefillCourseId(undefined);
    setRefillAmount('');
  }

  function submitCustomRefill() {
    const parsed = Number(refillAmount.trim().replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    applyRefill(parsed);
  }

  function renderCourse(course: MedicationCourse) {
    const lowStock =
      course.stockQuantity !== null &&
      course.lowStockThreshold !== null &&
      course.stockQuantity <= course.lowStockThreshold;
    const details = catalogLine(course);
    const daysLeft =
      course.stockQuantity !== null
        ? stockDaysLeft({
            dose: course.dose,
            schedule: courseSchedule(course),
            timesPerDay: course.scheduledTimes.length,
            stockQuantity: course.stockQuantity,
          })
        : null;
    let stockCaption = 'Списывается после каждой отметки';
    if (lowStock) {
      stockCaption = `Пора купить${daysLeft !== null ? `. Хватит на ${formatDays(daysLeft)}` : ''}`;
    } else if (daysLeft !== null) {
      stockCaption = `Хватит на ${formatDays(daysLeft)}`;
    }
    const isFinished = course.endDay !== null && course.endDay < todayKey;
    const gaugeTotal = 12;
    const filledSegments =
      course.stockQuantity === null || course.stockQuantity <= 0
        ? 0
        : daysLeft !== null
          ? Math.max(1, Math.min(gaugeTotal, Math.round((Math.min(daysLeft, 30) / 30) * gaugeTotal)))
          : Math.max(
              1,
              Math.min(
                gaugeTotal,
                Math.round(
                  (course.stockQuantity / Math.max((course.lowStockThreshold ?? 5) * 4, 20)) *
                    gaugeTotal,
                ),
              ),
            );

    return (
      <View key={course.id} style={[styles.card, course.isPaused && styles.cardPaused]}>
        <Pressable
          accessibilityHint="Открыть редактирование курса"
          accessibilityLabel={`${course.medicationName}${course.strength ? ` ${course.strength}` : ''}`}
          accessibilityRole="button"
          onPress={() => onEdit(course)}
          style={({ pressed }) => [styles.cardTop, pressed && styles.rowPressed]}
        >
          <View style={styles.cardHeader}>
            <View style={[styles.medIcon, lowStock && styles.medIconWarning]}>
              <PoraIcon
                color={lowStock ? theme.warning : theme.muted}
                name={iconForCourse(course)}
                size={20}
              />
            </View>
            <View style={styles.cardTitleBlock}>
              <Text style={styles.medicineName}>
                {course.medicationName}
                {course.strength ? (
                  <Text style={styles.medicineStrength}>{` ${course.strength}`}</Text>
                ) : null}
              </Text>
              <Text style={styles.doseText}>
                {[course.dose, course.foodRelation].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Pressable
              accessibilityLabel={`Действия с курсом ${course.medicationName}`}
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => setMenuCourseId(course.id)}
              style={({ pressed }) => [styles.menuButton, pressed && styles.pressed]}
            >
              <PoraIcon color={theme.muted} name="dots-horizontal" size={22} />
            </Pressable>
          </View>

          <View style={styles.facts}>
            <View style={styles.fact}>
              <PoraIcon color={theme.muted} name="clock-outline" size={15} />
              <Text style={styles.factText}>{scheduleLine(course)}</Text>
            </View>
            <View style={styles.fact}>
              <PoraIcon color={theme.muted} name="calendar-blank-outline" size={15} />
              <Text style={styles.factText}>
                {course.isPaused
                  ? 'Напоминания на паузе'
                  : isFinished
                    ? periodLine(course, todayKey)
                    : periodLine(course, todayKey)}
              </Text>
            </View>
          </View>
          {details ? <Text style={styles.detailsText}>{details}</Text> : null}
        </Pressable>

        <View style={styles.stockSection}>
          {course.stockQuantity !== null ? (
            <>
              <View style={styles.stockHeaderRow}>
                <Text style={[styles.stockValue, lowStock && styles.stockValueLow]}>
                  {formatQuantity(course.stockQuantity, course.stockUnit)}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.stockCaption, lowStock && styles.stockCaptionLow]}
                >
                  {stockCaption}
                </Text>
              </View>

              <View style={styles.gaugeRow}>
                {Array.from({ length: gaugeTotal }, (_, index) => {
                  const filled = index < filledSegments;
                  return (
                    <View
                      key={index}
                      style={[
                        styles.gaugeSegment,
                        filled && (lowStock ? styles.gaugeSegmentLow : styles.gaugeSegmentOk),
                      ]}
                    />
                  );
                })}
              </View>

              <View style={styles.stockActionRow}>
                <View style={styles.stockControls}>
                  <Pressable
                    accessibilityLabel={`Уменьшить остаток ${course.medicationName} на 1`}
                    accessibilityRole="button"
                    hitSlop={4}
                    onPress={() => onChangeStock(course, Math.max(0, course.stockQuantity! - 1))}
                    style={({ pressed }) => [styles.stockButton, pressed && styles.pressed]}
                  >
                    <PoraIcon color={theme.ink} name="minus" size={18} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Увеличить остаток ${course.medicationName} на 1`}
                    accessibilityRole="button"
                    hitSlop={4}
                    onPress={() => onChangeStock(course, course.stockQuantity! + 1)}
                    style={({ pressed }) => [styles.stockButton, pressed && styles.pressed]}
                  >
                    <PoraIcon color={theme.ink} name="plus" size={18} />
                  </Pressable>
                </View>

                <Pressable
                  accessibilityLabel={`Пополнить остаток ${course.medicationName}`}
                  accessibilityRole="button"
                  onPress={() => openRefill(course)}
                  style={({ pressed }) => [
                    styles.refillButton,
                    lowStock && styles.refillButtonLow,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.refillButtonText, lowStock && styles.refillButtonTextLow]}>
                    Пополнить
                  </Text>
                </Pressable>
              </View>
            </>
          ) : (
            <View style={styles.stockEmptyRow}>
              <Text style={styles.stockEmpty}>Остаток не указан</Text>
              <Pressable
                accessibilityLabel={`Указать остаток ${course.medicationName}`}
                accessibilityRole="button"
                onPress={() => onEdit(course, 'stock')}
                style={({ pressed }) => [styles.refillButton, pressed && styles.pressed]}
              >
                <Text style={styles.refillButtonText}>Указать</Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    );
  }

  const parsedCustomRefill = Number(refillAmount.trim().replace(',', '.'));
  const customRefillValid = Number.isFinite(parsedCustomRefill) && parsedCustomRefill > 0;

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>ЛИЧНЫЕ НАЗНАЧЕНИЯ</Text>
          <Text accessibilityRole="header" style={styles.title}>
            Аптечка
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Добавить лекарство"
          accessibilityRole="button"
          onPress={onAdd}
          style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
        >
          <PoraIcon color={theme.onPrimary} name="plus" size={20} />
          <Text style={styles.addButtonText}>Добавить</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {courses.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>В аптечке пока пусто</Text>
            <Text style={styles.emptyText}>
              Добавьте лекарство, время приема и запас дома. «Пора» напомнит о приеме и подскажет, когда пора в аптеку.
            </Text>
            <Pressable
              accessibilityLabel="Добавить первое лекарство в аптечку"
              accessibilityRole="button"
              onPress={onAdd}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            >
              <Text style={styles.primaryButtonText}>Добавить лекарство</Text>
            </Pressable>
          </View>
        ) : (
          groups.map((group) => (
            <View key={group.title || 'active'} style={styles.group}>
              {group.title ? <Text style={styles.groupTitle}>{group.title}</Text> : null}
              {group.items.map(renderCourse)}
            </View>
          ))
        )}
      </ScrollView>

      <ActionSheet
        actions={
          menuCourse
            ? [
                ...(menuCourse.stockQuantity !== null
                  ? [{ label: 'Пополнить остаток', onPress: () => openRefill(menuCourse) }]
                  : []),
                { label: 'Изменить курс', onPress: () => onEdit(menuCourse) },
                {
                  label: menuCourse.isPaused ? 'Возобновить напоминания' : 'Поставить на паузу',
                  onPress: () => onTogglePause(menuCourse),
                },
                { label: 'Удалить курс', tone: 'danger', onPress: () => onDelete(menuCourse) },
              ]
            : []
        }
        onClose={() => setMenuCourseId(undefined)}
        subtitle={menuCourse ? scheduleLine(menuCourse) : undefined}
        title={
          menuCourse
            ? `${menuCourse.medicationName}${menuCourse.strength ? ` ${menuCourse.strength}` : ''}`
            : ''
        }
        visible={Boolean(menuCourse)}
      />

      <ActionSheet
        actions={
          customRefillValid
            ? [
                {
                  label: `Добавить +${formatQuantity(parsedCustomRefill, refillCourse?.stockUnit)}`,
                  tone: 'primary',
                  onPress: submitCustomRefill,
                },
              ]
            : []
        }
        onClose={() => {
          setRefillCourseId(undefined);
          setRefillAmount('');
        }}
        subtitle={
          refillCourse && refillCourse.stockQuantity !== null
            ? `Сейчас осталось ${formatQuantity(refillCourse.stockQuantity, refillCourse.stockUnit)}. Выберите упаковку или введите число.`
            : undefined
        }
        title={refillCourse ? `Пополнить: ${refillCourse.medicationName}` : ''}
        visible={Boolean(refillCourse)}
      >
        <View style={styles.refillBody}>
          <View style={styles.refillPresets}>
            {refillPresets.map((amount) => (
              <Pressable
                key={amount}
                accessibilityLabel={`Добавить ${amount}`}
                accessibilityRole="button"
                onPress={() => applyRefill(amount)}
                style={({ pressed }) => [styles.refillPreset, pressed && styles.pressed]}
              >
                <Text style={styles.refillPresetText}>+{amount}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            accessibilityLabel="Свое количество для пополнения"
            keyboardType="decimal-pad"
            onChangeText={setRefillAmount}
            onSubmitEditing={submitCustomRefill}
            placeholder="Или введите свое число, например 28"
            placeholderTextColor={theme.placeholder}
            returnKeyType="done"
            style={styles.refillInput}
            value={refillAmount}
          />
        </View>
      </ActionSheet>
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
  addButton: {
    height: 40,
    paddingHorizontal: 15,
    borderRadius: 20,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 5,
    backgroundColor: theme.primary,
  },
  addButtonText: {
    color: theme.onPrimary,
    fontFamily: font,
    fontSize: 13.5,
    fontWeight: '700' as const,
  },
  content: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 108, gap: 18 },
  group: { gap: 12 },
  groupTitle: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700' as const,
    letterSpacing: 0.3,
  },
  emptyCard: {
    marginTop: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.heroBorder,
    backgroundColor: theme.hero,
    padding: 20,
  },
  emptyTitle: {
    color: theme.onHero,
    fontFamily: font,
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '800' as const,
  },
  emptyText: {
    color: theme.onHeroMuted,
    fontFamily: font,
    fontSize: 14.5,
    lineHeight: 20,
    marginTop: 6,
    marginBottom: 16,
  },
  primaryButton: {
    minHeight: 50,
    borderRadius: 13,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.onHero,
  },
  primaryButtonText: {
    color: theme.hero,
    fontFamily: font,
    fontSize: 15.5,
    fontWeight: '700' as const,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
    overflow: 'hidden' as const,
  },
  cardPaused: { opacity: 0.72 },
  cardTop: { padding: 15, paddingBottom: 13 },
  rowPressed: { backgroundColor: theme.surfaceAlt },
  cardHeader: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 11 },
  medIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  medIconWarning: {
    backgroundColor: theme.warningSoft,
  },
  cardTitleBlock: { flex: 1, minWidth: 0 },
  medicineName: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 17.5,
    lineHeight: 22,
    fontWeight: '700' as const,
  },
  medicineStrength: { color: theme.muted, fontWeight: '500' as const },
  doseText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13.5,
    lineHeight: 18,
    marginTop: 2,
    fontWeight: '500' as const,
  },
  menuButton: {
    width: 36,
    height: 36,
    marginTop: -4,
    marginRight: -6,
    borderRadius: 18,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  facts: { marginTop: 11, gap: 5 },
  fact: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 7 },
  factText: {
    flex: 1,
    color: theme.ink,
    fontFamily: font,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '500' as const,
  },
  detailsText: {
    marginTop: 8,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
  },
  stockSection: {
    borderTopWidth: 1,
    borderTopColor: theme.line,
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 10,
  },
  stockHeaderRow: {
    flexDirection: 'row' as const,
    alignItems: 'baseline' as const,
    justifyContent: 'space-between' as const,
    gap: 10,
    flexWrap: 'wrap' as const,
  },
  stockValue: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '800' as const,
    fontVariant: ['tabular-nums' as const],
  },
  stockValueLow: { color: theme.warning },
  stockCaption: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '600' as const,
  },
  stockCaptionLow: { color: theme.warning },
  gaugeRow: {
    flexDirection: 'row' as const,
    gap: 4,
  },
  gaugeSegment: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.surfaceAlt,
  },
  gaugeSegmentOk: {
    backgroundColor: theme.success,
  },
  gaugeSegmentLow: {
    backgroundColor: theme.warning,
  },
  stockActionRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 10,
  },
  stockControls: { flexDirection: 'row' as const, gap: 7 },
  stockButton: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.line,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  refillButton: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.inputLine,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  refillButtonLow: {
    borderColor: theme.scheme === 'dark' ? 'rgba(245, 165, 36, 0.35)' : 'rgba(185, 107, 0, 0.30)',
    backgroundColor: theme.warningSoft,
  },
  refillButtonText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 13.5,
    fontWeight: '700' as const,
  },
  refillButtonTextLow: {
    color: theme.warning,
  },
  stockEmptyRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 10,
  },
  stockEmpty: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13.5,
    lineHeight: 18,
  },
  refillBody: { gap: 12 },
  refillPresets: { flexDirection: 'row' as const, gap: 8 },
  refillPreset: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.line,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  refillPresetText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15.5,
    fontWeight: '800' as const,
    fontVariant: ['tabular-nums' as const],
  },
  refillInput: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.inputLine,
    paddingHorizontal: 14,
    color: theme.ink,
    backgroundColor: theme.surfaceAlt,
    fontFamily: font,
    fontSize: 15,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
});
