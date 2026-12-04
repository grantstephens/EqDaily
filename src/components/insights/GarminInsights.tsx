import React from 'react';
import { View } from 'react-native';
import { Card, Text } from 'react-native-paper';

import type { JournalDate } from '../../domain/date';
import type { GarminChartSummary } from '../../domain/garminSeries';
import { LineChart } from '../charts/LineChart';

/** "From Garmin": one card per switched-on metric that has complete values in the window. */
export function GarminInsights({ summaries, dates }: { summaries: GarminChartSummary[]; dates: JournalDate[] }) {
  if (summaries.length === 0) return null;
  return (
    <>
      <Text variant="titleMedium" testID="garmin-insights-title">From Garmin</Text>
      {summaries.map((s) => {
        const { series, average, change, points, axisMin, axisMax, overlay, coverage } = s;
        return (
          <Card key={series.metric} testID={`garmin-insight-${series.metric}`}>
            <Card.Content style={{ gap: 8 }}>
              <Text variant="titleMedium">{series.label}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <Text variant="headlineMedium">{average!.toFixed(series.decimals)}</Text>
                {series.unit ? <Text>{series.unit}</Text> : null}
                {change !== null && (
                  <Text>{Number(Math.abs(change).toFixed(1)) === 0 ? 'no change' : `${change > 0 ? '▲' : '▼'} ${Math.abs(change).toFixed(1)}`}</Text>
                )}
              </View>
              <LineChart points={points} dates={dates} axisMin={axisMin} axisMax={axisMax} overlay={overlay} yLabel={(v) => v.toFixed(series.decimals)} />
              <Text variant="labelSmall">{`${coverage.have} of ${coverage.total} days`}</Text>
            </Card.Content>
          </Card>
        );
      })}
    </>
  );
}
