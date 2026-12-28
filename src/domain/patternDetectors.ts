import { displayDate, displayDayMonth, yearOf } from './date';
import {
  comparable, compare, discountedFisher, discountedT, isWeekend, MIN_EFFECT, noDrift, RATES, redundancy, sideOf, split,
  survives, SURVIVES, weekendCaveat, type Group,
} from './patternCompare';
import {
  contrast, emptyMoments, inflation, meanOf, push, stepUp, stickiness, varianceOf, welch, type Contrast, type Moments,
} from './patternStats';
import {
  afterOf, bars, capital, daysOf, formatValue, movement, nameOf, shortName, WEEKDAY_NAMES, type Bar,
} from './patternText';
import type { Condition, Subject, Track, Tracks } from './patternTracks';
import { minutesToTime } from './time';

export type FindingKind = 'link' | 'sweetspot' | 'combo' | 'run' | 'weekday' | 'shift' | 'profile' | 'words';

export interface Story {
  headline: string;
  detail: string;
  bars: Bar[];
  /** Why this matters right now. */
  today?: string;
}

/** A possible finding, not yet corrected for how many things were tried. */
export interface Candidate {
  kind: FindingKind;
  p: number;
  effect: number;
  outcome: Subject;
  drivers: Subject[];
  /** Days between the driver and the outcome. */
  lag: number;
  caveat?: string;
  story: () => Story;
}

/** One detector's candidates and how many comparisons it ran to get them. */
export interface Family { candidates: Candidate[]; tests: number }

/** A detector yields between short pieces of work, so that a long history need not hold up the screen. */
type Detector = Generator<void, Family>;

/** Nothing above this can ever survive the correction, so it is not worth keeping. */
export const MAX_P = 0.05;

const family = (): Family => ({ candidates: [], tests: 0 });

const lagged = (c: Condition, lag: number): Group => (i) => (i < lag ? -1 : c.at[i - lag]!);

/**
 * Weights on a link's p-value, averaging 1 (weighted Benjamini-Hochberg): same day and next day are far likelier
 * to be real than two days later, so they get more of the error budget.
 */
const LAG_WEIGHT = [1.25, 1.25, 0.5];

const AFTER = ['', 'the day after', 'two days after'];
const AGO = ['today', 'yesterday', 'two days ago'];

function lagToday(c: Condition, lag: number): string | undefined {
  const last = c.at.length - 1;
  if (lag === 0) return c.at[last] === 1 ? 'That’s true of today.' : undefined;
  if (c.at[last - lag] === 1) return `${capital(afterOf(c))} ${AGO[lag]}, so this applies today.`;
  if (c.at[last - lag + 1] === 1) return `${capital(afterOf(c))} ${AGO[lag - 1]}, so watch tomorrow.`;
  return undefined;
}

/**
 * On the same day a link reads both ways; tell it as the habit or measurement explaining the score or symptom, not
 * "Sleep runs higher on high-Mood days" or "Exercise is more likely on “Headache” days". Sliders are how things felt.
 */
const backwards = (c: Condition, t: Track): boolean =>
  (c.source === 'scale' && t.source !== 'scale') || (t.kind === 'rate' && (c.high || (c.option !== undefined && t.option === undefined)));

