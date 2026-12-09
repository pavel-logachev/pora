import { StatusBar } from 'expo-status-bar';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import { migrateDatabase } from './src/data/database';
import { createSqliteAppRepository } from './src/data/sqliteAppRepository';
import { poraApiBaseUrl, syncEnabled } from './src/config';
import {
  projectPlanFromCourses,
  type MedicationCourse,
  type NewMedicationCourseInput,
} from './src/domain/medicationCourse';
import type { MedicationEvent } from './src/domain/medicationDay';
import { toLocalDayKey } from './src/domain/localDay';
import { doseBody, medicationTitle, snoozeNotificationId } from './src/notifications/notificationPlan';
import { HistoryScreen } from './src/features/history/HistoryScreen';
import { shareDoctorSummary, shareHistoryCsv } from './src/features/history/exportHistory';
import { AccountScreen, type SyncStatus } from './src/features/auth/AccountScreen';
import { AuthScreen, type AuthMode } from './src/features/auth/AuthScreen';
import { RecoveryCodeScreen } from './src/features/auth/RecoveryCodeScreen';
import { CatalogMedicationScreen } from './src/catalog/CatalogMedicationScreen';
import { CabinetScreen } from './src/features/medications/CabinetScreen';
import { PrivacyScreen } from './src/features/settings/PrivacyScreen';
import { RemindersHealthScreen } from './src/features/settings/RemindersHealthScreen';
import { SettingsScreen } from './src/features/settings/SettingsScreen';
import { TodayScreen } from './src/features/today/TodayScreen';
import { notificationResponseToAction } from './src/notifications/notificationActions';
import {
  getNotificationCapability,
  initializeNotificationSystem,
  Notifications,
  openBatteryOptimizationSettings,
  openExactAlarmSettings,
  dismissPresentedDoseNotifications,
  sendTestNotification,
  reconcileNotificationSchedule,
  requestNotificationPermission,
  scheduleSnoozeNotification,
  type MedicationNotificationData,
  type NotificationCapability,
} from './src/notifications/notificationService';
import { PoraApiClient, type AuthSession } from './src/sync/apiClient';
import { getOrCreateDeviceId } from './src/sync/deviceId';
import { SecureSessionStore } from './src/sync/secureSessionStore';
import { runSync } from './src/sync/syncEngine';
import { PoraIcon, type PoraIconName } from './src/ui/PoraIcon';
import {
  font,
  parseThemePreference,
  ThemeProvider,
  useStyles,
  useTheme,
  type Theme,
  type ThemePreference,
} from './src/ui/theme';

type Tab = 'today' | 'cabinet' | 'history';
type ActiveScreen =
  | 'tabs'
  | 'course'
  | 'settings'
  | 'reminders-health'
  | 'auth'
  | 'account'
  | 'recovery-code'
  | 'privacy';

const tabs: Array<{ id: Tab; icon: PoraIconName; label: string }> = [
  { id: 'today', icon: 'calendar-blank-outline', label: 'Сегодня' },
  { id: 'cabinet', icon: 'pill', label: 'Аптечка' },
  { id: 'history', icon: 'history', label: 'История' },
];

function LoadingScreen() {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={styles.loading}>
      <Text style={styles.loadingWordmark}>пора</Text>
      <ActivityIndicator color={theme.ink} size="small" />
    </View>
  );
}

