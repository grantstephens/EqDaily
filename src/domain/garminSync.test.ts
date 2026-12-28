import { describeFailure, describeOutcome, syncSucceeded, type GarminFailureKind, type SyncOutcome } from './garminSync';

const base: SyncOutcome = { ran: true, groupsOk: ['sleep'], groupsFailed: [], aborted: null, rowsWritten: 3 };

test('describeFailure copy, character for character', () => {
  const want: Record<GarminFailureKind, string> = {
    auth: "Garmin didn't accept your key. It may have expired (keys last 30 days to a year) or been deleted. Paste a new key in Settings → Garmin.",
    rate: 'Garmin asked EqDaily to slow down. Try again in a few minutes.',
    network: "Couldn't reach Garmin. Check your connection and try again.",
    forbidden: "Garmin wouldn't share some of this data with your key.",
    server: 'Garmin had a problem. Try again later.',
    bad_response: "Garmin sent something EqDaily didn't understand.",
    storage: "Couldn't save the Garmin data on this device.",
  };
  for (const k of Object.keys(want) as GarminFailureKind[]) expect(describeFailure(k)).toBe(want[k]);
});

test('syncSucceeded', () => {
  expect(syncSucceeded(base)).toBe(true);
  expect(syncSucceeded({ ...base, ran: false })).toBe(false);
  expect(syncSucceeded({ ...base, aborted: 'rate' })).toBe(false);
  expect(syncSucceeded({ ...base, groupsFailed: [{ group: 'hrv', kind: 'server' }] })).toBe(false);
});

describe('describeOutcome', () => {
  test('skipped runs', () => {
    expect(describeOutcome({ ...base, ran: false, skippedReason: 'not_connected' })).toBe("Garmin isn't connected.");
    expect(describeOutcome({ ...base, ran: false, skippedReason: 'nothing_enabled' })).toBe('No Garmin metrics are switched on.');
  });
  test('success, abort and partial', () => {
    expect(describeOutcome(base)).toBe('Garmin data is up to date.');
    expect(describeOutcome({ ...base, aborted: 'network' })).toBe(describeFailure('network'));
    expect(describeOutcome({ ...base, groupsOk: ['sleep', 'steps'], groupsFailed: [{ group: 'hydration', kind: 'forbidden' }] }))
      .toBe("Synced 2 of 3 Garmin data types. Not synced: Hydration. Garmin wouldn't share some of this data with your key.");
  });
});
