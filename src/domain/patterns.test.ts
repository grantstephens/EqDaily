import { addDays } from './date';
import { garminSeriesId, type GarminMetric } from './garminMetrics';
import type { GarminSeries } from './garminSeries';
import { findPatterns, MAX_FINDINGS, type Finding, type PatternsResult } from './patterns';
import type { Answer, Question } from './question';

const base = { hideFromInsights: false, sort: 0, archivedAt: null, created: 'T' };
const mood: Question = { ...base, id: 1, label: 'Mood', type: 'scale', config: { min: 0, max: 10 } };
const ex: Question = { ...base, id: 2, label: 'Exercise', type: 'yesno', config: {} as never };
const sym: Question = { ...base, id: 3, label: 'Symptoms', type: 'checkboxes', config: { options: ['Headache', 'Asthma'], allowOther: true } };
const bed: Question = { ...base, id: 4, label: 'Bedtime', type: 'time', config: {} as never };
const sleep: Question = { ...base, id: 5, label: 'Sleep', type: 'number', config: { decimals: 1, unit: 'h' } };
const read: Question = { ...base, id: 6, label: 'Reading', type: 'yesno', config: {} as never };
const note: Question = { ...base, id: 7, label: 'Note', type: 'text', config: { multiline: false, showFrequent: false } };

const START = '2026-07-06'; // a Monday
const span = (n: number) => Array.from({ length: n }, (_, i) => addDays(START, i));

// deterministic PRNG so "random" data is reproducible
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const flags = (n: number, seed = 11, share = 0.5) => { const r = mulberry32(seed); return Array.from({ length: n }, () => r() < share); };
const jitter = (i: number) => ((i * 7) % 5 - 2) * 0.2; // small deterministic wobble

type Row = [Question, (i: number) => Answer['value'] | null];
/** `n` days of answers; a null value is a skipped day. */
function log(n: number, ...rows: Row[]): [Question[], Answer[], string[]] {
  const d = span(n);
  const answers = d.flatMap((date, i) => rows.flatMap(([q, value]) => {
    const v = value(i);
    return v === null ? [] : [{ date, questionId: q.id, value: v, updated: 'T' }];
  }));
  return [rows.map(([q]) => q), answers, d];
}
const found = (r: PatternsResult): Finding[] => (r.status === 'found' ? r.findings : []);
const run = (n: number, ...rows: Row[]) => found(findPatterns(...log(n, ...rows)));
const between = (fs: Finding[], driver: Question, outcome: Question) =>
  fs.find((f) => f.outcome.id === outcome.id && f.drivers.some((d) => d.id === driver.id));

describe('states', () => {
  test('under 14 days of answers is "insufficient", whatever is asked', () => {
    expect(findPatterns([], [], span(30)).status).toBe('insufficient');
    expect(findPatterns([], [], []).status).toBe('insufficient');
    expect(findPatterns(...log(13, [ex, (i) => i % 2 === 0], [mood, (i) => (i % 2 ? 4 : 8)])).status).toBe('insufficient');
  });
  test('answers that never vary yield nothing, and no NaN', () => {
    expect(findPatterns(...log(60, [ex, () => true], [mood, () => 5])).status).toBe('none');
    expect(findPatterns(...log(60, [ex, (i) => i % 2 === 0], [sleep, () => 7.1])).status).not.toBe('found');
  });
});

