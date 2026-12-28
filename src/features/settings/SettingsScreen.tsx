import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { appVersion as defaultAppVersion } from '../../appVersion';
import {
  MEDICATION_CATALOG_RECORD_COUNT,
  MEDICATION_CATALOG_VERSION,
  catalogSourceLabel,
} from '../../catalog/medicationCatalog';
import { pluralForm } from '../../domain/stock';
import { PoraIcon, type PoraIconName } from '../../ui/PoraIcon';
import { font, radius, useStyles, useTheme, type Theme, type ThemePreference } from '../../ui/theme';

export type NotificationStatus = 'granted' | 'denied' | 'not-determined';

export interface SettingsScreenProps {
  accountEmail: string | null;
  notificationStatus: NotificationStatus;
  exactAlarmsAllowed?: boolean;
  ignoringBatteryOptimizations?: boolean;
  /** Minutes between repeats of an unanswered reminder, or null when repeats are off. */
  repeatMinutes?: number | null;
  onChangeRepeatMinutes?: (value: number | null) => void;
  /** Selected visual theme: follows system by default or forces light/dark. */
  themePreference?: ThemePreference;
  onChangeThemePreference?: (value: ThemePreference) => void;
  appVersion?: string;
  onBack: () => void;
  /** Missing in the offline edition: there is no account at all. */
  onOpenAccount?: () => void;
  onConfigureNotifications: () => void;
  /** Puts the widget on the home screen. Missing where the launcher does not allow it. */
  onAddWidget?: () => void;
  /** Sends a test reminder in a few seconds. */
  onTestNotification?: () => void;
  onExport: () => void;
  onOpenPrivacy: () => void;
  onOpenTerms?: () => void;
}

const repeatChoices: { value: number | null; label: string }[] = [
  { value: null, label: 'Выкл.' },
  { value: 5, label: '5 мин' },
  { value: 15, label: '15 мин' },
  { value: 30, label: '30 мин' },
];

const themeChoices: { value: ThemePreference; label: string; caption: string }[] = [
  { value: 'system', label: 'Система', caption: 'Подстраивается под настройки телефона' },
  { value: 'light', label: 'Светлая', caption: 'Всегда светлая тема' },
  { value: 'dark', label: 'Темная', caption: 'Всегда темная тема' },
];

function notificationCopy(
  status: NotificationStatus,
  exactAlarmsAllowed: boolean,
  ignoringBatteryOptimizations: boolean,
) {
  switch (status) {
    case 'granted':
      if (!exactAlarmsAllowed) {
        return { label: 'Нужны точные будильники', tone: 'warning' as const };
      }
      if (!ignoringBatteryOptimizations) {
        return { label: 'Разрешены · проверьте батарею', tone: 'warning' as const };
      }
      return { label: 'Все настроено', tone: 'success' as const };
    case 'denied':
      return { label: 'Отключены в системе', tone: 'danger' as const };
    case 'not-determined':
      return { label: 'Нужно разрешение', tone: 'warning' as const };
  }
}

function formatCount(value: number) {
  return value.toLocaleString('ru-RU').replace(/\s/g, '\u00a0');
}