function BottomNavigation({
  activeTab,
  onChange,
}: {
  activeTab: Tab;
  onChange: (tab: Tab) => void;
}) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.navBar, { paddingBottom: Math.max(10, insets.bottom) }]}>
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(tab.id)}
            style={({ pressed }) => [styles.navItem, pressed && styles.pressed]}
          >
            <View style={[styles.navIndicator, active && styles.navIndicatorActive]} />
            <PoraIcon color={active ? theme.ink : theme.muted} name={tab.icon} size={22} />
            <Text style={[styles.navLabel, active && styles.navLabelActive]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function PoraApp({
  themePreference,
  onChangeThemePreference,
}: {
  themePreference: ThemePreference;
  onChangeThemePreference: (next: ThemePreference) => void;
}) {
  const styles = useStyles(createStyles);
  const database = useSQLiteContext();
  const repository = useMemo(
    () => createSqliteAppRepository(database),
    [database],
  );
  const [session, setSession] = useState<AuthSession | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const sessionStore = useMemo(() => new SecureSessionStore(), []);
  const api = useMemo(
    () =>
      new PoraApiClient({
        baseUrl: poraApiBaseUrl,
        sessionStore,
        onSessionChanged: setSession,
      }),
    [sessionStore],
  );
  const [activeTab, setActiveTab] = useState<Tab>('today');
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('tabs');
  const [healthReturnScreen, setHealthReturnScreen] = useState<'tabs' | 'settings'>('settings');
  const [focusDayKey, setFocusDayKey] = useState<string>();
  const [repeatMinutes, setRepeatMinutes] = useState<number | null>(15);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      switch (activeScreen) {
        case 'course':
        case 'settings':
          setActiveScreen('tabs');
          return true;
        case 'reminders-health':
          setActiveScreen(healthReturnScreen);
          return true;
        case 'privacy':
        case 'auth':
        case 'account':
          setActiveScreen('settings');
          return true;
        case 'recovery-code':
          setActiveScreen('account');
          return true;
        default:
          if (activeTab !== 'today') {
            setActiveTab('today');
            return true;
          }
          return false;
      }
    });
    return () => subscription.remove();
  }, [activeScreen, activeTab, healthReturnScreen]);

  const [recoveryCode, setRecoveryCode] = useState<string>();
  const [editingCourse, setEditingCourse] = useState<MedicationCourse>();
  const [courses, setCourses] = useState<MedicationCourse[]>([]);
  const [storedEvents, setStoredEvents] = useState<MedicationEvent[]>([]);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [notificationCapability, setNotificationCapability] =
    useState<NotificationCapability>({
      permission: 'not-determined',
      exactAlarmsAllowed: false,
      ignoringBatteryOptimizations: false,
    });
  const [capabilityChecked, setCapabilityChecked] = useState(false);

  // Only update root state when the local calendar day actually rolls over, so open forms never re-render.
  const [todayKey, setTodayKey] = useState(() => toLocalDayKey(new Date()));
  useEffect(() => {
    const timer = setInterval(() => {
      const current = toLocalDayKey(new Date());
      setTodayKey((prev) => (prev === current ? prev : current));
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const plan = useMemo(() => projectPlanFromCourses(courses, todayKey), [courses, todayKey]);
  const getNow = useCallback(() => new Date(), []);

  const reloadData = useCallback(async () => {
    const [nextCourses, nextEvents, storedRepeat, storedTheme] = await Promise.all([
      repository.listCourses(),
      repository.loadMedicationEvents(),
      repository.getSetting('repeatMinutes'),
      repository.getSetting('themePreference'),
    ]);
    setCourses(nextCourses);
    setStoredEvents(nextEvents);
    if (storedRepeat !== null) {
      const parsed = Number(storedRepeat);
      setRepeatMinutes(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
    }
    if (storedTheme !== null) {
      onChangeThemePreference(parseThemePreference(storedTheme));
    }
  }, [onChangeThemePreference, repository]);

  useEffect(() => {
    let mounted = true;
    Promise.all([reloadData(), syncEnabled ? api.loadSession() : Promise.resolve(null)])
      .catch(() => {
        if (mounted) setStorageError(true);
      })
      .finally(() => {
        if (mounted) setReady(true);
      });
    return () => {
      mounted = false;
    };
  }, [api, reloadData]);

  const performSync = useCallback(async () => {
    if (!syncEnabled || !api.getSession()) {
      setSyncStatus('idle');
      return;
    }
    setSyncStatus('syncing');
    try {
      const deviceId = await getOrCreateDeviceId();
      await runSync(repository, api, deviceId);
      await reloadData();
      setSyncStatus('synced');
    } catch (error) {
      setSyncStatus(error instanceof TypeError ? 'offline' : 'error');
    }
  }, [api, reloadData, repository]);

  useEffect(() => {
    if (ready && session) void performSync();
  }, [performSync, ready, session]);

  const refreshNotificationSystem = useCallback(async () => {
    await initializeNotificationSystem();
    const capability = await getNotificationCapability();
    setNotificationCapability(capability);
    setCapabilityChecked(true);
    if (capability.permission === 'granted') {
      await reconcileNotificationSchedule(courses, { events: storedEvents, repeatMinutes });
    }
  }, [courses, repeatMinutes, storedEvents]);

  useEffect(() => {
    if (!ready) return;
    void refreshNotificationSystem().catch(() => undefined);
  }, [ready, refreshNotificationSystem]);

  // Ask Android's single native notification prompt right after the first medicine is added,
  // without piling a cascade of custom Alert dialogs on top of the user.
  const notificationPromptShown = useRef(false);
  useEffect(() => {
    if (!ready || !capabilityChecked || Platform.OS === 'web' || courses.length === 0) return;
    if (notificationCapability.permission === 'granted' || notificationPromptShown.current) return;
    notificationPromptShown.current = true;
    void requestNotificationPermission()
      .then((cap) => {
        setNotificationCapability(cap);
        if (cap.permission === 'granted') {
          return reconcileNotificationSchedule(courses, { events: storedEvents, repeatMinutes });
        }
        return undefined;
      })
      .catch(() => undefined);
  }, [
    ready,
    capabilityChecked,
    courses,
    notificationCapability.permission,
    repeatMinutes,
    storedEvents,
  ]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        const current = toLocalDayKey(new Date());
        setTodayKey((prev) => (prev === current ? prev : current));
        void refreshNotificationSystem().catch(() => undefined);
        if (api.getSession()) void performSync();
      }
    });
    return () => subscription.remove();
  }, [api, performSync, refreshNotificationSystem]);

  const processNotificationResponse = useCallback(
    async (response: Parameters<typeof notificationResponseToAction>[0]) => {
      const action = notificationResponseToAction(response);
      if (!action) return;
      await repository.appendMedicationEvent(action.event);
      if (action.snooze) {
        await scheduleSnoozeNotification(
          action.snooze.identifier,
          action.snooze.data,
          action.snooze.title,
          action.snooze.body,
          action.snooze.date,
        );
      }
      await Notifications.dismissNotificationAsync(action.notificationIdentifier);
      if (action.event.type === 'taken' || action.event.type === 'skipped') {
        await dismissPresentedDoseNotifications(action.event.doseId, action.event.dayKey);
      }
      await reloadData();
      setActiveTab('today');
      setActiveScreen('tabs');
    },
    [reloadData, repository],
  );

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const subscription = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        void processNotificationResponse(response)
          .then(() => Notifications.clearLastNotificationResponse())
          .catch(() => setStorageError(true));
      },
    );
    const lastResponse = Notifications.getLastNotificationResponse();
    if (lastResponse) {
      void processNotificationResponse(lastResponse)
        .then(() => Notifications.clearLastNotificationResponse())
        .catch(() => setStorageError(true));
    }
    return () => subscription.remove();
  }, [processNotificationResponse]);

  async function handleEvent(event: MedicationEvent) {
    try {
      await repository.appendMedicationEvent(event);
      await reloadData();
      if (event.type === 'taken' || event.type === 'skipped') {
        void dismissPresentedDoseNotifications(event.doseId, event.dayKey).catch(() => undefined);
      }
      if (event.type === 'postponed') {
        const course = courses.find((candidate) =>
          candidate.scheduledTimes.some((time) => time.id === event.doseId),
        );
        if (course) {
          const data: MedicationNotificationData = {
            source: 'pora-medication-reminder',
            courseId: course.id,
            doseId: event.doseId,
            scheduledMinutes:
              course.scheduledTimes.find((time) => time.id === event.doseId)
                ?.scheduledMinutes ?? 0,
            ...(event.dayKey ? { scheduledDayKey: event.dayKey } : {}),
          };
          await scheduleSnoozeNotification(
            snoozeNotificationId(course.id, event.doseId, event.dayKey ?? toLocalDayKey(new Date())),
            data,
            `Вы просили напомнить: ${medicationTitle(course)}`,
            doseBody(course, data.scheduledMinutes, true),
            new Date(new Date(event.recordedAt).getTime() + event.minutes * 60 * 1000),
          );
        }
      }
      if (api.getSession()) void performSync();
    } catch {
      setStorageError(true);
    }
  }

  async function handleRequestNotificationPermission() {
    try {
      const capability = await requestNotificationPermission();
      setNotificationCapability(capability);
      if (capability.permission === 'granted') {
        await reconcileNotificationSchedule(courses, { events: storedEvents, repeatMinutes });
        return;
      }
      void Linking.openSettings();
    } catch {
      Alert.alert('Не удалось настроить напоминания', 'Попробуйте еще раз.');
    }
  }

  function openRemindersHealth(from: 'tabs' | 'settings') {
    setHealthReturnScreen(from);
    setActiveScreen('reminders-health');
  }

  async function handleSaveCourse(input: NewMedicationCourseInput) {
    if (editingCourse) await repository.updateCourse(editingCourse.id, input);
    else await repository.createCourse(input);
    await reloadData();
    if (api.getSession()) void performSync();
    setActiveTab('today');
    setActiveScreen('tabs');
    setEditingCourse(undefined);
  }

  function openCourseEditor(course?: MedicationCourse) {
    setEditingCourse(course);
    setActiveScreen('course');
  }

  async function toggleCoursePause(course: MedicationCourse) {
    await repository.setCoursePaused(course.id, !course.isPaused);
    await reloadData();
    if (api.getSession()) void performSync();
  }

  async function changeCourseStock(course: MedicationCourse, quantity: number) {
    await repository.saveCourse({
      ...course,
      stockQuantity: quantity,
      updatedAt: new Date().toISOString(),
    });
    await reloadData();
    if (api.getSession()) void performSync();
  }

  function confirmDeleteCourse(course: MedicationCourse) {
    Alert.alert(
      `Удалить «${course.medicationName}»?`,
      'Исчезнут расписание, напоминания и остаток. Записи о приемах останутся в истории.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => {
            repository
              .deleteCourse(course.id)
              .then(reloadData)
              .then(() => (api.getSession() ? performSync() : undefined))
              .catch(() => setStorageError(true));
          },
        },
      ],
    );
  }

  async function changeRepeatMinutes(value: number | null) {
    setRepeatMinutes(value);
    await repository.setSetting('repeatMinutes', value === null ? '0' : String(value));
  }

  async function changeThemePreference(value: ThemePreference) {
    onChangeThemePreference(value);
    await repository.setSetting('themePreference', value);
  }

  async function exportHistory() {
    try {
      await shareHistoryCsv(courses, storedEvents);
    } catch {
      Alert.alert('Не удалось экспортировать историю', 'Попробуйте еще раз.');
    }
  }

  async function handleShareSummary(periodDays: number) {
    try {
      await shareDoctorSummary(courses, storedEvents, periodDays);
    } catch {
      Alert.alert('Не удалось поделиться сводкой', 'Попробуйте еще раз.');
    }
  }

  async function submitAuth(
    mode: AuthMode,
    email: string,
    password: string,
    displayName?: string,
    suppliedRecoveryCode?: string,
  ) {
    if (mode === 'register') {
      const result = await api.register(email, password, displayName);
      setRecoveryCode(result.recoveryCode);
      setActiveScreen('recovery-code');
      return;
    }
    if (mode === 'recover') {
      if (!suppliedRecoveryCode) throw new Error('Введите recovery code');
      const result = await api.recover(email, suppliedRecoveryCode, password);
      setRecoveryCode(result.recoveryCode);
      setActiveScreen('recovery-code');
      return;
    }
    await api.login(email, password);
    setActiveScreen('account');
    await performSync();
  }

  async function logout() {
    await api.logout();
    setSyncStatus('idle');
    setActiveScreen('settings');
  }

  async function confirmDeleteAccount() {
    Alert.alert(
      'Удалить аккаунт и серверную копию?',
      'Это действие нельзя отменить. Локальные данные останутся на телефоне.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить аккаунт',
          style: 'destructive',
          onPress: () => {
            api
              .deleteAccount()
              .then(() => {
                setSyncStatus('idle');
                setActiveScreen('settings');
              })
              .catch(() =>
                Alert.alert('Не удалось удалить аккаунт', 'Попробуйте еще раз.'),
              );
          },
        },
      ],
    );
  }

  if (!ready) return <LoadingScreen />;

  if (activeScreen === 'auth') {
    return (
      <AuthScreen
        onCancel={() => setActiveScreen('settings')}
        onSubmit={submitAuth}
      />
    );
  }

  if (activeScreen === 'recovery-code' && recoveryCode) {
    return (
      <RecoveryCodeScreen
        code={recoveryCode}
        onDone={() => {
          setRecoveryCode(undefined);
          setActiveScreen('account');
          void performSync();
        }}
      />
    );
  }

  if (activeScreen === 'account' && session) {
    return (
      <AccountScreen
        onBack={() => setActiveScreen('settings')}
        onDelete={confirmDeleteAccount}
        onLogout={logout}
        onSync={performSync}
        syncStatus={syncStatus}
        user={session.user}
      />
    );
  }

  if (activeScreen === 'privacy') {
    return <PrivacyScreen onBack={() => setActiveScreen('settings')} syncEnabled={syncEnabled} />;
  }

  if (activeScreen === 'reminders-health') {
    return (
      <RemindersHealthScreen
        capability={notificationCapability}
        onBack={() => setActiveScreen(healthReturnScreen)}
        onOpenBatterySettings={openBatteryOptimizationSettings}
        onOpenExactAlarms={openExactAlarmSettings}
        onRequestPermission={() => void handleRequestNotificationPermission()}
        onSendTest={() => sendTestNotification(5)}
      />
    );
  }

  if (activeScreen === 'settings') {
    return (
      <SettingsScreen
        accountEmail={session?.user.email ?? null}
        exactAlarmsAllowed={notificationCapability.exactAlarmsAllowed}
        ignoringBatteryOptimizations={notificationCapability.ignoringBatteryOptimizations}
        notificationStatus={notificationCapability.permission}
        onBack={() => setActiveScreen('tabs')}
        onChangeRepeatMinutes={(value) => void changeRepeatMinutes(value)}
        onChangeThemePreference={(value) => void changeThemePreference(value)}
        onConfigureNotifications={() => openRemindersHealth('settings')}
        onExport={exportHistory}
        onOpenAccount={syncEnabled ? () => setActiveScreen(session ? 'account' : 'auth') : undefined}
        onOpenPrivacy={() => setActiveScreen('privacy')}
        onOpenTerms={
          syncEnabled ? () => void Linking.openURL(`${poraApiBaseUrl}/legal/terms`) : undefined
        }
        onTestNotification={() => void sendTestNotification().catch(() => undefined)}
        repeatMinutes={repeatMinutes}
        themePreference={themePreference}
      />
    );
  }

  if (activeScreen === 'course') {
    return (
      <CatalogMedicationScreen
        course={editingCourse}
        onCancel={() => {
          setEditingCourse(undefined);
          setActiveScreen('tabs');
        }}
        onSave={handleSaveCourse}
      />
    );
  }

  return (
    <View style={styles.app}>
      {activeTab === 'today' ? (
        <TodayScreen
          courses={courses}
          focusDayKey={focusDayKey}
          initialEvents={storedEvents}
          now={getNow}
          onAddMedication={() => openCourseEditor()}
          onEnableReminders={() => openRemindersHealth('tabs')}
          onEvent={handleEvent}
          onOpenCabinet={() => setActiveTab('cabinet')}
          onOpenSettings={() => setActiveScreen('settings')}
          plan={plan}
          remindersOff={capabilityChecked && notificationCapability.permission !== 'granted'}
        />
      ) : activeTab === 'cabinet' ? (
        <CabinetScreen
          courses={courses}
          now={getNow}
          onAdd={() => openCourseEditor()}
          onChangeStock={changeCourseStock}
          onDelete={confirmDeleteCourse}
          onEdit={openCourseEditor}
          onTogglePause={toggleCoursePause}
        />
      ) : (
        <HistoryScreen
          courses={courses}
          events={storedEvents}
          now={getNow}
          onExport={exportHistory}
          onOpenDay={(dayKey) => {
            setFocusDayKey(dayKey);
            setActiveTab('today');
          }}
          onShareSummary={(days) => void handleShareSummary(days)}
        />
      )}

      {storageError ? (
        <View style={styles.storageWarning}>
          <Text style={styles.storageWarningText}>
            Не удалось сохранить последнее действие
          </Text>
        </View>
      ) : null}

      <BottomNavigation
        activeTab={activeTab}
        onChange={(tab) => {
          if (tab === 'today') setFocusDayKey(undefined);
          setActiveTab(tab);
        }}
      />
    </View>
  );
}