describe('links', () => {
  const F = flags(60);
  test('a same-day effect', () => {
    const f = between(run(60, [ex, (i) => F[i]!], [mood, (i) => (F[i] ? 8 : 5) + jitter(i)]), ex, mood)!;
    expect(f).toMatchObject({ kind: 'link', lag: 0, confidence: 'solid' });
    expect(f.headline).toBe('Mood runs higher on Exercise days');
    expect(f.detail).toMatch(/^8\.0 vs 5\.0 otherwise, over 60 days\.$/);
    expect(f.bars.map((b) => b.label)).toEqual(['Exercise days', 'Other days']);
    expect(f.bars[0]!.fill).toBeCloseTo(0.8, 1); // the slider's own range
  });
  test.each([[1, 'the day after'], [2, 'two days after']])('an effect %i day(s) later', (lag, words) => {
    const f = between(run(60, [ex, (i) => F[i]!], [mood, (i) => (F[i - lag] ? 8 : 5) + jitter(i)]), ex, mood)!;
    expect(f.lag).toBe(lag);
    expect(f.headline).toBe(`Mood runs higher ${words} Exercise`);
  });
  test('a late bedtime before a worse day, through the time series', () => {
    const fs = run(60, [bed, (i) => (F[i] ? '01:00' : '22:30')], [mood, (i) => (F[i - 1] ? 4 : 7) + jitter(i)]);
    const f = between(fs, bed, mood)!;
    expect(f.lag).toBe(1);
    expect(f.headline).toBe('Mood runs lower the day after a later Bedtime');
  });
  test('on the same day the measurement explains the feeling, never the other way round', () => {
    const fs = run(60, [mood, (i) => (F[i] ? 8 : 4) + jitter(i)], [sleep, (i) => (F[i] ? 8 : 6) + jitter(i)]);
    const same = fs.filter((f) => f.kind === 'link' && f.lag === 0);
    expect(same.map((f) => f.headline)).toEqual(['Mood runs higher on higher-Sleep days']);
  });
  test('a ticked symptom is told as how likely it is', () => {
    const fs = run(60, [ex, (i) => F[i]!], [sym, (i) => (F[i]! ? i % 5 !== 0 : i % 11 === 0) ? ['Headache'] : []]);
    const f = fs.find((x) => x.outcome.option === 'Headache' && x.kind === 'link')!;
    expect(f.headline).toMatch(/^Symptoms “Headache” is \d+(\.\d)?× as likely on Exercise days$/);
    expect(f.detail).toMatch(/^\d+% vs \d+% otherwise/);
  });
  test('something that applies because of yesterday says so', () => {
    const f = between(run(60, [ex, (i) => i === 58 || (i < 58 && F[i]!)], [mood, (i) => (i > 0 && (i - 1 === 58 || F[i - 1]) ? 8 : 5) + jitter(i)]), ex, mood)!;
    expect(f.today).toBe('Exercise yesterday, so this applies today.');
  });
  test('two things that only drifted up together over months are not a pattern', () => {
    // both switch on half way through; within any one month they have nothing to do with each other
    const rnd = mulberry32(4);
    const habit = Array.from({ length: 112 }, (_, i) => rnd() < (i < 56 ? 0.1 : 0.9));
    const fs = run(112, [ex, (i) => habit[i]!], [mood, (i) => (i < 56 ? 4 : 7) + jitter(i)]);
    expect(fs.filter((f) => f.kind === 'link')).toEqual([]);
    expect(fs.some((f) => f.kind === 'shift')).toBe(true); // what did happen
  });
  test('a habit that only happens at weekends is flagged as possibly just the weekend', () => {
    const weekend = (i: number) => i % 7 >= 5; // START is a Monday
    const f = between(run(84, [ex, weekend], [mood, (i) => (weekend(i) ? 8 : 5) + jitter(i)]), ex, mood)!;
    expect(f.confidence).toBe('hint');
    expect(f.caveat).toMatch(/weekends/);
  });
});

test('sweet spot: the middle beats both ends, which a higher/lower split cannot see', () => {
  const hours = flags(90, 3).map((_, i) => [5, 5.5, 7, 7.5, 9, 9.5][(i * 5 + Math.floor(i / 6)) % 6]!);
  const fs = run(90, [sleep, (i) => hours[i]!], [mood, (i) => (hours[i]! >= 7 && hours[i]! <= 7.5 ? 8 : 5) + jitter(i)]);
  const f = fs.find((x) => x.kind === 'sweetspot')!;
  expect(f.headline).toBe('Mood peaks when Sleep is 7–7.5 h');
  expect(f.bars.map((b) => b.label)).toEqual(['Sleep 5.5 h or less', 'Sleep 7–7.5 h', 'Sleep 9 h or more']);
});

