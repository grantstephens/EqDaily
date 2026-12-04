import React, { useEffect, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { Button, Divider, Switch, Text, TextInput } from 'react-native-paper';

import {
  GARMIN_TOGGLES, GARMIN_TOGGLE_LABELS, type GarminToggle,
} from '../domain/garminMetrics';
import { formatSyncedAt } from '../domain/garminFormat';
import { describeFailure, describeOutcome } from '../domain/garminSync';
import { useGarmin } from '../GarminContext';
import { confirm, notify } from '../platform/confirm';
import { useTracker } from '../TrackerContext';
import { touchButton } from './touch';
import { today } from '../domain/date';
import { buildLogExport } from '../domain/garminLog';
import type { GarminController, GarminSnapshot } from '../garmin/controller';
import { saveTextFile } from '../platform/files';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const DISCLOSURE =
  'Garmin sync is optional and off until you connect. When connected, EqDaily asks Garmin ' +
  '(personal.connectapi.garmin.com) for the wellness numbers you switch on below, using your personal key. It ' +
  'sends only that key and the dates it wants — never your questions or answers. Garmin data is stored only on ' +
  'this device and is not included in backups. Disconnect any time.';

/** The whole Settings → Garmin section: connect, replace key, metric switches, sync now, disconnect. */
export function GarminSection() {
  const g = useGarmin();
  const { store } = useTracker();
  const [draft, setDraft] = useState('');
  const [keyOpen, setKeyOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const dataVersion = g?.snapshot?.dataVersion;

  useEffect(() => {
    if (!g?.controller) return;
    let cancelled = false;
    store.garminDayCount().then(
      (n) => { if (!cancelled) setDays(n); },
      (e: unknown) => { void notify('Could not read Garmin data', message(e)); },
    );
    return () => { cancelled = true; };
  }, [store, g?.controller, dataVersion]);

  if (!g) return null;
  if (!g.supported) {
    return (
      <>
        <Divider />
        <Text variant="titleMedium">Garmin</Text>
        <Text testID="garmin-web-note">Garmin sync is only available in the Android app (Garmin's servers don't allow browser access).</Text>
      </>
    );
  }
  if (!g.controller || !g.snapshot || !g.snapshot.loaded) return null;
  const { controller, snapshot } = g;
  const s = snapshot.settings;

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await controller.connect(draft);
      if (!r.ok) {
        setError(r.message);
      } else {
        setDraft('');
        setKeyOpen(false);
        await notify('Garmin sync', describeOutcome(r.outcome));
      }
    } finally {
      setBusy(false);
    }
  };

  const syncNow = async () => {
    setBusy(true);
    try {
      await notify('Garmin sync', describeOutcome(await controller.syncNow()));
    } finally {
      setBusy(false);
    }
  };

  const setToggle = async (t: GarminToggle, on: boolean) => {
    try { await controller.setToggle(t, on); } catch (e) { await notify('Could not save', message(e)); }
  };

  const setAutoSync = async (on: boolean) => {
    try { await controller.setAutoSync(on); } catch (e) { await notify('Could not save', message(e)); }
  };

  const disconnect = async () => {
    try {
      if (!(await confirm(
        'Disconnect Garmin?',
        'EqDaily will delete your Garmin key from this device and stop contacting Garmin. To revoke the key completely, also delete it in Garmin Connect.',
      ))) return;
      await controller.disconnect(); // the key goes first: it is the privacy-critical act
      const n = await store.garminDayCount();
      if (n > 0 && await confirm(
        'Delete Garmin data too?',
        `EqDaily has Garmin data for ${plural(n, 'day')} on this device. Choose OK to delete it, or Cancel to keep it (it stays visible on Today and Insights).`,
      )) {
        await controller.wipeData();
      }
    } catch (e) {
      await notify('Could not disconnect', message(e));
    }
  };

  const keyFieldOpen = snapshot.connected ? keyOpen || s.needsKey : keyOpen;
  const status = s.needsKey ? describeFailure('auth')
    : snapshot.syncing ? 'Syncing…'
    : s.lastOkAt ? `Connected · last synced ${formatSyncedAt(s.lastOkAt)}` : 'Connected · not synced yet';

  return (
    <>
      <Divider />
      <Text variant="titleMedium">Garmin</Text>

      {!snapshot.connected && (
        <>
          <Text testID="garmin-disclosure">{DISCLOSURE}</Text>
          <Button {...touchButton} testID="garmin-connect-open" mode="contained-tonal" onPress={() => setKeyOpen(!keyOpen)}>Connect Garmin</Button>
        </>
      )}

      {keyFieldOpen && (
        <>
          <Text variant="bodySmall">Create a key at connect.garmin.com → Settings → Personal API Token, then paste it here.</Text>
          <TextInput
            testID="garmin-key-input" label="Garmin key" mode="outlined" value={draft} onChangeText={setDraft}
            secureTextEntry autoCapitalize="none" autoCorrect={false}
          />
          <Button {...touchButton} testID="garmin-connect" mode="contained" disabled={busy || draft.trim() === ''} onPress={connect}>
            {snapshot.connected ? 'Save new key' : 'Connect'}
          </Button>
          {error !== null && <Text testID="garmin-error">{error}</Text>}
        </>
      )}

      {snapshot.connected && (
        <>
          <Text testID="garmin-status">{status}</Text>
          {snapshot.lastFailure !== null && !s.needsKey && <Text testID="garmin-failure">{describeFailure(snapshot.lastFailure)}</Text>}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ flex: 1 }}>Auto-sync when I finish today's questions</Text>
            <Switch
              testID="garmin-autosync" accessibilityLabel="Auto-sync when I finish today's questions"
              value={s.autoSync} onValueChange={setAutoSync}
            />
          </View>
          {GARMIN_TOGGLES.map((t) => (
            <View key={t} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ flex: 1 }}>{GARMIN_TOGGLE_LABELS[t]}</Text>
              <Switch
                testID={`garmin-toggle-${t}`} accessibilityLabel={GARMIN_TOGGLE_LABELS[t]}
                value={s.metrics[t]} onValueChange={(on) => setToggle(t, on)}
              />
            </View>
          ))}
          <Text variant="bodySmall">A metric you switch on is fetched (last 30 days) at the next sync.</Text>
          <Button {...touchButton} testID="garmin-sync-now" mode="contained-tonal" disabled={busy || snapshot.syncing} onPress={syncNow}>Sync now</Button>
          <Button {...touchButton} testID="garmin-replace-key" mode="outlined" onPress={() => setKeyOpen(true)}>Replace key</Button>
          <Button {...touchButton} testID="garmin-disconnect" mode="outlined" onPress={disconnect}>Disconnect</Button>
          {days !== null && <Text testID="garmin-days">{`Garmin data on this device: ${plural(days, 'day')}`}</Text>}
          <Text variant="bodySmall">Garmin data is not included in backups; it is re-fetched from Garmin (last 30 days).</Text>
        </>
      )}

      <GarminLogPanel controller={controller} snapshot={snapshot} />
    </>
  );
}

