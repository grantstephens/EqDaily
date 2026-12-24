import { GARMIN_DEFAULT_TOGGLES } from '../domain/garminMetrics';
import { defaultGarminSettings, type GarminSettings } from '../domain/garminSettings';
import { syncSucceeded } from '../domain/garminSync';
import { AUTO_SYNC_DELAY_MS } from '../domain/garminTrigger';
import { SqliteStore } from '../storage/SqliteStore';
import { openNodeSqlite } from '../storage/nodeSqlite';
import { createGarminClient, TOKEN_PATH } from './client';
import { createGarminController } from './controller';
import { fakeFetch, fakeScheduler, fakeTime, garminRoute, ok, type FakeCall, type FakeResponse } from './fakes';

const TODAY = '2026-12-03';
const at = new Date(2026, 11, 3, 21, 0);
const isToken = (c: FakeCall) => c.url.endsWith(TOKEN_PATH);

async function until(pred: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (pred()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error('timed out');
}

async function make(opts: {
  connected?: boolean; route?: (c: FakeCall, n: number) => FakeResponse | Error; settings?: Partial<GarminSettings>;
} = {}) {
  const store = await SqliteStore.open(openNodeSqlite(':memory:'));
  const keyBox: { value: string | null } = { value: opts.connected === false ? null : 'GCDC_stored' };
  const prefsBox: { value: GarminSettings } = { value: { ...defaultGarminSettings(), ...opts.settings } };
  const saveFails = { on: false };
  const { fetch, calls } = fakeFetch(opts.route ?? garminRoute({}));
  const time = fakeTime();
  const sched = fakeScheduler();
  const client = createGarminClient({ fetch, sleep: time.sleep, now: time.now, getKey: async () => keyBox.value });
  const forget = jest.spyOn(client, 'forgetToken');
  const controller = createGarminController({
    store, client, now: () => at, schedule: sched.schedule,
    key: { get: async () => keyBox.value, set: async (k) => { keyBox.value = k; }, clear: async () => { keyBox.value = null; } },
    prefs: {
      load: async () => prefsBox.value,
      save: async (s) => { if (saveFails.on) throw new Error('disk full'); prefsBox.value = s; },
    },
  });
  await controller.init();
  const dataUrls = () => calls.filter((c) => !isToken(c)).map((c) => c.url);
  return { controller, store, calls, sched, keyBox, prefsBox, saveFails, forget, dataUrls };
}

const first = { date: TODAY, todayDate: TODAY, answered: 1 };

test('init reads key presence and saved prefs', async () => {
  const a = await make({ settings: { autoSync: false } });
  expect(a.controller.snapshot()).toMatchObject({ loaded: true, connected: true });
  expect(a.controller.snapshot().settings.autoSync).toBe(false);
  expect((await make({ connected: false })).controller.snapshot()).toMatchObject({ loaded: true, connected: false });
});

test('a past-day save never touches the network, nor schedules anything', async () => {
  const h = await make();
  h.controller.dayProgress({ date: '2026-12-02', todayDate: TODAY, answered: 3 });
  expect(h.sched.pending()).toBeNull();
  h.sched.fire();
  await new Promise((r) => setImmediate(r));
  expect(h.calls).toHaveLength(0);
});

test('your first answer today schedules one sync after the delay, which runs and records the day', async () => {
  const h = await make();
  h.controller.dayProgress(first);
  expect(h.sched.pending()!.ms).toBe(AUTO_SYNC_DELAY_MS);
  expect(h.calls).toHaveLength(0);
  h.sched.fire();
  await until(() => !h.controller.snapshot().syncing && h.controller.snapshot().dataVersion > 0);
  expect(h.calls.length).toBeGreaterThan(0);
  const s = h.controller.snapshot();
  expect(s.settings.lastAutoDate).toBe(TODAY);
  expect(s.settings.lastOkAt).not.toBeNull();
  expect(s.dataVersion).toBeGreaterThan(0);
  // Answering more the same day does not schedule again.
  h.controller.dayProgress({ ...first, answered: 2 });
  expect(h.sched.pending()).toBeNull();
});

test('answering several questions in a row keeps the one pending sync rather than scheduling more', async () => {
  const h = await make();
  h.controller.dayProgress(first);
  const pending = h.sched.pending();
  h.controller.dayProgress({ ...first, answered: 2 });
  h.controller.dayProgress({ ...first, answered: 3 });
  expect(h.sched.pending()).toBe(pending);
});

test('a day with no answers never schedules', async () => {
  const h = await make();
  h.controller.dayProgress({ ...first, answered: 0 });
  expect(h.sched.pending()).toBeNull();
});

test('a failed auto-sync does not set lastAutoDate, and your next answer schedules another try', async () => {
  const h = await make({ route: garminRoute({ steps: { status: 500 } }) });
  h.controller.dayProgress(first);
  h.sched.fire();
  await until(() => !h.controller.snapshot().syncing && h.controller.snapshot().dataVersion > 0);
  expect(h.controller.snapshot().lastFailure).toBe('server');
  expect(h.controller.snapshot().settings.lastAutoDate).toBeNull();
  h.controller.dayProgress({ ...first, answered: 2 });
  expect(h.sched.pending()).not.toBeNull();
});

test('clearing your only answer inside the delay cancels it; a past-day save does not', async () => {
  const h = await make();
  h.controller.dayProgress(first);
  h.controller.dayProgress({ date: '2026-12-02', todayDate: TODAY, answered: 0 });
  expect(h.sched.pending()).not.toBeNull();
  h.controller.dayProgress({ date: TODAY, todayDate: TODAY, answered: 0 });
  expect(h.sched.pending()).toBeNull();
});

test('auto-sync stays off when the key was rejected, auto-sync is off, or nothing is connected', async () => {
  for (const o of [{ settings: { needsKey: true } }, { settings: { autoSync: false } }, { connected: false }]) {
    const h = await make(o);
    h.controller.dayProgress(first);
    expect(h.sched.pending()).toBeNull();
  }
});

test('overlapping syncNow calls share one run', async () => {
  const h = await make();
  const [a, b] = await Promise.all([h.controller.syncNow(), h.controller.syncNow()]);
  expect(a).toBe(b);
  expect(h.calls.filter(isToken)).toHaveLength(1);
  expect(new Set(h.dataUrls()).size).toBe(h.dataUrls().length);
});

test('syncNow when not connected does nothing', async () => {
  const h = await make({ connected: false });
  expect(await h.controller.syncNow()).toMatchObject({ ran: false, skippedReason: 'not_connected' });
  expect(h.calls).toHaveLength(0);
});

test('a rejected key aborts, is remembered across restarts, and silences auto-sync', async () => {
  const h = await make({ route: (c) => (isToken(c) ? { status: 401 } : { status: 200, body: '[]' }) });
  expect((await h.controller.syncNow()).aborted).toBe('auth');
  expect(h.controller.snapshot().settings.needsKey).toBe(true);
  expect(h.prefsBox.value.needsKey).toBe(true);
  expect(h.controller.snapshot().lastFailure).toBe('auth');
  h.controller.dayProgress(first);
  expect(h.sched.pending()).toBeNull();
});

describe('connect', () => {
  test('a malformed key is refused without any network call', async () => {
    const h = await make({ connected: false });
    expect(await h.controller.connect('abc')).toMatchObject({ ok: false, kind: 'invalid_format' });
    expect(h.keyBox.value).toBeNull();
    expect(h.calls).toHaveLength(0);
  });
  test('a rejected key is never stored', async () => {
    const h = await make({ connected: false, route: () => ({ status: 401 }) });
    expect(await h.controller.connect('GCDC_bad')).toMatchObject({ ok: false, kind: 'auth' });
    expect(h.keyBox.value).toBeNull();
    expect(h.controller.snapshot().connected).toBe(false);
  });
  test('network down is reported and nothing is stored', async () => {
    const h = await make({ connected: false, route: () => new TypeError('offline') });
    expect(await h.controller.connect('GCDC_x')).toMatchObject({ ok: false, kind: 'network' });
    expect(h.keyBox.value).toBeNull();
  });
  test('success verifies once, stores the key, runs the first sync, and keeps the key out of the prefs', async () => {
    const h = await make({
      connected: false,
      route: garminRoute({ steps: ok([{ calendarDate: '2026-12-02', totalSteps: 9000, stepGoal: 8000 }]) }),
    });
    const r = await h.controller.connect('  GCDC_good  ');
    expect(r.ok).toBe(true);
    if (r.ok) expect(syncSucceeded(r.outcome)).toBe(true);
    expect(h.calls.filter(isToken)).toHaveLength(1);
    expect(h.keyBox.value).toBe('GCDC_good');
    expect(h.controller.snapshot()).toMatchObject({ connected: true });
    expect(h.controller.snapshot().settings.needsKey).toBe(false);
    expect(await h.store.garminDayCount()).toBe(1);
    expect(JSON.stringify(h.prefsBox.value)).not.toContain('GCDC_');
  });
  test('replacing the key after a rejection clears needsKey', async () => {
    const h = await make({ settings: { needsKey: true } });
    const r = await h.controller.connect('GCDC_new');
    expect(r.ok).toBe(true);
    expect(h.controller.snapshot().settings.needsKey).toBe(false);
    expect(h.keyBox.value).toBe('GCDC_new');
  });
});

test('disconnect deletes the key and token cache, keeps the data, and stops syncing; wipeData then empties it', async () => {
  const h = await make();
  await h.store.applyGarminFetch({ group: 'steps', through: TODAY, rows: [{ date: '2026-12-02', metric: 'steps', value: 9000, complete: true }] });
  await h.controller.disconnect();
  expect(h.keyBox.value).toBeNull();
  expect(h.controller.snapshot().connected).toBe(false);
  expect(h.forget).toHaveBeenCalled();
  expect(await h.store.garminDayCount()).toBe(1);
  await h.controller.syncNow();
  expect(h.calls).toHaveLength(0);
  const before = h.controller.snapshot().dataVersion;
  await h.controller.wipeData();
  expect(await h.store.garminDayCount()).toBe(0);
  expect(h.controller.snapshot().dataVersion).toBe(before + 1);
});

test('wiping during a sync leaves nothing behind, and disconnecting does not flag the key as bad', async () => {
  const h = await make();
  const running = h.controller.syncNow();
  await h.controller.disconnect();
  const wiped = h.controller.wipeData();
  await Promise.all([running, wiped]);
  expect(await h.store.garminDayCount()).toBe(0);
  expect(h.controller.snapshot()).toMatchObject({ connected: false, syncing: false, lastFailure: null });
  expect(h.controller.snapshot().settings.needsKey).toBe(false);
  expect(h.prefsBox.value.needsKey).toBe(false);
});

test('setToggle persists, bumps dataVersion, and the next sync skips that endpoint; a failed save rejects and changes nothing', async () => {
  const h = await make();
  const before = h.controller.snapshot().dataVersion;
  await h.controller.setToggle('sleep', false);
  expect(h.prefsBox.value.metrics.sleep).toBe(false);
  expect(h.controller.snapshot().dataVersion).toBe(before + 1);
  await h.controller.syncNow();
  expect(h.dataUrls().some((u) => u.includes('/sleep-service/'))).toBe(false);

  h.saveFails.on = true;
  const snap = h.controller.snapshot();
  await expect(h.controller.setToggle('hydration', true)).rejects.toThrow();
  expect(h.controller.snapshot()).toBe(snap);
  expect(h.controller.snapshot().settings.metrics.hydration).toBe(GARMIN_DEFAULT_TOGGLES.hydration);
});

test('subscribe notifies on change; snapshot is a new object only when something changed', async () => {
  const h = await make();
  const seen: unknown[] = [];
  const off = h.controller.subscribe(() => seen.push(h.controller.snapshot()));
  const a = h.controller.snapshot();
  expect(h.controller.snapshot()).toBe(a);
  await h.controller.setAutoSync(false);
  expect(seen.length).toBeGreaterThan(0);
  expect(h.controller.snapshot()).not.toBe(a);
  off();
  const n = seen.length;
  await h.controller.setAutoSync(true);
  expect(seen).toHaveLength(n);
});
