import { NativeModule, requireNativeModule } from 'expo';

declare class PoraDeviceSettingsModule extends NativeModule<{}> {
  canScheduleExactAlarms(): boolean;
  isIgnoringBatteryOptimizations(): boolean;
  openExactAlarmSettings(): void;
  openBatteryOptimizationSettings(): void;
  /** Puts an answer on disk before it returns. From then on Android keeps the reminders of that dose silent. */
  rememberAnswer(answer: string): void;
  /** Answers that are not known to be in the database yet, oldest first (JSON array). */
  pendingAnswers(): string;
  /** Drops pending answers by id and, unless `known` is null, replaces what the database says (JSON array). */
  settleAnswers(ids: string[], known: string | null): void;
  /** The courses for the home screen widget (JSON array of `WidgetCourse`). Shown by the next `settleAnswers`. */
  setWidgetSchedule(schedule: string): void;
  /** Whether the launcher lets an app offer its widget. */
  canPinWidget(): boolean;
  /** Opens the system dialog that puts the widget on the home screen. */
  pinWidget(): void;
}

export default requireNativeModule<PoraDeviceSettingsModule>('PoraDeviceSettings');
