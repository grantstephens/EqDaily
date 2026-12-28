import type { Condition, Subject, Track } from './patternTracks';
import { minutesToTime } from './time';

export interface Bar { label: string; text: string; /** 0..1 of the drawn width. */ fill: number }

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What a series is called in a sentence. Questions can share option names, so an option comes with its question. */
export const nameOf = (s: Subject): string => (s.option === undefined ? s.label : `${s.label} “${s.option}”`);

/** "Exercise", "Symptoms “Headache”", "later Bedtime", "higher Water". */
export function shortName(c: Condition): string {
  if (!c.high) return nameOf(c);
  return `${c.source === 'time' ? 'later' : 'higher'} ${c.label}`;
}

/** "Exercise days", "later-Bedtime days". */
export function daysOf(c: Condition): string {
  if (!c.high) return `${nameOf(c)} days`;
  return `${c.source === 'time' ? 'later' : 'higher'}-${c.label} days`;
}

/** What follows "the day after": "Exercise", "a later Bedtime". */
export const afterOf = (c: Condition): string => (c.high && c.source === 'time' ? `a ${shortName(c)}` : shortName(c));

export function formatValue(t: Track, v: number): string {
  if (t.kind === 'rate') return `${Math.round(v * 100)}%`;
  if (t.kind === 'time') return minutesToTime(v);
  const n = v.toFixed(t.decimals);
  return t.unit ? `${n} ${t.unit}` : n;
}

/** "runs higher", "is earlier", "is more likely": how the target moved. */
export function movement(t: Track, on: number, off: number): string {
  const up = on > off;
  if (t.kind === 'time') return up ? 'is later' : 'is earlier';
  if (t.kind === 'rate') {
    const times = off > 0 ? on / off : 0;
    if (times >= 2) return `is ${times.toFixed(times < 10 ? 1 : 0).replace(/\.0$/, '')}× as likely`;
    return up ? 'is more likely' : 'is less likely';
  }
  return up ? 'runs higher' : 'runs lower';
}

/**
 * bars draws one value per label. A slider uses its own range and a rate 0-100%; other numbers start from zero;
 * clock times start an hour before the earliest, since midnight means nothing to them.
 */
export function bars(t: Track, rows: readonly { label: string; value: number }[]): Bar[] {
  const values = rows.map((r) => r.value);
  let lo = 0;
  let hi = 1;
  if (t.scale !== undefined) {
    lo = t.scale.min;
    hi = t.scale.max;
  } else if (t.kind !== 'rate') {
    lo = t.kind === 'time' ? Math.min(...values) - 60 : Math.min(0, ...values);
    hi = Math.max(...values);
  }
  const span = hi - lo || 1;
  return rows.map((r) => ({ label: r.label, text: formatValue(t, r.value), fill: Math.min(1, Math.max(0, (r.value - lo) / span)) }));
}
