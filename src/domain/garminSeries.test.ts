import { addDays } from './date';
import { garminSummary, insightSeries } from './garminSeries';
import { GARMIN_DEFAULT_TOGGLES, garminSeriesId, type GarminMetric, type GarminRow } from './garminMetrics';

const r = (date: string, metric: GarminMetric, value: number, complete = true): GarminRow => ({ date, metric, value, complete });

describe('insightSeries', () => {
  test('only complete rows: a partial day never reaches Patterns', () => {
    const s = insightSeries([r('2026-12-02', 'steps', 9000), r('2026-12-03', 'steps', 2100, false)], GARMIN_DEFAULT_TOGGLES);
    expect([...s[0]!.values]).toEqual([['2026-12-02', 9000]]);
  });
  test('sleep is scaled to hours; ids are negative; unit and decimals come from the definition', () => {
    const [s] = insightSeries([r('2026-12-02', 'sleep_min', 432)], GARMIN_DEFAULT_TOGGLES);
    expect(s).toMatchObject({ metric: 'sleep_min', id: garminSeriesId('sleep_min'), label: 'Sleep (Garmin)', unit: 'h', decimals: 1 });
    expect(s!.values.get('2026-12-02')).toBeCloseTo(7.2, 10);
    expect(s!.id).toBeLessThan(0);
  });
  test('unitless metrics have unit undefined', () => {
    expect(insightSeries([r('2026-12-02', 'steps', 9000)], GARMIN_DEFAULT_TOGGLES)[0]!.unit).toBeUndefined();
  });
  test('switched-off toggles, non-headline metrics and empty series are omitted; order follows the catalogue', () => {
    const rows = [r('2026-12-02', 'weight_kg', 72), r('2026-12-02', 'sleep_deep_min', 80), r('2026-12-02', 'hrv_night', 48), r('2026-12-02', 'sleep_min', 400)];
    expect(insightSeries(rows, GARMIN_DEFAULT_TOGGLES).map((s) => s.metric)).toEqual(['sleep_min', 'hrv_night']);
  });
});

describe('garminSummary', () => {
  const series = (vals: [string, number][]) => insightSeries(vals.map(([d, v]) => r(d, 'resting_hr', v)), GARMIN_DEFAULT_TOGGLES)[0]!;
  test('average, previous average, change, coverage and padded axis', () => {
    const s = series([['2026-12-01', 10], ['2026-12-02', 20], ['2026-11-30', 40]]);
    const g = garminSummary(s, ['2026-12-01', '2026-12-02', '2026-12-03'], ['2026-11-30']);
    expect(g.points).toEqual([{ date: '2026-12-01', value: 10 }, { date: '2026-12-02', value: 20 }]);
    expect(g.average).toBe(15);
    expect(g.previousAverage).toBe(40);
    expect(g.change).toBe(-25);
    expect(g.coverage).toEqual({ have: 2, total: 3 });
    expect(g.axisMin).toBe(9);
    expect(g.axisMax).toBe(21);
  });
  test('no previous window: change is null', () => {
    const g = garminSummary(series([['2026-12-01', 10]]), ['2026-12-01'], []);
    expect(g.previousAverage).toBeNull();
    expect(g.change).toBeNull();
  });
  test('flat series pads by 10% of the value; no points gives 0..1 and a null average', () => {
    const flat = garminSummary(series([['2026-12-01', 5], ['2026-12-02', 5]]), ['2026-12-01', '2026-12-02'], []);
    expect([flat.axisMin, flat.axisMax]).toEqual([4.5, 5.5]);
    const none = garminSummary(series([['2026-12-01', 5]]), ['2026-12-09'], []);
    expect(none.average).toBeNull();
    expect([none.axisMin, none.axisMax]).toEqual([0, 1]);
  });
  test('the baseline is the full history and the axis is stretched to hold it and the trend', () => {
    const vals: [string, number][] = Array.from({ length: 40 }, (_, i) => [addDays('2026-10-01', i), i < 33 ? 100 : 10]);
    const lastWeek = Array.from({ length: 7 }, (_, i) => addDays('2026-10-01', 33 + i));
    const g = garminSummary(series(vals), lastWeek, []);
    expect(g.points.every((p) => p.value === 10)).toBe(true);
    expect(g.overlay!.baseline).toBeCloseTo((33 * 100 + 7 * 10) / 40, 10);
    expect(g.axisMax).toBeGreaterThan(g.overlay!.baseline);
    expect(g.overlay!.trend).toHaveLength(7);
  });
  test('a short history has no overlay and an unchanged axis', () => {
    const g = garminSummary(series([['2026-12-01', 10], ['2026-12-02', 20]]), ['2026-12-01', '2026-12-02'], []);
    expect(g.overlay).toBeNull();
    expect([g.axisMin, g.axisMax]).toEqual([9, 21]);
  });
});
