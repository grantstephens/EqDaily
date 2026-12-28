import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { SqliteStore } from '../storage/SqliteStore';
import { openNodeSqlite } from '../storage/nodeSqlite';
import { exportBundle, exportFileName, formatRowError, importBundle } from './bundle';
import type { Store } from '../domain/store';

const open = () => SqliteStore.open(openNodeSqlite(':memory:'));
async function seeded(): Promise<Store> {
  const s = await open();
  const mood = await s.addQuestion({ label: 'Mood', type: 'scale', config: { min: 0, max: 1 }, hideFromInsights: true });
  const sym = await s.addQuestion({ label: 'Symptoms, "misc"', type: 'checkboxes', config: { options: ['Headache', 'Asthma'], allowOther: true }, hideFromInsights: false });
  const note = await s.addQuestion({ label: 'Thankful', type: 'text', config: { multiline: true, showFrequent: true }, hideFromInsights: false });
  const old = await s.addQuestion({ label: 'Old', type: 'yesno', config: {} as never, hideFromInsights: false });
  await s.setAnswer('2026-10-01', mood.id, 0.7);
  await s.setAnswer('2026-10-01', sym.id, ['Headache', 'Wheezy']);
  await s.setAnswer('2026-10-02', sym.id, []);
  await s.setAnswer('2026-10-02', note.id, 'family,\n"coffee"');
  await s.setAnswer('2026-10-02', old.id, false);
  await s.setArchived(old.id, true);
  return s;
}
const files = (b: Uint8Array) => ({ q: strFromU8(unzipSync(b)['questions.csv']!), a: strFromU8(unzipSync(b)['answers.csv']!) });

test('export → import into empty → export is byte-identical', async () => {
  const a = await seeded();
  const first = await exportBundle(a);
  const b = await open();
  const r = await importBundle(b, first, false);
  expect(r.errors).toEqual([]);
  expect(r).toMatchObject({ questionsAdded: 4, answersAdded: 5 });
  expect(files(await exportBundle(b))).toEqual(files(first));
});
test('round trip preserves archived state, hideFromInsights, empty-array answers and awkward text', async () => {
  const b = await open();
  await importBundle(b, await exportBundle(await seeded()), false);
  const qs = await b.listQuestions({ includeArchived: true });
  expect(qs.find((q) => q.label === 'Old')!.archivedAt).not.toBeNull();
  expect(qs.find((q) => q.label === 'Mood')!.hideFromInsights).toBe(true);
  const day2 = await b.getAnswers('2026-10-02');
  expect(day2.map((x) => x.value)).toContainEqual([]);
  expect(day2.map((x) => x.value)).toContain('family,\n"coffee"');
});
test('importing twice skips, overwrite replaces', async () => {
  const s = await seeded();
  const bytes = await exportBundle(s);
  expect(await importBundle(s, bytes, false)).toMatchObject({ questionsAdded: 0, answersAdded: 0, answersSkipped: 5 });
  expect(await importBundle(s, bytes, true)).toMatchObject({ answersAdded: 5, answersSkipped: 0 });
});
test('answers attach to an existing archived question instead of duplicating it', async () => {
  const s = await seeded();
  const bytes = await exportBundle(s);
  await importBundle(s, bytes, true);
  expect((await s.listQuestions({ includeArchived: true })).filter((q) => q.label === 'Old')).toHaveLength(1);
});
describe('importing into a question with a different range', () => {
  const withMood = async (min: number, max: number, value?: number) => {
    const s = await open();
    const q = await s.addQuestion({ label: 'Mood', type: 'scale', config: { min, max }, hideFromInsights: false });
    if (value !== undefined) await s.setAnswer('2026-10-01', q.id, value);
    return { s, id: q.id };
  };
  test('an unanswered question takes the range of the backup, so its answers keep their meaning', async () => {
    const backup = await exportBundle((await withMood(0, 5, 0)).s);
    const { s, id } = await withMood(1, 10);
    expect(await importBundle(s, backup, false)).toMatchObject({ errors: [], questionsAdded: 0, answersAdded: 1 });
    expect((await s.listQuestions())[0]).toMatchObject({ id, config: { min: 0, max: 5 } });
    expect((await s.getAnswers('2026-10-01'))[0]!.value).toBe(0);
  });
  test('an answered question reports a conflict at its questions.csv row, and nothing is written', async () => {
    const backup = await exportBundle((await withMood(1, 5, 5)).s);
    const { s } = await withMood(1, 10, 9);
    const r = await importBundle(s, backup, true);
    expect(r.errors).toHaveLength(1);
    expect(formatRowError(r.errors[0]!)).toMatch(/^questions\.csv row 2: "Mood" already has answers/);
    expect((await s.getAnswers('2026-10-01'))[0]!.value).toBe(9);
  });
});
test('exportFileName', () => { expect(exportFileName('2026-10-05')).toBe('eqdaily-2026-10-05.zip'); });

