import { toUtcTime, type JournalDate } from './date';
import type { GarminSeries } from './garminSeries';
import type { Answer, Question, QuestionType, ScaleConfig } from './question';
import { scaleStep } from './stepper';
import { timeToMinutes, unwrapTimes } from './time';

/** An option needs this many days before it is worth comparing. */
export const MIN_OPTION_DAYS = 5;
/** A numeric series needs this many answers before "higher than usual" means anything. */
export const MIN_HIGH_DAYS = 10;

export type SourceType = Exclude<QuestionType, 'text'>;

/** Who a series belongs to. Garmin series use negative ids. */
export interface Subject {
  id: number;
  label: string;
  source: SourceType;
  option?: string;
}

/** Something that can be explained: a number per day, a time of day, or whether something happened (0 / 1). */
export interface Track extends Subject {
  kind: 'number' | 'time' | 'rate';
  unit?: string;
  decimals: number;
  /** The fixed range of a slider. */
  scale?: { min: number; max: number };
  /** By day index; NaN when not answered (skipped is not "no"). */
  y: Float64Array;
}

/** Something that may explain: an on/off fact per day. */
export interface Condition extends Subject {
  /** Derived from a number or time: "higher (later) than usual". */
  high: boolean;
  /** By day index: 1 on, 0 off, -1 not answered. */
  at: Int8Array;
}

/** The distinct words written in one free-text question, by day index. */
export interface WordTrack {
  id: number;
  label: string;
  words: Map<string, number[]>;
  answered: Uint8Array;
}

export interface Tracks {
  dates: readonly JournalDate[];
  /** 0 = Sunday, by day index. */
  weekday: Uint8Array;
  targets: Track[];
  conditions: Condition[];
  texts: WordTrack[];
  /** Days on which the user answered anything. Garmin days prove nothing about them. */
  answeredDays: number;
}

const STOPWORDS = new Set((
  'about after again all also and any are bad because been before being best bit but can cant could day days did didnt do does dont '
  + 'down during each even ever feel feeling felt few for from get getting going good got great had has have having here how '
  + 'into its just last like little lot made make more morning most much new next nice night not now off one only other our '
  + 'out over really same she should some something still such than thankful that thats the their them then there these they '
  + 'thing things this those time today tonight too tomorrow very was way week well went were what when where which while who '
  + 'why will with work would yesterday you your him her his'
).split(' '));