/** link: a condition goes with an outcome on the same day, the next, or the one after. */
export function* links(tracks: Tracks): Detector {
  const out = family();
  for (const c of tracks.conditions) {
    yield;
    for (const t of tracks.targets) {
      if (!comparable(c, t)) continue;
      for (let lag = 0; lag <= 2; lag++) {
        if (lag === 0 && backwards(c, t)) continue;
        const group = lagged(c, lag);
        const r = compare(t, group);
        if (r === null) continue;
        out.tests++;
        if (Math.abs(r.d) < MIN_EFFECT) continue;
        const p = r.p() / LAG_WEIGHT[lag]!;
        if (p > MAX_P || !noDrift(tracks, t, group)) continue;
        // A "next day" effect that vanishes among days that started out alike is only the outcome carrying over.
        if (lag > 0 && !noCarry(t, group, lag)) continue;
        out.candidates.push({
          kind: 'link', p, effect: Math.abs(r.d), outcome: t, drivers: [c], lag, caveat: weekendCaveat(tracks, t, group),
          story: () => {
            const on = meanOf(r.on);
            const off = meanOf(r.off);
            const gap = t.kind === 'time' ? Math.round(on - off) : 0;
            const later = gap === 0 ? '' : ` (${Math.abs(gap)} min ${gap > 0 ? 'later' : 'earlier'})`;
            return {
              headline: `${capital(nameOf(t))} ${movement(t, on, off)} ${lag === 0 ? `on ${daysOf(c)}` : `${AFTER[lag]} ${afterOf(c)}`}`,
              detail: `${formatValue(t, on)} vs ${formatValue(t, off)} otherwise${later}, over ${r.on.n + r.off.n} days.`,
              bars: bars(t, [
                { label: lag === 0 ? capital(daysOf(c)) : `After ${afterOf(c)}`, value: on },
                { label: lag === 0 ? 'Other days' : 'After other days', value: off },
              ]),
              today: lagToday(c, lag),
            };
          },
        });
      }
    }
  }
  return out;
}

/** Whether the gap survives comparing only days whose outcome was on the same side of average when the driver happened. */
function noCarry(t: Track, group: Group, lag: number): boolean {
  const mean = meanOf(split(t, () => 1).on);
  return survives(t, group, (i) => {
    const before = t.y[i - lag]!;
    return Number.isNaN(before) ? 2 : before > mean ? 1 : 0;
  });
}

/** A range of a numeric driver, "6.5–7.2 h". */
function rangeText(t: Track, lo: number | null, hi: number | null): string {
  const unit = t.unit ? ` ${t.unit}` : '';
  const bare = (v: number) => (t.kind === 'time' ? minutesToTime(v) : String(Number(v.toFixed(t.decimals))));
  // Units are written in the plural, so a lone 1 goes without: "1 or less", not "1 meals or less".
  const full = (v: number) => (bare(v) === '1' ? '1' : bare(v) + unit);
  if (lo === null) return `${full(hi!)} or ${t.kind === 'time' ? 'earlier' : 'less'}`;
  if (hi === null) return `${full(lo)} or ${t.kind === 'time' ? 'later' : 'more'}`;
  return bare(lo) === bare(hi) ? full(lo) : `${bare(lo)}–${bare(hi)}${unit}`;
}

const MIN_BIN = 6;
const MIN_SPOT_DAYS = 21;

/**
 * sweetSpots: a number that is not simply "more is more". The driver's days are cut into thirds; report when the
 * middle third beats (or trails) both ends, or when one end stands apart from two that look alike.
 */
