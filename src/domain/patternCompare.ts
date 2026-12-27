import {
  cohensH, emptyMoments, fisherP, inflation, meanOf, push, stickiness, tTwoSidedP, welch, type Moments,
} from './patternStats';
import type { Subject, Track, Tracks } from './patternTracks';

/** Each side of a comparison needs this many days. */
export const MIN_SIDE = 5;
/** And the two sides together this many. */
export const MIN_PAIRED = 14;
/** Cohen's d (h for rates) must be at least this large (in either direction). */
export const MIN_EFFECT = 0.5;
/** A check fails when less than this share of the gap survives it. */
const SURVIVES = 0.5;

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

/** How many days of this comparison are worth one independent day. */
function redundancy(t: Track, group: Group): number {
  const n = t.y.length;
  const side = (i: number) => { const g = group(i); return g < 0 ? NaN : g; };
  return inflation(stickiness(n, side), stickiness(n, (i) => t.y[i]!));
}

/** compare tests the target on the "on" days against the "off" days; null when there is not enough to test. */
export function compare(t: Track, group: Group, minSide = MIN_SIDE, minTotal = MIN_PAIRED): Comparison | null {
  const { on, off } = split(t, group);
  if (on.n < minSide || off.n < minSide || on.n + off.n < minTotal) return null;
  if (t.kind === 'rate') {
    const yes = on.sum + off.sum;
    if (yes < MIN_SIDE || on.n + off.n - yes < MIN_SIDE) return null;
    const p = () => {
      const f = redundancy(t, group);
      return fisherP(Math.round(on.sum / f), Math.round(on.n / f), Math.round(off.sum / f), Math.round(off.n / f));
    };
    return { on, off, d: cohensH(meanOf(on), meanOf(off)), p };
  }
  const w = welch(on, off);
  if (w === null) return null;
  const p = () => {
    const f = redundancy(t, group);
    return tTwoSidedP(w.t / Math.sqrt(f), Math.max(2, w.df / f));
  };
  return { on, off, d: w.d, p };
}

/**
 * survives asks whether the on/off gap is still there when days are only compared with others sharing the same
 * `stratum`. False when most of it goes, or when no stratum holds both sides so the two cannot be told apart.
 */
export function survives(t: Track, group: Group, stratum: (i: number) => number): boolean {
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
  return weight > 0 && gap / weight / (meanOf(raw.on) - meanOf(raw.off)) >= SURVIVES;
}

/** Same four-week block, counted back from today: two things that merely drifted over the months fail this. */
export const noDrift = (tracks: Tracks, t: Track, group: Group): boolean =>
  survives(t, group, (i) => Math.floor((tracks.dates.length - 1 - i) / 28));

export const isWeekend = (weekday: number): boolean => weekday === 0 || weekday === 6;

export const WEEKEND_CAVEAT = 'Could just be your weekends: most of the gap goes when they are compared separately.';

export const weekendCaveat = (tracks: Tracks, t: Track, group: Group): string | undefined =>
  survives(t, group, (i) => (isWeekend(tracks.weekday[i]!) ? 1 : 0)) ? undefined : WEEKEND_CAVEAT;
