import { normalizeWeightKg, parseGroup } from './garminParse';
import type { GarminRow } from './garminMetrics';

const ctx = { today: '2026-12-03' };
const show = (rows: GarminRow[]) => rows.map((r) => `${r.date} ${r.metric} ${r.value} ${r.complete ? 1 : 0}`).sort();

describe('sleep', () => {
  const body = [
    { calendarDate: '2026-12-02', sleepTimeSeconds: 25920, deepSleepSeconds: 4800, lightSleepSeconds: 13200, remSleepSeconds: 5400, awakeSleepSeconds: 2520, sleepQualityTypePK: null, sleepScores: { overall: { value: 77, qualifierKey: 'FAIR' } } },
    { calendarDate: '2026-12-03', sleepTimeSeconds: 0, deepSleepSeconds: 0 },
    { calendarDate: '2026-12-01', sleepTimeSeconds: 21600, deepSleepSeconds: 0, lightSleepSeconds: 18000, remSleepSeconds: 0, awakeSleepSeconds: 0, sleepScores: { overall: { qualifierKey: 'FAIR' } } },
  ];
  test('minutes, stages and the sleep score; no-sleep days and a score-less day yield nothing extra', () => {
    expect(show(parseGroup('sleep', body, ctx))).toEqual([
      '2026-12-01 sleep_awake_min 0 1', '2026-12-01 sleep_light_min 300 1', '2026-12-01 sleep_min 360 1',
      '2026-12-02 sleep_awake_min 42 1', '2026-12-02 sleep_deep_min 80 1', '2026-12-02 sleep_light_min 220 1',
      '2026-12-02 sleep_min 432 1', '2026-12-02 sleep_quality 77 1', '2026-12-02 sleep_rem_min 90 1',
    ]);
  });
  test("last night's sleep keyed to today is already complete in the morning", () => {
    const r = parseGroup('sleep', [{ calendarDate: '2026-12-03', sleepTimeSeconds: 27000 }], ctx);
    expect(show(r)).toEqual(['2026-12-03 sleep_min 450 1']);
  });
});

test('steps: today is partial, the goal is not, zero steps is no data', () => {
  const body = [
    { calendarDate: '2026-12-02', totalSteps: 9123, totalDistance: 7000, stepGoal: 8000 },
    { calendarDate: '2026-12-03', totalSteps: 2100, stepGoal: 8000 },
    { calendarDate: '2026-12-01', totalSteps: 0, stepGoal: 8000 },
  ];
  expect(show(parseGroup('steps', body, ctx))).toEqual([
    '2026-12-02 step_goal 8000 1', '2026-12-02 steps 9123 1', '2026-12-03 step_goal 8000 1', '2026-12-03 steps 2100 0',
  ]);
});

test('stress: only a positive overallStressLevel counts (-1 means not measurable)', () => {
  const body = [
    { calendarDate: '2026-12-02', values: { overallStressLevel: 31, highStressDuration: 1000 } },
    { calendarDate: '2026-12-01', values: { overallStressLevel: -1 } },
    { calendarDate: '2026-11-30' },
  ];
  expect(show(parseGroup('stress', body, ctx))).toEqual(['2026-12-02 stress_avg 31 1']);
});

test('body battery reads the "date" key; an all-zero day is no data; today is partial', () => {
  const body = [
    { date: '2026-12-02', charged: 62, drained: 48 },
    { date: '2026-12-01', charged: 0, drained: 0 },
    { date: '2026-12-03', charged: 12, drained: 30 },
  ];
  expect(show(parseGroup('bodyBattery', body, ctx))).toEqual([
    '2026-12-02 bb_charged 62 1', '2026-12-02 bb_drained 48 1', '2026-12-03 bb_charged 12 0', '2026-12-03 bb_drained 30 0',
  ]);
});

