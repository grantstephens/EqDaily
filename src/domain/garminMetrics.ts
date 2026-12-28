import type { JournalDate } from './date';

export type GarminToggle =
  'sleep' | 'restingHr' | 'hrv' | 'steps' | 'stress' | 'bodyBattery' | 'spo2' | 'weight' | 'hydration';

/** GARMIN_TOGGLES is the display order of the Settings switches. */
export const GARMIN_TOGGLES: readonly GarminToggle[] = [
  'sleep', 'restingHr', 'hrv', 'steps', 'stress', 'bodyBattery', 'spo2', 'weight', 'hydration',
];

export const GARMIN_TOGGLE_LABELS: Record<GarminToggle, string> = {
  sleep: 'Sleep',
  restingHr: 'Resting heart rate',
  hrv: 'HRV',
  steps: 'Steps',
  stress: 'Stress',
  bodyBattery: 'Body Battery',
  spo2: 'SpO2',
  weight: 'Weight and body fat',
  hydration: 'Hydration',
};

export const GARMIN_DEFAULT_TOGGLES: Record<GarminToggle, boolean> = {
  sleep: true, restingHr: true, hrv: true, steps: true, stress: true, bodyBattery: true,
  spo2: false, weight: false, hydration: false,
};

export type GarminGroup =
  'sleep' | 'hrv' | 'steps' | 'stress' | 'bodyBattery' | 'hydration' | 'weight' | 'summary';

/** GARMIN_GROUPS is the fixed fetch order. */
export const GARMIN_GROUPS: readonly GarminGroup[] = [
  'sleep', 'hrv', 'steps', 'stress', 'bodyBattery', 'hydration', 'weight', 'summary',
];

/** What each group holds, in the user's words, for messages about a group that failed. */
export const GARMIN_GROUP_LABELS: Record<GarminGroup, string> = {
  sleep: 'Sleep',
  hrv: 'HRV',
  steps: 'Steps',
  stress: 'Stress',
  bodyBattery: 'Body Battery',
  hydration: 'Hydration',
  weight: 'Weight and body fat',
  summary: 'Daily summary (resting heart rate, SpO2, maximum stress)',
};

export type GarminMetric =
  | 'sleep_min' | 'sleep_deep_min' | 'sleep_light_min' | 'sleep_rem_min' | 'sleep_awake_min' | 'sleep_quality'
  | 'resting_hr' | 'hrv_night' | 'steps' | 'step_goal' | 'stress_avg' | 'stress_max'
  | 'bb_charged' | 'bb_drained' | 'spo2_avg' | 'weight_kg' | 'body_fat_pct' | 'hydration_ml' | 'hydration_goal_ml';

export interface GarminInsightDef {
  label: string;     // shown in Patterns / Insights, e.g. 'Sleep (Garmin)'
  unit: string;      // '' when unitless
  scale: number;     // stored value * scale = Insights value (sleep_min: 1/60 → hours)
  decimals: number;  // for formatting Insights values
}

export interface GarminMetricDef {
  metric: GarminMetric;
  toggle: GarminToggle;
  group: GarminGroup;
  label: string;       // 'Sleep', 'Deep sleep', … for the Today card
  unit: string;        // stored unit, '' when unitless
  partial: boolean;    // true = incomplete until the calendar day is over
  insight: GarminInsightDef | null; // non-null only for the nine headline metrics
}

