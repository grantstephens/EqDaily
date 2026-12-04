import { GARMIN_DEFAULT_TOGGLES, type GarminToggle } from '../domain/garminMetrics';
import { syncSucceeded } from '../domain/garminSync';
import { SqliteStore } from '../storage/SqliteStore';
import { openNodeSqlite } from '../storage/nodeSqlite';
import { createGarminClient, TOKEN_PATH } from './client';
import { fakeFetch, fakeTime, garminRoute, ok, type FakeCall, type FakeResponse } from './fakes';
import { runGarminSync } from './sync';

const none = Object.fromEntries(Object.keys(GARMIN_DEFAULT_TOGGLES).map((t) => [t, false])) as Record<GarminToggle, boolean>;
const only = (...on: GarminToggle[]) => ({ ...none, ...Object.fromEntries(on.map((t) => [t, true])) }) as Record<GarminToggle, boolean>;
let at = new Date(2026, 11, 3, 21, 0); // Thu 3 Dec 2026, 21:00 local

async function setup(route: (c: FakeCall, n: number) => FakeResponse | Error) {
  const store = await SqliteStore.open(openNodeSqlite(':memory:'));
  const { fetch, calls } = fakeFetch(route);
  const t = fakeTime();
  const client = createGarminClient({ fetch, sleep: t.sleep, now: t.now, getKey: async () => 'GCDC_k' });
  const run = (toggles = GARMIN_DEFAULT_TOGGLES) => runGarminSync({ store, client, now: () => at }, toggles);
  const dataUrls = () => calls.filter((c) => !c.url.endsWith(TOKEN_PATH)).map((c) => c.url.replace('https://personal.connectapi.garmin.com', ''));
  return { store, calls, run, dataUrls };
}
beforeEach(() => { at = new Date(2026, 11, 3, 21, 0); });

const steps = (today: number) => ok([
  { calendarDate: '2026-12-02', totalSteps: 9100, stepGoal: 8000 },
  { calendarDate: '2026-12-03', totalSteps: today, stepGoal: 8000 },
]);

test('first run: only enabled groups are requested, over the 30-day window, and the data lands in the store', async () => {
  const { store, run, dataUrls } = await setup(garminRoute({ steps: steps(6000) }));
  const outcome = await run(only('steps'));
  expect(syncSucceeded(outcome)).toBe(true);
  expect(dataUrls()).toEqual([
    '/usersummary-service/stats/steps/daily/2026-11-04/2026-11-30',
    '/usersummary-service/stats/steps/daily/2026-12-01/2026-12-03',
  ]); // chunked 27 + 3; nothing for any other endpoint
  const rows = await store.garminBetween('2026-12-01', '2026-12-03');
  expect(rows.map((r) => `${r.date} ${r.metric} ${r.value} ${r.complete}`)).toEqual([
    '2026-12-02 step_goal 8000 true', '2026-12-02 steps 9100 true', '2026-12-03 step_goal 8000 true', '2026-12-03 steps 6000 false',
  ]);
  expect((await store.garminSyncState()).fetchedThrough).toEqual({ steps: '2026-12-03' });
});

test('a switched-off metric of a fetched group is never stored (resting_hr is in the summary response but its toggle is off)', async () => {
  const { store, run, dataUrls } = await setup(garminRoute({
    stress: ok([{ calendarDate: '2026-12-02', values: { overallStressLevel: 31 } }]),
    summary: ok({ data: [{ calendarDate: '2026-12-02', heartRate: { restingValue: 52 }, stress: { maxLevel: 87 } }] }),
  }));
  await run(only('stress'));
  expect(dataUrls().some((u) => u.includes('dailysummaries'))).toBe(true); // stress_max lives there
  const metrics = (await store.garminBetween('2026-12-01', '2026-12-03')).map((r) => r.metric);
  expect(metrics.sort()).toEqual(['stress_avg', 'stress_max']); // resting_hr was in the response but its toggle is off
});

