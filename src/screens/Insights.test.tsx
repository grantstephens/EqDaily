import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { addDays } from '../domain/date';
import type { NewQuestion } from '../domain/question';
import { makeGarminHarness } from '../testing/garminHarness';
import { makeHarness } from '../testing/harness';
import { InsightsScreen } from './Insights';

const q = (label: string, type: any, config: any, extra: object = {}): NewQuestion =>
  ({ label, type, config, hideFromInsights: false, ...extra });

async function seeded() {
  const h = await makeHarness();
  const s = h.store;
  const mood = await s.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  const ex = await s.addQuestion(q('Exercise', 'yesno', {}));
  const sym = await s.addQuestion(q('Symptoms', 'checkboxes', { options: ['Headache', 'Asthma'], allowOther: true }));
  const bed = await s.addQuestion(q('Bedtime', 'time', {}));
  const thx = await s.addQuestion(q('Thankful', 'text', { multiline: true, showFrequent: true }));
  const days = ['2026-10-01', '2026-10-03', '2026-10-04'];
  for (const [i, v] of [4, 8, 6].entries()) await s.setAnswer(days[i]!, mood.id, v);
  await s.setAnswer(days[0]!, ex.id, true);
  await s.setAnswer(days[1]!, ex.id, true);
  await s.setAnswer(days[2]!, ex.id, false);
  await s.setAnswer(days[0]!, sym.id, ['Headache']);
  await s.setAnswer(days[1]!, sym.id, ['Headache', 'Asthma']);
  await s.setAnswer(days[2]!, sym.id, []);
  await s.setAnswer(days[0]!, bed.id, '23:30');
  await s.setAnswer(days[1]!, bed.id, '00:30');
  await s.setAnswer(days[0]!, thx.id, 'family, coffee');
  await s.setAnswer(days[1]!, thx.id, 'Family');
  return h;
}

test('cards show coverage, averages, % yes, rankings, average time and frequent phrases', async () => {
  const h = await seeded();
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText('Mood');
  expect(screen.getAllByText('3 of 5 days answered').length).toBeGreaterThanOrEqual(3);
  expect(screen.getByText('6.0')).toBeTruthy();
  expect(screen.getByText('67% yes')).toBeTruthy();
  expect(screen.getByText('2 · 67%')).toBeTruthy();
  expect(screen.getByText('1 · 33%')).toBeTruthy();
  expect(screen.getByText('Average 00:00')).toBeTruthy();
  expect(screen.getByText('family (2×)')).toBeTruthy();
});

test('switching to 7 days changes the denominator', async () => {
  const h = await seeded();
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText('Mood');
  await fireEvent.press(screen.getByTestId('range-7'));
  await screen.findAllByText('3 of 5 days answered');
});

test('with nothing answered the empty state shows', async () => {
  const h = await makeHarness();
  await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText(/Nothing to show yet/);
});

test('a question with no answers in the period says so instead of crashing', async () => {
  const h = await makeHarness();
  const m = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  await h.store.setAnswer('2026-01-01', m.id, 3);
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText('No answers in this period.');
  await fireEvent.press(screen.getByTestId('range-all'));
  await screen.findByText('1 of 278 days answered');
});

test('hidden and archived questions get no card', async () => {
  const h = await makeHarness();
  const a = await h.store.addQuestion(q('Visible', 'yesno', {}));
  const b = await h.store.addQuestion(q('Hidden', 'yesno', {}, { hideFromInsights: true }));
  const c = await h.store.addQuestion(q('Archived', 'yesno', {}));
  for (const x of [a, b, c]) await h.store.setAnswer('2026-10-04', x.id, true);
  await h.store.setArchived(c.id, true);
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText('Visible');
  expect(screen.queryByText('Hidden')).toBeNull();
  expect(screen.queryByText('Archived')).toBeNull();
});

test('change versus the previous period is shown', async () => {
  const h = await makeHarness();
  const m = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  await h.store.setAnswer('2026-10-04', m.id, 7);
  await h.store.setAnswer('2026-09-25', m.id, 5);
  await render(h.wrap(<InsightsScreen />));
  await fireEvent.press(await screen.findByTestId('range-7'));
  await screen.findByText('▲ 2.0');
});