/** GARMIN_METRICS: order = the spec's table order; the index defines garminSeriesId. */
export const GARMIN_METRICS: readonly GarminMetricDef[] = [
  { metric: 'sleep_min', toggle: 'sleep', group: 'sleep', label: 'Sleep', unit: 'min', partial: false,
    insight: { label: 'Sleep (Garmin)', unit: 'h', scale: 1 / 60, decimals: 1 } },
  { metric: 'sleep_deep_min', toggle: 'sleep', group: 'sleep', label: 'Deep sleep', unit: 'min', partial: false, insight: null },
  { metric: 'sleep_light_min', toggle: 'sleep', group: 'sleep', label: 'Light sleep', unit: 'min', partial: false, insight: null },
  { metric: 'sleep_rem_min', toggle: 'sleep', group: 'sleep', label: 'REM sleep', unit: 'min', partial: false, insight: null },
  { metric: 'sleep_awake_min', toggle: 'sleep', group: 'sleep', label: 'Awake', unit: 'min', partial: false, insight: null },
  { metric: 'sleep_quality', toggle: 'sleep', group: 'sleep', label: 'Sleep score', unit: '', partial: false, insight: null },
  { metric: 'resting_hr', toggle: 'restingHr', group: 'summary', label: 'Resting heart rate', unit: 'bpm', partial: true,
    insight: { label: 'Resting heart rate (Garmin)', unit: 'bpm', scale: 1, decimals: 0 } },
  { metric: 'hrv_night', toggle: 'hrv', group: 'hrv', label: 'HRV', unit: 'ms', partial: false,
    insight: { label: 'HRV (Garmin)', unit: 'ms', scale: 1, decimals: 0 } },
  { metric: 'steps', toggle: 'steps', group: 'steps', label: 'Steps', unit: '', partial: true,
    insight: { label: 'Steps (Garmin)', unit: '', scale: 1, decimals: 0 } },
  { metric: 'step_goal', toggle: 'steps', group: 'steps', label: 'Step goal', unit: '', partial: false, insight: null },
  { metric: 'stress_avg', toggle: 'stress', group: 'stress', label: 'Stress (avg)', unit: '', partial: true,
    insight: { label: 'Stress (Garmin)', unit: '', scale: 1, decimals: 0 } },
  { metric: 'stress_max', toggle: 'stress', group: 'summary', label: 'Stress (max)', unit: '', partial: true, insight: null },
  { metric: 'bb_charged', toggle: 'bodyBattery', group: 'bodyBattery', label: 'Body Battery charged', unit: '', partial: true,
    insight: { label: 'Body Battery charged (Garmin)', unit: '', scale: 1, decimals: 0 } },
  { metric: 'bb_drained', toggle: 'bodyBattery', group: 'bodyBattery', label: 'Body Battery drained', unit: '', partial: true, insight: null },
  { metric: 'spo2_avg', toggle: 'spo2', group: 'summary', label: 'SpO2', unit: '%', partial: true,
    insight: { label: 'SpO2 (Garmin)', unit: '%', scale: 1, decimals: 1 } },
  { metric: 'weight_kg', toggle: 'weight', group: 'weight', label: 'Weight', unit: 'kg', partial: false,
    insight: { label: 'Weight (Garmin)', unit: 'kg', scale: 1, decimals: 1 } },
  { metric: 'body_fat_pct', toggle: 'weight', group: 'weight', label: 'Body fat', unit: '%', partial: false, insight: null },
  { metric: 'hydration_ml', toggle: 'hydration', group: 'hydration', label: 'Hydration', unit: 'ml', partial: true,
    insight: { label: 'Hydration (Garmin)', unit: 'ml', scale: 1, decimals: 0 } },
  { metric: 'hydration_goal_ml', toggle: 'hydration', group: 'hydration', label: 'Hydration goal', unit: 'ml', partial: false, insight: null },
];

export function metricDef(m: GarminMetric): GarminMetricDef {
  return GARMIN_METRICS.find((d) => d.metric === m)!;
}

export function isGarminMetric(s: string): s is GarminMetric {
  return GARMIN_METRICS.some((d) => d.metric === s);
}

export function isGarminGroup(s: string): s is GarminGroup {
  return (GARMIN_GROUPS as readonly string[]).includes(s);
}

export function metricsOfToggle(t: GarminToggle): GarminMetric[] {
  return GARMIN_METRICS.filter((d) => d.toggle === t).map((d) => d.metric);
}

/** The set of metrics whose toggle is on. */
export function enabledMetrics(toggles: Record<GarminToggle, boolean>): Set<GarminMetric> {
  return new Set(GARMIN_METRICS.filter((d) => toggles[d.toggle]).map((d) => d.metric));
}

/** Groups (in GARMIN_GROUPS order) having at least one enabled metric. */
export function groupsForToggles(toggles: Record<GarminToggle, boolean>): GarminGroup[] {
  return GARMIN_GROUPS.filter((g) => GARMIN_METRICS.some((d) => d.group === g && toggles[d.toggle]));
}

/** Groups (in GARMIN_GROUPS order) that supply at least one of the toggle's metrics. */
export function groupsOfToggle(t: GarminToggle): GarminGroup[] {
  return GARMIN_GROUPS.filter((g) => GARMIN_METRICS.some((d) => d.group === g && d.toggle === t));
}

/** Synthetic Patterns id for a Garmin series: -(index + 1). Question ids are ≥ 1, so they never collide. */
export function garminSeriesId(m: GarminMetric): number {
  return -(GARMIN_METRICS.findIndex((d) => d.metric === m) + 1);
}

export function isGarminSeriesId(id: number): boolean {
  return id < 0;
}

export interface GarminRow { date: JournalDate; metric: GarminMetric; value: number; complete: boolean }
/** StoredGarminRow adds `fetched`: the RFC3339 UTC time of the fetch that wrote the row. */
export interface StoredGarminRow extends GarminRow { fetched: string }
