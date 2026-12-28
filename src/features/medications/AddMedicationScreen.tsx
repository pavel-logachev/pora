import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DateTimePicker, {
  type DateTimePickerChangeEvent,
} from '@react-native-community/datetimepicker';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  catalogSourceLabel,
  sentenceCase,
  shortForm,
  stockUnitForForm,
  suggestedDoseForForm,
  titleCase,
  type MedicationCatalogItem,
} from '../../catalog/medicationCatalog';
import {
  normalizeCourseInput,
  parseTimeList,
  type MedicationCatalogReference,
  type MedicationCourse,
  type NewMedicationCourseInput,
} from '../../domain/medicationCourse';
import {
  describeSchedule,
  normalizeSchedule,
  type CourseSchedule,
} from '../../domain/courseSchedule';
import { formatDays, formatQuantity, stockDaysLeft } from '../../domain/stock';
import { toLocalDayKey } from '../../domain/localDay';
import { ActionSheet } from '../../ui/ActionSheet';
import { PoraIcon } from '../../ui/PoraIcon';
import { font, radius, useStyles, useTheme, type Theme } from '../../ui/theme';

export type CatalogInitializationState = 'loading' | 'ready' | 'unavailable';
export type SearchCatalog = (query: string) => Promise<MedicationCatalogItem[]>;

export interface AddMedicationScreenProps {
  course?: MedicationCourse;
  now?: () => Date;
  /** Whether the bundled ЕСКЛП directory is usable. Without it the form is a plain form. */
  catalogInitializationState?: CatalogInitializationState;
  searchCatalog?: SearchCatalog;
  /** The person came to say how much is left: the form opens on that field. */
  focusStock?: boolean;
  onCancel: () => void;
  onSave: (input: NewMedicationCourseInput) => Promise<void> | void;
}

interface FieldProps {
  label: string;
  accessibilityLabel: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'decimal-pad' | 'numbers-and-punctuation';
  helper?: string;
  autoFocus?: boolean;
}

type PickerTarget =
  | { kind: 'time'; index: number; removeOnDismiss?: boolean }
  | { kind: 'start' }
  | { kind: 'end' };

interface SelectedMedicine extends MedicationCatalogReference {
  form?: string;
}

const SEARCH_DELAY_MS = 160;
const VISIBLE_SUGGESTIONS = 8;

const foodChoices = ['до еды', 'во время еды', 'после еды', 'натощак'];

const timePresets = [
  { label: 'Утро 09:00', time: '09:00' },
  { label: 'День 13:00', time: '13:00' },
  { label: 'Вечер 21:00', time: '21:00' },
];

// Stable object references so Android DateTimePicker never reopens on re-renders.
const PICKER_NEGATIVE_BUTTON = { label: 'Отмена' } as const;
const PICKER_POSITIVE_BUTTON = { label: 'Готово' } as const;

const monthNames = [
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

function minutesToTime(scheduledMinutes: number) {
  const hours = Math.floor(scheduledMinutes / 60);
  const minutes = scheduledMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function timeToDate(value: string, referenceDate: Date) {
  const [hours = 0, minutes = 0] = value.split(':').map(Number);
  return new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
    hours,
    minutes,
  );
}

function dateToTime(value: Date) {
  return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
}

function dayKeyToDate(dayKey: string) {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function formatDay(dayKey: string) {
  const [year, month, day] = dayKey.split('-').map(Number);
  return `${day} ${monthNames[month - 1]} ${year}`;
}

function suggestedTime(times: string[]) {
  return (
    ['21:00', '13:00', '18:00', '08:00', '12:00', '22:00'].find(
      (candidate) => !times.includes(candidate),
    ) ?? '09:00'
  );
}

function optionalNumber(value: string, label: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return null;
  const number = Number(normalized);
  if (!Number.isFinite(number) || number < 0) throw new Error(`Проверьте поле «${label}»`);
  return number;
}

/** «2 капсулы», or the text as it is while it is not a number yet. */
function quantityText(value: string, unit: string) {
  const quantity = Number(value.trim().replace(',', '.'));
  return Number.isFinite(quantity) ? formatQuantity(quantity, unit) : value.trim();
}

function referenceOf(course: MedicationCourse | undefined): SelectedMedicine | undefined {
  if (!course?.catalogItemUuid) return undefined;
  return {
    ...(course.form ? { form: course.form } : {}),
    ...(course.catalogSource ? { catalogSource: course.catalogSource } : {}),
    ...(course.catalogVersion ? { catalogVersion: course.catalogVersion } : {}),
    catalogItemUuid: course.catalogItemUuid,
    ...(course.catalogItemCode ? { catalogItemCode: course.catalogItemCode } : {}),
    ...(course.inn ? { inn: course.inn } : {}),
    ...(course.registrationNumber ? { registrationNumber: course.registrationNumber } : {}),
    ...(course.manufacturer ? { manufacturer: course.manufacturer } : {}),
  };
}

const defaultStockUnit = 'таблеток';

/** What the directory entry itself puts into the form, next to the name. */
function fieldsOf({ dosage, form }: { dosage?: string; form?: string }) {
  return {
    strength: dosage ?? '',
    dose: suggestedDoseForForm(form ?? '') ?? '',
    unit: stockUnitForForm(form ?? '') ?? defaultStockUnit,
  };
}

function strengthHelper(form = '') {
  switch (shortForm(form)) {
    case '':
    case 'таблетки':
      return 'Сколько вещества в одной таблетке, как на упаковке';
    case 'капсулы':
      return 'Сколько вещества в одной капсуле, как на упаковке';
    default:
      return 'Как на упаковке';
  }
}

function hasExtras(course: MedicationCourse) {
  return Boolean(
    course.foodRelation || course.schedule || course.endDay || course.stockQuantity !== null,
  );
}

type ScheduleChoiceId = 'daily' | 'weekdays' | 'everyOther' | 'interval' | 'cycle' | 'asNeeded';

const scheduleChoices: { id: ScheduleChoiceId; label: string }[] = [
  { id: 'daily', label: 'Каждый день' },
  { id: 'weekdays', label: 'По дням недели' },
  { id: 'everyOther', label: 'Через день' },
  { id: 'interval', label: 'Раз в N дней' },
  { id: 'cycle', label: 'Курс с перерывом' },
  { id: 'asNeeded', label: 'По необходимости' },
];

const weekdayChoices = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const weekdayNames = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
];
const unitChoices = ['таблеток', 'капсул', 'мл', 'доз', 'ампул', 'пакетиков'];

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={styles.stepper}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperControls}>
        <Pressable
          accessibilityLabel={`${label}: меньше`}
          accessibilityRole="button"
          disabled={value <= min}
          hitSlop={4}
          onPress={() => onChange(Math.max(min, value - 1))}
          style={({ pressed }) => [
            styles.stepperButton,
            value <= min && styles.stepperDisabled,
            pressed && styles.pressed,
          ]}
        >
          <PoraIcon color={theme.ink} name="minus" size={18} />
        </Pressable>
        <Text accessibilityLabel={`${label}: ${value}`} style={styles.stepperValue}>
          {value}
        </Text>
        <Pressable
          accessibilityLabel={`${label}: больше`}
          accessibilityRole="button"
          disabled={value >= max}
          hitSlop={4}
          onPress={() => onChange(Math.min(max, value + 1))}
          style={({ pressed }) => [
            styles.stepperButton,
            value >= max && styles.stepperDisabled,
            pressed && styles.pressed,
          ]}
        >
          <PoraIcon color={theme.ink} name="plus" size={18} />
        </Pressable>
      </View>
    </View>
  );
}