const SEPARATORS = /[\s.,;:!?()[\]{}<>"“”'’‘…|/\\+*=~^#@&%$€£0-9_—–-]+/;

/** wordsOf lists the distinct meaningful words in one answer. Apostrophes are dropped first, so "didn't" is one word. */
export function wordsOf(text: string): string[] {
  const out = new Set<string>();
  for (const w of text.toLowerCase().replace(/['’]/g, '').split(SEPARATORS)) {
    if (w.length >= 3 && !STOPWORDS.has(w)) out.add(w);
  }
  return [...out];
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/** Decimals for an average of slider answers: at least one, and as many as its step has. */
const scaleDecimals = (c: ScaleConfig): number =>
  Math.max(1, String(Number(scaleStep(c).toFixed(4))).split('.')[1]?.length ?? 0);

/** Above its own median, or at-or-above it when that splits the days closer to half and half (ties at the median). */
function highCondition(track: Track): Condition | null {
  const values = [...track.y].filter((v) => !Number.isNaN(v));
  if (values.length < MIN_HIGH_DAYS) return null;
  const m = median(values);
  const above = values.filter((v) => v > m).length;
  const atOrAbove = values.filter((v) => v >= m).length;
  const strict = Math.abs(above / values.length - 0.5) <= Math.abs(atOrAbove / values.length - 0.5);
  const at = new Int8Array(track.y.length);
  for (let i = 0; i < at.length; i++) {
    const v = track.y[i]!;
    at[i] = Number.isNaN(v) ? -1 : (strict ? v > m : v >= m) ? 1 : 0;
  }
  return { id: track.id, label: track.label, source: track.source, high: true, at };
}

/** An on/off answer is both a fact that may explain things and a rate that may be explained. */
function addEvent(out: Tracks, subject: Subject, days: [number, boolean][]) {
  const n = out.dates.length;
  const at = new Int8Array(n).fill(-1);
  const y = new Float64Array(n).fill(NaN);
  for (const [i, on] of days) {
    at[i] = on ? 1 : 0;
    y[i] = at[i]!;
  }
  out.conditions.push({ ...subject, high: false, at });
  out.targets.push({ ...subject, kind: 'rate', decimals: 0, y });
}

function addSeries(out: Tracks, track: Omit<Track, 'y'>, days: [number, number][]) {
  if (days.length === 0) return;
  const y = new Float64Array(out.dates.length).fill(NaN);
  for (const [i, v] of days) y[i] = v;
  const full = { ...track, y };
  out.targets.push(full);
  const high = highCondition(full);
  if (high !== null) out.conditions.push(high);
}

/**
 * buildTracks lays every visible series out by day index over `dates`, which must be consecutive days: "the day
 * after" is then simply the next index.
 */
export function buildTracks(
  questions: Question[], answers: Answer[], dates: readonly JournalDate[], garmin: readonly GarminSeries[] = [],
): Tracks {
  const index = new Map(dates.map((day, i) => [day, i] as const));
  const weekday = Uint8Array.from(dates, (d) => toUtcTime(d).getUTCDay());
  const out: Tracks = { dates, weekday, targets: [], conditions: [], texts: [], answeredDays: 0 };

  const rows = new Map<number, [number, Answer['value']][]>();
  for (const q of questions) if (!q.hideFromInsights) rows.set(q.id, []);
  const answered = new Set<number>();
  for (const a of answers) {
    const i = index.get(a.date);
    const list = rows.get(a.questionId);
    if (i === undefined || list === undefined) continue;
    list.push([i, a.value]);
    answered.add(i);
  }
  out.answeredDays = answered.size;

  for (const q of questions) {
    const mine = rows.get(q.id);
    if (mine === undefined || mine.length === 0) continue;
    mine.sort((a, b) => a[0] - b[0]);
    const who = { id: q.id, label: q.label };
    switch (q.type) {
      case 'yesno':
        addEvent(out, { ...who, source: 'yesno' }, mine.map(([i, v]) => [i, v === true]));
        break;
      case 'scale':
        addSeries(out, { ...who, source: 'scale', kind: 'number', decimals: scaleDecimals(q.config), scale: q.config },
          mine.map(([i, v]) => [i, v as number]));
        break;
      case 'number':
        addSeries(out, { ...who, source: 'number', kind: 'number', unit: q.config.unit, decimals: Math.max(1, q.config.decimals) },
          mine.map(([i, v]) => [i, v as number]));
        break;
      case 'time': {
        const unwrapped = unwrapTimes(mine.map(([, v]) => timeToMinutes(v as string)));
        addSeries(out, { ...who, source: 'time', kind: 'time', decimals: 0 }, mine.map(([i], k) => [i, unwrapped[k]!]));
        break;
      }
      case 'choice':
      case 'checkboxes': {
        const picked = mine.map(([i, v]) => [i, new Set(q.type === 'choice' ? [v as string] : v as string[])] as const);
        for (const option of new Set(picked.flatMap(([, set]) => [...set]))) {
          if (picked.filter(([, set]) => set.has(option)).length < MIN_OPTION_DAYS) continue;
          addEvent(out, { ...who, source: q.type, option }, picked.map(([i, set]) => [i, set.has(option)]));
        }
        break;
      }
      case 'text': {
        const words = new Map<string, number[]>();
        const has = new Uint8Array(dates.length);
        for (const [i, v] of mine) {
          has[i] = 1;
          for (const w of wordsOf(v as string)) {
            const list = words.get(w);
            if (list) list.push(i);
            else words.set(w, [i]);
          }
        }
        out.texts.push({ id: q.id, label: q.label, words, answered: has });
        break;
      }
    }
  }

  for (const g of garmin) {
    const days: [number, number][] = [];
    for (const [date, v] of g.values) {
      const i = index.get(date);
      if (i !== undefined) days.push([i, v]);
    }
    addSeries(out, { id: g.id, label: g.label, source: 'number', kind: 'number', unit: g.unit, decimals: g.decimals }, days);
  }
  return out;
}
