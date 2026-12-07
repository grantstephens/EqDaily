import { AUTO_SYNC_DELAY_MS, shouldAutoSync, type AutoSyncInput } from './garminTrigger';

describe('shouldAutoSync', () => {
  const ok: AutoSyncInput = {
    date: '2026-12-03', todayDate: '2026-12-03', answered: 1,
    connected: true, autoSync: true, needsKey: false, lastAutoDate: null,
  };
  test('your first answer today, connected and enabled', () => expect(shouldAutoSync(ok)).toBe(true));
  test('it does not wait for the day to be finished: one answer among many unanswered questions is enough', () => {
    expect(shouldAutoSync({ ...ok, answered: 1 })).toBe(true);
  });
  test('a later answer (3 of 8) still qualifies, so a sync that failed is retried', () => {
    expect(shouldAutoSync({ ...ok, answered: 3 })).toBe(true);
  });
  test.each<[string, Partial<AutoSyncInput>]>([
    ['a past day', { date: '2026-12-02' }],
    ['no answers today yet', { answered: 0 }],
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
