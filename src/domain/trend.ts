import { toUtcTime, type JournalDate } from './date';

export interface TrendPoint { date: JournalDate; value: number }

/**
 * The overlay drawn on a numeric chart. baseline is the long-term average (every answer ever, so it
 * does not move when the window does); trend is the short-term smoothed line over the window;
 * current is the newest trend value.
 */
export interface TrendOverlay { baseline: number; current: number; trend: TrendPoint[] }

/** Span of the short-term trend, in days: an answer's weight halves in roughly a week. */
export const TREND_SPAN_DAYS = 14;
/** Fewer answers than this and a "long-term" average says nothing the chart does not already. */
export const TREND_MIN_ANSWERS = 14;

const DAY_MS = 86_400_000;

/**
 * ewma is an exponentially weighted moving average of points, ascending by date, with one output per
 * input. Per-day smoothing is alpha = 2 / (span + 1). It is time-aware: a skipped day is not an
 * observation, so after a gap of g days the new answer carries weight 1 - (1 - alpha)^g, the same
 * pull g daily steps would give. The first answer seeds the average.
 */
export function ewma(points: readonly TrendPoint[], span: number = TREND_SPAN_DAYS): TrendPoint[] {
  const keep = 1 - 2 / (span + 1);
  const out: TrendPoint[] = [];
  let level = 0;
  let prev: JournalDate | null = null;
  for (const p of points) {
    if (prev === null) level = p.value;
    else {
      const gap = Math.max(1, Math.round((toUtcTime(p.date).getTime() - toUtcTime(prev).getTime()) / DAY_MS));
      const weight = 1 - Math.pow(keep, gap);
      level += weight * (p.value - level);
    }
    out.push({ date: p.date, value: level });
    prev = p.date;
  }
  return out;
}

/**
 * trendOverlay builds the overlay for one series. `all` is every answer ever (ascending by date, so
 * the trend is warmed up when the window starts mid-history); only trend points inside `dates` are
 * kept. null below TREND_MIN_ANSWERS, or when no trend point falls in the window.
 */
export function trendOverlay(all: readonly TrendPoint[], dates: readonly JournalDate[]): TrendOverlay | null {
  if (all.length < TREND_MIN_ANSWERS) return null;
  const inWindow = new Set(dates);
  const smoothed = ewma(all);
  const trend = smoothed.filter((p) => inWindow.has(p.date));
  if (trend.length === 0) return null;
  const baseline = all.reduce((sum, p) => sum + p.value, 0) / all.length;
  return { baseline, current: trend[trend.length - 1]!.value, trend };
}