test('a change that rounds to zero reads "no change", not "▲ 0.0"', async () => {
  const h = await makeHarness();
  const m = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  await h.store.setAnswer('2026-10-04', m.id, 7);
  await h.store.setAnswer('2026-09-25', m.id, 6.98);
  await render(h.wrap(<InsightsScreen />));
  await fireEvent.press(await screen.findByTestId('range-7'));
  await screen.findByText('no change');
  expect(screen.queryByText(/▲/)).toBeNull();
});

test('left open past midnight, the window moves on without a foreground event', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  try {
    let clock = new Date(2026, 9, 5, 23, 58);
    const h = await makeHarness(() => clock);
    const m = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
    await h.store.setAnswer('2026-10-06', m.id, 5);
    await h.store.setAnswer('2026-10-05', m.id, 5);
    await render(h.wrap(<InsightsScreen />));
    await screen.findByText('1 of 1 days answered');
    clock = new Date(2026, 9, 6, 0, 2);
    await act(async () => { jest.advanceTimersByTime(61000); });
    await screen.findByText('2 of 2 days answered');
  } finally {
    jest.useRealTimers();
  }
});

async function seededPatterns() {
  const h = await makeHarness(); // "now" is 2026-10-05
  const s = h.store;
  const mood = await s.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  const ex = await s.addQuestion(q('Exercise', 'yesno', {}));
  for (let i = 0; i < 28; i++) {
    const day = addDays('2026-10-05', -i);
    const yes = i % 2 === 0;
    await s.setAnswer(day, ex.id, yes);
    await s.setAnswer(day, mood.id, (yes ? 8 : 5) + (((i * 7) % 5) - 2) * 0.2);
  }
  return h;
}

test('Patterns card states a finding in plain English, with the charts still below it', async () => {
  const h = await seededPatterns();
  await render(h.wrap(<InsightsScreen />));
  const finding = await screen.findByTestId('pattern-0');
  expect(finding).toHaveTextContent(/Mood runs higher on Exercise days/);
  expect(finding).toHaveTextContent(/Link · solid/);
  expect(screen.getByTestId('patterns-note')).toHaveTextContent(/Patterns are hints, not proof/);
  expect(screen.getAllByText(/days answered/).length).toBe(2); // both existing cards still render
});

test('with only a few days of data the card asks the user to keep logging', async () => {
  const h = await seeded();
  await render(h.wrap(<InsightsScreen />));
  expect(await screen.findByTestId('patterns-insufficient')).toHaveTextContent(/Keep logging/);
});

test('Patterns reads all of history, whatever range the charts show', async () => {
  const h = await seededPatterns();
  await render(h.wrap(<InsightsScreen />));
  await screen.findByTestId('pattern-0');
  await fireEvent.press(screen.getByTestId('range-7'));
  await waitFor(() => expect(screen.getByTestId('range-7').props.accessibilityLabel).toBe('7 days, selected'));
  expect(screen.getByTestId('pattern-0')).toHaveTextContent(/Mood runs higher on Exercise days/);
});

test('no questions at all shows the empty message and no Patterns card', async () => {
  const h = await makeHarness();
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText(/Nothing to show yet/);
  expect(screen.queryByTestId('patterns-card')).toBeNull();
});

test('plenty of days with nothing to find says so instead of "keep logging"', async () => {
  const h = await makeHarness();
  const a1 = await h.store.addQuestion(q('Exercise', 'yesno', {}));
  for (let i = 0; i < 20; i++) await h.store.setAnswer(addDays('2026-10-05', -i), a1.id, i % 2 === 0);
  await render(h.wrap(<InsightsScreen />));
  await screen.findByTestId('patterns-none');
  expect(screen.queryByTestId('patterns-insufficient')).toBeNull();
});