test('hydration: a zero day (nothing logged) is not "drank 0"', () => {
  const body = [{ calendarDate: '2026-12-02', valueInML: 1500, goalInML: 2500 }, { calendarDate: '2026-12-01', valueInML: 0, goalInML: 2500 }];
  expect(show(parseGroup('hydration', body, ctx))).toEqual(['2026-12-02 hydration_goal_ml 2500 1', '2026-12-02 hydration_ml 1500 1']);
});

test('hrv: lastNightAvg, null skipped', () => {
  const body = { userProfilePk: 1, hrvSummaries: [{ calendarDate: '2026-12-02', weeklyAvg: 50, lastNightAvg: 48 }, { calendarDate: '2026-12-01', lastNightAvg: null }] };
  expect(show(parseGroup('hrv', body, ctx))).toEqual(['2026-12-02 hrv_night 48 1']);
});

test('weight: latestWeight; grams are normalised to kg; a null latestWeight is skipped', () => {
  const body = { dailyWeightSummaries: [
    { summaryDate: '2026-12-02', latestWeight: { weight: 72.4, bodyFat: 18.2 } },
    { summaryDate: '2026-12-01', latestWeight: { weight: 71800 } },
    { summaryDate: '2026-11-30', latestWeight: null },
  ] };
  expect(show(parseGroup('weight', body, ctx))).toEqual([
    '2026-12-01 weight_kg 71.8 1', '2026-12-02 body_fat_pct 18.2 1', '2026-12-02 weight_kg 72.4 1',
  ]);
  expect(normalizeWeightKg(72.4)).toBe(72.4);
  expect(normalizeWeightKg(72400)).toBe(72.4);
});

test('summary (v2 daily summaries): resting HR, max stress, SpO2; today partial', () => {
  const body = { data: [
    { calendarDate: '2026-12-02', heartRate: { restingValue: 52, maxValue: 160 }, stress: { avgLevel: 30, maxLevel: 87 }, pulseOx: { avgValue: 95 } },
    { calendarDate: '2026-12-03', heartRate: { restingValue: 50 }, stress: { maxLevel: 60 }, pulseOx: {} },
  ] };
  expect(show(parseGroup('summary', body, ctx))).toEqual([
    '2026-12-02 resting_hr 52 1', '2026-12-02 spo2_avg 95 1', '2026-12-02 stress_max 87 1',
    '2026-12-03 resting_hr 50 0', '2026-12-03 stress_max 60 0',
  ]);
});

describe('robustness', () => {
  test('empty days and garbage are no rows and never throw', () => {
    for (const g of ['sleep', 'hrv', 'steps', 'stress', 'bodyBattery', 'hydration', 'weight', 'summary'] as const) {
      for (const body of [null, undefined, [], {}, 'hello', 42, [null, 5, {}], { data: 'x' }]) {
        expect(parseGroup(g, body, ctx)).toEqual([]);
      }
    }
  });
  test('a date with a time suffix is read; an impossible date and a future date are dropped', () => {
    const body = [
      { calendarDate: '2026-12-02T00:00:00.0', totalSteps: 5 },
      { calendarDate: '2026-13-40', totalSteps: 6 },
      { calendarDate: '2026-12-04', totalSteps: 7 },
      { calendarDate: 20261202, totalSteps: 8 },
    ];
    expect(show(parseGroup('steps', body, ctx))).toEqual(['2026-12-02 steps 5 1']);
  });
  test('a numeric string is not a number', () => {
    expect(parseGroup('steps', [{ calendarDate: '2026-12-02', totalSteps: '9000' }], ctx)).toEqual([]);
  });
  test('duplicates for the same day and metric: the last wins', () => {
    const body = [{ calendarDate: '2026-12-02', totalSteps: 1 }, { calendarDate: '2026-12-02', totalSteps: 2 }];
    expect(show(parseGroup('steps', body, ctx))).toEqual(['2026-12-02 steps 2 1']);
  });
});