test('the second run re-fetches only today and the two days before it, and the 9 pm partial steps are replaced by the final count', async () => {
  let route = garminRoute({ steps: steps(6000) });
  const s = await setup((c) => route(c));
  await s.run(only('steps'));
  at = new Date(2026, 11, 4, 8, 0); // next morning
  route = garminRoute({ steps: ok([{ calendarDate: '2026-12-03', totalSteps: 11200, stepGoal: 8000 }]) });
  const before = s.dataUrls().length;
  await s.run(only('steps'));
  expect(s.dataUrls().slice(before)).toEqual(['/usersummary-service/stats/steps/daily/2026-12-02/2026-12-04']);
  const [row] = (await s.store.garminBetween('2026-12-03', '2026-12-03')).filter((r) => r.metric === 'steps');
  expect(row).toMatchObject({ value: 11200, complete: true }); // finalised: it is no longer "today"
  expect((await s.store.garminSyncState()).oldestIncomplete).toEqual({});
});

test('an unfinished day from a week ago is picked up and finalised', async () => {
  const s = await setup(garminRoute({ steps: steps(6000) }));
  await s.run(only('steps')); // leaves 2026-12-03 steps incomplete
  at = new Date(2026, 11, 10, 9, 0);
  const before = s.dataUrls().length;
  await s.run(only('steps'));
  expect(s.dataUrls()[before]).toContain('/2026-12-03/'); // window starts at the old incomplete day (12-03), not 12-08
});

test('a 403 on one group leaves the others committed and that group\'s watermark unmoved', async () => {
  const s = await setup(garminRoute({
    steps: steps(6000), hydration: { status: 403 },
    hrv: ok({ hrvSummaries: [{ calendarDate: '2026-12-02', lastNightAvg: 48 }] }),
  }));
  const outcome = await s.run(only('steps', 'hrv', 'hydration'));
  expect(outcome.groupsFailed).toEqual([{ group: 'hydration', kind: 'forbidden' }]);
  expect(outcome.groupsOk.sort()).toEqual(['hrv', 'steps']);
  expect(outcome.aborted).toBeNull();
  expect(syncSucceeded(outcome)).toBe(false);
  expect(Object.keys((await s.store.garminSyncState()).fetchedThrough).sort()).toEqual(['hrv', 'steps']);
});

test('a rejected key aborts the run and keeps what was already committed', async () => {
  const s = await setup((c) => (c.url.endsWith(TOKEN_PATH) ? { status: 401 } : { status: 200, body: '[]' }));
  const outcome = await s.run(only('steps'));
  expect(outcome).toMatchObject({ ran: true, aborted: 'auth', groupsOk: [], rowsWritten: 0 });
});

test('rate limiting aborts after the retries; earlier groups stay committed', async () => {
  let sleeping = 0;
  const route = (c: FakeCall): FakeResponse | Error => {
    if (c.url.endsWith(TOKEN_PATH)) return { status: 200, body: 'aaa.bbb.ccc' };
    if (c.url.includes('/sleep-service/')) return ok([{ calendarDate: '2026-12-02', sleepTimeSeconds: 27000 }]);
    sleeping++;
    return { status: 429, body: '{"retryInSeconds": 1}' };
  };
  const s = await setup(route);
  const outcome = await s.run(only('sleep', 'hrv'));
  expect(outcome.groupsOk).toEqual(['sleep']);
  expect(outcome.aborted).toBe('rate');
  expect(sleeping).toBeGreaterThan(1);
  expect((await s.store.garminBetween('2026-12-02', '2026-12-02')).map((r) => r.metric)).toEqual(['sleep_min']);
});

test('a chunk failing mid-group writes nothing for that group', async () => {
  let n = 0;
  const route = (c: FakeCall): FakeResponse | Error => {
    if (c.url.endsWith(TOKEN_PATH)) return { status: 200, body: 'aaa.bbb.ccc' };
    return ++n === 1 ? ok([{ calendarDate: '2026-11-10', totalSteps: 5 }]) : { status: 500 };
  };
  const s = await setup(route);
  const outcome = await s.run(only('steps'));
  expect(outcome.groupsFailed).toEqual([{ group: 'steps', kind: 'server' }]);
  expect(await s.store.garminDayCount()).toBe(0);
  expect((await s.store.garminSyncState()).fetchedThrough).toEqual({});
});

test('an empty window (204 everywhere) writes no rows but advances the watermark', async () => {
  const s = await setup(garminRoute({}));
  const outcome = await s.run(only('hrv'));
  expect(syncSucceeded(outcome)).toBe(true);
  expect(outcome.rowsWritten).toBe(0);
  expect((await s.store.garminSyncState()).fetchedThrough).toEqual({ hrv: '2026-12-03' });
});

