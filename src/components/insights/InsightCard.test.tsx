import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

import type { Question } from '../../domain/question';
import type { Summary } from '../../domain/stats';
import { InsightCard } from './InsightCard';

const mood: Question = { id: 1, label: 'Mood', type: 'scale', config: { min: 0, max: 10 }, hideFromInsights: false, sort: 0, archivedAt: null, created: 'T' };
const dates = ['2026-10-01', '2026-10-02', '2026-10-03'];
const numeric = (overlay: Extract<Summary, { kind: 'numeric' }>['overlay']): Summary => ({
  kind: 'numeric', coverage: { answered: 3, total: 3 },
  points: dates.map((date, i) => ({ date, value: 4 + i })), average: 5, previousAverage: null, change: null,
  axisMin: 0, axisMax: 10, overlay,
});

test('with enough history the chart names both lines and their values', async () => {
  const overlay = { baseline: 4.5, current: 7.25, trend: dates.map((date) => ({ date, value: 7 })) };
  await render(<InsightCard question={mood} summary={numeric(overlay)} dates={dates} />);
  expect(screen.getByTestId('chart-legend')).toHaveTextContent(/2-week trend 7\.3/);
  expect(screen.getByTestId('chart-legend')).toHaveTextContent(/long-term average 4\.5/);
  expect(screen.getByLabelText(/with a 2-week trend and the long-term average/)).toBeTruthy();
});

test('a short history draws the plain chart with no legend', async () => {
  await render(<InsightCard question={mood} summary={numeric(null)} dates={dates} />);
  expect(screen.queryByTestId('chart-legend')).toBeNull();
  expect(screen.getByLabelText('Chart of 3 answers')).toBeTruthy();
});

test('once laid out, the chart draws the dotted baseline and the trend line over the answers', async () => {
  const overlay = { baseline: 4.5, current: 7, trend: dates.map((date) => ({ date, value: 7 })) };
  await render(<InsightCard question={mood} summary={numeric(overlay)} dates={dates} />);
  expect(screen.queryByTestId('chart-baseline')).toBeNull(); // nothing is drawn before the chart has a width
  await fireEvent(screen.getByTestId('chart-canvas'), 'layout', { nativeEvent: { layout: { width: 300, height: 120 } } });
  expect(screen.getByTestId('chart-baseline')).toBeTruthy();
  expect(screen.getByTestId('chart-trend')).toBeTruthy();
});

test('no overlay, no extra layers', async () => {
  await render(<InsightCard question={mood} summary={numeric(null)} dates={dates} />);
  await fireEvent(screen.getByTestId('chart-canvas'), 'layout', { nativeEvent: { layout: { width: 300, height: 120 } } });
  expect(screen.queryByTestId('chart-baseline')).toBeNull();
  expect(screen.queryByTestId('chart-trend')).toBeNull();
});