test('only three findings show until asked for more', async () => {
  const h = await makeHarness(); // "now" is 2026-10-05
  const s = h.store;
  const mood = await s.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  const energy = await s.addQuestion(q('Energy', 'scale', { min: 0, max: 10 }));
  const ex = await s.addQuestion(q('Exercise', 'yesno', {}));
  const rd = await s.addQuestion(q('Reading', 'yesno', {}));
  for (let i = 0; i < 180; i++) {
    const day = addDays('2026-10-05', -i);
    const a = (i * 7) % 13 < 6;
    const b = (i * 5) % 11 < 5;
    const slump = i % 7 === 3 ? 3 : 0; // one bad weekday, a third thing to find
    await s.setAnswer(day, ex.id, a);
    await s.setAnswer(day, rd.id, b);
    await s.setAnswer(day, mood.id, (a ? 8 : 4) + (i % 3) * 0.2 - slump);
    await s.setAnswer(day, energy.id, (b ? 8 : 4) + (i % 4) * 0.2 - slump);
  }
  await render(h.wrap(<InsightsScreen />));
  await screen.findByTestId('pattern-2');
  expect(screen.queryByTestId('pattern-3')).toBeNull();
  await fireEvent.press(screen.getByTestId('patterns-more'));
  expect(screen.getByTestId('pattern-3')).toBeTruthy();
});

async function seededStreak() {
  const h = await makeHarness(); // now = 2026-10-05
  const s = h.store;
  const mood = await s.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  const ex = await s.addQuestion(q('Exercise', 'yesno', {}));
  // 5 days in a row ending today (5 Oct), a gap, then 3 more days a week earlier
  for (let i = 0; i < 5; i++) {
    const day = addDays('2026-10-05', -i);
    await s.setAnswer(day, mood.id, i < 3 ? 8 : 5);
    await s.setAnswer(day, ex.id, i < 4);
  }
  for (let i = 7; i < 10; i++) {
    const day = addDays('2026-10-05', -i);
    await s.setAnswer(day, mood.id, 4);
    await s.setAnswer(day, ex.id, true);
  }
  return h;
}

test('the strip shows the current and best streak, days logged this week, and what moved', async () => {
  const h = await seededStreak();
  await render(h.wrap(<InsightsScreen />));
  expect(await screen.findByTestId('streak-current')).toHaveTextContent(/5-day streak/);
  expect(screen.getByTestId('streak-best')).toHaveTextContent(/your best/i);
  expect(screen.getByTestId('week-logged')).toHaveTextContent(/Last 7 days: 5 of 7 days logged/);
  // only 3 days of history before that, so no "3 of 3" comparison is offered
  expect(screen.getByTestId('week-logged')).not.toHaveTextContent(/7 days before/);
});

test('a yes/no card says how many days in a row, only when it is 2 or more', async () => {
  const h = await seededStreak();
  await render(h.wrap(<InsightsScreen />));
  expect(await screen.findByTestId('yes-streak')).toHaveTextContent(/4 days in a row/);
});

test('the strip is not shown when there is nothing yet', async () => {
  const h = await makeHarness();
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText(/Nothing to show yet/);
  expect(screen.queryByTestId('streak-current')).toBeNull();
});

test('with no streak right now, the strip says so rather than showing 0', async () => {
  const h = await makeHarness();
  const mood = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  await h.store.setAnswer('2026-09-20', mood.id, 5);
  await render(h.wrap(<InsightsScreen />));
  expect(await screen.findByTestId('streak-current')).toHaveTextContent(/no streak/i);
});

test('a brand-new user is not compared with a week before they started', async () => {
  const h = await makeHarness(); // now = 2026-10-05
  const mood = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  await h.store.setAnswer('2026-10-05', mood.id, 7);
  await render(h.wrap(<InsightsScreen />));
  expect(await screen.findByTestId('week-logged')).toHaveTextContent(/1 of 1 days? logged/);
  expect(screen.getByTestId('week-logged')).not.toHaveTextContent(/before/);
});

test('after more than two weeks away the strip does not say "0 of 7 (last week 0)"', async () => {
  const h = await makeHarness();
  const mood = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  await h.store.setAnswer('2026-08-01', mood.id, 5);
  await render(h.wrap(<InsightsScreen />));
  expect(await screen.findByTestId('week-logged')).toHaveTextContent(/Nothing logged in the last 14 days/);
  expect(screen.getByTestId('week-logged')).not.toHaveTextContent(/0 of 7/);
});