test('combination: two habits that only pay off together', () => {
  const A = flags(120, 21);
  const B = flags(120, 99);
  const fs = run(120, [ex, (i) => A[i]!], [read, (i) => B[i]!], [mood, (i) => (A[i] && B[i] ? 9 : 5) + jitter(i)]);
  const f = fs.find((x) => x.kind === 'combo')!;
  expect(f.headline).toMatch(/^(Exercise \+ Reading|Reading \+ Exercise) together: Mood jumps$/);
  expect(f.bars.map((b) => b.label)).toHaveLength(4);
  expect(f.bars[3]).toMatchObject({ label: 'Both', text: '9.0' });
});

test('streak effect: only the third day in a row matters', () => {
  const late = (i: number) => i % 9 < 5; // five on, four off
  const fs = run(90, [ex, late], [mood, (i) => (late(i) && i % 9 >= 2 ? 3 : 7) + jitter(i)]);
  const f = fs.find((x) => x.kind === 'run')!;
  expect(f.headline).toBe('Mood sinks once Exercise days stack up');
  expect(f.bars.map((b) => b.label)).toEqual(['First day', 'Second day', 'Day 3 onwards']);
});

test('weekly rhythm: one bad weekday, even with a single question', () => {
  const fs = run(70, [mood, (i) => (i % 7 === 2 ? 3 : 7) + jitter(i)]);
  expect(fs[0]).toMatchObject({ kind: 'weekday', headline: 'Mood is lowest on Wednesdays' });
  expect(fs[0]!.bars.map((b) => b.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
});

test('change: a level that moved and stayed is dated', () => {
  const rnd = mulberry32(8);
  const fs = run(60, [sleep, (i) => Math.round(((i < 35 ? 6 : 7.5) + rnd() * 0.6) * 10) / 10]);
  const f = fs.find((x) => x.kind === 'shift')!;
  expect(f.headline).toBe(`Sleep has run higher since 10 August`);
  expect(f.bars.map((b) => b.label)).toEqual(['Before', 'Since 10 August']);
});

test('profile: what the highest days of a slider have in common', () => {
  const A = flags(90, 5);
  const B = flags(90, 6);
  const fs = run(90, [ex, (i) => A[i]!], [read, (i) => B[i]!], [mood, (i) => 4 + (A[i] ? 2 : 0) + (B[i] ? 2 : 0) + jitter(i)]);
  const f = fs.find((x) => x.kind === 'profile')!;
  expect(f.headline).toBe('What your highest-Mood days have in common');
  expect(f.drivers.map((d) => d.label).sort()).toEqual(['Exercise', 'Reading']);
});

test('words: something written that goes with a better day', () => {
  const G = flags(60, 13, 0.4);
  const fs = run(60, [note, (i) => (G[i] ? 'gym with sam' : 'emails')], [mood, (i) => (G[i] ? 8 : 5) + jitter(i)]);
  const f = fs.find((x) => x.kind === 'words')!;
  expect(f.headline).toMatch(/^Mood runs (higher on days you write “(gym|sam)”|lower on days you write “emails”)$/);
});

test('a busy history gives a varied handful, never the same pair twice', () => {
  const A = flags(150, 31);
  const B = flags(150, 32);
  const fs = run(150,
    [ex, (i) => A[i]!], [read, (i) => B[i]!],
    [mood, (i) => (A[i] ? 7 : 5) + (B[i - 1] ? 1.5 : 0) + (i % 7 === 0 ? -3 : 0) + jitter(i)],
    [sleep, (i) => (A[i - 1] ? 8 : 6.5) + jitter(i + 3)]);
  expect(fs.length).toBeGreaterThanOrEqual(3);
  expect(fs.length).toBeLessThanOrEqual(MAX_FINDINGS);
  expect(new Set(fs.map((f) => f.headline)).size).toBe(fs.length);
  expect(new Set(fs.slice(0, 3).map((f) => f.kind)).size).toBeGreaterThan(1);
  const pairs = fs.filter((f) => f.kind === 'link').map((f) => `${f.drivers[0]!.id}>${f.outcome.id}`);
  expect(new Set(pairs).size).toBe(pairs.length);
});

const gs = (metric: GarminMetric, values: number[]): GarminSeries =>
  ({ metric, id: garminSeriesId(metric), label: `${metric} (Garmin)`, unit: undefined, decimals: 0, values: new Map(values.map((v, i) => [addDays(START, i), v])) });

describe('Garmin', () => {
  const F = flags(60);
  test('a watch metric can explain an answer', () => {
    const [qs, answers, d] = log(60, [mood, (i) => (F[i] ? 8 : 4) + jitter(i)]);
    const fs = found(findPatterns(qs, answers, d, [gs('sleep_min', F.map((f) => (f ? 8 : 6)))]));
    expect(fs.some((f) => f.drivers[0]?.id === garminSeriesId('sleep_min') && f.outcome.id === mood.id)).toBe(true);
  });
  test('watch metrics are never compared with each other', () => {
    const [qs, answers, d] = log(60, [mood, () => 5]);
    const series = [gs('sleep_min', F.map((f) => (f ? 8 : 6))), gs('hrv_night', F.map((f) => (f ? 60 : 40)))];
    expect(findPatterns(qs, answers, d, series).status).toBe('none');
  });
  test('watch days alone do not count as logging', () => {
    expect(findPatterns([mood], [], span(60), [gs('steps', F.map((f) => (f ? 9000 : 4000)))]).status).toBe('insufficient');
  });
});

test('pure noise rarely produces a finding, with every detector looking', () => {
  let hits = 0;
  const runs = 200;
  const vocabulary = ['gym', 'work', 'rain', 'friends', 'garden', 'kids', 'walk', 'film'];
  for (let seed = 1; seed <= runs; seed++) {
    const rnd = mulberry32(seed);
    const d = span(90);
    const answers: Answer[] = [];
    for (const date of d) {
      const rows: [Question, Answer['value']][] = [
        [ex, rnd() < 0.5], [read, rnd() < 0.3], [mood, Math.floor(rnd() * 11)], [sleep, Math.round((5 + rnd() * 4) * 10) / 10],
        [bed, `${String(Math.floor(21 + rnd() * 5) % 24).padStart(2, '0')}:00`], [sym, rnd() < 0.25 ? ['Headache'] : []],
        [note, `${vocabulary[Math.floor(rnd() * 8)]} ${vocabulary[Math.floor(rnd() * 8)]}`],
      ];
      for (const [q, value] of rows) answers.push({ date, questionId: q.id, value, updated: 'T' });
    }
    const fs = found(findPatterns([ex, read, mood, sleep, bed, sym, note], answers, d));
    if (fs.length > 0) hits++;
  }
  expect(hits).toBeLessThanOrEqual(30);
});

test('a favourite slider value and rarely ticked options do not look like evidence', () => {
  const options = ['A', 'B', 'C', 'D', 'E', 'F'];
  const rare: Question = { ...sym, config: { options, allowOther: true } };
  let hits = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const rnd = mulberry32(seed * 7919);
    const d = span(200);
    const answers = d.flatMap((date) => [
      { date, questionId: mood.id, value: rnd() < 0.7 ? 7 : 3 + Math.floor(rnd() * 3), updated: 'T' },
      { date, questionId: rare.id, value: options.filter(() => rnd() < 0.05), updated: 'T' },
      { date, questionId: ex.id, value: rnd() < 0.5, updated: 'T' },
    ]);
    if (found(findPatterns([mood, rare, ex], answers, d)).length > 0) hits++;
  }
  expect(hits).toBeLessThanOrEqual(10);
});

test('a large history stays fast', () => {
  const qs: Question[] = Array.from({ length: 30 }, (_, i) =>
    ({ ...base, id: 100 + i, label: `Q${i}`, type: i % 2 === 0 ? 'yesno' : 'scale', config: (i % 2 === 0 ? {} : { min: 0, max: 10 }) as never }));
  const d = span(730);
  const rnd = mulberry32(7);
  const answers: Answer[] = [];
  for (const q of qs) for (const date of d) answers.push({ date, questionId: q.id, value: q.type === 'yesno' ? rnd() < 0.5 : Math.floor(rnd() * 11), updated: 'T' });
  const t0 = Date.now();
  findPatterns(qs, answers, d);
  expect(Date.now() - t0).toBeLessThan(4000);
});