export function* sweetSpots(tracks: Tracks): Detector {
  const out = family();
  const numbers = tracks.targets.filter((t) => t.kind !== 'rate');
  const n = tracks.dates.length;
  for (const x of numbers) {
    yield;
    for (const y of numbers) {
      if (!comparable(x, y)) continue;
      for (let lag = 0; lag <= 1; lag++) {
        if (lag === 0 && x.source === 'scale' && y.source !== 'scale') continue;
        const xs: number[] = [];
        for (let i = lag; i < n; i++) if (!Number.isNaN(y.y[i]!) && !Number.isNaN(x.y[i - lag]!)) xs.push(x.y[i - lag]!);
        if (xs.length < MIN_SPOT_DAYS) continue;
        xs.sort((a, b) => a - b);
        const cutLow = xs[Math.floor(xs.length / 3)]!;
        const cutHigh = xs[Math.floor((2 * xs.length) / 3)]!;
        if (cutLow === cutHigh) continue;
        const binOf = (i: number) => {
          if (i < lag) return -1;
          const v = x.y[i - lag]!;
          return Number.isNaN(v) ? -1 : v < cutLow ? 0 : v < cutHigh ? 1 : 2;
        };
        const bins = [emptyMoments(), emptyMoments(), emptyMoments()];
        const all = emptyMoments();
        for (let i = lag; i < n; i++) {
          const v = y.y[i]!;
          const b = binOf(i);
          if (Number.isNaN(v) || b < 0) continue;
          push(bins[b]!, v);
          push(all, v);
        }
        if (bins.some((b) => b.n < MIN_BIN)) continue;
        out.tests += 3; // any of the three thirds could have been the odd one out
        const sd = Math.sqrt(varianceOf(all));
        if (sd === 0) continue;
        const [low, mid, high] = bins.map((b) => meanOf(b) / sd) as [number, number, number];
        let odd: number;
        let shape: 'peak' | 'dip' | 'edge';
        if (mid - Math.max(low, high) >= 0.4) { odd = 1; shape = 'peak'; }
        else if (Math.min(low, high) - mid >= 0.4) { odd = 1; shape = 'dip'; }
        else if (Math.abs(mid - high) < 0.25 && Math.abs(low - (mid + high) / 2) >= 0.7) { odd = 0; shape = 'edge'; }
        else if (Math.abs(low - mid) < 0.25 && Math.abs(high - (low + mid) / 2) >= 0.7) { odd = 2; shape = 'edge'; }
        else continue;
        // Standing out from both ends means standing out from the nearer one; an edge is set against all the rest.
        const nearer = shape === 'edge' ? null : (shape === 'peak') === (low > high) ? 0 : 2;
        const group: Group = (i) => {
          const b = binOf(i);
          return b === odd ? 1 : b < 0 || (nearer !== null && b !== nearer) ? -1 : 0;
        };
        const r = compare(y, group, MIN_BIN, 2 * MIN_BIN);
        if (r === null || Math.abs(r.d) < MIN_EFFECT) continue;
        const p = r.p();
        if (p > MAX_P || !noDrift(tracks, y, group) || (lag > 0 && !noCarry(y, group, lag))) continue;
        out.candidates.push({
          kind: 'sweetspot', p, effect: Math.abs(r.d), outcome: y, drivers: [x], lag, caveat: weekendCaveat(tracks, y, group),
          story: () => {
            const below = xs.filter((v) => v < cutLow);
            const between = xs.filter((v) => v >= cutLow && v < cutHigh);
            const above = xs.filter((v) => v >= cutHigh);
            const ranges = [
              rangeText(x, null, below[below.length - 1]!),
              rangeText(x, between[0]!, between[between.length - 1]!),
              rangeText(x, above[0]!, null),
            ];
            const up = r.d > 0;
            const verb = shape === 'peak' ? (y.kind === 'time' ? 'is latest' : 'peaks')
              : shape === 'dip' ? (y.kind === 'time' ? 'is earliest' : 'bottoms out')
                : y.kind === 'time' ? (up ? 'is later' : 'is earlier') : up ? 'jumps' : 'drops';
            return {
              headline: `${y.label} ${verb} ${lag === 0 ? 'when' : 'the day after'} ${x.label} is ${ranges[odd]}`,
              detail: shape === 'edge' ? 'Across the rest of your range it barely changes.'
                : `It is ${y.kind === 'time' ? (up ? 'later' : 'earlier') : up ? 'higher' : 'lower'} in the middle of your range than at either end.`,
              bars: bars(y, bins.map((b, k) => ({ label: `${x.label} ${ranges[k]}`, value: meanOf(b) }))),
            };
          },
        });
      }
    }
  }
  return out;
}

/** Only this many conditions are paired up, the most evenly split first: chosen without looking at any outcome. */
const COMBO_CONDITIONS = 16;

