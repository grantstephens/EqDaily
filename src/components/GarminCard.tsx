import React from 'react';
import { Card, Text } from 'react-native-paper';

import type { GarminLine } from '../domain/garminFormat';

/**
 * GarminCard is Today's read-only "From Garmin" summary. It sits below the question cards on purpose:
 * seeing "slept 5 h" before rating mood would anchor the answer. `note` is the status / empty / error line.
 */
export function GarminCard({ lines, note }: { lines: GarminLine[]; note: string | null }) {
  return (
    <Card testID="garmin-card">
      <Card.Content style={{ gap: 6 }}>
        <Text variant="titleMedium">From Garmin</Text>
        {lines.map((l) => (
          <Text key={l.toggle} testID={`garmin-line-${l.toggle}`}>{`${l.label}: ${l.text}`}</Text>
        ))}
        {note !== null && <Text testID="garmin-note" variant="bodySmall">{note}</Text>}
      </Card.Content>
    </Card>
  );
}
