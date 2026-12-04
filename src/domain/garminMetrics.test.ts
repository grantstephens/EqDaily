import {
  enabledMetrics, garminSeriesId, GARMIN_DEFAULT_TOGGLES, GARMIN_GROUPS, GARMIN_METRICS, GARMIN_TOGGLES,
  groupsForToggles, isGarminGroup, isGarminMetric, isGarminSeriesId, metricDef, metricsOfToggle,
  type GarminToggle,
} from './garminMetrics';

const none = Object.fromEntries(GARMIN_TOGGLES.map((t) => [t, false])) as Record<GarminToggle, boolean>;
const only = (...on: GarminToggle[]) => ({ ...none, ...Object.fromEntries(on.map((t) => [t, true])) }) as Record<GarminToggle, boolean>;

test('groups come out in the fixed fetch order', () => {
  expect(GARMIN_GROUPS).toEqual(['sleep', 'hrv', 'steps', 'stress', 'bodyBattery', 'hydration', 'weight', 'summary']);
});
test('default switches: six on, SpO2 / weight / hydration off', () => {
  expect(GARMIN_DEFAULT_TOGGLES).toEqual({
    sleep: true, restingHr: true, hrv: true, steps: true, stress: true, bodyBattery: true,
    spo2: false, weight: false, hydration: false,
  });
});
test('groupsForToggles: defaults, none, and the shared summary group', () => {
  expect(groupsForToggles(GARMIN_DEFAULT_TOGGLES)).toEqual(['sleep', 'hrv', 'steps', 'stress', 'bodyBattery', 'summary']);
  expect(groupsForToggles(none)).toEqual([]);
  expect(groupsForToggles(only('stress'))).toEqual(['stress', 'summary']); // stress_max lives in the v2 summary
  expect(groupsForToggles(only('spo2'))).toEqual(['summary']);
  expect(groupsForToggles(only('weight', 'hydration'))).toEqual(['hydration', 'weight']);
});
test('enabledMetrics follows the toggles', () => {
  expect([...enabledMetrics(only('restingHr'))]).toEqual(['resting_hr']);
  expect([...enabledMetrics(only('weight'))].sort()).toEqual(['body_fat_pct', 'weight_kg']);
  expect(enabledMetrics(none).size).toBe(0);
});
test('metricsOfToggle', () => {
  expect(metricsOfToggle('weight')).toEqual(['weight_kg', 'body_fat_pct']);
  expect(metricsOfToggle('stress')).toEqual(['stress_avg', 'stress_max']);
});
test('the catalogue has 19 unique metrics and every toggle owns at least one', () => {
  expect(GARMIN_METRICS).toHaveLength(19);
  expect(new Set(GARMIN_METRICS.map((m) => m.metric)).size).toBe(19);
  for (const t of GARMIN_TOGGLES) expect(metricsOfToggle(t).length).toBeGreaterThan(0);
});
test('exactly the eight day-in-progress metrics are partial', () => {
  expect(GARMIN_METRICS.filter((m) => m.partial).map((m) => m.metric).sort()).toEqual(
    ['bb_charged', 'bb_drained', 'hydration_ml', 'resting_hr', 'spo2_avg', 'steps', 'stress_avg', 'stress_max'].sort());
});
test('exactly nine headline metrics feed Insights, one per toggle, with sleep scaled to hours', () => {
  const head = GARMIN_METRICS.filter((m) => m.insight !== null);
  expect(head.map((m) => m.metric)).toEqual(
    ['sleep_min', 'resting_hr', 'hrv_night', 'steps', 'stress_avg', 'bb_charged', 'spo2_avg', 'weight_kg', 'hydration_ml']);
  expect(new Set(head.map((m) => m.toggle)).size).toBe(9);
  expect(metricDef('sleep_min').insight).toEqual({ label: 'Sleep (Garmin)', unit: 'h', scale: 1 / 60, decimals: 1 });
});
test('series ids are negative and unique, so they never collide with question ids (>= 1)', () => {
  const ids = GARMIN_METRICS.map((m) => garminSeriesId(m.metric));
  expect(new Set(ids).size).toBe(19);
  expect(ids.every((i) => i < 0)).toBe(true);
  expect(isGarminSeriesId(ids[0]!)).toBe(true);
  expect(isGarminSeriesId(1)).toBe(false);
});
test('type guards', () => {
  expect(isGarminMetric('steps')).toBe(true);
  expect(isGarminMetric('nope')).toBe(false);
  expect(isGarminGroup('summary')).toBe(true);
  expect(isGarminGroup('steps2')).toBe(false);
});
