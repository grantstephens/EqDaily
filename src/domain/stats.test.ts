import { addDays } from './date';
import type { Answer, Question } from './question';
import { frequentPhrases, previousDates, rangeDates, summarize } from './stats';

const base = { hideFromInsights: false, sort: 0, archivedAt: null, created: 'T' };
const mood: Question = { ...base, id: 1, label: 'Mood', type: 'scale', config: { min: 0, max: 10 } };
const ex: Question = { ...base, id: 2, label: 'Exercise', type: 'yesno', config: {} as never };
const sym: Question = { ...base, id: 3, label: 'Sym', type: 'checkboxes', config: { options: ['a', 'b'], allowOther: true } };
const en: Question = { ...base, id: 4, label: 'Energy', type: 'choice', config: { options: ['Low', 'High'], allowOther: false } };
const bed: Question = { ...base, id: 5, label: 'Bed', type: 'time', config: {} as never };
const note: Question = { ...base, id: 6, label: 'Thx', type: 'text', config: { multiline: true, showFrequent: true } };
const a = (q: Question, date: string, value: Answer['value']): Answer => ({ date, questionId: q.id, value, updated: 'T' });
const D = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']; // 4-day window

describe('rangeDates / previousDates', () => {
  test('7 days ends on end and is ascending', () => {
    const r = rangeDates('2026-10-07', 7, null);
    expect(r).toHaveLength(7);
    expect(r[0]).toBe('2026-10-01'); expect(r[6]).toBe('2026-10-07');
  });
  test('all runs from first answer', () => {
    expect(rangeDates('2026-10-03', 'all', '2026-10-01')).toEqual(['2026-10-01', '2026-10-02', '2026-10-03']);
  });
  test('all with no answers is just today', () => {
    expect(rangeDates('2026-10-03', 'all', null)).toEqual(['2026-10-03']);
  });
  test('all with a first answer after today is just today', () => {
    expect(rangeDates('2026-10-03', 'all', '2026-10-09')).toEqual(['2026-10-03']);
  });
  test('previous window is the same length, immediately before', () => {
    expect(previousDates(['2026-10-03', '2026-10-04'], 7)).toEqual(['2026-10-01', '2026-10-02']);
    expect(previousDates(['2026-10-03'], 'all')).toEqual([]);
  });
});

describe('coverage before you started', () => {
  test('days before the first answer are not counted as missed', () => {
    const s = summarize(mood, [a(mood, D[2]!, 4), a(mood, D[3]!, 8)], D, [], [], D[2]!);
    expect(s).toMatchObject({ coverage: { answered: 2, total: 2 } });
  });
  test('without a start date the whole window counts', () => {
    const s = summarize(mood, [a(mood, D[2]!, 4)], D, []);
    expect(s).toMatchObject({ coverage: { answered: 1, total: 4 } });
  });
  test('a start date before the window changes nothing', () => {
    const s = summarize(mood, [a(mood, D[2]!, 4)], D, [], [], '2026-09-01');
    expect(s).toMatchObject({ coverage: { answered: 1, total: 4 } });
  });
});