function Field({
  label,
  accessibilityLabel,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  helper,
  autoFocus,
}: FieldProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={accessibilityLabel}
        autoCorrect={false}
        autoFocus={autoFocus}
        keyboardType={keyboardType}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.placeholder}
        style={styles.input}
        value={value}
      />
      {helper ? <Text style={styles.helper}>{helper}</Text> : null}
    </View>
  );
}

function suggestionDetails(item: MedicationCatalogItem): string {
  return [sentenceCase(item.inn), item.dosage, shortForm(item.form)]
    .filter(Boolean)
    .join(' · ');
}

export function AddMedicationScreen({
  course,
  now = () => new Date(),
  catalogInitializationState = 'unavailable',
  searchCatalog,
  focusStock = false,
  onCancel,
  onSave,
}: AddMedicationScreenProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [confirmDefault, setConfirmDefault] = useState(false);
  const [scheduleTouched, setScheduleTouched] = useState(Boolean(course));
  const [referenceDate] = useState(now);
  const [medicationName, setMedicationName] = useState(course?.medicationName ?? '');
  const [strength, setStrength] = useState(course?.strength ?? '');
  const [dose, setDose] = useState(course?.dose ?? '');
  const [foodRelation, setFoodRelation] = useState(course?.foodRelation ?? '');
  const [selected, setSelected] = useState<SelectedMedicine | undefined>(() => referenceOf(course));
  /** What the form has filled in for the medicine chosen last. It goes when another one is chosen. */
  const filled = useRef(fieldsOf({ dosage: selected && strength, form: selected?.form }));
  const [suggestions, setSuggestions] = useState<MedicationCatalogItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const searchSequence = useRef(0);
  const scrollRef = useRef<ScrollView>(null);
  const timesY = useRef(0);
  // Карточка, которой касаются, стоит на месте, даже если соседняя сверху стала короче или выше.
  const [touchedCard, setTouchedCard] = useState(0);
  const moreY = useRef(0);
  const stockY = useRef(0);
  const [times, setTimes] = useState<string[]>(() =>
    course
      ? course.scheduledTimes.map(({ scheduledMinutes }) => minutesToTime(scheduledMinutes))
      : ['09:00'],
  );
  const [startDay, setStartDay] = useState(
    course?.startDay ?? toLocalDayKey(referenceDate),
  );
  const [endDay, setEndDay] = useState(course?.endDay ?? '');
  const initialSchedule = normalizeSchedule(course?.schedule);
  const [scheduleKind, setScheduleKind] = useState<CourseSchedule['kind']>(initialSchedule.kind);
  const [weekdays, setWeekdays] = useState<number[]>(
    initialSchedule.kind === 'weekdays' ? initialSchedule.weekdays : [1, 3, 5],
  );
  const [everyDays, setEveryDays] = useState(
    initialSchedule.kind === 'interval' ? initialSchedule.everyDays : 2,
  );
  const [onDays, setOnDays] = useState(initialSchedule.kind === 'cycle' ? initialSchedule.onDays : 21);
  const [offDays, setOffDays] = useState(initialSchedule.kind === 'cycle' ? initialSchedule.offDays : 7);
  const [stockQuantity, setStockQuantity] = useState(
    course?.stockQuantity === null || course?.stockQuantity === undefined
      ? ''
      : String(course.stockQuantity),
  );
  const [stockUnit, setStockUnit] = useState(course?.stockUnit ?? defaultStockUnit);
  const [lowStockThreshold, setLowStockThreshold] = useState(
    course?.lowStockThreshold === null || course?.lowStockThreshold === undefined
      ? '5'
      : String(course.lowStockThreshold),
  );
  // A new medicine starts with what a reminder cannot do without. What is already filled in is not hidden.
  const [moreOpen, setMoreOpen] = useState(() => focusStock || Boolean(course && hasExtras(course)));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>();

  useEffect(() => {
    if (!focusStock) return;
    const reveal = () =>
      scrollRef.current?.scrollTo({ y: moreY.current + stockY.current - 12, animated: true });
    // Once the form has its height, and again when the keyboard has come up over the field.
    const timer = setTimeout(reveal, 100);
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      shown.remove();
      reveal();
    });
    return () => {
      clearTimeout(timer);
      shown.remove();
    };
  }, [focusStock]);

  const catalogReady = catalogInitializationState === 'ready' && Boolean(searchCatalog);
  const query = medicationName.trim();

  useEffect(() => {
    if (!catalogReady || !searchCatalog || !suggestionsOpen || query.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    const sequence = ++searchSequence.current;
    setSearching(true);
    const timer = setTimeout(() => {
      searchCatalog(query).then(
        (items) => {
          if (sequence !== searchSequence.current) return;
          setSuggestions(items);
          setSearching(false);
        },
        () => {
          if (sequence !== searchSequence.current) return;
          setSuggestions([]);
          setSearching(false);
        },
      );
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [catalogReady, query, searchCatalog, suggestionsOpen]);

  function changeName(value: string) {
    setMedicationName(value);
    setSuggestionsOpen(true);
    if (selected) setSelected(undefined);
  }

  function chooseSuggestion(item: MedicationCatalogItem) {
    setMedicationName(item.tradeName);
    // What was filled in for the previous medicine gives way, what was typed by hand stays.
    const previous = filled.current;
    const next = fieldsOf(item);
    filled.current = next;
    if (next.strength || strength === previous.strength) setStrength(next.strength);
    if (!dose.trim() || dose === previous.dose) setDose(next.dose);
    if (!stockQuantity.trim() || stockUnit === previous.unit) setStockUnit(next.unit);
    const form = sentenceCase(item.form);
    setSelected({
      ...(form ? { form } : {}),
      catalogSource: 'esklp',
      catalogVersion: item.catalogVersion,
      catalogItemUuid: item.sourceUuid,
      catalogItemCode: item.sourceCode,
      ...(item.inn ? { inn: item.inn } : {}),
      ...(item.registrationNumber ? { registrationNumber: item.registrationNumber } : {}),
      ...(item.manufacturer ? { manufacturer: item.manufacturer } : {}),
    });
    setSuggestionsOpen(false);
    setSuggestions([]);
    setError(undefined);
    Keyboard.dismiss();
  }

  // Memoize picker Date values so Android's native dialog never resets its wheels on re-renders.
  const activeTimeString =
    pickerTarget?.kind === 'time' ? (times[pickerTarget.index] ?? '09:00') : '';
  const pickerDate = useMemo(() => {
    if (!pickerTarget) return undefined;
    if (pickerTarget.kind === 'time') {
      return timeToDate(activeTimeString, referenceDate);
    }
    return dayKeyToDate(pickerTarget.kind === 'start' ? startDay : endDay || startDay);
  }, [activeTimeString, endDay, pickerTarget, referenceDate, startDay]);

  const pickerMinDate = useMemo(
    () => (pickerTarget?.kind === 'end' ? dayKeyToDate(startDay) : undefined),
    [pickerTarget?.kind, startDay],
  );

  function selectPickerValue(
    _event: DateTimePickerChangeEvent,
    selectedDate: Date,
  ) {
    if (!pickerTarget) return;
    setScheduleTouched(true);
    if (pickerTarget.kind === 'time') {
      setTimes((current) =>
        current.map((time, index) =>
          index === pickerTarget.index ? dateToTime(selectedDate) : time,
        ),
      );
    } else {
      const dayKey = toLocalDayKey(selectedDate);
      if (pickerTarget.kind === 'start') {
        setStartDay(dayKey);
        if (endDay && endDay < dayKey) setEndDay('');
      } else {
        setEndDay(dayKey);
      }
    }
    if (Platform.OS === 'android') setPickerTarget(undefined);
  }

  function addTime() {
    setScheduleTouched(true);
    setTimes((current) => {
      const next = [...current, suggestedTime(current)];
      setPickerTarget({
        kind: 'time',
        index: next.length - 1,
        removeOnDismiss: true,
      });
      return next;
    });
  }

  function toggleTimePreset(presetTime: string) {
    setScheduleTouched(true);
    setTimes((current) => {
      if (current.includes(presetTime)) {
        return current.length > 1 ? current.filter((item) => item !== presetTime) : current;
      }
      return [...current, presetTime].sort();
    });
  }

  function dismissPicker() {
    if (pickerTarget?.kind === 'time' && pickerTarget.removeOnDismiss) {
      setTimes((current) =>
        current.filter((_, index) => index !== pickerTarget.index),
      );
    }
    setPickerTarget(undefined);
  }

  const pickerHandlers = useRef({ select: selectPickerValue, dismiss: dismissPicker });
  pickerHandlers.current = { select: selectPickerValue, dismiss: dismissPicker };
  const onPickerValueChange = useCallback(
    (event: DateTimePickerChangeEvent, selectedDate: Date) =>
      pickerHandlers.current.select(event, selectedDate),
    [],
  );
  const onPickerDismiss = useCallback(() => pickerHandlers.current.dismiss(), []);

  function removeTime(index: number) {
    setScheduleTouched(true);
    setPickerTarget(undefined);
    setTimes((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  function currentSchedule(): CourseSchedule {
    switch (scheduleKind) {
      case 'weekdays':
        return normalizeSchedule({ kind: 'weekdays', weekdays });
      case 'interval':
        return { kind: 'interval', everyDays };
      case 'cycle':
        return { kind: 'cycle', onDays, offDays };
      case 'asNeeded':
        return { kind: 'asNeeded' };
      default:
        return { kind: 'daily' };
    }
  }

  const activeChoice: ScheduleChoiceId =
    scheduleKind === 'interval' ? (everyDays === 2 ? 'everyOther' : 'interval') : scheduleKind;

  function chooseSchedule(id: ScheduleChoiceId) {
    setScheduleTouched(true);
    if (id === 'everyOther') {
      setScheduleKind('interval');
      setEveryDays(2);
    } else if (id === 'interval') {
      setScheduleKind('interval');
      setEveryDays((current) => (current < 3 ? 3 : current));
    } else {
      setScheduleKind(id);
    }
  }

  function toggleWeekday(day: number) {
    setScheduleTouched(true);
    setWeekdays((current) =>
      current.includes(day)
        ? current.filter((item) => item !== day)
        : [...current, day].sort((left, right) => left - right),
    );
  }

  async function submit(defaultTimeConfirmed = false) {
    if (saving) return;
    Keyboard.dismiss();
    setError(undefined);
    let checkingExtras = true;
    try {
      if (scheduleKind === 'weekdays' && weekdays.length === 0) {
        throw new Error('Выберите хотя бы один день недели');
      }
      const schedule = currentSchedule();
      const stock = {
        stockQuantity: optionalNumber(stockQuantity, 'Сколько осталось'),
        stockUnit,
        lowStockThreshold: optionalNumber(lowStockThreshold, 'Напомнить купить, когда останется'),
      };
      checkingExtras = false;
      const input = normalizeCourseInput({
        medicationName,
        strength,
        dose,
        foodRelation,
        ...selected,
        startDay: startDay.trim(),
        endDay: endDay.trim() || null,
        schedule,
        scheduledMinutes: schedule.kind === 'asNeeded' ? [] : parseTimeList(times.join(', ')),
        ...stock,
      });
      if (
        !course &&
        !scheduleTouched &&
        !defaultTimeConfirmed &&
        scheduleKind === 'daily' &&
        times.length === 1 &&
        times[0] === '09:00'
      ) {
        setConfirmDefault(true);
        return;
      }
      setSaving(true);
      await onSave(input);
    } catch (caught) {
      // The person has to see the field that is wrong.
      if (checkingExtras) setMoreOpen(true);
      setError(caught instanceof Error ? caught.message : 'Не удалось сохранить курс');
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    } finally {
      setSaving(false);
    }
  }

  function toggleMore() {
    Keyboard.dismiss();
    setMoreOpen(!moreOpen);
    if (!moreOpen) {
      // The block opens below the edge of the screen: bring it up once it has its height.
      setTimeout(() => scrollRef.current?.scrollTo({ y: moreY.current - 4, animated: true }), 50);
    }
  }

  const moreSummary =
    [
      foodRelation.trim(),
      scheduleKind === 'daily' ? '' : describeSchedule(currentSchedule()).toLowerCase(),
      startDay > toLocalDayKey(referenceDate) ? `с ${formatDay(startDay)}` : '',
      endDay ? `до ${formatDay(endDay)}` : '',
      stockQuantity.trim() ? `дома ${quantityText(stockQuantity, stockUnit)}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Связь с едой, дни приема, срок курса, остаток';

  const forecast = useMemo(() => {
    const quantity = Number(stockQuantity.replace(',', '.'));
    if (!stockQuantity.trim() || !Number.isFinite(quantity) || scheduleKind === 'asNeeded') return null;
    return stockDaysLeft({
      dose,
      schedule: currentSchedule(),
      timesPerDay: times.length,
      stockQuantity: quantity,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dose, everyDays, offDays, onDays, scheduleKind, stockQuantity, times.length, weekdays]);

  const showSuggestionList =
    catalogReady && suggestionsOpen && !selected && query.length >= 2;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Закрыть добавление лекарства"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onCancel}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <PoraIcon color={theme.ink} name="arrow-left" size={22} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>{course ? 'РЕДАКТИРОВАНИЕ' : 'НОВЫЙ КУРС'}</Text>
          <Text style={styles.title}>
            {course ? 'Изменить лекарство' : 'Добавить лекарство'}
          </Text>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        maintainVisibleContentPosition={{ minIndexForVisible: touchedCard }}
        showsVerticalScrollIndicator={false}
      >
        <View onTouchStart={() => setTouchedCard(0)} style={styles.card}>
          <Field
            accessibilityLabel="Название лекарства"
            label="Название лекарства *"
            onChangeText={changeName}
            placeholder="Например, Микардис"
            value={medicationName}
          />

          {catalogInitializationState === 'loading' && !selected ? (
            <Text style={styles.catalogHint}>Подключаем справочник ЕСКЛП…</Text>
          ) : null}
          {catalogInitializationState === 'unavailable' && !selected ? (
            <Text style={styles.catalogHint}>
              Справочник ЕСКЛП не открылся. Название можно ввести вручную.
            </Text>
          ) : null}
          {catalogReady && !selected && !showSuggestionList ? (
            <View style={styles.catalogHintRow}>
              <PoraIcon color={theme.primaryInk} name="magnify" size={15} />
              <Text style={styles.catalogHintInline}>
                Поиск по справочнику ЕСКЛП или ввод вручную
              </Text>
            </View>
          ) : null}

          {showSuggestionList ? (
            <View style={styles.suggestions}>
              <Text style={styles.suggestionsTitle}>Подсказки ЕСКЛП</Text>
              {searching && suggestions.length === 0 ? (
                <Text style={styles.suggestionsEmpty}>Ищем в ЕСКЛП…</Text>
              ) : null}
              {!searching && suggestions.length === 0 ? (
                <Text style={styles.suggestionsEmpty}>
                  В ЕСКЛП ничего не найдено. Название можно оставить вручную.
                </Text>
              ) : null}
              {suggestions.slice(0, VISIBLE_SUGGESTIONS).map((item) => (
                <Pressable
                  accessibilityLabel={`Выбрать лекарство: ${item.tradeName}, ${item.dosage || 'без дозировки'}, ${item.form ? sentenceCase(item.form) : 'форма не указана'}`}
                  accessibilityRole="button"
                  key={item.sourceUuid}
                  onPress={() => chooseSuggestion(item)}
                  style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]}
                >
                  <View style={styles.suggestionCopy}>
                    <Text numberOfLines={1} style={styles.suggestionName}>
                      {item.tradeName}
                    </Text>
                    <Text numberOfLines={2} style={styles.suggestionMeta}>
                      {suggestionDetails(item) || 'без дозировки'}
                    </Text>
                  </View>
                </Pressable>
              ))}
              {suggestions.length > VISIBLE_SUGGESTIONS ? (
                <Text style={styles.suggestionsMore}>Показаны лучшие совпадения, уточните название</Text>
              ) : null}
              <Text style={styles.source}>
                Источник: {catalogSourceLabel(suggestions[0]?.catalogVersion ?? '')}
              </Text>
            </View>
          ) : null}

          {selected ? (
            <View style={styles.selected}>
              <View style={styles.selectedIcon}>
                <PoraIcon color={theme.onPrimary} name="check" size={15} />
              </View>
              <View style={styles.selectedCopy}>
                <Text style={styles.selectedTitle}>Из справочника ЕСКЛП</Text>
                <Text style={styles.selectedMeta}>
                  {[
                    selected.inn ? sentenceCase(selected.inn) : '',
                    selected.form ? shortForm(selected.form) : '',
                    selected.manufacturer ? titleCase(selected.manufacturer) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Запись справочника'}
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Не использовать подсказку из справочника"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setSelected(undefined)}
                style={({ pressed }) => [styles.selectedClear, pressed && styles.pressed]}
              >
                <PoraIcon color={theme.muted} name="close" size={18} />
              </Pressable>
            </View>
          ) : null}

          <Field
            accessibilityLabel="Дозировка препарата"
            helper={strengthHelper(selected?.form)}
            label="Дозировка"
            onChangeText={setStrength}
            placeholder="Например, 40 мг"
            value={strength}
          />
          <Field
            accessibilityLabel="Количество за один прием"
            label="За один прием *"
            onChangeText={setDose}
            placeholder="Например, 1 таблетка"
            value={dose}
          />
          {scheduleKind === 'asNeeded' ? (
            <View style={styles.pickerGroup}>
              <Text style={styles.label}>Время приема</Text>
              <Text style={styles.scheduleHint}>По необходимости, без напоминаний</Text>
            </View>
          ) : (
            <View
              onLayout={(event) => {
                timesY.current = event.nativeEvent.layout.y;
              }}
              style={styles.pickerGroup}
            >
              <Text style={styles.label}>Время приема</Text>
              <View style={styles.chipsTight}>
                {timePresets.map((preset) => {
                  const active = times.includes(preset.time);
                  return (
                    <Pressable
                      accessibilityLabel={`Быстрый выбор: ${preset.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      key={preset.time}
                      onPress={() => toggleTimePreset(preset.time)}
                      style={({ pressed }) => [
                        styles.chip,
                        styles.presetChip,
                        active && styles.chipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.timeList}>
                {times.map((time, index) => (
                  <View key={`slot-${index}`} style={styles.timeRow}>
                    <Pressable
                      accessibilityLabel={`Выбрать время: ${time}`}
                      accessibilityRole="button"
                      onPress={() => setPickerTarget({ kind: 'time', index })}
                      style={({ pressed }) => [
                        styles.pickerButton,
                        styles.timePickerButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.pickerIconTile}>
                        <PoraIcon color={theme.primaryInk} name="clock-outline" size={20} />
                      </View>
                      <View style={styles.pickerCopy}>
                        <Text style={styles.pickerCaption}>Прием {index + 1}</Text>
                        <Text style={styles.timeValue}>{time}</Text>
                      </View>
                      <Text style={styles.changeText}>Изменить</Text>
                    </Pressable>
                    {times.length > 1 ? (
                      <Pressable
                        accessibilityLabel={`Удалить время: ${time}`}
                        accessibilityRole="button"
                        hitSlop={6}
                        onPress={() => removeTime(index)}
                        style={({ pressed }) => [
                          styles.removeTimeButton,
                          pressed && styles.pressed,
                        ]}
                      >
                        <PoraIcon color={theme.danger} name="close" size={18} />
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>

              <Pressable
                accessibilityLabel="Добавить время приема"
                accessibilityRole="button"
                onPress={addTime}
                style={({ pressed }) => [styles.addTimeButton, pressed && styles.pressed]}
              >
                <PoraIcon color={theme.primaryInk} name="plus" size={18} />
                <Text style={styles.addTimeText}>Добавить другое время</Text>
              </Pressable>
            </View>
          )}
        </View>

        <View
          onLayout={(event) => {
            moreY.current = event.nativeEvent.layout.y;
          }}
          onTouchStart={() => setTouchedCard(1)}
          style={styles.card}
        >
          <Pressable
            accessibilityHint={moreOpen ? 'Свернуть' : 'Развернуть'}
            accessibilityLabel={`Дополнительно: ${moreSummary}`}
            accessibilityRole="button"
            accessibilityState={{ expanded: moreOpen }}
            onPress={toggleMore}
            style={({ pressed }) => [styles.moreHeader, pressed && styles.pressed]}
          >
            <View style={styles.pickerCopy}>
              <Text style={styles.cardTitle}>Дополнительно</Text>
              <Text style={styles.helper}>{moreSummary}</Text>
            </View>
            <PoraIcon color={theme.muted} name={moreOpen ? 'chevron-up' : 'chevron-down'} size={24} />
          </Pressable>

          {moreOpen ? (
            <>
              <Field
                accessibilityLabel="Связь с едой"
                label="Связь с едой"
                onChangeText={setFoodRelation}
                placeholder="Например, после завтрака"
                value={foodRelation}
              />
              <View style={styles.chips}>
                {foodChoices.map((choice) => {
                  const active = foodRelation.trim().toLowerCase() === choice;
                  return (
                    <Pressable
                      accessibilityLabel={`Связь с едой: ${choice}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      key={choice}
                      onPress={() => setFoodRelation(active ? '' : choice)}
                      style={({ pressed }) => [
                        styles.chip,
                        active && styles.chipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {choice}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.scheduleDivider} />

              <View style={styles.pickerGroup}>
                <Text style={styles.label}>Как часто</Text>
                <View style={styles.chipsTight}>
                  {scheduleChoices.map(({ id, label }) => {
                    const active = activeChoice === id;
                    return (
                      <Pressable
                        accessibilityLabel={`Как часто: ${label}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        key={id}
                        onPress={() => chooseSchedule(id)}
                        style={({ pressed }) => [
                          styles.chip,
                          active && styles.chipActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>

                {scheduleKind === 'weekdays' ? (
                  <View style={styles.weekdayRow}>
                    {weekdayChoices.map((label, index) => {
                      const day = index + 1;
                      const active = weekdays.includes(day);
                      return (
                        <Pressable
                          accessibilityLabel={`${weekdayNames[index]}${active ? ', выбран' : ''}`}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: active }}
                          key={label}
                          onPress={() => toggleWeekday(day)}
                          style={({ pressed }) => [
                            styles.weekday,
                            active && styles.weekdayActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={[styles.weekdayText, active && styles.weekdayTextActive]}>
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                {activeChoice === 'interval' ? (
                  <Stepper
                    label="Раз в сколько дней"
                    max={60}
                    min={3}
                    onChange={(next) => {
                      setScheduleTouched(true);
                      setEveryDays(next);
                    }}
                    value={everyDays}
                  />
                ) : null}

                {scheduleKind === 'cycle' ? (
                  <View style={styles.stepperGroup}>
                    <Stepper
                      label="Дней приема"
                      max={365}
                      min={1}
                      onChange={(next) => {
                        setScheduleTouched(true);
                        setOnDays(next);
                      }}
                      value={onDays}
                    />
                    <Stepper
                      label="Дней перерыва"
                      max={365}
                      min={1}
                      onChange={(next) => {
                        setScheduleTouched(true);
                        setOffDays(next);
                      }}
                      value={offDays}
                    />
                  </View>
                ) : null}

                {scheduleKind !== 'daily' ? (
                  <Text style={styles.scheduleHint}>
                    {scheduleKind === 'asNeeded'
                      ? 'Без напоминаний. Отмечайте прием на главном экране, когда он был.'
                      : `${describeSchedule(currentSchedule())}, отсчет от даты начала.`}
                  </Text>
                ) : null}
              </View>

              <View style={styles.scheduleDivider} />

              <View style={styles.pickerGroup}>
                <Text style={styles.label}>Период курса</Text>
                <Pressable
                  accessibilityLabel={`Выбрать дату начала: ${startDay}`}
                  accessibilityRole="button"
                  onPress={() => setPickerTarget({ kind: 'start' })}
                  style={({ pressed }) => [styles.pickerButton, pressed && styles.pressed]}
                >
                  <View style={styles.pickerIconTile}>
                    <PoraIcon color={theme.primaryInk} name="calendar-start" size={20} />
                  </View>
                  <View style={styles.pickerCopy}>
                    <Text style={styles.pickerCaption}>Начало</Text>
                    <Text style={styles.dateValue}>{formatDay(startDay)}</Text>
                  </View>
                  <Text style={styles.changeText}>Изменить</Text>
                </Pressable>

                {endDay ? (
                  <View style={styles.timeRow}>
                    <Pressable
                      accessibilityLabel={`Выбрать дату окончания: ${endDay}`}
                      accessibilityRole="button"
                      onPress={() => setPickerTarget({ kind: 'end' })}
                      style={({ pressed }) => [
                        styles.pickerButton,
                        styles.timePickerButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.pickerIconTile}>
                        <PoraIcon color={theme.primaryInk} name="calendar-end" size={20} />
                      </View>
                      <View style={styles.pickerCopy}>
                        <Text style={styles.pickerCaption}>Окончание</Text>
                        <Text style={styles.dateValue}>{formatDay(endDay)}</Text>
                      </View>
                      <Text style={styles.changeText}>Изменить</Text>
                    </Pressable>
                    <Pressable
                      accessibilityLabel="Убрать дату окончания"
                      accessibilityRole="button"
                      hitSlop={6}
                      onPress={() => setEndDay('')}
                      style={({ pressed }) => [
                        styles.removeTimeButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <PoraIcon color={theme.danger} name="close" size={18} />
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    accessibilityLabel="Добавить дату окончания"
                    accessibilityRole="button"
                    onPress={() => setPickerTarget({ kind: 'end' })}
                    style={({ pressed }) => [
                      styles.optionalDateButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <PoraIcon color={theme.primaryInk} name="calendar-plus" size={19} />
                    <View style={styles.pickerCopy}>
                      <Text style={styles.optionalDateTitle}>Добавить дату окончания</Text>
                      <Text style={styles.helper}>Не нужна, если курс постоянный</Text>
                    </View>
                  </Pressable>
                )}
              </View>

              <View style={styles.scheduleDivider} />

              <Text
                onLayout={(event) => {
                  stockY.current = event.nativeEvent.layout.y;
                }}
                style={styles.cardTitle}
              >
                Остаток дома
              </Text>
              <Field
                accessibilityLabel="Остаток"
                autoFocus={focusStock}
                keyboardType="decimal-pad"
                label="Сколько осталось"
                onChangeText={setStockQuantity}
                placeholder="Например, 28"
                value={stockQuantity}
              />
              <View style={styles.chipsTight}>
                {(stockUnit.trim() && !unitChoices.includes(stockUnit.trim().toLowerCase())
                  ? [...unitChoices, stockUnit.trim().toLowerCase()]
                  : unitChoices
                ).map((unit) => {
                  const active = stockUnit.trim().toLowerCase() === unit;
                  return (
                    <Pressable
                      accessibilityLabel={`Единица: ${unit}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      key={unit}
                      onPress={() => setStockUnit(unit)}
                      style={({ pressed }) => [
                        styles.chip,
                        active && styles.chipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{unit}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {forecast !== null ? (
                <View style={styles.forecastPill}>
                  <PoraIcon color={theme.success} name="calendar-clock" size={16} />
                  <Text style={styles.forecast}>
                    Хватит примерно на {formatDays(forecast)}
                  </Text>
                </View>
              ) : (
                <Text style={styles.scheduleHint}>
                  Остаток уменьшается сам после каждой отметки о приеме.
                </Text>
              )}
              <Field
                accessibilityLabel="Предупредить при остатке"
                keyboardType="decimal-pad"
                label="Напомнить купить, когда останется"
                helper={stockUnit.trim() ? `Столько ${stockUnit.trim()} или меньше` : undefined}
                onChangeText={setLowStockThreshold}
                placeholder="5"
                value={lowStockThreshold}
              />
            </>
          ) : null}
        </View>

        <Text style={styles.notice}>
          Запишите назначение врача. Приложение не меняет дозировку и не дает медицинских рекомендаций.
        </Text>

        {error ? (
          <View accessibilityLiveRegion="polite" style={styles.errorBox}>
            <PoraIcon color={theme.danger} name="alert-circle-outline" size={20} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}
      </ScrollView>

      {pickerTarget && pickerDate && Platform.OS !== 'web' ? (
        <View style={Platform.OS === 'ios' ? styles.inlinePicker : undefined}>
          <DateTimePicker
            display="spinner"
            is24Hour
            minimumDate={pickerMinDate}
            mode={pickerTarget.kind === 'time' ? 'time' : 'date'}
            negativeButton={PICKER_NEGATIVE_BUTTON}
            onDismiss={onPickerDismiss}
            onValueChange={onPickerValueChange}
            positiveButton={PICKER_POSITIVE_BUTTON}
            testID="native-date-time-picker"
            value={pickerDate}
          />
          {Platform.OS === 'ios' ? (
            <Pressable
              accessibilityLabel="Закрыть выбор даты и времени"
              accessibilityRole="button"
              onPress={() => setPickerTarget(undefined)}
              style={styles.pickerDoneButton}
            >
              <Text style={styles.pickerDoneText}>Готово</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.footer, { paddingBottom: Math.max(14, insets.bottom + 4) }]}>
        <Pressable
          accessibilityLabel={course ? 'Сохранить изменения' : 'Добавить в аптечку'}
          accessibilityRole="button"
          accessibilityState={{ disabled: saving }}
          disabled={saving}
          onPress={() => void submit()}
          style={({ pressed }) => [
            styles.saveButton,
            saving && styles.saveButtonDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.saveText}>
            {saving
              ? 'Сохраняем…'
              : course
                ? 'Сохранить изменения'
                : 'Добавить в аптечку'}
          </Text>
        </Pressable>
      </View>

      <ActionSheet
        actions={[
          { label: 'Да, в 09:00', tone: 'primary', onPress: () => void submit(true) },
          {
            label: 'Изменить время',
            onPress: () =>
              scrollRef.current?.scrollTo({ y: timesY.current, animated: true }),
          },
        ]}
        onClose={() => setConfirmDefault(false)}
        subtitle="Время 09:00 выбрано по умолчанию. Сверьте его с назначением врача."
        title="Напоминать каждый день в 09:00?"
        visible={confirmDefault}
      />
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: Theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.bg,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.line,
  },
  headerCopy: {
    flex: 1,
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
    marginTop: 1,
    color: theme.ink,
    fontFamily: font,
    fontSize: 24,
    lineHeight: 29,
    fontWeight: '800' as const,
    letterSpacing: -0.5,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 24,
    gap: 14,
  },
  notice: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 4,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
    padding: 16,
    gap: 14,
  },
  cardTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '800' as const,
    letterSpacing: -0.2,
  },
  field: {
    gap: 6,
  },
  label: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700' as const,
  },
  input: {
    minHeight: 50,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.inputLine,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: theme.ink,
    backgroundColor: theme.surfaceAlt,
    fontFamily: font,
    fontSize: 15,
  },
  changeText: {
    color: theme.primaryInk,
    fontFamily: font,
    fontSize: 14,
    fontWeight: '700' as const,
  },
  helper: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 17,
  },
  catalogHintRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    marginTop: -6,
  },
  catalogHintInline: {
    flexShrink: 1,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
  },
  catalogHint: {
    flexShrink: 1,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
    marginTop: -6,
  },
  suggestions: {
    marginTop: -4,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surfaceAlt,
    overflow: 'hidden' as const,
  },
  suggestionsTitle: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 4,
    color: theme.primaryInk,
    fontFamily: font,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '800' as const,
    letterSpacing: 0.6,
  },
  suggestionsEmpty: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
  },
  suggestion: {
    minHeight: 54,
    paddingHorizontal: 14,
    paddingVertical: 9,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: theme.line,
  },
  suggestionCopy: {
    flex: 1,
    minWidth: 0,
  },
  suggestionName: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  suggestionMeta: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
  },
  suggestionsMore: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
    borderTopWidth: 1,
    borderTopColor: theme.line,
  },
  source: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
    borderTopWidth: 1,
    borderTopColor: theme.line,
  },
  selected: {
    marginTop: -4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.line,
    padding: 12,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    backgroundColor: theme.successSoft,
  },
  selectedIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.success,
  },
  selectedCopy: {
    flex: 1,
    minWidth: 0,
  },
  selectedTitle: {
    color: theme.success,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700' as const,
  },
  selectedMeta: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 16,
  },
  selectedClear: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  chips: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 8,
    marginTop: -4,
  },
  chip: {
    minHeight: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.line,
    paddingHorizontal: 13,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  // Утро, день и вечер стоят одной строкой и на узком телефоне.
  presetChip: {
    flexGrow: 1,
    paddingHorizontal: 6,
    alignItems: 'center' as const,
  },
  chipActive: {
    borderColor: theme.primary,
    backgroundColor: theme.primary,
  },
  chipText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    fontWeight: '600' as const,
  },
  chipTextActive: {
    color: theme.onPrimary,
    fontWeight: '700' as const,
  },
  chipsTight: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 8,
  },
  weekdayRow: {
    flexDirection: 'row' as const,
    gap: 6,
  },
  weekday: {
    flex: 1,
    height: 42,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  weekdayActive: {
    backgroundColor: theme.primary,
  },
  weekdayText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    fontWeight: '700' as const,
  },
  weekdayTextActive: {
    color: theme.onPrimary,
  },
  stepperGroup: {
    gap: 8,
  },
  stepper: {
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: theme.surfaceAlt,
    paddingLeft: 14,
    paddingRight: 6,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
  },
  stepperLabel: {
    flex: 1,
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600' as const,
  },
  stepperControls: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
  },
  stepperButton: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surface,
  },
  stepperDisabled: {
    opacity: 0.38,
  },
  stepperValue: {
    minWidth: 38,
    textAlign: 'center' as const,
    color: theme.ink,
    fontFamily: font,
    fontSize: 17,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  forecastPill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: theme.successSoft,
  },
  forecast: {
    color: theme.success,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700' as const,
  },
  scheduleHint: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
  },
  pickerGroup: {
    gap: 10,
  },
  timeList: {
    gap: 8,
  },
  timeRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
  },
  pickerButton: {
    minHeight: 56,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surfaceAlt,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
  },
  pickerIconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.line,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surface,
  },
  timePickerButton: {
    flex: 1,
  },
  pickerCopy: {
    flex: 1,
    minWidth: 0,
  },
  pickerCaption: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600' as const,
  },
  timeValue: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '800' as const,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums' as const],
  },
  dateValue: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  removeTimeButton: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.dangerSoft,
  },
  addTimeButton: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.inputLine,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 6,
    backgroundColor: theme.surfaceAlt,
  },
  addTimeText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    fontWeight: '700' as const,
  },
  scheduleDivider: {
    height: 1,
    backgroundColor: theme.line,
  },
  optionalDateButton: {
    minHeight: 54,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surfaceAlt,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
  },
  optionalDateTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700' as const,
  },
  moreHeader: {
    minHeight: 48,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
  },
  inlinePicker: {
    borderTopWidth: 1,
    borderTopColor: theme.line,
    paddingTop: 8,
  },
  pickerDoneButton: {
    alignSelf: 'flex-end' as const,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  pickerDoneText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    fontWeight: '700' as const,
  },
  errorBox: {
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    backgroundColor: theme.dangerSoft,
  },
  errorText: {
    flex: 1,
    color: theme.danger,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700' as const,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: theme.line,
    backgroundColor: theme.bg,
  },
  saveButton: {
    minHeight: 52,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.primary,
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveText: {
    color: theme.onPrimary,
    fontFamily: font,
    fontSize: 16,
    fontWeight: '700' as const,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
});