const LOG_LINES_SHOWN = 60;

/**
 * The sync log: what Garmin answered, for debugging. Request paths, status codes and the field names of each
 * reply, never the key or any Garmin number. View it here, share it as a text file, or clear it.
 */
function GarminLogPanel({ controller, snapshot }: { controller: GarminController; snapshot: GarminSnapshot }) {
  const { now } = useTracker();
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Open and kept fresh: a sync that finishes while the log is showing bumps dataVersion.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void controller.logLines().then((l) => { if (live) setLines(l); });
    return () => { live = false; };
  }, [open, controller, snapshot.dataVersion, snapshot.syncing]);

  const share = async () => {
    setBusy(true);
    try {
      const text = buildLogExport(
        { generatedAt: now(), platform: `${Platform.OS} ${Platform.Version}`, connected: snapshot.connected, settings: snapshot.settings },
        await controller.logLines(),
      );
      await saveTextFile(`eqdaily-garmin-log-${today(now())}.txt`, text);
    } catch (e) {
      await notify('Could not share the log', message(e));
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    try {
      if (!(await confirm('Clear the sync log?', 'This deletes only the diagnostic log. Your key and Garmin data are untouched.'))) return;
      await controller.clearLog();
      setLines([]);
    } catch (e) {
      await notify('Could not clear the log', message(e));
    }
  };

  const shown = lines.slice(-LOG_LINES_SHOWN);
  return (
    <>
      <Divider />
      <Text variant="titleSmall">Sync log</Text>
      <Text variant="bodySmall">
        A record of what Garmin answered: request paths, status codes and the field names of each reply. It never contains your key
        or any of your Garmin numbers, stays on this device and is not part of backups. Share it if you need help working out why a sync failed.
      </Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button {...touchButton} testID="garmin-log-toggle" mode="outlined" onPress={() => setOpen(!open)}>{open ? 'Hide log' : 'Show log'}</Button>
        <Button {...touchButton} testID="garmin-log-share" mode="outlined" disabled={busy} onPress={share}>Share log</Button>
        <Button {...touchButton} testID="garmin-log-clear" mode="outlined" onPress={clear}>Clear log</Button>
      </View>
      {open && (
        <View testID="garmin-log" style={{ gap: 4 }}>
          {lines.length > LOG_LINES_SHOWN && <Text variant="bodySmall">{`Showing the latest ${LOG_LINES_SHOWN} of ${lines.length} entries. Share the log for all of them.`}</Text>}
          <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled>
            <Text testID="garmin-log-text" selectable variant="bodySmall" style={{ fontFamily: Platform.OS === 'android' ? 'monospace' : 'Courier' }}>
              {shown.length > 0 ? shown.join('\n') : 'No entries yet. Connect or sync, then look again.'}
            </Text>
          </ScrollView>
        </View>
      )}
    </>
  );
}