/** combos: two things that together do more than the two add up to on their own. */
export function* combos(tracks: Tracks): Detector {
  const out = family();
  const n = tracks.dates.length;
  const balance = (c: Condition) => {
    let on = 0;
    let off = 0;
    for (const v of c.at) if (v === 1) on++; else if (v === 0) off++;
    return Math.min(on, off) / (on + off);
  };
  const pool = [...tracks.conditions].sort((a, b) => balance(b) - balance(a)).slice(0, COMBO_CONDITIONS);
  const numbers = tracks.targets.filter((t) => t.kind !== 'rate');
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const a = pool[i]!;
      const b = pool[j]!;
      if (!comparable(a, b)) continue;
      yield;
      for (const t of numbers) {
        if (!comparable(a, t) || !comparable(b, t)) continue;
        for (let lag = 0; lag <= 1; lag++) {
          // cell: 0 neither, 1 only a, 2 only b, 3 both
          const cells = [emptyMoments(), emptyMoments(), emptyMoments(), emptyMoments()];
          const all = emptyMoments();
          for (let day = lag; day < n; day++) {
            const v = t.y[day]!;
            const x = a.at[day - lag]!;
            const z = b.at[day - lag]!;
            if (Number.isNaN(v) || x < 0 || z < 0) continue;
            push(cells[x + 2 * z]!, v);
            push(all, v);
          }
          const [none, onlyA, onlyB, both] = cells as [Moments, Moments, Moments, Moments];
          if (none.n < 5 || both.n < 5 || onlyA.n < 3 || onlyB.n < 3) continue;
          out.tests++;
          const sd = Math.sqrt(varianceOf(all));
          if (sd === 0) continue;
          const lift = (meanOf(both) - meanOf(none)) / sd;
          const excess = (meanOf(both) - meanOf(onlyA) - meanOf(onlyB) + meanOf(none)) / sd;
          if (Math.abs(lift) < 0.8 || Math.abs(excess) < 0.5 || Math.sign(lift) !== Math.sign(excess)) continue;
          // Together must go further than either alone, or it is not the pair that does it.
          if ([onlyA, onlyB].some((m) => (meanOf(both) - meanOf(m)) * lift <= 0)) continue;
          const group: Group = (day) => {
            if (day < lag) return -1;
            const x = a.at[day - lag]!;
            const z = b.at[day - lag]!;
            return x < 0 || z < 0 ? -1 : x === 1 && z === 1 ? 1 : 0;
          };
          const r = compare(t, group);
          const interaction = contrast(cells, [1, -1, -1, 1]);
          if (r === null || interaction === null || Math.abs(r.d) < MIN_EFFECT) continue;
          // The claim is that "both" stands out and by more than the two add up to, so it is as sure as the weaker half.
          const shareA = (onlyA.n + both.n) / all.n;
          const shareB = (onlyB.n + both.n) / all.n;
          const product = (day: number) => {
            const x = day < lag ? -1 : a.at[day - lag]!;
            const z = day < lag ? -1 : b.at[day - lag]!;
            return x < 0 || z < 0 ? NaN : (x - shareA) * (z - shareB);
          };
          const p = Math.max(r.p(), discountedT(interaction, redundancy(t, product)));
          if (p > MAX_P || !noDrift(tracks, t, group) || (lag > 0 && !noCarry(t, group, lag))) continue;
          out.candidates.push({
            kind: 'combo', p, effect: Math.abs(r.d), outcome: t, drivers: [a, b], lag, caveat: weekendCaveat(tracks, t, group),
            story: () => {
              const up = lift > 0;
              const verb = t.kind === 'time' ? (up ? 'gets later' : 'gets earlier') : up ? 'jumps' : 'drops';
              const pair = `${capital(shortName(a))} + ${shortName(b)}`;
              return {
                headline: lag === 0 ? `${pair} together: ${t.label} ${verb}` : `The day after ${shortName(a)} + ${shortName(b)}, ${t.label} ${verb}`,
                detail: `More than the two add up to on their own (${both.n} days with both).`,
                bars: bars(t, [
                  { label: 'Neither', value: meanOf(none) },
                  { label: `Only ${shortName(a)}`, value: meanOf(onlyA) },
                  { label: `Only ${shortName(b)}`, value: meanOf(onlyB) },
                  { label: 'Both', value: meanOf(both) },
                ]),
                today: a.at[n - 1 - lag] !== 1 || b.at[n - 1 - lag] !== 1 ? undefined
                  : lag === 0 ? 'You’ve got both right now.' : 'Both were true yesterday, so this applies today.',
              };
            },
          });
        }
      }
    }
  }
  return out;
}