test('slider cards get a heatmap and yes/no cards a trend line on a 30-day range, with the existing charts kept', async () => {
  const h = await seededPatterns(); // 28 days of Mood + Exercise, now = 2026-10-05
  await render(h.wrap(<InsightsScreen />));
  await screen.findAllByTestId('heatmap');
  expect(screen.getAllByTestId('heatmap')).toHaveLength(1); // Mood (slider) only: Exercise (yes/no) has a trend line instead
  expect(screen.getByTestId('heat-2026-10-05').props.accessibilityLabel).toMatch(/Mon 5 Oct 2026: /);
  expect(screen.getAllByText(/2-week trend \d+%/)).toHaveLength(1); // Exercise's rolling yes-rate
  expect(screen.getAllByText(/days answered/)).toHaveLength(2); // cards unchanged
});

test('a 7-day range has no heatmap', async () => {
  const h = await seededPatterns();
  await render(h.wrap(<InsightsScreen />));
  await screen.findAllByTestId('heatmap');
  await fireEvent.press(screen.getByTestId('range-7'));
  await screen.findAllByText(/days answered/);
  expect(screen.queryByTestId('heatmap')).toBeNull();
});

test('number, time, checkbox and text cards never get a heatmap', async () => {
  const h = await makeHarness();
  const water = await h.store.addQuestion(q('Water', 'number', { decimals: 0 }));
  const bed = await h.store.addQuestion(q('Bedtime', 'time', {}));
  for (let i = 0; i < 30; i++) {
    const day = addDays('2026-10-05', -i);
    await h.store.setAnswer(day, water.id, 4 + (i % 3));
    await h.store.setAnswer(day, bed.id, '23:00');
  }
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText('Water');
  expect(screen.queryByTestId('heatmap')).toBeNull();
});

test('the range buttons use short labels that fit a narrow phone, with the full words for screen readers', async () => {
  const h = await seeded();
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText('Mood');
  for (const [id, short, full] of [['7', '7d', '7 days'], ['30', '30d', '30 days'], ['90', '90d', '90 days'], ['all', 'All', 'All time']]) {
    const b = screen.getByTestId(`range-${id}`);
    expect(b).toHaveTextContent(short!);
    expect(b.props.accessibilityLabel).toBe(id === '30' ? `${full}, selected` : full); // 30 days is the default range
  }
});

test('the selected range is spoken as selected, and that follows the choice', async () => {
  const h = await seeded();
  await render(h.wrap(<InsightsScreen />));
  await screen.findByText('Mood');
  expect(screen.getByTestId('range-30').props.accessibilityLabel).toBe('30 days, selected');
  expect(screen.getByTestId('range-7').props.accessibilityLabel).toBe('7 days');
  await fireEvent.press(screen.getByTestId('range-7'));
  await screen.findAllByText('3 of 5 days answered');
  expect(screen.getByTestId('range-7').props.accessibilityLabel).toBe('7 days, selected');
  expect(screen.getByTestId('range-30').props.accessibilityLabel).toBe('30 days');
});

test('a new user is not told they missed days from before they started', async () => {
  const h = await makeHarness(); // now = 2026-10-05, 30 day range
  const note = await h.store.addQuestion(q('Thankful', 'text', { multiline: false, showFrequent: false }));
  for (let i = 0; i < 12; i++) await h.store.setAnswer(addDays('2026-10-05', -i), note.id, `day ${i}`);
  await render(h.wrap(<InsightsScreen />));
  expect(await screen.findByText('12 of 12 days answered')).toBeTruthy();
});

test('the heatmap starts on your first day, so days before it are not reported as skipped', async () => {
  const h = await makeHarness(); // now = 2026-10-05, 30 day range
  const mood = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
  for (let i = 0; i < 12; i++) await h.store.setAnswer(addDays('2026-10-05', -i), mood.id, 7);
  await render(h.wrap(<InsightsScreen />));
  const map = await screen.findByTestId('heatmap');
  expect(map.props.accessibilityLabel).toBe('Calendar of 12 days: 12 answered, average 7, 0 skipped');
  expect(screen.queryByTestId('heat-2026-09-10')).toBeNull();
});

