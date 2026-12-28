import { addDays, type JournalDate } from './date';
import { GARMIN_GROUPS, metricDef, type GarminGroup, type GarminMetric } from './garminMetrics';
import type { GarminSyncState } from './store';

export const BACKFILL_DAYS = 30; // first sync / newly enabled group: today-29 .. today
export const RECENT_DAYS = 3;    // every sync re-fetches today and the two days before it

export interface DateRange { from: JournalDate; to: JournalDate } // inclusive

export interface EndpointSpec {
  group: GarminGroup;
  path: string;                  // no query string, no trailing slash
  style: 'path' | 'query';       // 'path': `${path}/${from}/${to}`; 'query': `${path}?startDate=${from}&endDate=${to}`
  documentedMaxDays: number;
}

export const GARMIN_ENDPOINTS: Record<GarminGroup, EndpointSpec> = {
  sleep: { group: 'sleep', path: '/sleep-service/sleep/dailySleepSummariesByDate', style: 'query', documentedMaxDays: 31 },
  hrv: { group: 'hrv', path: '/hrv-service/hrv/daily', style: 'path', documentedMaxDays: 28 },
  steps: { group: 'steps', path: '/usersummary-service/stats/steps/daily', style: 'path', documentedMaxDays: 28 },
  stress: { group: 'stress', path: '/usersummary-service/stats/stress/daily', style: 'path', documentedMaxDays: 28 },
  bodyBattery: { group: 'bodyBattery', path: '/wellness-service/wellness/bodyBattery/reports/daily', style: 'query', documentedMaxDays: 31 },
  hydration: { group: 'hydration', path: '/usersummary-service/stats/hydration/daily', style: 'path', documentedMaxDays: 31 },
  weight: { group: 'weight', path: '/weight-service/weight/range', style: 'path', documentedMaxDays: 364 },
  summary: { group: 'summary', path: '/usersummary-service/v2/dailysummaries', style: 'query', documentedMaxDays: 365 },
};

/** Garmin's docs do not say whether "max N days" counts both end dates, so never ask for exactly N. */
export const chunkDays = (spec: EndpointSpec): number => spec.documentedMaxDays - 1;

export function endpointPath(spec: EndpointSpec, range: DateRange): string {
  return spec.style === 'path'
    ? `${spec.path}/${range.from}/${range.to}`
    : `${spec.path}?startDate=${range.from}&endDate=${range.to}`;
}

/** chunkRange splits an inclusive range into consecutive chunks of at most maxDays calendar days each. */
export function chunkRange(range: DateRange, maxDays: number): DateRange[] {
  if (maxDays < 1) throw new Error('maxDays must be >= 1');
  const chunks: DateRange[] = [];
  let from = range.from;
  while (from <= range.to) {
    const end = addDays(from, maxDays - 1);
    const to = end < range.to ? end : range.to;
    chunks.push({ from, to });
    from = addDays(to, 1);
  }
  return chunks;
}

/**
 * planWindows picks the range each group must fetch.
 *   no watermark, or listed in `backfill` → { today - (BACKFILL_DAYS - 1), today }
 *   else start = min(today - (RECENT_DAYS - 1), fetchedThrough + 1, oldest incomplete date over this
 *                    group's ENABLED metrics (ignored when none)), clamped to the backfill horizon.
 * An incomplete date before the horizon can never be fetched again, so it must not widen the window. It may
 * hide a newer one, though: the day of the last fetch, which was still in progress then. That day is used instead.
 */
export function planWindows(i: {
  today: JournalDate; groups: GarminGroup[]; enabled: ReadonlySet<GarminMetric>; state: GarminSyncState;
  backfill?: readonly GarminGroup[];
}): Partial<Record<GarminGroup, DateRange>> {
  const horizon = addDays(i.today, -(BACKFILL_DAYS - 1));
  const windows: Partial<Record<GarminGroup, DateRange>> = {};
  for (const group of i.groups) {
    const through = i.state.fetchedThrough[group];
    if (through === undefined || i.backfill?.includes(group)) {
      windows[group] = { from: horizon, to: i.today };
      continue;
    }
    let start = addDays(i.today, -(RECENT_DAYS - 1));
    const next = addDays(through, 1);
    if (next < start) start = next;
    for (const [metric, date] of Object.entries(i.state.oldestIncomplete) as [GarminMetric, JournalDate][]) {
      if (metricDef(metric).group !== group || !i.enabled.has(metric)) continue;
      const from = date < horizon ? through : date;
      if (from < start) start = from;
    }
    if (start < horizon) start = horizon;
    windows[group] = { from: start, to: i.today };
  }
  return windows;
}

export interface PlannedRequest { group: GarminGroup; range: DateRange; path: string }

/** planRequests expands windows into sequential requests: GARMIN_GROUPS order, chunks ascending. */
export function planRequests(windows: Partial<Record<GarminGroup, DateRange>>): PlannedRequest[] {
  const requests: PlannedRequest[] = [];
  for (const group of GARMIN_GROUPS) {
    const window = windows[group];
    if (window === undefined) continue;
    const spec = GARMIN_ENDPOINTS[group];
    for (const range of chunkRange(window, chunkDays(spec))) {
      requests.push({ group, range, path: endpointPath(spec, range) });
    }
  }
  return requests;
}