const RUN = 3;

/** runs: whether the third day in a row of something is a different animal from the first. */
export function* runs(tracks: Tracks): Detector {
  const out = family();
  const n = tracks.dates.length;
  for (const c of tracks.conditions) {
    yield;
    // Days into the current run. -1 is unknown: after a skipped day, or the start of history, only a "no" starts the count.
    const length = new Int32Array(n);
    let long = 0;
    for (let i = 0; i < n; i++) {
      const before = i > 0 ? length[i - 1]! : -1;
      length[i] = c.at[i] === 0 ? 0 : c.at[i] === -1 || before < 0 ? -1 : before + 1;
      if (length[i]! >= RUN) long++;
    }
    if (long < 5) continue;
    for (const t of tracks.targets) {
      if (!comparable(c, t)) continue;
      const group: Group = (i) => (length[i]! >= RUN ? 1 : length[i] === 1 ? 0 : -1);
      const r = compare(t, group, 5, 10);
      if (r === null) continue;
      out.tests++;
      if (Math.abs(r.d) < 0.6) continue;
      const p = r.p();
      if (p > MAX_P || !noDrift(tracks, t, group)) continue;
      out.candidates.push({
        kind: 'run', p, effect: Math.abs(r.d), outcome: t, drivers: [c], lag: 0, caveat: weekendCaveat(tracks, t, group),
        story: () => {
          const on = meanOf(r.on);
          const off = meanOf(r.off);
          const second = split(t, (i) => (length[i] === 2 ? 1 : -1)).on;
          const verb = t.kind === 'time' ? (on > off ? 'gets later' : 'gets earlier')
            : t.kind === 'rate' ? (on > off ? 'becomes more likely' : 'becomes less likely') : on > off ? 'climbs' : 'sinks';
          // Today may not be answered yet, so a run that reached yesterday is still going.
          const current = (c.at[n - 1] === -1 ? length[n - 2] : length[n - 1]) ?? 0;
          return {
            headline: `${capital(nameOf(t))} ${verb} once ${daysOf(c)} stack up`,
            detail: `Day ${RUN} or later in a row: ${formatValue(t, on)}. The first day alone: ${formatValue(t, off)}.`,
            bars: bars(t, [
              { label: 'First day', value: off },
              ...(second.n >= 3 ? [{ label: 'Second day', value: meanOf(second) }] : []),
              { label: `Day ${RUN} onwards`, value: on },
            ]),
            today: current >= 2 ? `You’re ${current} days into one.` : undefined,
          };
        },
      });
    }
  }
  return out;
}

