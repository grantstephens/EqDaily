import type { GarminGroup } from './garminMetrics';

export type GarminFailureKind = 'auth' | 'rate' | 'network' | 'forbidden' | 'server' | 'bad_response' | 'storage';

export interface SyncOutcome {
  ran: boolean;                                   // false: nothing was attempted
  skippedReason?: 'not_connected' | 'nothing_enabled';
  groupsOk: GarminGroup[];
  groupsFailed: { group: GarminGroup; kind: GarminFailureKind }[];
  aborted: GarminFailureKind | null;              // auth | rate | network | storage ended the run early
  rowsWritten: number;
}

export const syncSucceeded = (o: SyncOutcome): boolean => o.ran && o.aborted === null && o.groupsFailed.length === 0;

const FAILURE_COPY: Record<GarminFailureKind, string> = {
  auth: "Garmin didn't accept your key. It may have expired (keys last 30 days to a year) or been deleted. Paste a new key in Settings → Garmin.",
  rate: 'Garmin asked EqDaily to slow down. Try again in a few minutes.',
  network: "Couldn't reach Garmin. Check your connection and try again.",
  forbidden: "Garmin wouldn't share some of this data with your key.",
  server: 'Garmin had a problem. Try again later.',
  bad_response: "Garmin sent something EqDaily didn't understand.",
  storage: "Couldn't save the Garmin data on this device.",
};

export function describeFailure(kind: GarminFailureKind): string {
  return FAILURE_COPY[kind];
}

/** describeOutcome is the text for the manual-sync notice. */
export function describeOutcome(o: SyncOutcome): string {
  if (o.skippedReason === 'not_connected') return "Garmin isn't connected.";
  if (o.skippedReason === 'nothing_enabled') return 'No Garmin metrics are switched on.';
  if (o.aborted !== null) return describeFailure(o.aborted);
  if (o.groupsFailed.length > 0) {
    return `Synced ${o.groupsOk.length} of ${o.groupsOk.length + o.groupsFailed.length} Garmin data types. `
      + describeFailure(o.groupsFailed[0]!.kind);
  }
  return 'Garmin data is up to date.';
}
