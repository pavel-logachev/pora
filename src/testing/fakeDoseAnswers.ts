import { reminderDayKey, snoozeNotificationId, type DoseAnswer } from '../notifications/notificationPlan';

type Pending = DoseAnswer & { id: string };
export type ReminderData = Record<string, unknown>;

/**
 * DoseAnswers.kt for tests. Both are held to modules/pora-device-settings/contract/doseAnswers.json, so what
 * the app tests rely on is what the phone does.
 */
export class FakeDoseAnswers {
  private known = '[]';
  private pending: Pending[] = [];

  remember(answer: string) {
    const added = JSON.parse(answer) as Pending;
    this.pending = [...this.pending.filter(({ id }) => id !== added.id), added];
  }

  pendingJson() {
    return JSON.stringify(this.pending);
  }

  settle(ids: string[], known: string | null) {
    this.pending = this.pending.filter(({ id }) => !ids.includes(id));
    if (known !== null) this.known = known;
  }

  /** The last word on a dose, which is also what the widget goes by. */
  latest(doseId: string, dayKey: string): DoseAnswer | undefined {
    return [...(JSON.parse(this.known) as DoseAnswer[]), ...this.pending]
      .filter((entry) => entry.doseId === doseId && entry.dayKey === dayKey)
      .at(-1);
  }

  silences(
    identifier: string,
    data: ReminderData,
    now: Date,
    isScheduled: (identifier: string) => boolean,
  ): boolean {
    if (data.source !== 'pora-medication-reminder' || data.kind === 'stock' || !data.doseId) return false;
    const dayKey = reminderDayKey(data, now);
    const answer = this.latest(String(data.doseId), dayKey);
    if (answer?.state === 'answered') return true;
    const snooze = snoozeNotificationId(String(data.courseId), String(data.doseId), dayKey);
    return (
      answer?.state === 'postponed' &&
      identifier !== snooze &&
      now.getTime() < (answer.until ?? 0) &&
      isScheduled(snooze)
    );
  }
}
