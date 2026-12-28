import React from 'react';
import { View } from 'react-native';
import { Card, Text } from 'react-native-paper';

import type { Question } from '../../domain/question';
import type { Summary } from '../../domain/stats';
import { minutesToTime } from '../../domain/time';
import { BarList } from '../charts/BarList';
import { DotStrip } from '../charts/DotStrip';
import { Heatmap } from '../charts/Heatmap';
import { HEATMAP_MIN_DAYS } from '../charts/heatmapGeometry';
import { LineChart } from '../charts/LineChart';

interface Props { question: Question; summary: Summary; dates: string[]; yesStreak?: number; since?: string | null }

function Body({ question, summary, dates, yesStreak, since }: Props) {
  // The calendar starts on your first day: earlier days were not skipped, you were not here yet.
  const calendar = since ? dates.filter((d) => d >= since) : dates;
  switch (summary.kind) {
    case 'numeric': {
      const { average, change, unit, points, axisMin, axisMax, overlay } = summary;
      // An average of whole numbers still earns a decimal; finer questions keep their own precision.
      const digits = question.type === 'number' ? Math.max(1, question.config.decimals) : 1;
      return (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text variant="headlineMedium">{average!.toFixed(digits)}</Text>
            {unit ? <Text>{unit}</Text> : null}
            {change !== null && (
              <Text>{Number(Math.abs(change).toFixed(digits)) === 0 ? 'no change' : `${change > 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(digits)}`}</Text>
            )}
          </View>
          <LineChart points={points} dates={dates} axisMin={axisMin} axisMax={axisMax} overlay={overlay} yLabel={(v) => String(Number(v.toFixed(digits)))} />
          {question.type === 'scale' && dates.length >= HEATMAP_MIN_DAYS && (
            <Heatmap dates={calendar} min={axisMin} max={axisMax} values={new Map(points.map((p) => [p.date, p.value]))} />
          )}
        </View>
      );
    }
    case 'time': {
      // The axis holds the whole overlay as well as the answers, or a baseline could sit off the chart.
      const mins = [...summary.points.map((p) => p.value), ...(summary.overlay ? [summary.overlay.baseline, ...summary.overlay.trend.map((p) => p.value)] : [])];
      const lo = Math.min(...mins) - 30;
      const hi = Math.max(...mins) + 30;
      return (
        <View style={{ gap: 8 }}>
          <Text variant="headlineMedium">{`Average ${summary.average}`}</Text>
          <LineChart points={summary.points} dates={dates} axisMin={lo} axisMax={hi} yLabel={minutesToTime} overlay={summary.overlay} />
        </View>
      );
    }
    case 'yesno':
      return (
        <View style={{ gap: 8 }}>
          <Text variant="headlineMedium">{`${Math.round(summary.percentYes!)}% yes`}</Text>
          {yesStreak !== undefined && yesStreak >= 2 && <Text testID="yes-streak">{`${yesStreak} days in a row`}</Text>}
          <DotStrip days={summary.days} />
          {summary.overlay && (
            <LineChart
              points={summary.days.filter((d) => d.value !== null).map((d) => ({ date: d.date, value: d.value ? 1 : 0 }))}
              dates={dates} axisMin={0} axisMax={1} yLabel={(v) => `${Math.round(v * 100)}%`}
              overlay={summary.overlay} showAnswers={false}
            />
          )}
        </View>
      );
    case 'options':
      return <BarList items={summary.ranking} />;
    case 'choice':
      return <BarList items={summary.distribution} />;
    case 'text':
      return (
        <View style={{ gap: 8 }}>
          {summary.frequent.length > 0 && (
            <View>
              <Text variant="labelLarge">Most frequent</Text>
              {summary.frequent.map((f) => <Text key={f.text}>{`${f.text} (${f.count}×)`}</Text>)}
            </View>
          )}
          <View>
            <Text variant="labelLarge">Recent</Text>
            {summary.recent.map((r) => <Text key={r.date} numberOfLines={2}>{`${r.date} — ${r.text}`}</Text>)}
          </View>
        </View>
      );
  }
}

/** One Insights card: coverage line, then a body shaped by the question type. */
export function InsightCard({ question, summary, dates, yesStreak, since }: Props) {
  const { answered, total } = summary.coverage;
  return (
    <Card>
      <Card.Content style={{ gap: 8 }}>
        <Text variant="titleMedium">{question.label}</Text>
        <Text variant="labelSmall">{`${answered} of ${total} days answered`}</Text>
        {answered === 0 ? <Text>No answers in this period.</Text> : <Body question={question} summary={summary} dates={dates} yesStreak={yesStreak} since={since} />}
      </Card.Content>
    </Card>
  );
}
