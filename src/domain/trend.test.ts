import { addDays } from './date';
import { ewma, trendOverlay, TREND_MIN_ANSWERS } from './trend';

const run = (start: string, values: number[]) => values.map((value, i) => ({ date: addDays(start, i), value }));

describe('ewma', () => {
  test('the first answer seeds it and a constant series stays put', () => {
    expect(ewma(run('2026-10-01', [7, 7, 7, 7])).map((p) => p.value)).toEqual([7, 7, 7, 7]);
  });
  test('follows a step change gradually, never overshooting', () => {
    const out = ewma(run('2026-10-01', [2, 2, 2, 10, 10, 10, 10, 10])).map((p) => p.value);
    expect(out[2]).toBe(2);
    for (let i = 3; i < out.length; i++) {
      expect(out[i]!).toBeGreaterThan(out[i - 1]!);
      expect(out[i]!).toBeLessThan(10);
    }
    // alpha = 2/15 per day: one step up from 2 toward 10 is 2 + (2/15) * 8
    expect(out[3]!).toBeCloseTo(2 + (2 / 15) * 8, 10);
  });
  test('a gap pulls as hard as the same number of daily steps, not as one step', () => {
    const daily = ewma(run('2026-10-01', [2, 10, 10, 10, 10]));
    const gapped = ewma([{ date: '2026-10-01', value: 2 }, { date: '2026-10-05', value: 10 }]);
    expect(gapped[1]!.value).toBeCloseTo(daily[4]!.value, 10);
    const oneStep = ewma([{ date: '2026-10-01', value: 2 }, { date: '2026-10-02', value: 10 }]);
    expect(gapped[1]!.value).toBeGreaterThan(oneStep[1]!.value);
  });
  test('empty in, empty out', () => {
    expect(ewma([])).toEqual([]);
  });
});

describe('trendOverlay', () => {
  const all = run('2026-09-01', Array.from({ length: 40 }, (_, i) => (i < 30 ? 4 : 9)));
  const lastTwoWeeks = all.slice(-14).map((p) => p.date);

  test('the trend is warmed up by earlier history: a window starting mid-climb does not start at its own first value', () => {
    const lastWeek = all.slice(-7).map((p) => p.date); // days 33–39: three days into the climb from 4 to 9
    const o = trendOverlay(all, lastWeek)!;
    expect(o.trend[0]!.value).toBeGreaterThan(4);
    expect(o.trend[0]!.value).toBeLessThan(9);
    expect(o.trend[6]!.value).toBeGreaterThan(o.trend[0]!.value);
    expect(o.current).toBe(o.trend[6]!.value);
    expect(o.current).toBeGreaterThan(o.baseline);
  });
  test(`needs ${TREND_MIN_ANSWERS} answers overall`, () => {
    const few = run('2026-10-01', Array.from({ length: TREND_MIN_ANSWERS - 1 }, () => 5));
    expect(trendOverlay(few, few.map((p) => p.date))).toBeNull();
  });
  test('null when no answer falls in the window', () => {
    expect(trendOverlay(all, ['2027-01-01', '2027-01-02'])).toBeNull();
  });
});
