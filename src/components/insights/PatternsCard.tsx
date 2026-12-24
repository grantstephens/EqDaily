import React from 'react';
import { View } from 'react-native';
import { Card, Text } from 'react-native-paper';

import { describePattern, type PatternsResult } from '../../domain/patterns';

export function PatternsCard({ result }: { result: PatternsResult }) {
  return (
    <Card testID="patterns-card">
      <Card.Content style={{ gap: 8 }}>
        <Text variant="titleMedium">Patterns</Text>
        {result.status === 'found' && (
          <View style={{ gap: 8 }}>
            {result.patterns.map((p, i) => (
              <Text key={i} testID={`pattern-${i}`}>{describePattern(p)}</Text>
            ))}
            {result.fromAllData && (
              <Text testID="patterns-all-data" variant="bodySmall">This range is too short to compare, so this uses all your data.</Text>
            )}
            <Text testID="patterns-note" variant="bodySmall">Patterns are hints, not proof.</Text>
          </View>
        )}
        {result.status === 'none' && (
          <Text testID="patterns-none">No clear patterns yet — they show up when something clearly goes with a better or worse day.</Text>
        )}
        {result.status === 'incomparable' && (
          <Text testID="patterns-incomparable">
            Patterns compares your questions with each other. Add a second one, such as a yes/no habit and a slider, to see how they move together.
          </Text>
        )}
        {result.status === 'insufficient' && (
          <Text testID="patterns-insufficient">Keep logging — Patterns needs about two weeks of answers.</Text>
        )}
      </Card.Content>
    </Card>
  );
}
