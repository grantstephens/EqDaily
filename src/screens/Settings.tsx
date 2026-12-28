import React, { useEffect, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { Button, Divider, SegmentedButtons, Switch, Text } from 'react-native-paper';
import { GarminSection } from '../components/GarminSection';
import { touchButton } from '../components/touch';

import { exportBundle, exportFileName, formatRowError, importBundle } from '../csv/bundle';
import { displayDate, today } from '../domain/date';
import { notify } from '../platform/confirm';
import { pickBundle, saveBundle } from '../platform/files';
import { useTracker } from '../TrackerContext';
import { useFocusedValue } from '../useFocusedValue';
import { getAnalyticsEnabled, setAnalyticsEnabled } from '../platform/analytics';
import { useTheme } from '../ThemeContext';
import type { ThemeMode } from '../theme';
import { QuestionEditorScreen } from './QuestionEditor';

const APPEARANCE: { mode: ThemeMode; label: string }[] = [
  { mode: 'system', label: 'System' },
  { mode: 'light', label: 'Light' },
  { mode: 'dark', label: 'Dark' },
];

const MAX_SHOWN_ERRORS = 5;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Stats { questions: number; answers: number; since: string | null }

export function SettingsScreen() {
  const tracker = useTracker();
  const { store, now, revision, bump } = tracker;
  const answersVersion = useFocusedValue(tracker.answersVersion);
  const { mode, setMode } = useTheme();
  const [editing, setEditing] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [busy, setBusy] = useState(false);
  const [analytics, setAnalytics] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getAnalyticsEnabled().then((on) => { if (!cancelled) setAnalytics(on); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const questions = (await store.listQuestions({ includeArchived: true })).length;
        let answers = 0;
        for await (const _ of store.allAnswers()) answers++;
        const since = await store.firstAnswerDate();
        if (!cancelled) setStats({ questions, answers, since });
      } catch (e) {
        await notify('Could not read your data', message(e));
      }
    })();
    return () => { cancelled = true; };
  }, [store, revision, editing, answersVersion]);

  const doExport = async () => {
    setBusy(true);
    try {
      const bytes = await exportBundle(store);
      const name = await saveBundle(exportFileName(today(now())), bytes);
      if (Platform.OS === 'web') {
        await notify('Export ready', `${name} — keep it somewhere safe. You can import it back here at any time.`);
      } else {
        // Android does not say whether the share sheet was used or dismissed.
        await notify('Check your backup', `If you chose where to save ${name}, your backup is there. If you closed the share sheet, nothing was saved.`);
      }
    } catch (e) {
      await notify('Export failed', message(e));
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    setBusy(true);
    try {
      const file = await pickBundle();
      if (file === null) return;
      const r = await importBundle(store, file.bytes, overwrite);
      if (r.errors.length > 0) {
        const shown = r.errors.slice(0, MAX_SHOWN_ERRORS).map(formatRowError);
        if (r.errors.length > MAX_SHOWN_ERRORS) shown.push(`…and ${r.errors.length - MAX_SHOWN_ERRORS} more`);
        await notify('Import failed — nothing was changed', shown.join('\n'));
        return;
      }
      bump();
      const garminNote = r.garminAdded + r.garminSkipped === 0 ? '' : ` Garmin data: ${plural(r.garminAdded, 'reading')} added, ${r.garminSkipped} skipped.`;
      await notify('Import complete',
        `Added ${plural(r.answersAdded, 'answer')} and ${plural(r.questionsAdded, 'question')}, skipped ${r.answersSkipped}.${garminNote}`);
    } catch (e) {
      await notify('Import failed', message(e));
    } finally {
      setBusy(false);
    }
  };

  if (editing) return <QuestionEditorScreen onClose={() => setEditing(false)} />;

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Text variant="titleLarge">Settings</Text>

      <Text variant="titleMedium">Questions</Text>
      <Button {...touchButton} testID="manage-questions" mode="contained-tonal" onPress={() => setEditing(true)}>Manage questions</Button>
      <Divider />

      <Text variant="titleMedium">Your data</Text>
      {stats && (
        <Text>
          {`${plural(stats.questions, 'question')} · ${plural(stats.answers, 'answer')}`}
          {/* displayDate is "Thu 1 Oct 2026"; the weekday is always 3 chars + a space. */}
          {stats.since ? ` · since ${displayDate(stats.since).slice(4)}` : ''}
        </Text>
      )}
      <Text>Everything stays on this device unless you switch on Garmin sync or usage sharing. Uninstalling the app deletes it, so export a backup first.</Text>
      <Button {...touchButton} testID="export-button" mode="contained-tonal" disabled={busy} onPress={doExport}>Export backup (.zip)</Button>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text>Overwrite existing answers and Garmin data</Text>
        <Switch testID="overwrite-switch" value={overwrite} onValueChange={setOverwrite} />
      </View>
      <Button {...touchButton} testID="import-button" mode="contained-tonal" disabled={busy} onPress={doImport}>Import backup</Button>

      <Divider />
      <Text variant="titleMedium">Privacy</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ flex: 1 }}>Share anonymous usage</Text>
        <Switch
          testID="analytics-switch"
          accessibilityLabel="Share anonymous usage"
          value={analytics}
          onValueChange={(on) => { setAnalytics(on); void setAnalyticsEnabled(on); }}
        />
      </View>
      <Text variant="bodySmall">
        Off by default. When on, EqDaily tells a self-hosted counter which screen you opened — screen names only. It never includes your questions, answers or dates.
      </Text>

      <GarminSection />

      {Platform.OS !== 'web' && (
        <>
          <Divider />
          <Text variant="titleMedium">Appearance</Text>
          <SegmentedButtons
            value={mode}
            onValueChange={(v) => setMode(v as ThemeMode)}
            buttons={APPEARANCE.map((o) => ({ value: o.mode, label: o.label, testID: `appearance-${o.mode}` }))}
          />
        </>
      )}
    </ScrollView>
  );
}