test('with nothing enabled there is no network at all', async () => {
  const s = await setup(garminRoute({}));
  const outcome = await s.run(none);
  expect(outcome).toMatchObject({ ran: false, skippedReason: 'nothing_enabled' });
  expect(s.calls).toHaveLength(0);
});

test('stray rows outside the requested chunk are not stored', async () => {
  const s = await setup(garminRoute({ steps: ok([{ calendarDate: '2020-01-01', totalSteps: 5 }, { calendarDate: '2026-12-02', totalSteps: 9 }]) }));
  await s.run(only('steps'));
  expect((await s.store.garminBetween('2000-01-01', '2100-01-01')).map((r) => r.date)).toEqual(['2026-12-02']);
});

test('a store failure becomes outcome.aborted = "storage", never a rejection', async () => {
  const s = await setup(garminRoute({ steps: steps(6000) }));
  jest.spyOn(s.store, 'applyGarminFetch').mockRejectedValueOnce(new Error('disk full'));
  expect((await s.run(only('steps'))).aborted).toBe('storage');
});

describe('sync log', () => {
  async function logged(route: (c: FakeCall, n: number) => FakeResponse | Error) {
    const store = await SqliteStore.open(openNodeSqlite(':memory:'));
    const { fetch } = fakeFetch(route);
    const t = fakeTime();
    const lines: string[] = [];
    const client = createGarminClient({ fetch, sleep: t.sleep, now: t.now, getKey: async () => 'GCDC_k', log: (x) => lines.push(x) });
    const run = (c = client) => runGarminSync({ store, client: c, now: () => at, log: (x) => lines.push(x) }, only('steps'));
    return { lines, run };
  }

  test('a good run says what it asked for, what came back and how many rows it kept', async () => {
    const { lines, run } = await logged(garminRoute({ steps: steps(6000) }));
    await run();
    expect(lines).toContain('sync: begin, today=2026-12-03, groups=steps');
    expect(lines).toContain('group steps [2026-11-04..2026-12-03]: ok, 2 request(s), 4 rows');
    expect(lines).toContain('sync: end, 1 ok, 0 failed, 4 rows written');
    expect(lines.filter((l) => l.startsWith('http GET /usersummary-service/stats/steps/daily/'))).toHaveLength(2);
  });
  test('a failed group names the group, its window and the HTTP status', async () => {
    const { lines, run } = await logged(garminRoute({ steps: { status: 404, body: '{}' } }));
    const outcome = await run();
    expect(outcome.groupsFailed).toEqual([{ group: 'steps', kind: 'bad_response' }]);
    expect(lines).toContain('group steps [2026-11-04..2026-12-03]: FAILED bad_response http=404 after 1 request(s)');
    expect(lines.at(-1)).toBe('sync: end, 0 ok, 1 failed, 0 rows written');
  });
  test('an unexpected exception is classed as a bad response for the user but its real error goes in the log', async () => {
    const { lines, run } = await logged(garminRoute({}));
    const broken = { verifyKey: async () => {}, forgetToken: () => {}, getJson: async (): Promise<unknown> => { throw new TypeError('boom'); } };
    const outcome = await run(broken);
    expect(outcome.groupsFailed).toEqual([{ group: 'steps', kind: 'bad_response' }]);
    expect(lines).toContain('group steps [2026-11-04..2026-12-03]: FAILED bad_response internal error: TypeError: boom after 1 request(s)');
  });
  test('a response with content but nothing readable in it is flagged, because that means a field name changed', async () => {
    const drifted = await logged(garminRoute({ steps: ok([{ renamedField: 1 }]) }));
    await drifted.run();
    expect(drifted.lines.some((l) => l.startsWith('group steps') && l.includes('0 rows WARN: the response had content but no rows could be read'))).toBe(true);
    const quiet = await logged(garminRoute({ steps: ok([]) }));
    await quiet.run();
    expect(quiet.lines.some((l) => l.includes('WARN'))).toBe(false); // an empty day is not suspicious
  });
  test('a dead key aborts the sync and the log says so', async () => {
    const { lines, run } = await logged((c) => (c.url.endsWith(TOKEN_PATH) ? { status: 404, body: '{"error":"NotFoundException"}' } : ok([])));
    const outcome = await run();
    expect(outcome.aborted).toBe('auth');
    expect(lines.some((l) => l.includes('FAILED auth http=404'))).toBe(true);
    expect(lines.at(-1)).toBe('sync: end, 0 ok, 0 failed, aborted (auth), 0 rows written');
  });
});
