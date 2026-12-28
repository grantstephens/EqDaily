import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, Card, Divider, Text, useTheme } from 'react-native-paper';

import type { Bar, Finding, FindingKind, PatternsResult } from '../../domain/patterns';
import { touchButton } from '../touch';

const KIND: Record<FindingKind, string> = {
  link: 'Link', sweetspot: 'Sweet spot', combo: 'Combination', run: 'Streak effect', weekday: 'Weekly rhythm',
  shift: 'Change', profile: 'Profile', words: 'Your words',
};
/** What a finding is about: two questions can share an option name, so the headline does not identify it. */
const keyOf = (f: Finding) => JSON.stringify([f.kind, f.lag, f.outcome, f.drivers]);
/** Shown before "Show more". */
const FIRST = 3;

function Bars({ bars }: { bars: Bar[] }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 4, marginTop: 4 }}>
      {bars.map((b) => (
        <View key={b.label} accessible accessibilityLabel={`${b.label}: ${b.text}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text variant="labelSmall" style={{ flexShrink: 1 }}>{b.label}</Text>
            <Text variant="labelSmall">{b.text}</Text>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.colors.surfaceVariant }}>
            <View style={{ height: 6, borderRadius: 3, width: `${b.fill * 100}%`, backgroundColor: theme.colors.primary }} />
          </View>
        </View>
      ))}
    </View>
  );
}

function FindingView({ finding, index }: { finding: Finding; index: number }) {
  const theme = useTheme();
  return (
    <View testID={`pattern-${index}`} style={{ gap: 4 }}>
      {index > 0 && <Divider style={{ marginBottom: 8 }} />}
      <Text variant="labelSmall" style={{ color: theme.colors.primary }}>
        {`${KIND[finding.kind]} · ${finding.confidence === 'solid' ? 'solid' : 'early hint'}`}
      </Text>
      <Text variant="titleSmall">{finding.headline}</Text>
      {finding.today && <Text variant="bodySmall" style={{ color: theme.colors.tertiary, fontWeight: 'bold' }}>{finding.today}</Text>}
      <Text variant="bodySmall">{finding.detail}</Text>
      <Bars bars={finding.bars} />
      {finding.caveat && <Text variant="bodySmall" style={{ fontStyle: 'italic' }}>{finding.caveat}</Text>}
    </View>
  );
}

export function PatternsCard({ result }: { result: PatternsResult }) {
  const [all, setAll] = useState(false);
  return (
    <Card testID="patterns-card">
      <Card.Content style={{ gap: 12 }}>
        <Text variant="titleMedium">Patterns</Text>
        {result.status === 'found' && (
          <>
            {(all ? result.findings : result.findings.slice(0, FIRST)).map((f, i) => (
              <FindingView key={keyOf(f)} finding={f} index={i} />
            ))}
            {result.findings.length > FIRST && (
              <Button {...touchButton} testID="patterns-more" mode="text" onPress={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show ${result.findings.length - FIRST} more`}
              </Button>
            )}
            <Text testID="patterns-note" variant="bodySmall">From everything you have logged. Patterns are hints, not proof.</Text>
          </>
        )}
        {result.status === 'none' && (
          <Text testID="patterns-none">Nothing stands out yet. The more days and different questions you log, the more there is to find.</Text>
        )}
        {result.status === 'insufficient' && (
          <Text testID="patterns-insufficient">Keep logging — Patterns needs about two weeks of answers.</Text>
        )}
      </Card.Content>
    </Card>
  );
}
