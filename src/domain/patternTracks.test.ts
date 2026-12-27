import { addDays } from './date';
import { garminSeriesId } from './garminMetrics';
import type { GarminSeries } from './garminSeries';
import { buildTracks, wordsOf } from './patternTracks';
import type { Answer, Question } from './question';

const base = { hideFromInsights: false, sort: 0, archivedAt: null, created: 'T' };
const mood: Question = { ...base, id: 1, label: 'Mood', type: 'scale', config: { min: 0, max: 10 } };
const ex: Question = { ...base, id: 2, label: 'Exercise', type: 'yesno', config: {} as never };
const sym: Question = { ...base, id: 3, label: 'Symptoms', type: 'checkboxes', config: { options: ['Headache', 'Asthma'], allowOther: true } };
const bed: Question = { ...base, id: 4, label: 'Bedtime', type: 'time', config: {} as never };
const note: Question = { ...base, id: 7, label: 'Note', type: 'text', config: { multiline: false, showFrequent: false } };
const a = (q: Question, date: string, value: Answer['value']): Answer => ({ date, questionId: q.id, value, updated: 'T' });
const START = '2026-10-01';
const span = (n: number) => Array.from({ length: n }, (_, i) => addDays(START, i));

test('a skipped day is "not answered", never "no"; days outside the window are ignored', () => {
  const d = span(4);
  const t = buildTracks([ex], [a(ex, addDays(START, -1), true), a(ex, d[0]!, true), a(ex, d[1]!, false), a(ex, d[3]!, true)], d);
  expect([...t.conditions[0]!.at]).toEqual([1, 0, -1, 1]);
  expect([...t.targets[0]!.y]).toEqual([1, 0, NaN, 1]);
  expect(t.answeredDays).toBe(3);
});

test('a time series uses the wrap-aware scale, so 23:30 and 00:30 are an hour apart', () => {
  const d = span(2);
  const y = buildTracks([bed], [a(bed, d[0]!, '23:30'), a(bed, d[1]!, '00:30')], d).targets[0]!.y;
  expect(Math.abs(y[1]! - y[0]!)).toBe(60);
});

test('an option counts only once used on 5 days, and an empty tick list is an answered "off"', () => {
  const d = span(8);
  const answers = d.map((day, i) => a(sym, day, i < 5 ? ['Headache'] : i === 5 ? ['Asthma'] : []));
  const t = buildTracks([sym], answers, d);
  expect(t.conditions.map((c) => c.option)).toEqual(['Headache']);
  expect(t.conditions[0]!.at[7]).toBe(0);
});

test('a number yields "higher than usual" from 10 answers, split even when the median is tied', () => {
  const d = span(10);
  const high = (values: number[]) => buildTracks([mood], values.map((v, i) => a(mood, d[i]!, v)), d).conditions[0];
  expect(high([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBeUndefined();
  expect([...high([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])!.at]).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  expect([...high([8, 8, 8, 8, 8, 8, 8, 4, 4, 4])!.at]).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 0, 0]);
});

test('hidden questions produce nothing', () => {
  const d = span(3);
  const t = buildTracks([{ ...ex, hideFromInsights: true }], [a(ex, d[0]!, true)], d);
  expect(t.targets).toEqual([]);
  expect(t.conditions).toEqual([]);
  expect(t.answeredDays).toBe(0);
});

test('free text becomes distinct words per day, without filler words', () => {
  expect(wordsOf("Didn't sleep, but the GYM was good... gym again! Über-café 42")).toEqual(['sleep', 'gym', 'über', 'café']);
  const d = span(3);
  const t = buildTracks([note], [a(note, d[0]!, 'Gym and coffee'), a(note, d[2]!, 'gym')], d);
  expect(t.texts[0]!.words.get('gym')).toEqual([0, 2]);
  expect([...t.texts[0]!.answered]).toEqual([1, 0, 1]);
});

test('Garmin series are laid out on the same days, outside ones dropped', () => {
  const s: GarminSeries = {
    metric: 'steps', id: garminSeriesId('steps'), label: 'Steps (Garmin)', unit: undefined, decimals: 0,
    values: new Map([[addDays(START, -1), 1], [START, 2], [addDays(START, 1), 3]]),
  };
  const t = buildTracks([], [], span(2), [s]);
  expect([...t.targets[0]!.y]).toEqual([2, 3]);
  expect(t.answeredDays).toBe(0);
});
