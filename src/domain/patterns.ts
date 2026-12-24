// src/domain/patterns.ts
import type { JournalDate } from './date';
import { cohensH, fisherP, mean, welch } from './patternStats';
import type { Answer, Question } from './question';
import type { GarminSeries } from './garminSeries';
import { minutesToTime, timeToMinutes, unwrapTimes } from './time';

/** A comparison group needs this many days of an option before it is worth testing. */
export const MIN_OPTION_DAYS = 5;
/** A numeric series needs this many answers before "higher than usual" means anything. */
export const MIN_HIGH_DAYS = 10;

export type SourceType = 'scale' | 'number' | 'time' | 'yesno' | 'choice' | 'checkboxes';

/** A per-day on/off fact. Days with no answer are absent (skipped is not "no"). */
export interface BinarySignal {
  questionId: number;
  label: string;
  sourceType: SourceType;
  option?: string;
  derived?: 'high';
  days: Map<JournalDate, boolean>;
}

/** A per-day number: a slider, a count, or a time of day on the wrap-aware scale. */
export interface NumericSeries {
  questionId: number;
  label: string;
  type: 'scale' | 'number' | 'time';
  unit?: string;
  decimals?: number;
  values: Map<JournalDate, number>;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/**
 * highSignal is the "higher than usual" on/off fact for a numeric series: above its own median, or at-or-above it
 * when that splits the days closer to half and half. `count` is how many answers the series has; fewer than
 * MIN_HIGH_DAYS yields nothing.
 */
function highSignal(
  questionId: number, label: string, sourceType: SourceType, series: Map<JournalDate, number>, count: number,
): BinarySignal | null {
  if (count < MIN_HIGH_DAYS) return null;
  const values = [...series.values()];
  const m = median(values);
  // Discrete answers tie at the median. Split strictly above it, or at-or-above
  // it, whichever leaves the groups closest to half and half.
  const above = values.filter((v) => v > m).length;
  const atOrAbove = values.filter((v) => v >= m).length;
  const strict = Math.abs(above / values.length - 0.5) <= Math.abs(atOrAbove / values.length - 0.5);
  return {
    questionId, label, sourceType, derived: 'high',
    days: new Map([...series].map(([date, v]) => [date, strict ? v > m : v >= m])),
  };
}

/**
 * buildSignals turns the answers inside `dates` into the facts Patterns compares.
 * Hidden questions and text questions are ignored.
 */
export function buildSignals(
  questions: Question[], answers: Answer[], dates: JournalDate[], garmin: readonly GarminSeries[] = [],
): { binary: BinarySignal[]; numeric: NumericSeries[] } {
  const inWindow = new Set(dates);
  const binary: BinarySignal[] = [];
  const numeric: NumericSeries[] = [];

  for (const q of questions) {
    if (q.hideFromInsights || q.type === 'text') continue;
    const rows = answers
      .filter((x) => x.questionId === q.id && inWindow.has(x.date))
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    if (rows.length === 0) continue;

    switch (q.type) {
      case 'yesno':
        binary.push({
          questionId: q.id, label: q.label, sourceType: 'yesno',
          days: new Map(rows.map((r) => [r.date, r.value === true])),
        });
        break;
      case 'scale':
      case 'number': {
        const series: NumericSeries = {
          questionId: q.id, label: q.label, type: q.type,
          unit: q.type === 'number' ? q.config.unit : undefined,
          values: new Map(rows.map((r) => [r.date, r.value as number])),
        };
        numeric.push(series);
        const high = highSignal(q.id, q.label, q.type, series.values, rows.length);
        if (high !== null) binary.push(high);
        break;
      }
      case 'time': {
        const unwrapped = unwrapTimes(rows.map((r) => timeToMinutes(r.value as string)));
        const series: NumericSeries = {
          questionId: q.id, label: q.label, type: 'time',
          values: new Map(rows.map((r, i) => [r.date, unwrapped[i]!])),
        };
        numeric.push(series);
        const high = highSignal(q.id, q.label, 'time', series.values, rows.length);
        if (high !== null) binary.push(high);
        break;
      }
      case 'choice':
      case 'checkboxes': {
        const has = (v: Answer['value'], option: string) =>
          q.type === 'choice' ? v === option : (v as string[]).includes(option);
        const options = new Set<string>();
        for (const r of rows) for (const o of q.type === 'choice' ? [r.value as string] : (r.value as string[])) options.add(o);
        for (const option of options) {
          const used = rows.filter((r) => has(r.value, option)).length;
          if (used < MIN_OPTION_DAYS) continue;
          binary.push({
            questionId: q.id, label: q.label, sourceType: q.type, option,
            days: new Map(rows.map((r) => [r.date, has(r.value, option)])),
          });
        }
        break;
      }
    }
  }

  for (const g of garmin) {
    const values = new Map([...g.values].filter(([date]) => inWindow.has(date)));
    if (values.size === 0) continue;
    numeric.push({ questionId: g.id, label: g.label, type: 'number', unit: g.unit, decimals: g.decimals, values });
    const high = highSignal(g.id, g.label, 'number', values, values.size);
    if (high !== null) binary.push(high);
  }
  return { binary, numeric };
}

/** Each side of a comparison needs this many days. */
export const MIN_SIDE = 5;
/** And the two sides together this many. */
export const MIN_PAIRED = 14;
/** Cohen's d (h for yes/no outcomes) must be at least this large (in either direction). */
export const MIN_EFFECT = 0.5;
/** Family-wise error rate; divided by the number of comparisons actually run. */
export const ALPHA = 0.05;
export const MAX_PATTERNS = 3;

export interface Pattern {
  signal: { questionId: number; label: string; sourceType: SourceType; option?: string; derived?: 'high' };
  outcome: { questionId: number; label: string; type: SourceType; unit?: string; decimals?: number; option?: string };
  lag: 0 | 1;
  /** The outcome's average; for a yes/no or option outcome, the share of days it happened. */
  onMean: number;
  offMean: number;
  onDays: number;
  offDays: number;
  /** Effect size for on minus off: Cohen's d, or h for a yes/no or option outcome. */
  d: number;
}

export type PatternsResult =
  /** Too few days of answers to compare anything yet. */
  | { status: 'insufficient' }
  /** Enough days, but there is nothing to compare: no signal has another question to be compared with. */
  | { status: 'incomparable' }
  /** Things were compared and nothing stood out. */
  | { status: 'none' }
  | { status: 'found'; patterns: Pattern[]; /** The chosen range was too short, so all your data was used. */ fromAllData?: boolean };

interface Candidate { pattern: Pattern; p: number }

/**
 * findPatterns compares every on/off signal with every outcome from a
 * different question, on the same day and on the following day. Outcomes are
 * the numeric series (compared by average) and the yes/no answers and options
 * (compared by how often they happen; each needs MIN_SIDE days both ways). A
 * comparison only uses dates where both values exist. Findings must have a meaningful
 * effect size and survive a Bonferroni correction for the number of comparisons
 * actually run; at most one per (signal question, outcome question) pair, at
 * most MAX_PATTERNS overall, strongest first. `dates` must be consecutive days.
 */
export function findPatterns(
  questions: Question[], answers: Answer[], dates: JournalDate[], garmin: readonly GarminSeries[] = [],
): PatternsResult {
  const { binary, numeric } = buildSignals(questions, answers, dates, garmin);
  const candidates: Candidate[] = [];
  let run = 0;
  // Lay every series out by day index once: the comparisons below are then plain array reads,
  // and "the following day" is the next index, because `dates` are consecutive.
  const index = new Map(dates.map((day, i) => [day, i] as const));
  const signals = binary.map((b) => {
    const at = new Int8Array(dates.length).fill(-1); // -1: not answered
    for (const [date, flag] of b.days) at[index.get(date)!] = flag ? 1 : 0;
    return { ...b, at };
  });
  const series = numeric.map((n) => {
    const at = new Float64Array(dates.length).fill(NaN);
    for (const [date, v] of n.values) at[index.get(date)!] = v;
    return { ...n, at };
  });

  for (const s of signals) {
    for (const o of series) {
      if (s.questionId === o.questionId) continue;
      // The watch's own metrics track each other by construction; comparing them finds nothing about the user.
      if (s.questionId < 0 && o.questionId < 0) continue;
      for (const lag of [0, 1] as const) {
        const on: number[] = [];
        const off: number[] = [];
        for (let i = 0; i + lag < dates.length; i++) {
          const flag = s.at[i]!;
          const v = o.at[i + lag]!;
          if (flag < 0 || Number.isNaN(v)) continue;
          (flag ? on : off).push(v);
        }
        if (on.length < MIN_SIDE || off.length < MIN_SIDE || on.length + off.length < MIN_PAIRED) continue;
        const w = welch(on, off);
        if (w === null) continue;
        run++;
        candidates.push({
          p: w.p,
          pattern: {
            signal: { questionId: s.questionId, label: s.label, sourceType: s.sourceType, option: s.option, derived: s.derived },
            outcome: { questionId: o.questionId, label: o.label, type: o.type, unit: o.unit, decimals: o.decimals },
            lag, onMean: mean(on), offMean: mean(off), onDays: on.length, offDays: off.length, d: w.d,
          },
        });
      }
    }
  }
  // Yes/no answers and picked options as outcomes: what goes with a headache?
  const events = signals.filter((b) => b.derived === undefined);
  for (const s of signals) {
    for (const o of events) {
      if (s.questionId === o.questionId) continue;
      for (const lag of [0, 1] as const) {
        let on = 0;
        let onYes = 0;
        let off = 0;
        let offYes = 0;
        for (let i = 0; i + lag < dates.length; i++) {
          const flag = s.at[i]!;
          const v = o.at[i + lag]!;
          if (flag < 0 || v < 0) continue;
          if (flag) { on++; onYes += v; }
          else { off++; offYes += v; }
        }
        const total = on + off;
        const yes = onYes + offYes;
        if (on < MIN_SIDE || off < MIN_SIDE || total < MIN_PAIRED || yes < MIN_SIDE || total - yes < MIN_SIDE) continue;
        run++;
        const h = cohensH(onYes / on, offYes / off);
        if (Math.abs(h) < MIN_EFFECT) continue; // the exact test is the costly part
        candidates.push({
          p: fisherP(onYes, on, offYes, off),
          pattern: {
            signal: { questionId: s.questionId, label: s.label, sourceType: s.sourceType, option: s.option, derived: s.derived },
            outcome: { questionId: o.questionId, label: o.label, type: o.sourceType, option: o.option },
            lag, onMean: onYes / on, offMean: offYes / off, onDays: on, offDays: off, d: h,
          },
        });
      }
    }
  }
  if (run === 0) {
    // Only the user's own answers count towards "enough days": Garmin days alone prove nothing about them.
    const answered = new Set<JournalDate>();
    for (const s of binary) if (s.questionId > 0) for (const day of s.days.keys()) answered.add(day);
    for (const o of numeric) if (o.questionId > 0) for (const day of o.values.keys()) answered.add(day);
    if (answered.size < MIN_PAIRED) return { status: 'insufficient' };
    const pairable = binary.some((s) =>
      numeric.some((o) => o.questionId !== s.questionId && (s.questionId > 0 || o.questionId > 0))
      || events.some((o) => o.questionId !== s.questionId));
    return { status: pairable ? 'none' : 'incomparable' };
  }

  const alpha = ALPHA / run;
  const strong = candidates
    .filter((c) => Math.abs(c.pattern.d) >= MIN_EFFECT && c.p < alpha)
    .sort((x, y) => Math.abs(y.pattern.d) - Math.abs(x.pattern.d) || y.pattern.onDays + y.pattern.offDays - x.pattern.onDays - x.pattern.offDays)
    .map((c) => c.pattern);

  const chosen: Pattern[] = [];
  const key = (p: Pattern) => `${p.signal.questionId}>${p.outcome.questionId}`;
  const reverse = (p: Pattern) => `${p.outcome.questionId}>${p.signal.questionId}`;
  for (const p of strong) {
    if (chosen.some((c) => key(c) === key(p))) continue;
    if (p.lag === 0 && chosen.some((c) => c.lag === 0 && key(c) === reverse(p))) continue;
    chosen.push(p);
    if (chosen.length === MAX_PATTERNS) break;
  }
  return chosen.length === 0 ? { status: 'none' } : { status: 'found', patterns: chosen };
}

/**
 * findPatternsWithFallback uses the chosen window, but when that has too little
 * data to compare anything it looks at all of the user's data instead.
 */
export function findPatternsWithFallback(
  questions: Question[], answers: Answer[], windowDates: JournalDate[], allDates: JournalDate[],
  garmin: readonly GarminSeries[] = [],
): PatternsResult {
  const r = findPatterns(questions, answers, windowDates, garmin);
  if (r.status !== 'insufficient' || allDates.length <= windowDates.length) return r;
  const all = findPatterns(questions, answers, allDates, garmin);
  return all.status === 'found' ? { ...all, fromAllData: true } : all;
}

function formatValue(type: SourceType, v: number, unit?: string, decimals = 1): string {
  if (type === 'time') return minutesToTime(v);
  return unit ? `${v.toFixed(decimals)} ${unit}` : v.toFixed(decimals);
}

/** describePattern writes one finding as a sentence. Correlation, never causation. */
export function describePattern(p: Pattern): string {
  const s = p.signal;
  let cond: string;
  let other: string;
  if (s.derived === 'high') {
    cond = `${s.label} was ${s.sourceType === 'time' ? 'later' : 'higher'} than usual`;
    other = 'when it was not';
  } else if (s.option !== undefined) {
    cond = `you picked "${s.option}" for ${s.label}`;
    other = 'on other days';
  } else {
    cond = `${s.label} was Yes`;
    other = 'when it was No';
  }
  const lead = p.lag === 0 ? `On days ${cond}` : `The day after ${cond}`;

  const days = `${p.onDays + p.offDays} days`;
  if (p.outcome.type === 'yesno' || p.outcome.type === 'choice' || p.outcome.type === 'checkboxes') {
    const what = p.outcome.option === undefined
      ? `${p.outcome.label} was Yes`
      : `you picked "${p.outcome.option}" for ${p.outcome.label}`;
    return `${lead}, ${what} ${Math.round(p.onMean * 100)}% of the time vs ${Math.round(p.offMean * 100)}% ${other} (${days}).`;
  }

  const extra: string[] = [];
  if (p.outcome.type === 'time') {
    const gap = Math.round(p.onMean - p.offMean);
    if (gap !== 0) extra.push(`${Math.abs(gap)} min ${gap > 0 ? 'later' : 'earlier'}`);
  }
  extra.push(days);

  const on = formatValue(p.outcome.type, p.onMean, p.outcome.unit, p.outcome.decimals);
  const off = formatValue(p.outcome.type, p.offMean, p.outcome.unit, p.outcome.decimals);
  return `${lead}, ${p.outcome.label} averages ${on} vs ${off} ${other} (${extra.join(', ')}).`;
}