describe('numeric', () => {
  test('average over answered days only; coverage counts skips', () => {
    const s = summarize(mood, [a(mood, D[0]!, 4), a(mood, D[2]!, 8)], D, []);
    expect(s).toMatchObject({ kind: 'numeric', average: 6, previousAverage: null, change: null, coverage: { answered: 2, total: 4 }, axisMin: 0, axisMax: 10 });
    if (s.kind === 'numeric') expect(s.points.map((p) => p.date)).toEqual([D[0], D[2]]);
  });
  test('change vs previous window', () => {
    const s = summarize(mood, [a(mood, D[0]!, 6)], D, [a(mood, '2026-09-30', 4)], ['2026-09-30']);
    expect(s).toMatchObject({ average: 6, previousAverage: 4, change: 2 });
  });
  test('previous answers outside the previous window are ignored', () => {
    const s = summarize(mood, [a(mood, D[0]!, 6)], D, [a(mood, '2026-01-01', 4)], ['2026-09-30']);
    expect(s).toMatchObject({ previousAverage: null, change: null });
  });
  test('no answers: null average, no NaN', () => {
    const s = summarize(mood, [], D, []);
    expect(s).toMatchObject({ average: null, change: null, coverage: { answered: 0, total: 4 } });
  });
  test('ignores other questions and out-of-window dates', () => {
    const s = summarize(mood, [a(ex, D[0]!, true), a(mood, '2026-01-01', 9)], D, []);
    expect(s).toMatchObject({ average: null, coverage: { answered: 0, total: 4 } });
  });
  test('number axis derives from data when config has no bounds', () => {
    const meals: Question = { ...base, id: 9, label: 'M', type: 'number', config: { decimals: 0, unit: 'meals' } };
    const s = summarize(meals, [a(meals, D[0]!, 2), a(meals, D[1]!, 5)], D, []);
    expect(s).toMatchObject({ axisMin: 0, axisMax: 5, unit: 'meals' });
  });
  test('single point has a non-degenerate axis', () => {
    const meals: Question = { ...base, id: 9, label: 'M', type: 'number', config: { decimals: 0 } };
    const s = summarize(meals, [a(meals, D[0]!, 3)], D, []);
    if (s.kind !== 'numeric') throw new Error();
    expect(s.axisMax).toBeGreaterThan(s.axisMin);
  });
  test('all-zero data has a non-degenerate axis', () => {
    const meals: Question = { ...base, id: 9, label: 'M', type: 'number', config: { decimals: 0 } };
    const s = summarize(meals, [a(meals, D[0]!, 0)], D, []);
    if (s.kind !== 'numeric') throw new Error();
    expect(s.axisMax).toBeGreaterThan(s.axisMin);
  });
});

describe('trend overlay', () => {
  const day = (i: number) => addDays('2026-09-01', i);
  const answersOf = (q: Question, values: (number | string)[]) => values.map((v, i) => a(q, day(i), v));
  const lastWeek = Array.from({ length: 7 }, (_, i) => day(33 + i));

  test('the baseline is the all-time mean even when the window is a week, and the trend stays inside the window', () => {
    const vals = Array.from({ length: 40 }, (_, i) => (i < 30 ? 3 : 8));
    const s = summarize(mood, answersOf(mood, vals), lastWeek, []);
    if (s.kind !== 'numeric') throw new Error();
    expect(s.average).toBe(8);
    expect(s.overlay!.baseline).toBeCloseTo((30 * 3 + 10 * 8) / 40, 10);
    expect(s.overlay!.trend.map((p) => p.date)).toEqual(lastWeek);
  });
  test('thirteen answers is too few for a long-term line; fourteen is enough', () => {
    const window = Array.from({ length: 14 }, (_, i) => day(i));
    expect(summarize(mood, answersOf(mood, Array(13).fill(5)), window, [])).toMatchObject({ overlay: null });
    expect(summarize(mood, answersOf(mood, Array(14).fill(5)), window, [])).not.toMatchObject({ overlay: null });
  });
  test('an unbounded number axis is stretched to hold the baseline, or it would be clamped off the chart', () => {
    const meals: Question = { ...base, id: 9, label: 'M', type: 'number', config: { decimals: 0 } };
    const vals = Array.from({ length: 40 }, (_, i) => (i < 33 ? 100 : 10));
    const s = summarize(meals, answersOf(meals, vals), lastWeek, []);
    if (s.kind !== 'numeric') throw new Error();
    expect(Math.max(...s.points.map((p) => p.value))).toBe(10);
    expect(s.axisMax).toBeGreaterThanOrEqual(s.overlay!.baseline);
    expect(s.axisMax).toBeGreaterThanOrEqual(Math.max(...s.overlay!.trend.map((p) => p.value)));
  });
  test('bedtimes either side of midnight share one scale for the points and the trend', () => {
    // Mostly 23:30, but the last week is all 00:30. Unwrapped on the last week alone, 00:30 would stay at 30
    // while the trend (built from the whole history) sits near 1410: the line would fly off the chart.
    const vals = Array.from({ length: 40 }, (_, i) => (i < 33 ? (i % 2 === 0 ? '23:30' : '23:45') : '00:30'));
    const s = summarize(bed, answersOf(bed, vals), lastWeek, []);
    if (s.kind !== 'time') throw new Error();
    expect(s.points.every((p) => p.value === 1470)).toBe(true);
    for (const t of s.overlay!.trend) expect(Math.abs(t.value - 1470)).toBeLessThan(120);
  });
  test('yes/no: a rolling yes-rate over a dotted all-time rate, from every answer ever and not just the window', () => {
    // 30 days of mostly no (1 yes in 3), then a week of all yes
    const vals = Array.from({ length: 40 }, (_, i) => (i >= 33 || i % 3 === 0));
    const s = summarize(ex, vals.map((v, i) => a(ex, day(i), v)), lastWeek, []);
    if (s.kind !== 'yesno') throw new Error();
    const allTimeRate = vals.filter(Boolean).length / vals.length;
    expect(s.percentYes).toBe(100); // the window itself is all yes
    expect(s.overlay!.baseline).toBeCloseTo(allTimeRate, 10);
    expect(s.overlay!.trend.map((p) => p.date)).toEqual(lastWeek);
    for (const p of s.overlay!.trend) { expect(p.value).toBeGreaterThan(0); expect(p.value).toBeLessThan(1); }
    expect(s.overlay!.current).toBeGreaterThan(s.overlay!.baseline); // climbing out of a low patch
  });
  test('yes/no with under fourteen answers has no overlay', () => {
    const window = Array.from({ length: 14 }, (_, i) => day(i));
    const s = summarize(ex, Array.from({ length: 13 }, (_, i) => a(ex, day(i), true)), window, []);
    expect(s).toMatchObject({ kind: 'yesno', overlay: null });
  });
});