describe('malformed input aborts with nothing written', () => {
  const zip = (a: string, q: string) => zipSync({ 'answers.csv': strToU8(a), 'questions.csv': strToU8(q) });
  const Q = 'label,type,config_json,sort,archived\nMood,scale,"{""min"":0,""max"":10,""hideFromInsights"":false}",0,\n';
  const H = 'date,question,type,value,updated\n';
  const T = '2026-10-01T00:00:00Z';

  test('not a zip', async () => {
    const r = await importBundle(await open(), strToU8('date,body\n'), false);
    expect(r.errors[0]).toMatchObject({ file: 'zip' });
  });
  test('missing file', async () => {
    const r = await importBundle(await open(), zipSync({ 'answers.csv': strToU8(H) }), false);
    expect(r.errors[0]!.message).toMatch(/questions\.csv/);
  });
  test.each([
    ['bad date', `2026-02-30,Mood,scale,5,${T}`],
    ['out-of-range value', `2026-10-01,Mood,scale,50,${T}`],
    ['unparseable value', `2026-10-01,Mood,scale,abc,${T}`],
    ['bad timestamp', '2026-10-01,Mood,scale,5,yesterday'],
    ['unknown question', `2026-10-01,Ghost,scale,5,${T}`],
    ['wrong field count', `2026-10-01,Mood,scale`],
  ])('%s → error with row number, store untouched', async (_n, row) => {
    const s = await open();
    const r = await importBundle(s, zip(`${H}2026-10-01,Mood,scale,5,${T}\n${row}\n`, Q), false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ file: 'answers.csv', row: 3 });
    expect(formatRowError(r.errors[0]!)).toMatch(/^answers\.csv row 3: /);
    expect(r.answersAdded).toBe(0);
    expect(await s.listQuestions({ includeArchived: true })).toEqual([]);
  });
  test('a blank text answer is an error, and does not delete the stored answer', async () => {
    const s = await open();
    const note = await s.addQuestion({ label: 'Note', type: 'text', config: { multiline: false, showFrequent: false }, hideFromInsights: false });
    await s.setAnswer('2026-10-01', note.id, 'keep me');
    const r = await importBundle(s, zip(`${H}2026-10-01,Note,text,,${T}\n`, Q), true);
    expect(r.errors.map(formatRowError)).toEqual(['answers.csv row 2: cannot read value "" as text']);
    expect((await s.getAnswers('2026-10-01'))[0]!.value).toBe('keep me');
  });
  test('unknown header column rejected by name', async () => {
    const r = await importBundle(await open(), zip('date,question,type,value,updated,extra\n', Q), false);
    expect(r.errors[0]!.message).toMatch(/extra/);
  });
  test('BOM and CRLF tolerated', async () => {
    const s = await open();
    const r = await importBundle(s, zip(`﻿${H.replace(/\n/g, '\r\n')}2026-10-01,Mood,scale,5,${T}\r\n`, `﻿${Q.replace(/\n/g, '\r\n')}`), false);
    expect(r.errors).toEqual([]);
    expect(r.answersAdded).toBe(1);
  });
  test('config_json that is not an object', async () => {
    const r = await importBundle(await open(), zip(H, 'label,type,config_json,sort,archived\nMood,scale,5,0,\n'), false);
    expect(r.errors[0]).toMatchObject({ file: 'questions.csv', row: 2 });
  });
  test('invalid question definition reports its questions.csv row', async () => {
    const r = await importBundle(await open(), zip(H, 'label,type,config_json,sort,archived\nBad,scale,"{""min"":5,""max"":1}",0,\n'), false);
    expect(r.errors[0]).toMatchObject({ file: 'questions.csv', row: 2 });
  });
});