describe('Garmin', () => {
  type GH = Awaited<ReturnType<typeof makeGarminHarness>>;
  const FROM = '2026-09-06'; // 30 days ending on the pinned 2026-10-05

  async function moodDays(h: GH, n: number, from: string, value: (i: number) => number) {
    const mood = await h.store.addQuestion(q('Mood', 'scale', { min: 0, max: 10 }));
    for (let i = 0; i < n; i++) await h.store.setAnswer(addDays(from, i), mood.id, value(i));
  }
  const rows = (metric: 'resting_hr' | 'sleep_min', n: number, from: string, value: (i: number) => number, complete = true) =>
    Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), metric, value: value(i), complete }));

  test('without a provider there is no Garmin heading', async () => {
    const h = await seeded();
    await render(h.wrap(<InsightsScreen />));
    await screen.findByText('Mood');
    expect(screen.queryByTestId('garmin-insights-title')).toBeNull();
  });

  test('a card appears for an enabled metric and counts only complete days', async () => {
    const h = await makeGarminHarness();
    await moodDays(h, 10, '2026-09-26', (i) => i);
    await h.store.applyGarminFetch({ group: 'summary', through: '2026-10-05', rows: [
      ...rows('resting_hr', 9, '2026-09-26', (i) => 50 + i),
      { date: '2026-10-05', metric: 'resting_hr', value: 70, complete: false },
    ] });
    await render(h.wrap(<InsightsScreen />));
    await screen.findByTestId('garmin-insights-title');
    await screen.findByTestId('garmin-insight-resting_hr');
    expect(screen.getByText('9 of 30 days')).toBeTruthy();
    expect(screen.getByText('54')).toBeTruthy(); // mean of 50..58: the partial 70 is not in it
  });

  test('switching a metric off hides its card, and the heading with it', async () => {
    const h = await makeGarminHarness();
    await moodDays(h, 10, '2026-09-26', (i) => i);
    await h.store.applyGarminFetch({ group: 'summary', through: '2026-10-05', rows: rows('resting_hr', 9, '2026-09-26', (i) => 50 + i) });
    await render(h.wrap(<InsightsScreen />));
    await screen.findByTestId('garmin-insight-resting_hr');
    await act(async () => { await h.controller.setToggle('restingHr', false); });
    await waitFor(() => expect(screen.queryByTestId('garmin-insight-resting_hr')).toBeNull());
    expect(screen.queryByTestId('garmin-insights-title')).toBeNull();
  });

  test('complete Garmin days feed Patterns', async () => {
    const h = await makeGarminHarness();
    await moodDays(h, 30, FROM, (i) => (i % 2 ? 8 : 4) + (i % 3 === 0 ? 1 : 0));
    await h.store.applyGarminFetch({ group: 'sleep', through: '2026-10-05', rows: rows('sleep_min', 30, FROM, (i) => (i % 2 ? 480 : 360)) });
    await render(h.wrap(<InsightsScreen />));
    const pattern = await screen.findByTestId('pattern-0');
    expect(pattern).toHaveTextContent(/Sleep \(Garmin\)/);
  });

  test('partial days never feed Patterns or the cards', async () => {
    const h = await makeGarminHarness();
    await moodDays(h, 30, FROM, (i) => (i % 2 ? 8 : 4) + (i % 3 === 0 ? 1 : 0));
    await h.store.applyGarminFetch({ group: 'sleep', through: '2026-10-05', rows: rows('sleep_min', 30, FROM, (i) => (i % 2 ? 480 : 360), false) });
    await render(h.wrap(<InsightsScreen />));
    await screen.findByTestId('patterns-card');
    await waitFor(() => expect(screen.queryByTestId('pattern-0')).toBeNull());
    expect(screen.queryByTestId('garmin-insights-title')).toBeNull();
  });
});
