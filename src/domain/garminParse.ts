import { tryParseDate, type JournalDate } from './date';
import { metricDef, type GarminGroup, type GarminMetric, type GarminRow } from './garminMetrics';

export interface ParseContext { today: JournalDate } // the local date at fetch time

/** normalizeWeightKg: Garmin Connect's own API returns grams; the documented API, kilograms. */
export function normalizeWeightKg(v: number): number {
  return v > 1000 ? v / 1000 : v;
}

type Obj = Record<string, unknown>;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const dateOf = (v: unknown): JournalDate | null => (typeof v === 'string' ? tryParseDate(v.slice(0, 10)) : null);
const obj = (v: unknown): Obj | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const positive = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

/**
 * parseGroup turns one decoded response body (or null for an empty day) into rows. Never throws:
 * anything it cannot read is skipped. Rows for dates after ctx.today are dropped. Duplicates by
 * (date, metric): last wins. complete = !metricDef(metric).partial || date < ctx.today.
 * It emits every metric the group can carry; the caller filters by enabled metrics.
 */
export function parseGroup(group: GarminGroup, body: unknown, ctx: ParseContext): GarminRow[] {
  const out = new Map<string, GarminRow>();
  const push = (date: JournalDate, metric: GarminMetric, value: number) => {
    if (date > ctx.today) return;
    const complete = !metricDef(metric).partial || date < ctx.today;
    out.set(`${date}|${metric}`, { date, metric, value, complete });
  };

  const items = (list: unknown[], dateKey: string, read: (item: Obj, date: JournalDate) => void) => {
    for (const raw of list) {
      const item = obj(raw);
      if (item === null) continue;
      const date = dateOf(item[dateKey]);
      if (date === null) continue;
      read(item, date);
    }
  };

  if (body === null || body === undefined || typeof body !== 'object') return [];

  switch (group) {
    case 'sleep':
      items(arr(body), 'calendarDate', (it, d) => {
        const total = positive(it.sleepTimeSeconds);
        if (total === null) return;
        push(d, 'sleep_min', Math.round(total / 60));
        const deep = positive(it.deepSleepSeconds);
        if (deep !== null) push(d, 'sleep_deep_min', Math.round(deep / 60));
        const light = positive(it.lightSleepSeconds);
        if (light !== null) push(d, 'sleep_light_min', Math.round(light / 60));
        const rem = positive(it.remSleepSeconds);
        if (rem !== null) push(d, 'sleep_rem_min', Math.round(rem / 60));
        const awake = num(it.awakeSleepSeconds);
        if (awake !== null && awake >= 0) push(d, 'sleep_awake_min', Math.round(awake / 60));
        const score = positive(obj(obj(it.sleepScores)?.overall)?.value); // Garmin's 0–100 sleep score; sleepQualityTypePK is null live
        if (score !== null) push(d, 'sleep_quality', score);
      });
      break;
    case 'hrv':
      items(arr(obj(body)?.hrvSummaries), 'calendarDate', (it, d) => {
        const v = positive(it.lastNightAvg);
        if (v !== null) push(d, 'hrv_night', v);
      });
      break;
    case 'steps':
      items(arr(body), 'calendarDate', (it, d) => {
        const steps = positive(it.totalSteps);
        if (steps === null) return;
        push(d, 'steps', steps);
        const goal = positive(it.stepGoal);
        if (goal !== null) push(d, 'step_goal', goal);
      });
      break;
    case 'stress':
      items(arr(body), 'calendarDate', (it, d) => {
        const v = positive(obj(it.values)?.overallStressLevel);
        if (v !== null) push(d, 'stress_avg', v);
      });
      break;
    case 'bodyBattery':
      items(arr(body), 'date', (it, d) => {
        const charged = num(it.charged);
        const drained = num(it.drained);
        const c = charged !== null && charged >= 0 ? charged : null;
        const r = drained !== null && drained >= 0 ? drained : null;
        if ((c ?? 0) === 0 && (r ?? 0) === 0) return;
        if (c !== null) push(d, 'bb_charged', c);
        if (r !== null) push(d, 'bb_drained', r);
      });
      break;
    case 'hydration':
      items(arr(body), 'calendarDate', (it, d) => {
        const ml = positive(it.valueInML);
        if (ml === null) return;
        push(d, 'hydration_ml', ml);
        const goal = positive(it.goalInML);
        if (goal !== null) push(d, 'hydration_goal_ml', goal);
      });
      break;
    case 'weight':
      items(arr(obj(body)?.dailyWeightSummaries), 'summaryDate', (it, d) => {
        const latest = obj(it.latestWeight);
        if (latest === null) return;
        const w = positive(latest.weight);
        if (w !== null) push(d, 'weight_kg', normalizeWeightKg(w));
        const fat = positive(latest.bodyFat);
        if (fat !== null) push(d, 'body_fat_pct', fat);
      });
      break;
    case 'summary':
      items(arr(obj(body)?.data), 'calendarDate', (it, d) => {
        const hr = positive(obj(it.heartRate)?.restingValue);
        if (hr !== null) push(d, 'resting_hr', hr);
        const stressMax = positive(obj(it.stress)?.maxLevel);
        if (stressMax !== null) push(d, 'stress_max', stressMax);
        const spo2 = positive(obj(it.pulseOx)?.avgValue);
        if (spo2 !== null) push(d, 'spo2_avg', spo2);
      });
      break;
  }
  return [...out.values()];
}
