import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ActivityIndicator, Button, Text } from 'react-native-paper';

import { touchButton } from '../components/touch';

import { GarminInsights } from '../components/insights/GarminInsights';
import { InsightCard } from '../components/insights/InsightCard';
import { PatternsCard } from '../components/insights/PatternsCard';
import { StatsStrip } from '../components/insights/StatsStrip';
import { garminSummary, insightSeries, type GarminChartSummary } from '../domain/garminSeries';
import { useGarmin } from '../GarminContext';
import type { JournalDate } from '../domain/date';
import { patternSteps, type PatternsResult } from '../domain/patterns';
import type { Question } from '../domain/question';
import { currentStreak, longestStreak, yesStreak } from '../domain/streaks';
import { weeklySummary, type WeeklySummary } from '../domain/weekly';
import { previousDates, rangeDates, summarize, type RangeChoice, type Summary } from '../domain/stats';
import { notify } from '../platform/confirm';
import { useToday } from '../useToday';
import { useTracker } from '../TrackerContext';
import { useFocusedValue } from '../useFocusedValue';

interface CardData { question: Question; summary: Summary }

const RANGES: { value: string; label: string; spoken: string; choice: RangeChoice }[] = [
  { value: '7', label: '7d', spoken: '7 days', choice: 7 },
  { value: '30', label: '30d', spoken: '30 days', choice: 30 },
  { value: '90', label: '90d', spoken: '90 days', choice: 90 },
  { value: 'all', label: 'All', spoken: 'All time', choice: 'all' },
];

/** How long Patterns may hold the JS thread before touches and typing get a turn. */
const SLICE_MS = 12;

/** Insights: per-question graphs and summaries over a chosen window. */
export function InsightsScreen() {
  const tracker = useTracker();
  const { store, now } = tracker;
  const garmin = useGarmin();
  const controller = garmin?.controller ?? null;
  const gSnap = garmin?.snapshot ?? null;
  // Everything that makes the screen read and work it all out again waits until the tab is looked at.
  const { end, revision, answersVersion, dataVersion } = useFocusedValue({
    end: useToday(now), revision: tracker.revision, answersVersion: tracker.answersVersion, dataVersion: gSnap?.dataVersion,
  });
  const [range, setRange] = useState<RangeChoice>(30);
  const [state, setState] = useState<{ cards: CardData[]; dates: JournalDate[]; empty: boolean; first: JournalDate | null; patterns: PatternsResult; streak: { current: number; best: number }; week: WeeklySummary; yes: Map<number, number>; garmin: GarminChartSummary[] } | null>(null);

  // Patterns reads all of history, so changing the range must not work it all out again.
  const found = useRef<{ key: string; patterns: PatternsResult } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const questions = (await store.listQuestions()).filter((q) => !q.hideFromInsights);
        const first = await store.firstAnswerDate();
        const dates = rangeDates(end, range, first);
        const prev = previousDates(dates, range);
        const from = prev[0] ?? dates[0]!;
        const answers = await store.answersBetween(first !== null && first < from ? first : from, end);
        const cards = questions.map((question) => ({ question, summary: summarize(question, answers, dates, answers, prev, first) }));
        // Garmin: only complete rows of switched-on headline metrics (insightSeries), read from the local database.
        const gFrom = first !== null && first < from ? first : from;
        const gRows = controller && gSnap ? await store.garminBetween(gFrom, end) : [];
        const gSeries = gSnap ? insightSeries(gRows, gSnap.settings.metrics) : [];
        if (cancelled) return;
        const key = `${end} ${revision} ${answersVersion} ${dataVersion}`;
        if (found.current?.key !== key) {
          const steps = patternSteps(questions, answers, rangeDates(end, 'all', first), gSeries);
          let started = Date.now();
          let step = steps.next();
          while (!step.done) {
            if (Date.now() - started >= SLICE_MS) {
              await new Promise((resolve) => setTimeout(resolve, 0));
              if (cancelled) return;
              started = Date.now();
            }
            step = steps.next();
          }
          found.current = { key, patterns: step.value };
        }
        const { patterns } = found.current;
        const gSummaries = gSeries.map((s) => garminSummary(s, dates, prev)).filter((g) => g.points.length > 0);
        const loggedDays = answers.map((x) => x.date);
        const streak = { current: currentStreak(loggedDays, end), best: longestStreak(loggedDays) };
        const week = weeklySummary(questions, answers, end, first);
        const yes = new Map<number, number>();
        for (const question of questions) {
          if (question.type !== 'yesno') continue;
          const values = new Map(answers.filter((x) => x.questionId === question.id).map((x) => [x.date, x.value === true] as const));
          yes.set(question.id, yesStreak(values, end));
        }
        if (!cancelled) setState({ cards, dates, empty: questions.length === 0 || first === null, first, patterns, streak, week, yes, garmin: gSummaries });
      } catch (e) {
        await notify('Could not load Insights', e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [store, end, range, revision, answersVersion, controller, dataVersion]);

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {RANGES.map((r) => (
          <Button
            key={r.value} {...touchButton} testID={`range-${r.value}`}
            accessibilityLabel={String(range) === r.value ? `${r.spoken}, selected` : r.spoken}
            compact labelStyle={{ marginHorizontal: 2 }}
            mode={String(range) === r.value ? 'contained' : 'outlined'} style={{ flex: 1 }}
            onPress={() => setRange(r.choice)}
          >
            {r.label}
          </Button>
        ))}
      </View>
      {state === null && <ActivityIndicator style={{ marginTop: 32 }} />}
      {state?.empty && <Text>Nothing to show yet — answer some questions on Today.</Text>}
      {state && !state.empty && <StatsStrip streak={state.streak} week={state.week} />}
      {state && !state.empty && <PatternsCard result={state.patterns} />}
      {state && !state.empty && <GarminInsights summaries={state.garmin} dates={state.dates} />}
      {state && !state.empty && state.cards.map((c) => (
        <InsightCard key={c.question.id} question={c.question} summary={c.summary} dates={state.dates} yesStreak={state.yes.get(c.question.id)} since={state.first} />
      ))}
    </ScrollView>
  );
}
