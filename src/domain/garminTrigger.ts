import type { JournalDate } from './date';

export const AUTO_SYNC_DELAY_MS = 5000;

/** isDayComplete: at least one active question and every one has an answer. Skipped (absent) = incomplete. */
export function isDayComplete(activeQuestionIds: readonly number[], answeredIds: ReadonlySet<number>): boolean {
  return activeQuestionIds.length > 0 && activeQuestionIds.every((id) => answeredIds.has(id));
}

export interface DayProgress {
  date: JournalDate;       // the day the save was for
  todayDate: JournalDate;  // useToday() at save time
  wasComplete: boolean;    // before the save, for `date` as shown
  nowComplete: boolean;    // after the save
}

export interface AutoSyncInput extends DayProgress {
  connected: boolean; autoSync: boolean; needsKey: boolean; lastAutoDate: JournalDate | null;
}

/** true iff connected && autoSync && !needsKey && date === todayDate && !wasComplete && nowComplete && lastAutoDate !== todayDate */
export function shouldAutoSync(i: AutoSyncInput): boolean {
  return i.connected && i.autoSync && !i.needsKey && i.date === i.todayDate
    && !i.wasComplete && i.nowComplete && i.lastAutoDate !== i.todayDate;
}
