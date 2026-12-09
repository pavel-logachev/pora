import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';

import type { NotificationCapability } from '../../notifications/notificationService';
import { PoraIcon, type PoraIconName } from '../../ui/PoraIcon';
import { font, radius, useStyles, useTheme, type Theme } from '../../ui/theme';

export interface RemindersHealthScreenProps {
  capability: NotificationCapability;
  onBack: () => void;
  onRequestPermission: () => void;
  onOpenExactAlarms: () => void;
  onOpenBatterySettings: () => void;
  onSendTest: () => Promise<void> | void;
}

export function RemindersHealthScreen({
  capability,
  onBack,
  onRequestPermission,
  onOpenExactAlarms,
  onOpenBatterySettings,
  onSendTest,
}: RemindersHealthScreenProps) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  const [testSent, setTestSent] = useState(false);

  const notificationsOk = capability.permission === 'granted';
  const exactOk = capability.exactAlarmsAllowed;
  const batteryOk = capability.ignoringBatteryOptimizations;
  const allGood = notificationsOk && exactOk && (Platform.OS !== 'android' || batteryOk);

  async function handleTest() {
    setTestSent(true);
    await onSendTest();
  }

  function CheckItem({
    icon,
    title,
    subtitle,
    ok,
    actionLabel,
    onAction,
    first,
  }: {
    icon: PoraIconName;
    title: string;
    subtitle: string;
    ok: boolean;
    actionLabel: string;
    onAction: () => void;
    first?: boolean;
  }) {
    return (
      <View style={[styles.row, !first && styles.rowBorder]}>
        <View style={[styles.iconTile, ok ? styles.iconTileOk : styles.iconTileWarn]}>
          <PoraIcon
            color={ok ? theme.success : theme.warning}
            name={ok ? 'check' : icon}
            size={20}
          />
        </View>
        <View style={styles.rowCopy}>
          <Text style={styles.rowTitle}>{title}</Text>
          <Text style={[styles.rowSubtitle, ok && styles.rowSubtitleOk]}>{subtitle}</Text>
        </View>
        {!ok ? (
          <Pressable
            accessibilityRole="button"
            onPress={onAction}
            style={({ pressed }) => [styles.fixButton, pressed && styles.pressed]}
          >
            <Text style={styles.fixButtonText}>{actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Назад"
          accessibilityRole="button"
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <PoraIcon color={theme.ink} name="arrow-left" size={22} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>ДИАГНОСТИКА</Text>
          <Text accessibilityRole="header" style={styles.title}>
            Надежность напоминаний
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.statusHero, allGood ? styles.statusHeroOk : styles.statusHeroWarn]}>
          <View style={[styles.statusBadge, allGood ? styles.statusBadgeOk : styles.statusBadgeWarn]}>
            <PoraIcon
              color={allGood ? theme.success : theme.warning}
              name={allGood ? 'check-circle-outline' : 'alert-circle-outline'}
              size={24}
            />
          </View>
          <View style={styles.statusCopy}>
            <Text style={[styles.statusTitle, allGood && styles.statusTitleOnHero]}>
              {allGood ? 'Напоминания настроены' : 'Нужно проверить настройки'}
            </Text>
            <Text style={[styles.statusText, allGood && styles.statusTextOnHero]}>
              {allGood
                ? 'Уведомления придут вовремя даже при закрытом приложении и заблокированном экране.'
                : 'Отмеченные ниже пункты помогут системе не задерживать напоминания в спящем режиме.'}
            </Text>
          </View>
        </View>

        <View style={styles.card}>
          <CheckItem
            actionLabel="Включить"
            first
            icon="bell-off-outline"
            ok={notificationsOk}
            onAction={onRequestPermission}
            subtitle={notificationsOk ? 'Разрешены в системе' : 'Запрещены – напоминаний не будет'}
            title="Уведомления"
          />
          <CheckItem
            actionLabel="Открыть"
            icon="clock-alert-outline"
            ok={exactOk}
            onAction={onOpenExactAlarms}
            subtitle={
              exactOk
                ? 'Срабатывают минута в минуту'
                : 'Без разрешения Android может сдвигать время'
            }
            title="Точные будильники"
          />
          {Platform.OS === 'android' ? (
            <CheckItem
              actionLabel="Настроить"
              icon="battery-alert-variant-outline"
              ok={batteryOk}
              onAction={onOpenBatterySettings}
              subtitle={
                batteryOk
                  ? 'Работа в фоне не ограничена'
                  : 'Режим экономии может усыплять напоминания'
              }
              title="Ограничения батареи"
            />
          ) : null}
        </View>

        {notificationsOk ? (
          <View style={styles.card}>
            <Pressable
              accessibilityLabel="Отправить пробное напоминание"
              accessibilityRole="button"
              onPress={() => void handleTest()}
              style={({ pressed }) => [styles.testButton, pressed && styles.pressed]}
            >
              <PoraIcon color={theme.onPrimary} name="bell-ring-outline" size={20} />
              <Text numberOfLines={1} style={styles.testButtonText}>
                Проверить через 5 секунд
              </Text>
            </Pressable>
            {testSent ? (
              <Text style={styles.testHint}>
                Сверните приложение или заблокируйте экран – пробное уведомление придет через 5 секунд.
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.tipCard}>
          <Text style={styles.tipTitle}>Если у вас OnePlus, Xiaomi, Huawei или Samsung</Text>
          <Text style={styles.tipText}>
            Эти оболочки агрессивно закрывают фоновые приложения. Для «Пора» выберите режим батареи «Без ограничений» и разрешите фоновую активность – тогда напоминания будут приходить и после перезагрузки телефона.
          </Text>
        </View>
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
    fontSize: 22,
    lineHeight: 27,
    fontWeight: '800' as const,
    letterSpacing: -0.4,
  },
  content: { padding: 16, paddingBottom: 40, gap: 14 },
  statusHero: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: 14,
  },
  statusHeroOk: { backgroundColor: theme.hero, borderColor: theme.heroBorder },
  statusHeroWarn: {
    backgroundColor: theme.warningSoft,
    borderColor: theme.scheme === 'dark' ? 'rgba(245, 165, 36, 0.28)' : 'rgba(185, 107, 0, 0.22)',
  },
  statusBadge: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  statusBadgeOk: { backgroundColor: theme.successSoft },
  statusBadgeWarn: {
    backgroundColor: theme.scheme === 'dark' ? 'rgba(245, 165, 36, 0.16)' : 'rgba(185, 107, 0, 0.12)',
  },
  statusCopy: { flex: 1 },
  statusTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '800' as const,
  },
  statusTitleOnHero: { color: theme.onHero },
  statusText: {
    marginTop: 4,
    color: theme.muted,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 20,
  },
  statusTextOnHero: { color: theme.onHeroMuted },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.surface,
    overflow: 'hidden' as const,
  },
  row: {
    minHeight: 72,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: theme.line },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  iconTileOk: { backgroundColor: theme.successSoft },
  iconTileWarn: { backgroundColor: theme.warningSoft },
  rowCopy: { flex: 1, minWidth: 0 },
  rowTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700' as const,
  },
  rowSubtitle: {
    marginTop: 2,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
  },
  rowSubtitleOk: { color: theme.success, fontWeight: '600' as const },
  fixButton: {
    minHeight: 36,
    paddingHorizontal: 13,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.inputLine,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: theme.surfaceAlt,
  },
  fixButtonText: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 13,
    fontWeight: '700' as const,
  },
  testButton: {
    margin: 14,
    minHeight: 50,
    paddingHorizontal: 16,
    borderRadius: 14,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 8,
    backgroundColor: theme.primary,
  },
  testButtonText: {
    flexShrink: 1,
    color: theme.onPrimary,
    fontFamily: font,
    fontSize: 15,
    fontWeight: '700' as const,
  },
  testHint: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    color: theme.success,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600' as const,
  },
  tipCard: {
    borderRadius: radius.lg,
    backgroundColor: theme.surfaceAlt,
    padding: 16,
  },
  tipTitle: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700' as const,
  },
  tipText: {
    marginTop: 6,
    color: theme.muted,
    fontFamily: font,
    fontSize: 13,
    lineHeight: 19,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
});