describe('Garmin data in the backup', () => {
  const readings = [
    { date: '2026-10-02', metric: 'weight_kg', value: 72.43, complete: true },
    { date: '2026-10-01', metric: 'steps', value: 123456, complete: true },
    { date: '2026-10-02', metric: 'steps', value: 2100, complete: false },
    { date: '2026-10-01', metric: 'resting_hr', value: 51, complete: true },
  ] as const;
  const withGarmin = async () => {
    const s = await seeded();
    await s.applyGarminFetch({ group: 'steps', through: '2026-10-02', rows: [...readings] });
    return s;
  };
  const names = (b: Uint8Array) => Object.keys(unzipSync(b)).sort();
  const all = (s: Store) => s.garminBetween('2000-01-01', '2100-01-01').then((rs) => rs.map(({ fetched: _f, ...r }) => r));

  test('export adds garmin.csv, ordered by date then metric, with each reading\'s finished flag', async () => {
    const zip = unzipSync(await exportBundle(await withGarmin()));
    expect(Object.keys(zip).sort()).toEqual(['answers.csv', 'garmin.csv', 'questions.csv']);
    expect(strFromU8(zip['garmin.csv']!)).toBe(
      'date,metric,value,complete\n2026-10-01,resting_hr,51,1\n2026-10-01,steps,123456,1\n2026-10-02,steps,2100,0\n2026-10-02,weight_kg,72.43,1\n',
    );
  });
  test('with no Garmin data there is no garmin.csv: the backup is exactly what it was before Garmin sync existed', async () => {
    expect(names(await exportBundle(await seeded()))).toEqual(['answers.csv', 'questions.csv']);
  });
  test('export → import into an empty store → export is byte-identical, readings and their flags intact', async () => {
    const first = await exportBundle(await withGarmin());
    const b = await open();
    const r = await importBundle(b, first, false);
    expect(r).toMatchObject({ errors: [], answersAdded: 5, garminAdded: 4, garminSkipped: 0 });
    expect(await all(b)).toEqual([
      { date: '2026-10-01', metric: 'resting_hr', value: 51, complete: true },
      { date: '2026-10-01', metric: 'steps', value: 123456, complete: true },
      { date: '2026-10-02', metric: 'steps', value: 2100, complete: false },
      { date: '2026-10-02', metric: 'weight_kg', value: 72.43, complete: true },
    ]);
    const second = unzipSync(await exportBundle(b));
    for (const [name, bytes] of Object.entries(unzipSync(first))) expect(strFromU8(second[name]!)).toBe(strFromU8(bytes));
  });
  test('sync bookkeeping is not restored, so the next sync back-fills instead of trusting a stale watermark', async () => {
    const b = await open();
    await importBundle(b, await exportBundle(await withGarmin()), false);
    expect((await b.garminSyncState()).fetchedThrough).toEqual({});
  });
  test('a backup from before Garmin sync existed (no garmin.csv) still imports, with no Garmin counts', async () => {
    const r = await importBundle(await open(), await exportBundle(await seeded()), false);
    expect(r).toMatchObject({ errors: [], questionsAdded: 4, garminAdded: 0, garminSkipped: 0 });
  });
  test('existing readings are kept unless Overwrite; Overwrite never replaces a finished day with a partial one', async () => {
    const backup = await exportBundle(await withGarmin());
    const target = await open();
    await target.applyGarminFetch({ group: 'steps', through: '2026-10-02', rows: [
      { date: '2026-10-01', metric: 'steps', value: 999, complete: true }, { date: '2026-10-02', metric: 'steps', value: 5000, complete: true },
    ] });
    expect(await importBundle(target, backup, false)).toMatchObject({ errors: [], garminAdded: 2, garminSkipped: 2 });
    expect((await all(target)).filter((r) => r.metric === 'steps').map((r) => r.value)).toEqual([999, 5000]);
    expect(await importBundle(target, backup, true)).toMatchObject({ errors: [], garminAdded: 3, garminSkipped: 1 });
    const steps = (await all(target)).filter((r) => r.metric === 'steps');
    expect(steps.map((r) => r.value)).toEqual([123456, 5000]); // the backup's 2 Oct row is partial
    expect(steps[1]!.complete).toBe(true);
  });
  test('a repeated (date, metric) in garmin.csv: the last row wins', async () => {
    const base = await exportBundle(await seeded());
    const bundle = zipSync({ ...unzipSync(base), 'garmin.csv': strToU8('date,metric,value,complete\n2026-10-01,steps,1,1\n2026-10-01,steps,2,1\n') });
    const b = await open();
    expect(await importBundle(b, bundle, false)).toMatchObject({ errors: [], garminAdded: 1 });
    expect((await all(b)).map((r) => r.value)).toEqual([2]);
  });

  describe('a bad garmin.csv blocks the whole import and writes nothing', () => {
    const bundleWith = async (garmin: string) => zipSync({ ...unzipSync(await exportBundle(await seeded())), 'garmin.csv': strToU8(garmin) });
    const GH = 'date,metric,value,complete\n';
    const untouched = async (b: Store) => {
      expect(await b.listQuestions({ includeArchived: true })).toEqual([]);
      expect(await all(b)).toEqual([]);
    };

    test('every bad row is reported with its row number, and the good answers beside it are not imported either', async () => {
      const b = await open();
      const r = await importBundle(b, await bundleWith(
        `${GH}2026-13-01,steps,1,1\n2026-10-01,floors_climbed,2,1\n2026-10-01,steps,lots,1\n2026-10-01,steps,,1\n2026-10-01,steps,3,yes\n2026-10-02,steps,4,1\n`,
      ), false);
      expect(r.errors.map(formatRowError)).toEqual([
        'garmin.csv row 2: invalid date "2026-13-01"',
        'garmin.csv row 3: unknown metric "floors_climbed"',
        'garmin.csv row 4: cannot read "lots" as a number',
        'garmin.csv row 5: cannot read "" as a number',
        'garmin.csv row 6: complete must be 1 or 0, not "yes"',
      ]);
      expect(r).toMatchObject({ questionsAdded: 0, answersAdded: 0, garminAdded: 0 });
      await untouched(b);
    });
    test('a wrong header is reported, not guessed at', async () => {
      const b = await open();
      const r = await importBundle(b, await bundleWith('day,metric,value,complete\n2026-10-01,steps,1,1\n'), false);
      expect(r.errors.map(formatRowError)).toEqual(expect.arrayContaining(['garmin.csv row 1: unknown column "day"', 'garmin.csv row 1: missing column "date"']));
      await untouched(b);
    });
    test('an empty garmin.csv file is an error, but a header-only one is simply no readings', async () => {
      const b = await open();
      expect((await importBundle(b, await bundleWith(''), false)).errors.map(formatRowError)).toEqual(['garmin.csv row 1: file is empty']);
      await untouched(b);
      expect(await importBundle(b, await bundleWith(GH), false)).toMatchObject({ errors: [], garminAdded: 0 });
    });
  });
});
