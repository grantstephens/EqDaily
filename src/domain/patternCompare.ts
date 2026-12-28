import {
  cohensH, emptyMoments, fisherP, inflation, meanOf, push, stickiness, tTwoSidedP, welch, type Contrast, type Moments,
} from './patternStats';
import type { Subject, Track, Tracks } from './patternTracks';

/** Each side of a comparison needs this many days. */
export const MIN_SIDE = 5;
/** And the two sides together this many. */
export const MIN_PAIRED = 14;
/** Cohen's d (h for rates) must be at least this large (in either direction). */
export const MIN_EFFECT = 0.5;
/** A check fails when less than this share of the gap survives it. */
export const SURVIVES = 0.5;

/**
 * False-discovery rates, applied to each detector on its own so a chatty one cannot drown the others. Every extra
 * detector is another chance of a fluke, so the plain link gets the larger share and the rest split a smaller one.
 */
export const RATES = { link: { solid: 0.015, hint: 0.04 }, other: { solid: 0.005, hint: 0.012 } };

/** Which side day `i` is on: 1, 0, or -1 for neither. */
export type Group = (i: number) => number;

export interface Comparison {
  on: Moments;
  off: Moments;
  /** Effect size of on minus off: Cohen's d, or h for a rate. */
  d: number;
  p: () => number;
}

/** Two series can be compared unless they are the same question, or both come from the watch (tracking by design). */
export const comparable = (a: Subject, b: { id: number }): boolean => a.id !== b.id && !(a.id < 0 && b.id < 0);

export function split(t: Track, group: Group): { on: Moments; off: Moments } {
  const on = emptyMoments();
  const off = emptyMoments();
  for (let i = 0; i < t.y.length; i++) {
    const v = t.y[i]!;
    if (Number.isNaN(v)) continue;
    const g = group(i);
    if (g === 1) push(on, v);
    else if (g === 0) push(off, v);
  }
  return { on, off };
}

/** How many days are worth one independent day when the target is set against `driver` (by day index, NaN = none). */
export function redundancy(t: Track, driver: (i: number) => number): number {
  const n = t.y.length;
  return inflation(stickiness(n, driver), stickiness(n, (i) => t.y[i]!));
}

/** A group as a driver for redundancy. */
export const sideOf = (group: Group) => (i: number): number => { const g = group(i); return g < 0 ? NaN : g; };

/** Fisher's p-value with the day counts cut down to independent days. */
export const discountedFisher = (k1: number, n1: number, k2: number, n2: number, f: number): number =>
  fisherP(Math.round(k1 / f), Math.round(n1 / f), Math.round(k2 / f), Math.round(n2 / f));

/** Student's p-value with the evidence cut down to independent days. */
export const discountedT = (c: Contrast, f: number): number => tTwoSidedP(c.t / Math.sqrt(f), Math.max(2, c.df / f));

/** compare tests the target on the "on" days against the "off" days; null when there is not enough to test. */
export function compare(t: Track, group: Group, minSide = MIN_SIDE, minTotal = MIN_PAIRED): Comparison | null {
  const { on, off } = split(t, group);
  if (on.n < minSide || off.n < minSide || on.n + off.n < minTotal) return null;
  if (t.kind === 'rate') {
    const yes = on.sum + off.sum;
    if (yes < MIN_SIDE || on.n + off.n - yes < MIN_SIDE) return null;
    const p = () => discountedFisher(on.sum, on.n, off.sum, off.n, redundancy(t, sideOf(group)));
    return { on, off, d: cohensH(meanOf(on), meanOf(off)), p };
  }
  const w = welch(on, off);
  if (w === null) return null;
  return { on, off, d: w.d, p: () => discountedT(w, redundancy(t, sideOf(group))) };
}

/**
 * The share of the on/off gap still there when days are only compared with others sharing the same `stratum`.
 * Null when no stratum holds both sides, so the two cannot be told apart.
 */
function survivingShare(t: Track, group: Group, stratum: (i: number) => number): number | null {
  const strata = new Map<number, { on: Moments; off: Moments }>();
  const raw = { on: emptyMoments(), off: emptyMoments() };
  for (let i = 0; i < t.y.length; i++) {
    const v = t.y[i]!;
    const g = group(i);
    if (Number.isNaN(v) || g < 0) continue;
    const key = stratum(i);
    let s = strata.get(key);
    if (s === undefined) strata.set(key, s = { on: emptyMoments(), off: emptyMoments() });
    push(g === 1 ? s.on : s.off, v);
    push(g === 1 ? raw.on : raw.off, v);
  }
  let gap = 0;
  let weight = 0;
  for (const s of strata.values()) {
    if (s.on.n === 0 || s.off.n === 0) continue;
    const w = (s.on.n * s.off.n) / (s.on.n + s.off.n);
    gap += w * (meanOf(s.on) - meanOf(s.off));
    weight += w;
  }
  return weight > 0 ? gap / weight / (meanOf(raw.on) - meanOf(raw.off)) : null;
}

/** Whether most of the gap survives comparing within each stratum. False when it cannot be told. */
export const survives = (t: Track, group: Group, stratum: (i: number) => number): boolean =>
  (survivingShare(t, group, stratum) ?? 0) >= SURVIVES;

/** Same four-week block, counted back from today: two things that merely drifted over the months fail this. */
export const noDrift = (tracks: Tracks, t: Track, group: Group): boolean =>
  survives(t, group, (i) => Math.floor((tracks.dates.length - 1 - i) / 28));

export const isWeekend = (weekday: number): boolean => weekday === 0 || weekday === 6;

export function weekendCaveat(tracks: Tracks, t: Track, group: Group): string | undefined {
  const share = survivingShare(t, group, (i) => (isWeekend(tracks.weekday[i]!) ? 1 : 0));
  if (share === null) {
    const on = tracks.weekday.findIndex((_, i) => group(i) === 1 && !Number.isNaN(t.y[i]!));
    const when = isWeekend(tracks.weekday[on]!) ? 'at weekends' : 'on weekdays';
    return `These days always fall ${when} and the others never do, so the two can’t be told apart.`;
  }
  return share >= SURVIVES ? undefined : 'Could just be your weekends: most of the gap goes when they are compared separately.';
}