describe('yesno', () => {
  test('percent yes is over answered days; skipped days are null in the strip', () => {
    const s = summarize(ex, [a(ex, D[0]!, true), a(ex, D[1]!, false), a(ex, D[2]!, true)], D, []);
    expect(s).toMatchObject({ kind: 'yesno', percentYes: (2 / 3) * 100, coverage: { answered: 3, total: 4 } });
    if (s.kind === 'yesno') expect(s.days.map((d) => d.value)).toEqual([true, false, true, null]);
  });
  test('no answers → percentYes null (not 0)', () => {
    expect(summarize(ex, [], D, [])).toMatchObject({ percentYes: null });
  });
});

describe('options', () => {
  test('checkbox ranking: % of answered days; [] counts as answered', () => {
    const s = summarize(sym, [a(sym, D[0]!, ['a', 'b']), a(sym, D[1]!, ['a']), a(sym, D[2]!, [])], D, []);
    expect(s).toMatchObject({ kind: 'options', coverage: { answered: 3, total: 4 } });
    if (s.kind === 'options') expect(s.ranking).toEqual([
      { option: 'a', count: 2, percent: (2 / 3) * 100 },
      { option: 'b', count: 1, percent: (1 / 3) * 100 },
    ]);
  });
  test('choice distribution sums to 100 over answered', () => {
    const s = summarize(en, [a(en, D[0]!, 'Low'), a(en, D[1]!, 'Low'), a(en, D[2]!, 'High')], D, []);
    if (s.kind !== 'choice') throw new Error();
    expect(s.distribution.map((d) => d.option)).toEqual(['Low', 'High']);
    expect(s.distribution.reduce((t, d) => t + d.percent, 0)).toBeCloseTo(100);
  });
});

describe('time', () => {
  test('bedtimes across midnight average to 00:00 and unwrap in points', () => {
    const s = summarize(bed, [a(bed, D[0]!, '23:30'), a(bed, D[1]!, '00:30')], D, []);
    if (s.kind !== 'time') throw new Error();
    expect(s.average).toBe('00:00');
    expect(s.points.map((p) => p.value)).toEqual([1410, 1470]);
  });
});

describe('text', () => {
  test('frequentPhrases splits, groups case-insensitively, needs count>=2', () => {
    expect(frequentPhrases(['Family, coffee', 'family; Sun', 'coffee\nfamily'])).toEqual([
      { text: 'Family', count: 3 }, { text: 'coffee', count: 2 },
    ]);
  });
  test('summary exposes frequent only when showFrequent, plus recent newest first', () => {
    const s = summarize(note, [a(note, D[0]!, 'x'), a(note, D[1]!, 'y')], D, []);
    if (s.kind !== 'text') throw new Error();
    expect(s.recent.map((r) => r.date)).toEqual([D[1], D[0]]);
    const off = summarize({ ...note, config: { multiline: true, showFrequent: false } }, [a(note, D[0]!, 'x, x')], D, []);
    if (off.kind === 'text') expect(off.frequent).toEqual([]);
    else throw new Error();
  });
});