function ThemedRoot() {
  const [themePreference, setThemePreference] = useState<ThemePreference>('system');
  return (
    <ThemeProvider preference={themePreference}>
      <AppShell
        onChangeThemePreference={setThemePreference}
        themePreference={themePreference}
      />
    </ThemeProvider>
  );
}

function AppShell({
  themePreference,
  onChangeThemePreference,
}: {
  themePreference: ThemePreference;
  onChangeThemePreference: (next: ThemePreference) => void;
}) {
  const theme = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={styles.root}>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <PoraApp
          onChangeThemePreference={onChangeThemePreference}
          themePreference={themePreference}
        />
      </SafeAreaView>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <SQLiteProvider databaseName="pora.db" onInit={migrateDatabase}>
        <ThemedRoot />
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}

const createStyles = (theme: Theme) => ({
  root: {
    flex: 1,
    alignItems: 'center' as const,
    backgroundColor: theme.bg,
  },
  safeArea: {
    flex: 1,
    width: '100%' as const,
    ...(Platform.OS === 'web' ? { maxWidth: 430 } : {}),
    backgroundColor: theme.bg,
  },
  app: {
    flex: 1,
    backgroundColor: theme.bg,
  },
  loading: {
    flex: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 18,
    backgroundColor: theme.bg,
  },
  loadingWordmark: {
    color: theme.ink,
    fontFamily: font,
    fontSize: 44,
    fontWeight: '800' as const,
    letterSpacing: -2.4,
  },
  // Razor-clean docked architectural tab bar with hairline top border and active top indicator.
  navBar: {
    position: 'absolute' as const,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row' as const,
    borderTopWidth: 1,
    borderTopColor: theme.line,
    backgroundColor: theme.floating,
    paddingHorizontal: 8,
  },
  navItem: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    paddingTop: 8,
    paddingBottom: 6,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 3,
  },
  navIndicator: {
    position: 'absolute' as const,
    top: 0,
    width: 28,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'transparent',
  },
  navIndicatorActive: {
    backgroundColor: theme.ink,
  },
  navLabel: {
    color: theme.muted,
    fontFamily: font,
    fontSize: 11.5,
    lineHeight: 14,
    fontWeight: '600' as const,
  },
  navLabelActive: {
    color: theme.ink,
    fontWeight: '700' as const,
  },
  storageWarning: {
    position: 'absolute' as const,
    left: 16,
    right: 16,
    bottom: 100,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: theme.danger,
  },
  storageWarningText: {
    color: theme.scheme === 'dark' ? '#2A0E0A' : '#FFFFFF',
    fontFamily: font,
    fontSize: 14,
    fontWeight: '700' as const,
    textAlign: 'center' as const,
  },
  pressed: {
    opacity: 0.8,
  },
});