/** weekdays: the day of the week (or the weekend) that stands out most for each outcome. */
export function* weekdays(tracks: Tracks): Detector {
  const out = family();
  const n = tracks.dates.length;
  for (const t of tracks.targets) {
    yield;
    const days = Array.from({ length: 7 }, emptyMoments);
    for (let i = 0; i < n; i++) if (!Number.isNaN(t.y[i]!)) push(days[tracks.weekday[i]!]!, t.y[i]!);
    let best: { p: number; d: number; on: number; off: number; day: number | null } | null = null;
    for (const day of [0, 1, 2, 3, 4, 5, 6, null]) {
      const group: Group = (i) => ((day === null ? isWeekend(tracks.weekday[i]!) : tracks.weekday[i] === day) ? 1 : 0);
      const r = compare(t, group, day === null ? 8 : 5);
      if (r === null) continue;
      out.tests++;
      if (Math.abs(r.d) < 0.6) continue;
      const p = r.p();
      if (p <= MAX_P && (best === null || p < best.p)) best = { p, d: r.d, on: meanOf(r.on), off: meanOf(r.off), day };
    }
    if (best === null) continue;
    const found = best;
    out.candidates.push({
      kind: 'weekday', p: found.p, effect: Math.abs(found.d), outcome: t, drivers: [], lag: 0,
      story: () => {
        const up = found.d > 0;
        const means = days.filter((m) => m.n > 0).map(meanOf);
        const extreme = found.day !== null && meanOf(days[found.day]!) === (up ? Math.max(...means) : Math.min(...means));
        const when = found.day === null ? 'at weekends' : `on ${WEEKDAY_NAMES[found.day]}s`;
        let what: string;
        if (t.kind === 'rate') what = `is ${extreme ? (up ? 'most' : 'least') : up ? 'more' : 'less'} likely`;
        else if (t.kind === 'time') what = extreme ? `is ${up ? 'latest' : 'earliest'}` : `is ${up ? 'later' : 'earlier'}`;
        else what = extreme ? `is ${up ? 'highest' : 'lowest'}` : `runs ${up ? 'higher' : 'lower'}`;
        const last = tracks.weekday[n - 1]!;
        const isToday = found.day === null ? isWeekend(last) : last === found.day;
        return {
          headline: `${capital(nameOf(t))} ${what} ${when}`,
          detail: `${formatValue(t, found.on)} vs ${formatValue(t, found.off)} the rest of the week.`,
          bars: bars(t, [1, 2, 3, 4, 5, 6, 0].filter((d) => days[d]!.n > 0)
            .map((d) => ({ label: WEEKDAY_NAMES[d]!.slice(0, 3), value: meanOf(days[d]!) }))),
          today: isToday ? 'That’s today.' : undefined,
        };
      },
    });
  }
  return out;
}

const SEGMENT = 14;
/** Shorter histories wander too much to call anything a change. */
const MIN_SHIFT_DAYS = 42;

/** Squared distance of a group's values from their own mean. */
const leftover = (m: Moments): number => varianceOf(m) * (m.n - 1);

/** Squared distance from the best straight line through the answered days: a gradual trend has no date to report. */
function steady(t: Track, at: readonly number[], total: Moments): number {
  const middle = at.reduce((sum, i) => sum + i, 0) / at.length;
  let across = 0;
  let along = 0;
  for (const i of at) {
    across += (i - middle) * t.y[i]!;
    along += (i - middle) ** 2;
  }
  return leftover(total) - across ** 2 / along;
}

