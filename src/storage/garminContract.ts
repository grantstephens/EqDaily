import type { GarminRow } from '../domain/garminMetrics';
import type { ImportPlan, Store } from '../domain/store';

const row = (date: string, metric: GarminRow['metric'], value: number, complete = true): GarminRow => ({ date, metric, value, complete });

export function runGarminStoreContract(name: string, newStore: () => Promise<Store>): void {
  describe(`${name}: Garmin data`, () => {
    let store: Store;
    beforeEach(async () => { store = await newStore(); });
    afterEach(async () => { await store.close(); });

    test('rows round-trip; between is inclusive and ordered by (date, metric)', async () => {
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [
        row('2026-12-03', 'steps', 5), row('2026-12-01', 'step_goal', 8000), row('2026-12-01', 'steps', 7000), row('2026-12-09', 'steps', 1),
      ] });
      const got = await store.garminBetween('2026-12-01', '2026-12-03');
      expect(got.map((r) => `${r.date} ${r.metric} ${r.value} ${r.complete}`)).toEqual([
        '2026-12-01 step_goal 8000 true', '2026-12-01 steps 7000 true', '2026-12-03 steps 5 true']);
      expect(got[0]!.fetched).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
    });
    test('applying the same result twice is idempotent: one row per (date, metric)', async () => {
      const result = { group: 'steps' as const, through: '2026-12-03', rows: [row('2026-12-02', 'steps', 9000)] };
      await store.applyGarminFetch(result);
      await store.applyGarminFetch(result);
      expect(await store.garminBetween('2026-12-02', '2026-12-02')).toHaveLength(1);
      expect(await store.garminDayCount()).toBe(1);
    });
    test('a later fetch overwrites the value: the 9 pm partial day is replaced by the next day\'s full count', async () => {
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-02', rows: [row('2026-12-02', 'steps', 6000, false)] });
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [row('2026-12-02', 'steps', 9100, true)] });
      const [r] = await store.garminBetween('2026-12-02', '2026-12-02');
      expect(r).toMatchObject({ value: 9100, complete: true });
    });
    test('a finished day is never un-finished by a later partial row', async () => {
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [row('2026-12-02', 'steps', 9100, true)] });
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [row('2026-12-02', 'steps', 9200, false)] });
      const [r] = await store.garminBetween('2026-12-02', '2026-12-02');
      expect(r).toMatchObject({ value: 9200, complete: true });
    });
    test('sync state: per-group watermark that never moves back, oldest incomplete row per metric', async () => {
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [
        row('2026-12-03', 'steps', 5, false), row('2026-11-30', 'steps', 5, false), row('2026-12-01', 'step_goal', 8000, true)] });
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-01', rows: [] });
      expect(await store.garminSyncState()).toEqual({
        fetchedThrough: { steps: '2026-12-03' },
        oldestIncomplete: { steps: '2026-11-30' },
      });
    });
    test('an empty fetch still advances the watermark (a 204 window must not be re-back-filled forever)', async () => {
      await store.applyGarminFetch({ group: 'hrv', through: '2026-12-03', rows: [] });
      expect((await store.garminSyncState()).fetchedThrough).toEqual({ hrv: '2026-12-03' });
      expect(await store.garminDayCount()).toBe(0);
    });
    test('an invalid row rejects the whole call and writes nothing', async () => {
      await expect(store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [row('2026-12-02', 'steps', 1), row('2026-12-02', 'steps_x' as never, 2)] })).rejects.toThrow();
      await expect(store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [row('2026-12-02', 'steps', 1), row('2026-12-03', 'steps', NaN)] })).rejects.toThrow();
      await expect(store.applyGarminFetch({ group: 'steps', through: '2026-13-01', rows: [] })).rejects.toThrow();
      await expect(store.applyGarminFetch({ group: 'nope' as never, through: '2026-12-03', rows: [] })).rejects.toThrow();
      expect(await store.garminBetween('2026-01-01', '2026-12-31')).toEqual([]);
      expect(await store.garminSyncState()).toEqual({ fetchedThrough: {}, oldestIncomplete: {} });
    });
    test('wipe removes Garmin rows and watermarks, never questions or answers', async () => {
      const q = await store.addQuestion({ label: 'Mood', type: 'scale', config: { min: 0, max: 10 }, hideFromInsights: false });
      await store.setAnswer('2026-12-02', q.id, 5);
      await store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [row('2026-12-02', 'steps', 9000)] });
      await store.wipeGarminData();
      expect(await store.garminDayCount()).toBe(0);
      expect(await store.garminSyncState()).toEqual({ fetchedThrough: {}, oldestIncomplete: {} });
      expect(await store.getAnswers('2026-12-02')).toHaveLength(1);
      await expect(store.wipeGarminData()).resolves.toBeUndefined(); // idempotent
    });
    test('Garmin writes serialise with answer autosaves (no interleaved BEGINs)', async () => {
      const q = await store.addQuestion({ label: 'Mood', type: 'scale', config: { min: 0, max: 10 }, hideFromInsights: false });
      await Promise.all([
        store.setAnswer('2026-12-01', q.id, 1),
        store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [row('2026-12-01', 'steps', 1)] }),
        store.setAnswer('2026-12-02', q.id, 2),
        store.applyGarminFetch({ group: 'hrv', through: '2026-12-03', rows: [row('2026-12-02', 'hrv_night', 40)] }),
        store.wipeGarminData().then(() => store.applyGarminFetch({ group: 'sleep', through: '2026-12-03', rows: [row('2026-12-03', 'sleep_min', 400)] })),
      ]);
      expect((await store.answersBetween('2026-12-01', '2026-12-02')).map((a) => a.value)).toEqual([1, 2]);
      expect((await store.garminBetween('2026-12-03', '2026-12-03')).map((r) => r.metric)).toEqual(['sleep_min']);
    });

    describe('applyImport restores Garmin readings', () => {
      const plan = (garmin: GarminRow[], answers: ImportPlan['answers'] = []): ImportPlan => ({ newQuestions: [], updatedQuestions: [], answers, garmin });
      const mood = () => store.addQuestion({ label: 'Mood', type: 'scale', config: { min: 0, max: 10 }, hideFromInsights: false });
      const dump = async () => (await store.garminBetween('2000-01-01', '2100-01-01')).map((r) => `${r.date} ${r.metric} ${r.value} ${r.complete}`);

      test('readings are written and counted; fetched is stamped now; no sync watermark is invented', async () => {
        const r = await store.applyImport(plan([row('2026-10-01', 'steps', 9000), row('2026-10-01', 'resting_hr', 50, false)]), false);
        expect(r).toMatchObject({ garminAdded: 2, garminSkipped: 0 });
        expect(await dump()).toEqual(['2026-10-01 resting_hr 50 false', '2026-10-01 steps 9000 true']);
        expect((await store.garminBetween('2026-10-01', '2026-10-01'))[0]!.fetched).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
        expect(await store.garminSyncState()).toMatchObject({ fetchedThrough: {} });
      });
      test('existing readings are skipped unless overwrite; overwrite never replaces a finished reading with a partial one', async () => {
        await store.applyGarminFetch({ group: 'steps', through: '2026-10-02', rows: [row('2026-10-01', 'steps', 111)] });
        const p = plan([row('2026-10-01', 'steps', 222, false), row('2026-10-02', 'steps', 333)]);
        expect(await store.applyImport(p, false)).toMatchObject({ garminAdded: 1, garminSkipped: 1 });
        expect(await dump()).toEqual(['2026-10-01 steps 111 true', '2026-10-02 steps 333 true']);
        expect(await store.applyImport(p, true)).toMatchObject({ garminAdded: 1, garminSkipped: 1 });
        expect(await dump()).toEqual(['2026-10-01 steps 111 true', '2026-10-02 steps 333 true']);
      });
      test('overwrite replaces a finished reading with a finished one, and a partial one with either', async () => {
        await store.applyGarminFetch({ group: 'steps', through: '2026-10-03', rows: [
          row('2026-10-01', 'steps', 1), row('2026-10-02', 'steps', 2, false), row('2026-10-03', 'steps', 3, false)] });
        const p = plan([row('2026-10-01', 'steps', 10), row('2026-10-02', 'steps', 20), row('2026-10-03', 'steps', 30, false)]);
        expect(await store.applyImport(p, true)).toMatchObject({ garminAdded: 3, garminSkipped: 0 });
        expect(await dump()).toEqual(['2026-10-01 steps 10 true', '2026-10-02 steps 20 true', '2026-10-03 steps 30 false']);
      });
      test('is atomic with the answers: one bad answer leaves no readings behind either', async () => {
        const q = await mood();
        const bad = plan([row('2026-10-01', 'steps', 9000)], [
          { date: '2026-10-01', ref: { id: q.id }, value: 5, updated: 'T' },
          { date: '2026-10-02', ref: { id: q.id }, value: 99, updated: 'T' },
        ]);
        await expect(store.applyImport(bad, false)).rejects.toThrow();
        expect(await dump()).toEqual([]);
        expect(await store.getAnswers('2026-10-01')).toEqual([]);
      });
      test('readings and answers land together in one import', async () => {
        const q = await mood();
        await store.applyImport(plan([row('2026-10-01', 'steps', 9000)], [{ date: '2026-10-01', ref: { id: q.id }, value: 6, updated: 'T' }]), false);
        expect(await dump()).toEqual(['2026-10-01 steps 9000 true']);
        expect((await store.getAnswers('2026-10-01'))[0]!.value).toBe(6);
      });
    });
  });
}
