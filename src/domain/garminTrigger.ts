import type { JournalDate } from './date';

export const AUTO_SYNC_DELAY_MS = 5000;

export interface DayProgress {
  date: JournalDate;       // the day the save was for
  todayDate: JournalDate;  // useToday() at save time
  answered: number;        // how many of that day's active questions have an answer after the save
}

export interface AutoSyncInput extends DayProgress {
  connected: boolean; autoSync: boolean; needsKey: boolean; lastAutoDate: JournalDate | null;
}

/**
 * shouldAutoSync: true iff connected && autoSync && !needsKey && date === todayDate && answered > 0 &&
 * lastAutoDate !== todayDate. Sync starts once you begin answering today (not when you finish: a skipped
 * question would mean "finished" never came), and it is level-triggered, so a failed attempt is retried on
 * your next answer. lastAutoDate is only ever set by a settled sync: one a retry today could not improve.
 */
export function shouldAutoSync(i: AutoSyncInput): boolean {
  return i.connected && i.autoSync && !i.needsKey && i.date === i.todayDate
    && i.answered > 0 && i.lastAutoDate !== i.todayDate;
}