/** shifts: the point where an outcome changed level and stayed there. */
export function* shifts(tracks: Tracks): Detector {
  const out = family();
  for (const t of tracks.targets) {
    yield;
    const at: number[] = [];
    for (let i = 0; i < t.y.length; i++) if (!Number.isNaN(t.y[i]!)) at.push(i);
    if (at.length < MIN_SHIFT_DAYS) continue;
    out.tests++;
    const total = emptyMoments();
    for (const i of at) push(total, t.y[i]!);
    if (varianceOf(total) === 0) continue;
    const head = emptyMoments();
    let best: (Contrast & { k: number; before: Moments; after: Moments }) | null = null;
    for (let k = 1; k <= at.length - SEGMENT; k++) {
      push(head, t.y[at[k - 1]!]!);
      if (k < SEGMENT) continue;
      const tail: Moments = { n: total.n - head.n, sum: total.sum - head.sum, squares: total.squares - head.squares };
      // Two constant sides of a series that does vary: a perfectly clean change, which no other split can beat.
      const clean = (meanOf(tail) - meanOf(head)) * Infinity;
      const w = welch(tail, head) ?? { t: clean, df: at.length - 2, d: clean };
      if (best === null || Math.abs(w.t) > Math.abs(best.t)) best = { k, ...w, before: { ...head }, after: tail };
    }
    if (best === null || Math.abs(best.d) < 0.8) continue;
    const found = best;
    // "Since" only holds if the latest answers are still nearer the new level than the old one.
    const latest = emptyMoments();
    for (const i of at.slice(-SEGMENT)) push(latest, t.y[i]!);
    const level = meanOf(found.before);
    if ((meanOf(latest) - level) / (meanOf(found.after) - level) < SURVIVES) continue;
    if (steady(t, at, total) <= leftover(found.before) + leftover(found.after)) continue;
    // Days resemble their neighbours, so there is less evidence here than the day count suggests.
    const residual = new Float64Array(tracks.dates.length).fill(NaN);
    at.forEach((i, k) => { residual[i] = t.y[i]! - meanOf(k < found.k ? found.before : found.after); });
    const r = stickiness(residual.length, (i) => residual[i]!);
    const f = inflation(r, 1);
    // Bonferroni for having picked the best split; neighbouring splits are nearly the same test, hence the cap.
    const p = discountedT(found, f) * Math.min(20, at.length - 2 * SEGMENT + 1);
    if (p > MAX_P) continue;
    out.candidates.push({
      kind: 'shift', p, effect: Math.abs(found.d), outcome: t, drivers: [], lag: 0,
      story: () => {
        const up = found.d > 0;
        const date = tracks.dates[at[found.k]!]!;
        const since = yearOf(date) === yearOf(tracks.dates[tracks.dates.length - 1]!) ? displayDayMonth(date) : displayDate(date);
        const how = t.kind === 'rate' ? `has been ${up ? 'more' : 'less'} frequent`
          : t.kind === 'time' ? `has been ${up ? 'later' : 'earlier'}` : `has run ${up ? 'higher' : 'lower'}`;
        const before = meanOf(found.before);
        const after = meanOf(found.after);
        return {
          headline: `${capital(nameOf(t))} ${how} since ${since}`,
          detail: `${formatValue(t, after)} since then, ${formatValue(t, before)} before.`,
          bars: bars(t, [{ label: 'Before', value: before }, { label: `Since ${since}`, value: after }]),
        };
      },
    });
  }
  return out;
}

const PROFILE_DAYS = 28;
const PROFILE_SIDE = 7;

