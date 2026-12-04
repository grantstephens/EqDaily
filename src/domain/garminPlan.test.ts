import { chunkDays, chunkRange, endpointPath, GARMIN_ENDPOINTS, planRequests, planWindows } from './garminPlan';
import { enabledMetrics, GARMIN_DEFAULT_TOGGLES, GARMIN_GROUPS, groupsForToggles, type GarminMetric } from './garminMetrics';
import type { GarminSyncState } from './store';

const TODAY = '2026-12-03';
const empty: GarminSyncState = { fetchedThrough: {}, oldestIncomplete: {} };
const all = new Set<GarminMetric>(['sleep_min', 'steps', 'resting_hr', 'stress_max']);
const plan = (state: GarminSyncState, groups = ['sleep', 'steps'] as const, enabled = all) =>
  planWindows({ today: TODAY, groups: [...groups], enabled, state });

describe('planWindows', () => {
  test('a group never fetched back-fills 30 days: today-29 .. today', () => {
    expect(plan(empty).sleep).toEqual({ from: '2026-11-04', to: TODAY });
  });
  test('steady state re-fetches today and the two days before it', () => {
    expect(plan({ fetchedThrough: { sleep: '2026-12-02' }, oldestIncomplete: {} }).sleep).toEqual({ from: '2026-12-01', to: TODAY });
  });
  test('syncing twice on the same day behaves the same', () => {
    expect(plan({ fetchedThrough: { sleep: TODAY }, oldestIncomplete: {} }).sleep).toEqual({ from: '2026-12-01', to: TODAY });
  });
  test('a week away: the window reaches back to the day after the last fetch', () => {
    expect(plan({ fetchedThrough: { sleep: '2026-11-26' }, oldestIncomplete: {} }).sleep).toEqual({ from: '2026-11-27', to: TODAY });
  });
  test('an old unfinished day pulls the window back to it', () => {
    const w = plan({ fetchedThrough: { steps: '2026-12-02' }, oldestIncomplete: { steps: '2026-11-28' } }).steps;
    expect(w).toEqual({ from: '2026-11-28', to: TODAY });
  });
  test('an unfinished row of a switched-off metric, or of another group, is ignored', () => {
    const state: GarminSyncState = { fetchedThrough: { steps: '2026-12-02', sleep: '2026-12-02' }, oldestIncomplete: { steps: '2026-11-20', sleep_min: '2026-11-10' } };
    const w = planWindows({ today: TODAY, groups: ['steps', 'sleep'], enabled: new Set<GarminMetric>(['sleep_min']), state });
    expect(w.steps).toEqual({ from: '2026-12-01', to: TODAY }); // no steps metric is enabled: its old unfinished row does not count
    expect(w.sleep).toEqual({ from: '2026-11-10', to: TODAY }); // sleep_min is enabled and in this group
  });
  test('never reaches back further than 30 days', () => {
    expect(plan({ fetchedThrough: { sleep: '2026-09-01' }, oldestIncomplete: {} }).sleep).toEqual({ from: '2026-11-04', to: TODAY });
  });
  test('each group has its own watermark', () => {
    const w = plan({ fetchedThrough: { sleep: '2026-12-02' }, oldestIncomplete: {} });
    expect(w.sleep!.from).toBe('2026-12-01');
    expect(w.steps!.from).toBe('2026-11-04');
  });
});

describe('chunkRange', () => {
  test('30 days into steps-sized chunks (27 + 3)', () => {
    expect(chunkRange({ from: '2026-11-04', to: TODAY }, 27)).toEqual([
      { from: '2026-11-04', to: '2026-11-30' }, { from: '2026-12-01', to: TODAY }]);
  });
  test('fits in one chunk', () => {
    expect(chunkRange({ from: '2026-11-04', to: TODAY }, 30)).toEqual([{ from: '2026-11-04', to: TODAY }]);
  });
  test('crosses a year end; one-day chunks; a single day; an inverted range', () => {
    expect(chunkRange({ from: '2026-12-30', to: '2027-01-02' }, 3)).toEqual([
      { from: '2026-12-30', to: '2027-01-01' }, { from: '2027-01-02', to: '2027-01-02' }]);
    expect(chunkRange({ from: '2026-12-01', to: '2026-12-03' }, 1)).toHaveLength(3);
    expect(chunkRange({ from: TODAY, to: TODAY }, 27)).toEqual([{ from: TODAY, to: TODAY }]);
    expect(chunkRange({ from: TODAY, to: '2026-12-01' }, 27)).toEqual([]);
  });
  test('maxDays must be positive', () => {
    expect(() => chunkRange({ from: TODAY, to: TODAY }, 0)).toThrow();
  });
});

describe('endpoints', () => {
  test('chunk size is the documented maximum minus one', () => {
    expect(chunkDays(GARMIN_ENDPOINTS.steps)).toBe(27);
    expect(chunkDays(GARMIN_ENDPOINTS.sleep)).toBe(30);
  });
  test('path-style and query-style URLs', () => {
    const r = { from: '2026-11-04', to: '2026-11-30' };
    expect(endpointPath(GARMIN_ENDPOINTS.steps, r)).toBe('/usersummary-service/stats/steps/daily/2026-11-04/2026-11-30');
    expect(endpointPath(GARMIN_ENDPOINTS.sleep, r)).toBe('/sleep-service/sleep/dailySleepSummariesByDate?startDate=2026-11-04&endDate=2026-11-30');
    expect(endpointPath(GARMIN_ENDPOINTS.summary, r)).toBe('/usersummary-service/v2/dailysummaries?startDate=2026-11-04&endDate=2026-11-30');
  });
});

describe('planRequests', () => {
  test('a first full backfill is 11 requests, in group order, chunks ascending, far below 100/min', () => {
    const windows = planWindows({ today: TODAY, groups: [...GARMIN_GROUPS], enabled: enabledMetrics({ ...GARMIN_DEFAULT_TOGGLES, spo2: true, weight: true, hydration: true }), state: empty });
    const reqs = planRequests(windows);
    expect(reqs).toHaveLength(11);
    expect(reqs.map((r) => r.group)).toEqual(['sleep', 'hrv', 'hrv', 'steps', 'steps', 'stress', 'stress', 'bodyBattery', 'hydration', 'weight', 'summary']);
    expect(reqs[1]!.range.from < reqs[2]!.range.from).toBe(true);
  });
  test('default switches only request what they need', () => {
    const groups = groupsForToggles(GARMIN_DEFAULT_TOGGLES);
    const reqs = planRequests(planWindows({ today: TODAY, groups, enabled: enabledMetrics(GARMIN_DEFAULT_TOGGLES), state: empty }));
    expect(new Set(reqs.map((r) => r.group))).toEqual(new Set(['sleep', 'hrv', 'steps', 'stress', 'bodyBattery', 'summary']));
  });
});
