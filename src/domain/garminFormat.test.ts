import { formatDuration, formatSyncedAt, groupThousands, todayLines } from './garminFormat';
import { GARMIN_DEFAULT_TOGGLES, type GarminMetric, type GarminRow, type GarminToggle } from './garminMetrics';

const row = (metric: GarminMetric, value: number, complete = true): GarminRow => ({ date: '2026-12-02', metric, value, complete });
const allOn = Object.fromEntries(Object.keys(GARMIN_DEFAULT_TOGGLES).map((t) => [t, true])) as Record<GarminToggle, boolean>;

test('groupThousands rounds and groups', () => {
  expect(groupThousands(6120)).toBe('6,120');
  expect(groupThousands(999)).toBe('999');
  expect(groupThousands(1234567)).toBe('1,234,567');
  expect(groupThousands(1499.6)).toBe('1,500');
});
test('formatDuration rounds first, so 59.6 minutes is 1h 00m, never 0h 60m', () => {
  expect(formatDuration(425)).toBe('7h 05m');
  expect(formatDuration(42)).toBe('42m');
  expect(formatDuration(60)).toBe('1h 00m');
  expect(formatDuration(59.6)).toBe('1h 00m');
  expect(formatDuration(0)).toBe('0m');
});
test('formatSyncedAt renders the device-local time (Los Angeles in tests)', () => {
  expect(formatSyncedAt('2026-12-04T02:42:00Z')).toBe('Thu 3 Dec 2026 18:42');
});

describe('todayLines', () => {
  test('sleep with stages and quality', () => {
    const rows = [row('sleep_min', 432), row('sleep_deep_min', 80), row('sleep_light_min', 220), row('sleep_rem_min', 90), row('sleep_awake_min', 42), row('sleep_quality', 77)];
    expect(todayLines(rows, allOn)).toEqual([{ toggle: 'sleep', label: 'Sleep', text: '7h 12m (deep 1h 20m, light 3h 40m, REM 1h 30m, awake 42m) · score 77', partial: false }]);
  });
  test('sleep with only a duration has no parentheses', () => {
    expect(todayLines([row('sleep_min', 450)], allOn)[0]!.text).toBe('7h 30m');
  });
  test('every other toggle, in toggle order', () => {
    const rows = [
      row('hydration_ml', 1500), row('hydration_goal_ml', 2500), row('weight_kg', 72.43), row('body_fat_pct', 18.2),
      row('spo2_avg', 95.4), row('bb_charged', 62), row('bb_drained', 48), row('stress_avg', 31), row('stress_max', 87),
      row('steps', 9123), row('step_goal', 8000), row('hrv_night', 48), row('resting_hr', 52),
    ];
    expect(todayLines(rows, allOn).map((l) => [l.toggle, l.text])).toEqual([
      ['restingHr', '52 bpm'], ['hrv', '48 ms'], ['steps', '9,123 of 8,000'], ['stress', 'avg 31 · max 87'],
      ['bodyBattery', 'charged 62 · drained 48'], ['spo2', '95%'], ['weight', '72.4 kg · body fat 18.2%'],
      ['hydration', '1,500 ml of 2,500 ml'],
    ]);
  });
  test('a partial row marks the line "(so far)"', () => {
    const [l] = todayLines([row('steps', 6120, false), row('step_goal', 8000)], allOn);
    expect(l).toEqual({ toggle: 'steps', label: 'Steps', text: '6,120 of 8,000 (so far)', partial: true });
  });
  test('switched-off toggles and goal-only rows produce no line', () => {
    expect(todayLines([row('steps', 100)], { ...allOn, steps: false })).toEqual([]);
    expect(todayLines([row('step_goal', 8000)], allOn)).toEqual([]);
    expect(todayLines([], allOn)).toEqual([]);
  });
  test('weight can show body fat alone', () => {
    expect(todayLines([row('body_fat_pct', 18.2)], allOn)[0]!.text).toBe('body fat 18.2%');
  });
});
