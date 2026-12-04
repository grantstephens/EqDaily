import type { JournalDate } from './date';
import {
  GARMIN_METRICS, garminSeriesId, type GarminMetric, type GarminRow, type GarminToggle,
} from './garminMetrics';
import { trendOverlay, type TrendOverlay } from './trend';

export interface GarminSeries {
  metric: GarminMetric;
  id: number;                 // garminSeriesId(metric), always negative
  label: string;              // insight.label
  unit: string | undefined;   // insight.unit, undefined when ''
  decimals: number;           // insight.decimals
  values: Map<JournalDate, number>; // stored value * insight.scale; COMPLETE rows only
}

/**
 * insightSeries builds the series Patterns and the Insights Garmin cards use: only metrics with an
 * insight definition whose toggle is on, only rows with complete=true, ordered by GARMIN_METRICS,
 * omitting a series with no values. Partial-day rows can never reach Patterns through this function.
 */
export function insightSeries(rows: readonly GarminRow[], toggles: Record<GarminToggle, boolean>): GarminSeries[] {
  const out: GarminSeries[] = [];
  for (const def of GARMIN_METRICS) {
    if (def.insight === null || !toggles[def.toggle]) continue;
    const values = new Map<JournalDate, number>();
    for (const r of rows) {
      if (r.metric === def.metric && r.complete) values.set(r.date, r.value * def.insight.scale);
    }
    if (values.size === 0) continue;
    out.push({
      metric: def.metric,
      id: garminSeriesId(def.metric),
      label: def.insight.label,
      unit: def.insight.unit === '' ? undefined : def.insight.unit,
      decimals: def.insight.decimals,
      values,
    });
  }
  return out;
}

export interface GarminChartSummary {
  series: GarminSeries;
  points: { date: JournalDate; value: number }[]; // within `dates`, ascending
  average: number | null; previousAverage: number | null; change: number | null;
  axisMin: number; axisMax: number;
  overlay: TrendOverlay | null;                    // long-term baseline + 2-week trend; null on a short history
  coverage: { have: number; total: number };      // days with a complete value / days in window
}

function averageOver(values: Map<JournalDate, number>, dates: readonly JournalDate[]): number | null {
  let sum = 0;
  let n = 0;
  for (const d of dates) {
    const v = values.get(d);
    if (v !== undefined) { sum += v; n++; }
  }
  return n === 0 ? null : sum / n;
}

/**
 * garminSummary: average over `dates`; previousAverage over `previousDates` ([] → null); change = average -
 * previousAverage when both exist. Axis: pad = (max-min)*0.1, or max*0.1 when flat, or 1 when max is 0;
 * axisMin = min - pad (clamped at 0 when min >= 0), axisMax = max + pad. No points → axisMin 0, axisMax 1.
 */
export function garminSummary(series: GarminSeries, dates: JournalDate[], previousDates: JournalDate[]): GarminChartSummary {
  const points = dates
    .filter((d) => series.values.has(d))
    .sort()
    .map((date) => ({ date, value: series.values.get(date)! }));
  const average = averageOver(series.values, dates);
  const previousAverage = averageOver(series.values, previousDates);
  // series.values is the full history (complete rows only), so the baseline does not move with the window.
  const history = [...series.values].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, value]) => ({ date, value }));
  const overlay = trendOverlay(history, dates);
  let axisMin = 0;
  let axisMax = 1;
  if (points.length > 0) {
    // The overlay is drawn on the same axis, so it has to fit: a baseline off the chart is a lie.
    const vals = [...points.map((p) => p.value), ...(overlay ? [overlay.baseline, ...overlay.trend.map((p) => p.value)] : [])];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = max > min ? (max - min) * 0.1 : max !== 0 ? Math.abs(max) * 0.1 : 1;
    axisMin = min >= 0 ? Math.max(0, min - pad) : min - pad;
    axisMax = max + pad;
  }
  return {
    series, points, average, previousAverage,
    change: average !== null && previousAverage !== null ? average - previousAverage : null,
    axisMin, axisMax, overlay,
    coverage: { have: points.length, total: dates.length },
  };
}
