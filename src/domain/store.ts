import type { GarminGroup, GarminMetric, GarminRow, StoredGarminRow } from './garminMetrics';
import type { JournalDate } from './date';
import type { Answer, AnswerValue, NewQuestion, Question } from './question';

/** What the store knows about earlier Garmin fetches; input to planWindows. */
export interface GarminSyncState {
  fetchedThrough: Partial<Record<GarminGroup, JournalDate>>;    // per group: last date a successful fetch covered
  oldestIncomplete: Partial<Record<GarminMetric, JournalDate>>; // per metric: oldest row with complete = false
}
export interface GarminFetchResult {
  group: GarminGroup;
  through: JournalDate;  // watermark: the `to` of the window just fetched (today at fetch time)
  rows: GarminRow[];     // already filtered to enabled metrics
}

export interface OptionUsage { option: string; count: number; lastUsed: string }

/**
 * ImportPlan is a fully-resolved import: which questions to create (keyed so
 * answers can refer to them before they have ids), which unanswered questions take the backup's settings, which
 * answers to write, and which Garmin readings to restore (empty when the backup has none, or comes from before
 * Garmin sync existed).
 */
export interface ImportPlan {
  newQuestions: { key: string; question: NewQuestion; archivedAt: string | null }[];
  updatedQuestions: { id: number; question: NewQuestion }[];
  answers: { date: JournalDate; ref: { id: number } | { key: string }; value: AnswerValue; updated: string }[];
  garmin: GarminRow[];
}
/** garminAdded/garminSkipped count Garmin readings; the web build stores none, so there they are all skipped. */
export interface ImportCounts { questionsAdded: number; answersAdded: number; answersSkipped: number; garminAdded: number; garminSkipped: number }

/**
 * Store persists questions and their per-day answers.
 *
 * A skipped question has no answer row: "unanswered" is never "no". Every
 * method rejects with an Error rather than throwing synchronously, because a
 * failure on a user's phone must become an alert, not a dead app. Overlapping
 * calls (two quick taps = two autosaves) must be safe: implementations
 * serialise their own writes.
 */
export interface Store {
  /** listQuestions returns questions ordered by (sort, id); archived ones only on request. */
  listQuestions(opts?: { includeArchived?: boolean }): Promise<Question[]>;
  /** addQuestion validates, enforces label+type uniqueness, and appends at the end. */
  addQuestion(q: NewQuestion): Promise<Question>;
  /**
   * updateQuestion replaces label/type/config, enforcing the post-answer locks.
   * hideOptions are hidden from the option list in the same transaction, so a
   * failed update leaves them visible.
   */
  updateQuestion(id: number, next: NewQuestion, hideOptions?: string[]): Promise<Question>;
  /**
   * reorderQuestions puts ids first, in that order, then every other question
   * (archived ones) in its old order, and renumbers sort 0..n-1 across all of
   * them so no two questions ever share a sort value.
   */
  reorderQuestions(ids: number[]): Promise<void>;
  setArchived(id: number, archived: boolean): Promise<void>;
  hasAnswers(id: number): Promise<boolean>;
  getAnswers(date: JournalDate): Promise<Answer[]>;
  /** setAnswer writes an answer; null skips (deletes the row). */
  setAnswer(date: JournalDate, questionId: number, value: AnswerValue | null): Promise<void>;
  /** answersBetween is inclusive at both ends, ordered by (date, question). */
  answersBetween(from: JournalDate, to: JournalDate): Promise<Answer[]>;
  firstAnswerDate(): Promise<JournalDate | null>;
  /** options lists non-hidden options with a positive count, most used first. */
  options(questionId: number): Promise<OptionUsage[]>;
  /** hideOption stops offering a learned option until it is used again. */
  hideOption(questionId: number, option: string): Promise<void>;
  /** allAnswers yields every answer in ascending (date, question) order. */
  allAnswers(): AsyncIterable<Answer>;
  /**
   * applyImport writes the whole plan atomically or not at all. Question updates are held to the same
   * post-answer locks as updateQuestion. Even with overwrite, a partial Garmin reading never replaces a
   * finished one; it is counted as skipped.
   */
  applyImport(plan: ImportPlan, overwrite: boolean): Promise<ImportCounts>;
  /** garminBetween is inclusive at both ends, ordered by (date, metric). */
  garminBetween(from: JournalDate, to: JournalDate): Promise<StoredGarminRow[]>;
  garminSyncState(): Promise<GarminSyncState>;
  /**
   * applyGarminFetch upserts the rows and advances the group's watermark in ONE transaction. Idempotent:
   * applying the same result twice leaves one row per (date, metric). A later fetch overwrites value and
   * `fetched`; `complete` only ever goes 0 → 1 (a stale partial can never downgrade a finished day). The
   * watermark never moves backwards. An invalid row (bad date/metric/non-finite value) or group rejects the
   * whole call and writes nothing.
   */
  applyGarminFetch(result: GarminFetchResult): Promise<void>;
  /** garminDayCount is the number of distinct dates with at least one stored row. */
  garminDayCount(): Promise<number>;
  /** wipeGarminData deletes every Garmin row and watermark. Never touches questions or answers. */
  wipeGarminData(): Promise<void>;
  close(): Promise<void>;
}