/** profiles: what a slider's highest days have that its lowest days lack, two or more things at once. */
export function* profiles(tracks: Tracks): Detector {
  const out = family();
  const n = tracks.dates.length;
  type Trait = { c: Condition; lag: number; p: number; top: number; topN: number; bottom: number; bottomN: number; caveat?: string };
  const sets: { t: Track; traits: Trait[] }[] = [];
  for (const t of tracks.targets) {
    if (t.source !== 'scale') continue;
    yield;
    const values = [...t.y].filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
    if (values.length < PROFILE_DAYS) continue;
    const low = values[Math.floor((values.length - 1) * 0.25)]!;
    const high = values[Math.ceil((values.length - 1) * 0.75)]!;
    if (high <= low) continue;
    // Keyed by condition, not question: one question can have several options.
    const traits = new Map<Condition, Trait>();
    for (const c of tracks.conditions) {
      if (!comparable(c, t)) continue;
      for (let lag = 0; lag <= 1; lag++) {
        let topN = 0;
        let topOn = 0;
        let bottomN = 0;
        let bottomOn = 0;
        for (let i = lag; i < n; i++) {
          const v = t.y[i]!;
          const flag = c.at[i - lag]!;
          if (flag < 0) continue;
          if (v >= high) { topN++; topOn += flag; }
          else if (v <= low) { bottomN++; bottomOn += flag; }
        }
        const on = topOn + bottomOn;
        if (topN < PROFILE_SIDE || bottomN < PROFILE_SIDE || on < 5 || topN + bottomN - on < 5) continue;
        out.tests++;
        const top = topOn / topN;
        const bottom = bottomOn / bottomN;
        if (Math.abs(top - bottom) < 0.25) continue;
        const condition = lagged(c, lag);
        const p = discountedFisher(topOn, topN, bottomOn, bottomN, redundancy(t, sideOf(condition)));
        if (p > MAX_P || p >= (traits.get(c)?.p ?? Infinity)) continue;
        const group: Group = (i) => (t.y[i]! >= high || t.y[i]! <= low ? condition(i) : -1);
        if (!noDrift(tracks, t, group) || (lag > 0 && !noCarry(t, group, lag))) continue;
        traits.set(c, { c, lag, p, top, topN, bottom, bottomN, caveat: weekendCaveat(tracks, t, group) });
      }
    }
    if (traits.size >= 2) sets.push({ t, traits: [...traits.values()].sort((a, b) => a.p - b.p) });
  }
  const sure = stepUp(sets.flatMap((s) => s.traits.map((x) => x.p)), out.tests, RATES.other.solid);
  for (const { t, traits } of sets) {
    // Only as sure as its second-best trait: one alone would be a plain link. A third has to be beyond doubt by itself.
    const chosen = traits.filter((x, k) => k < 2 || (k === 2 && x.p <= sure && x.caveat === undefined));
    out.candidates.push({
      kind: 'profile', p: chosen[1]!.p, effect: 1, outcome: t, drivers: chosen.map((x) => x.c), lag: 0,
      caveat: chosen.find((x) => x.caveat !== undefined)?.caveat,
      story: () => {
        const name = (x: Trait) => `${shortName(x.c)}${x.lag === 1 ? ' the day before' : ''}`;
        const days = (x: Trait) => `${daysOf(x.c)}${x.lag === 1 ? ' the day before' : ''}`;
        return {
          headline: `What your highest-${t.label} days have in common`,
          detail: `Against your lowest ones: ${chosen.map((x) => `${x.top > x.bottom ? 'more' : 'fewer'} ${days(x)}`).join(', ')}.`,
          bars: chosen.flatMap((x) => [
            { label: `${capital(name(x))}, ${x.topN} highest days`, text: `${Math.round(x.top * 100)}%`, fill: x.top },
            { label: `${capital(name(x))}, ${x.bottomN} lowest days`, text: `${Math.round(x.bottom * 100)}%`, fill: x.bottom },
          ]),
        };
      },
    });
  }
  return out;
}

const MAX_WORDS = 60;

/** words: something written in a free-text answer that goes with a number. */
export function* words(tracks: Tracks): Detector {
  const out = family();
  const numbers = tracks.targets.filter((t) => t.kind !== 'rate');
  const n = tracks.dates.length;
  for (const text of tracks.texts) {
    const common = [...text.words].filter(([, days]) => days.length >= 5).sort((a, b) => b[1].length - a[1].length).slice(0, MAX_WORDS);
    for (const [word, days] of common) {
      yield;
      const has = new Uint8Array(n);
      for (const i of days) has[i] = 1;
      const group: Group = (i) => (text.answered[i] === 1 ? has[i]! : -1);
      for (const t of numbers) {
        const r = compare(t, group);
        if (r === null) continue;
        out.tests++;
        if (Math.abs(r.d) < 0.6) continue;
        const p = r.p();
        if (p > MAX_P || !noDrift(tracks, t, group)) continue;
        out.candidates.push({
          kind: 'words', p, effect: Math.abs(r.d), outcome: t, lag: 0, caveat: weekendCaveat(tracks, t, group),
          drivers: [{ id: text.id, label: text.label, source: 'yesno', option: word }],
          story: () => {
            const on = meanOf(r.on);
            const off = meanOf(r.off);
            return {
              headline: `${t.label} ${movement(t, on, off)} on days you write “${word}”`,
              detail: `${formatValue(t, on)} vs ${formatValue(t, off)} when you write something else in ${text.label} (${r.on.n} days with it).`,
              bars: bars(t, [{ label: `With “${word}”`, value: on }, { label: 'Without', value: off }]),
              today: has[n - 1] === 1 ? 'You wrote it today.' : undefined,
            };
          },
        });
      }
    }
  }
  return out;
}

export const DETECTORS = [links, sweetSpots, combos, runs, weekdays, shifts, profiles, words];