export function SettingsScreen({
  accountEmail,
  notificationStatus,
  exactAlarmsAllowed = true,
  ignoringBatteryOptimizations = true,
  repeatMinutes = null,
  onChangeRepeatMinutes,
  themePreference = 'system',
  onChangeThemePreference,
  appVersion = defaultAppVersion,
  onAddWidget,
  onBack,
  onOpenAccount,
  onConfigureNotifications,
  onTestNotification,
  onExport,
  onOpenPrivacy,
  onOpenTerms,
}: SettingsScreenProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  const notification = notificationCopy(
    notificationStatus,
    exactAlarmsAllowed,
    ignoringBatteryOptimizations,
  );

  function Row({
    icon,
    title,
    value,
    valueTone,
    onPress,
    accessibilityLabel,
    first,
  }: {
    icon: PoraIconName;
    title: string;
    value?: string;
    valueTone?: 'success' | 'warning' | 'danger';
    onPress?: () => void;
    accessibilityLabel?: string;
    first?: boolean;
  }) {
    return (
      <Pressable
        accessibilityLabel={accessibilityLabel ?? title}
        accessibilityRole="button"
        disabled={!onPress}
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          !first && styles.rowBorder,
          pressed && styles.rowPressed,
        ]}
      >
        <View style={styles.iconTile}>
          <PoraIcon color={theme.ink} name={icon} size={19} />
        </View>
        <View style={styles.rowCopy}>
          <Text style={styles.rowTitle}>{title}</Text>
          {value ? (
            <Text style={[styles.rowValue, valueTone && styles[`tone_${valueTone}`]]}>{value}</Text>
          ) : null}
        </View>
        {onPress ? <PoraIcon color={theme.placeholder} name="chevron-right" size={20} /> : null}
      </Pressable>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Назад из настроек"
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <PoraIcon color={theme.ink} name="arrow-left" size={22} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>ПРИЛОЖЕНИЕ</Text>
          <Text accessibilityRole="header" style={styles.title}>
            Настройки
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.groupTitle}>Напоминания</Text>
        <View style={styles.card}>
          <Row
            accessibilityLabel="Настроить уведомления"
            first
            icon="bell-outline"
            onPress={onConfigureNotifications}
            title="Надежность напоминаний"
            value={notification.label}
            valueTone={notification.tone}
          />
          {onTestNotification && notificationStatus === 'granted' ? (
            <Row
              accessibilityLabel="Прислать проверочное напоминание"
              icon="bell-check-outline"
              onPress={onTestNotification}
              title="Проверить напоминание"
              value="Пробное уведомление через 5 секунд"
            />
          ) : null}
          {onAddWidget ? (
            <Row
              accessibilityLabel="Добавить виджет на главный экран"
              icon="widgets-outline"
              onPress={onAddWidget}
              title="Виджет на главном экране"
              value="Ближайший прием и отметка в одно касание"
            />
          ) : null}
          {onChangeRepeatMinutes ? (
            <View style={[styles.rowBlock, styles.rowBorder]}>
              <View style={styles.rowBlockHead}>
                <View style={styles.iconTile}>
                  <PoraIcon color={theme.ink} name="bell-ring-outline" size={19} />
                </View>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>Повторять напоминание</Text>
                  <Text style={styles.rowValue}>
                    До трех раз, пока прием не отмечен
                  </Text>
                </View>
              </View>
              <View accessibilityRole="radiogroup" style={styles.choices}>
                {repeatChoices.map((choice) => {
                  const active = choice.value === repeatMinutes;
                  return (
                    <Pressable
                      accessibilityLabel={`Повтор: ${choice.label}`}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      key={choice.label}
                      onPress={() => onChangeRepeatMinutes(choice.value)}
                      style={({ pressed }) => [
                        styles.choice,
                        active && styles.choiceActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.choiceText, active && styles.choiceTextActive]}>
                        {choice.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </View>

        {onChangeThemePreference ? (
          <>
            <Text style={styles.groupTitle}>Оформление</Text>
            <View style={styles.card}>
              <View style={styles.rowBlock}>
                <View style={styles.rowBlockHead}>
                  <View style={styles.iconTile}>
                    <PoraIcon color={theme.ink} name="theme-light-dark" size={19} />
                  </View>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowTitle}>Тема приложения</Text>
                    <Text style={styles.rowValue}>
                      {themeChoices.find((item) => item.value === themePreference)?.caption}
                    </Text>
                  </View>
                </View>
                <View accessibilityRole="radiogroup" style={styles.choices}>
                  {themeChoices.map((choice) => {
                    const active = choice.value === themePreference;
                    return (
                      <Pressable
                        accessibilityLabel={`Тема: ${choice.label}`}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: active }}
                        key={choice.value}
                        onPress={() => onChangeThemePreference(choice.value)}
                        style={({ pressed }) => [
                          styles.choice,
                          active && styles.choiceActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.choiceText, active && styles.choiceTextActive]}>
                          {choice.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>
          </>
        ) : null}

        <Text style={styles.groupTitle}>Данные</Text>
        <View style={styles.card}>
          {onOpenAccount ? (
            <Row
              accessibilityLabel="Настроить аккаунт и синхронизацию"
              first
              icon="account-sync-outline"
              onPress={onOpenAccount}
              title="Аккаунт и синхронизация"
              value={accountEmail ?? 'Без аккаунта'}
            />
          ) : null}
          <Row
            accessibilityLabel="Экспортировать историю в CSV"
            first={!onOpenAccount}
            icon="tray-arrow-up"
            onPress={onExport}
            title="Экспорт истории в CSV"
            value="Таблица для врача или для себя"
          />
          <Row
            accessibilityLabel="Как хранятся данные"
            icon="shield-lock-outline"
            onPress={onOpenPrivacy}
            title="Конфиденциальность"
            value={onOpenAccount ? 'Что хранится и где' : 'Только на этом телефоне, без сети'}
          />
          {onOpenTerms ? (
            <Row icon="file-document-outline" onPress={onOpenTerms} title="Условия использования" />
          ) : null}
        </View>

        <Text style={styles.groupTitle}>Справочник</Text>
        <View style={styles.card}>
          <View style={styles.rowBlock}>
            <View style={styles.rowBlockHead}>
              <View style={styles.iconTile}>
                <PoraIcon color={theme.ink} name="book-open-variant" size={19} />
              </View>
              <View style={styles.rowCopy}>
                <Text style={styles.rowTitle}>
                  {formatCount(MEDICATION_CATALOG_RECORD_COUNT)}{' '}
                  {pluralForm(MEDICATION_CATALOG_RECORD_COUNT, ['препарат', 'препарата', 'препаратов'])} офлайн
                </Text>
                <Text style={styles.rowValue}>{catalogSourceLabel(MEDICATION_CATALOG_VERSION)}</Text>
              </View>
            </View>
          </View>
        </View>

        <Text style={styles.footnote}>
          Приложение напоминает о приеме и ведет учет. Оно не ставит диагноз и не меняет назначение врача.
        </Text>
        <Text style={styles.version}>Пора, версия {appVersion}</Text>
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: Theme) => ({
  screen: { flex: 1, backgroundColor: theme.bg },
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
  headerCopy: { flex: 1 },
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
    fontSize: 26,
    lineHeight: 31,
    fontWeight: '800' as const,
    letterSpacing: -0.6,
  },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  groupTitle: {
    marginTop: 18,
    marginBottom: 8,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700' as const,
  },
  card: {
    overflow: 'hidden' as const,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
  },
  row: {
    minHeight: 62,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: theme.line },
  rowPressed: { backgroundColor: theme.surfaceAlt },
  iconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  rowValue: {
    marginTop: 2,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
  },
  tone_success: { color: theme.success, fontWeight: '600' as const },
  tone_warning: { color: theme.warning, fontWeight: '600' as const },
  tone_danger: { color: theme.danger, fontWeight: '600' as const },
  rowBlock: { paddingHorizontal: 14, paddingVertical: 13, gap: 12 },
  rowBlockHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
  choices: {
    flexDirection: 'row' as const,
    padding: 4,
    borderRadius: 14,
    backgroundColor: theme.surfaceAlt,
  },
  choice: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  choiceActive: { backgroundColor: theme.primary },
  choiceText: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    fontWeight: '600' as const,
  },
  choiceTextActive: { color: theme.onPrimary, fontWeight: '700' as const },
  footnote: {
    marginTop: 22,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
    lineHeight: 18,
  },
  version: {
    marginTop: 6,
    color: theme.muted,
    fontFamily: font,
    fontSize: 12,
  },
  pressed: { opacity: 0.78 },
});
