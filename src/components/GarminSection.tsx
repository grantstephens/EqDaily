import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Divider, Switch, Text, TextInput } from 'react-native-paper';

import {
  GARMIN_TOGGLES, GARMIN_TOGGLE_LABELS, type GarminToggle,
} from '../domain/garminMetrics';
import { formatSyncedAt } from '../domain/garminFormat';
import { describeFailure, describeGroupFailures, describeOutcome } from '../domain/garminSync';
import { useGarmin } from '../GarminContext';
import { confirm, notify } from '../platform/confirm';
import { useTracker } from '../TrackerContext';
import { touchButton } from './touch';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const DISCLOSURE =
  'Garmin sync is optional and off until you connect. When connected, EqDaily asks Garmin ' +
  '(personal.connectapi.garmin.com) for the wellness numbers you switch on below, using your personal key. It ' +
  'sends only that key and the dates it wants — never your questions or answers. Garmin data is stored only on ' +
  'this device, and is part of the backups you export. Disconnect any time.';

/** The whole Settings → Garmin section: connect, replace key, metric switches, sync now, disconnect, delete data. */
export function GarminSection() {
  const g = useGarmin();
  const { store, revision } = useTracker();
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
  }, [store, g?.controller, dataVersion, revision]);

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

  const deleteData = async (n: number) => {
    try {
      if (!(await confirm(
        'Delete Garmin data?',
        `EqDaily will delete its Garmin data for ${plural(n, 'day')} from this device.${snapshot.connected ? ' The next sync fetches the last 30 days again.' : ''}`,
      ))) return;
      await controller.wipeData();
    } catch (e) {
      await notify('Could not delete Garmin data', message(e));
    }
  };

  const failure = snapshot.failedGroups.length > 0 ? describeGroupFailures(snapshot.failedGroups)
    : snapshot.lastFailure !== null ? describeFailure(snapshot.lastFailure) : null;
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
          {failure !== null && !s.needsKey && <Text testID="garmin-failure">{failure}</Text>}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ flex: 1 }}>Auto-sync when I start answering today's questions</Text>
            <Switch
              testID="garmin-autosync" accessibilityLabel="Auto-sync when I start answering today's questions"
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
          <Text variant="bodySmall">Garmin data is part of the backups you export, so a restore brings it back; the next sync tops up the last 30 days.</Text>
        </>
      )}

      {days !== null && (snapshot.connected || days > 0) && (
        <Text testID="garmin-days">{`Garmin data on this device: ${plural(days, 'day')}`}</Text>
      )}
      {days !== null && days > 0 && (
        <Button {...touchButton} testID="garmin-delete-data" mode="outlined" onPress={() => deleteData(days)}>Delete Garmin data</Button>
      )}
    </>
  );
}
