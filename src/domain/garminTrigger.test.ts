import { AUTO_SYNC_DELAY_MS, isDayComplete, shouldAutoSync, type AutoSyncInput } from './garminTrigger';

describe('isDayComplete', () => {
  test('every active question answered', () => expect(isDayComplete([1, 2], new Set([1, 2]))).toBe(true));
  test('a skipped question (no row) keeps the day incomplete', () => expect(isDayComplete([1, 2], new Set([1]))).toBe(false));
  test('answers for ids that are not active (archived) do not matter', () => expect(isDayComplete([1], new Set([1, 99]))).toBe(true));
  test('no active questions is never complete', () => expect(isDayComplete([], new Set())).toBe(false));
});

describe('shouldAutoSync', () => {
  const ok: AutoSyncInput = {
    date: '2026-12-03', todayDate: '2026-12-03', wasComplete: false, nowComplete: true,
    connected: true, autoSync: true, needsKey: false, lastAutoDate: null,
  };
  test('the completion edge on today, connected, enabled', () => expect(shouldAutoSync(ok)).toBe(true));
  test.each<[string, Partial<AutoSyncInput>]>([
    ['a past day', { date: '2026-12-02' }],
    ['already complete before the save', { wasComplete: true }],
    ['still incomplete', { nowComplete: false }],
    ['not connected', { connected: false }],
    ['auto-sync switched off', { autoSync: false }],
    ['key rejected', { needsKey: true }],
    ['already auto-synced today', { lastAutoDate: '2026-12-03' }],
  ])('not for %s', (_name, over) => expect(shouldAutoSync({ ...ok, ...over })).toBe(false));
  test('an auto-sync from yesterday does not suppress today', () => {
    expect(shouldAutoSync({ ...ok, lastAutoDate: '2026-12-02' })).toBe(true);
  });
  test('the debounce is five seconds', () => expect(AUTO_SYNC_DELAY_MS).toBe(5000));
});
