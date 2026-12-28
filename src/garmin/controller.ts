import { toRfc3339Utc, today } from '../domain/date';
import { groupsOfToggle, type GarminToggle } from '../domain/garminMetrics';
import { defaultGarminSettings, normalizeGarminKey, type GarminSettings } from '../domain/garminSettings';
import { describeFailure, syncDelivered, syncSettled, type GarminFailureKind, type SyncOutcome } from '../domain/garminSync';
import { AUTO_SYNC_DELAY_MS, shouldAutoSync, type DayProgress } from '../domain/garminTrigger';
import type { Store } from '../domain/store';
import { GarminError, type GarminClient } from './client';
import { runGarminSync } from './sync';

/** An immutable snapshot: a NEW object on every change, so useSyncExternalStore can compare by reference. */
export interface GarminSnapshot {
  loaded: boolean;                       // init() finished
  connected: boolean;                    // a key is stored
  syncing: boolean;
  lastFailure: GarminFailureKind | null; // of the last attempt; null once it settled and delivered data
  failedGroups: SyncOutcome['groupsFailed']; // data types the last finished run could not fetch
  dataVersion: number;                   // +1 whenever stored Garmin rows may have changed or which metrics are visible
  settings: GarminSettings;
}

export type ConnectResult =
  | { ok: true; outcome: SyncOutcome }
  | { ok: false; kind: 'invalid_format' | GarminFailureKind; message: string };

export interface GarminControllerDeps {
  store: Store;
  key: { get(): Promise<string | null>; set(k: string): Promise<void>; clear(): Promise<void> };
  prefs: { load(): Promise<GarminSettings>; save(s: GarminSettings): Promise<void> };
  client: GarminClient;
  now: () => Date;
  schedule: (fn: () => void, ms: number) => { cancel(): void };
}

export interface GarminController {
  init(): Promise<void>;                              // load prefs, read key presence; idempotent
  subscribe(listener: () => void): () => void;
  snapshot(): GarminSnapshot;
  setToggle(toggle: GarminToggle, on: boolean): Promise<void>;
  setAutoSync(on: boolean): Promise<void>;
  connect(rawKey: string): Promise<ConnectResult>;    // verify → store key → first sync; never stores a bad key
  syncNow(): Promise<SyncOutcome>;                    // coalesces; never rejects
  disconnect(): Promise<void>;                        // deletes the key + token cache; keeps prefs and data
  wipeData(): Promise<void>;                          // store.wipeGarminData(); dataVersion++
  dayProgress(p: DayProgress): void;                  // Today calls this after each successful answer save
}

const NOT_CONNECTED: SyncOutcome = { ran: false, skippedReason: 'not_connected', groupsOk: [], groupsFailed: [], aborted: null, rowsWritten: 0 };

export function createGarminController(deps: GarminControllerDeps): GarminController {
  let snap: GarminSnapshot = {
    loaded: false, connected: false, syncing: false, lastFailure: null, failedGroups: [], dataVersion: 0, settings: defaultGarminSettings(),
  };
  const listeners = new Set<() => void>();
  let inflight: Promise<SyncOutcome> | null = null;
  let timer: { cancel(): void } | null = null;
  let initPromise: Promise<void> | null = null;

  const set = (patch: Partial<GarminSnapshot>) => {
    snap = { ...snap, ...patch };
    for (const l of [...listeners]) l();
  };

  /** persist saves prefs, tolerating failure: the in-memory snapshot stays authoritative for this run. */
  const persist = async (settings: GarminSettings) => {
    try { await deps.prefs.save(settings); } catch { /* the snapshot is still updated */ }
  };

  const cancelTimer = () => { timer?.cancel(); timer = null; };

  /** execute is one run; never rejects. */
  async function execute(): Promise<SyncOutcome> {
    if (!snap.connected) return NOT_CONNECTED;
    set({ syncing: true });
    const { metrics, backfill } = snap.settings;
    let outcome: SyncOutcome;
    try {
      outcome = await runGarminSync({ store: deps.store, client: deps.client, now: deps.now }, metrics, backfill);
    } catch {
      outcome = { ran: true, groupsOk: [], groupsFailed: [], aborted: 'storage', rowsWritten: 0 };
    }
    // Disconnected mid-run: the run failing for lack of a key says nothing about the key.
    if (!snap.connected) {
      set({ syncing: false, dataVersion: snap.dataVersion + 1 });
      return outcome;
    }
    const delivered = syncDelivered(outcome);
    const settings: GarminSettings = { ...snap.settings };
    // A metric switched on during the run was not part of it, so its groups are still owed their backfill.
    if (settings.backfill === backfill) settings.backfill = backfill.filter((g) => !outcome.groupsOk.includes(g));
    if (delivered) {
      settings.lastOkAt = toRfc3339Utc(deps.now());
      settings.needsKey = false;
    } else if (outcome.aborted === 'auth') {
      settings.needsKey = true;
    }
    await persist(settings);
    set({
      syncing: false, settings, dataVersion: snap.dataVersion + 1,
      lastFailure: delivered && syncSettled(outcome) ? null : (outcome.aborted ?? outcome.groupsFailed[0]?.kind ?? null),
      failedGroups: outcome.aborted === null ? outcome.groupsFailed : [],
    });
    return outcome;
  }

  /** start joins a run already in flight instead of duplicating it. */
  const start = (): Promise<SyncOutcome> => (inflight ??= execute().finally(() => { inflight = null; }));

  async function runAuto(): Promise<void> {
    const day = today(deps.now());
    const outcome = await start();
    if (syncSettled(outcome) && snap.settings.lastAutoDate !== day) {
      const settings = { ...snap.settings, lastAutoDate: day };
      await persist(settings);
      set({ settings });
    }
  }

  async function saveSettings(next: GarminSettings, bumpData: boolean): Promise<void> {
    await deps.prefs.save(next); // a failure rejects and leaves the snapshot unchanged
    set(bumpData ? { settings: next, dataVersion: snap.dataVersion + 1 } : { settings: next });
  }

  return {
    init() {
      initPromise ??= (async () => {
        let settings = defaultGarminSettings();
        let key: string | null = null;
        try { [settings, key] = await Promise.all([deps.prefs.load(), deps.key.get()]); } catch { /* defaults: not connected */ }
        set({ loaded: true, connected: key !== null, settings });
      })();
      return initPromise;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    snapshot: () => snap,

    setToggle: (toggle, on) => {
      const s = snap.settings;
      // A group's watermark says nothing about a metric that was off while it advanced.
      const backfill = on ? [...new Set([...s.backfill, ...groupsOfToggle(toggle)])] : s.backfill;
      return saveSettings({ ...s, metrics: { ...s.metrics, [toggle]: on }, backfill }, true);
    },

    setAutoSync: (on) => saveSettings({ ...snap.settings, autoSync: on }, false),

    async connect(rawKey) {
      const key = normalizeGarminKey(rawKey);
      if (key === null) {
        return { ok: false, kind: 'invalid_format', message: "That doesn't look like a Garmin key. It starts with GCDC_ and has no spaces." };
      }
      try {
        await deps.client.verifyKey(key);
      } catch (e) {
        const kind: GarminFailureKind = e instanceof GarminError ? e.kind : 'network';
        return { ok: false, kind, message: kind === 'auth' ? "Garmin didn't accept this key. It may be wrong, expired or deleted." : describeFailure(kind) };
      }
      try {
        await deps.key.set(key);
      } catch {
        return { ok: false, kind: 'storage', message: "Couldn't save the key on this device." };
      }
      const settings = { ...snap.settings, needsKey: false };
      await persist(settings);
      set({ connected: true, settings, lastFailure: null, failedGroups: [] });
      return { ok: true, outcome: await start() };
    },

    syncNow() {
      cancelTimer();
      return start();
    },

    async disconnect() {
      cancelTimer();
      await deps.key.clear();
      deps.client.forgetToken();
      const settings = { ...snap.settings, needsKey: false };
      await persist(settings);
      set({ connected: false, lastFailure: null, failedGroups: [], settings });
    },

    async wipeData() {
      // A run in flight would write its rows back after the wipe.
      await inflight;
      await deps.store.wipeGarminData();
      set({ dataVersion: snap.dataVersion + 1 });
    },

    dayProgress(p) {
      // Cleared every answer for today: nothing to sync for yet, and a pending sync is dropped.
      if (p.date === p.todayDate && p.answered === 0) { cancelTimer(); return; }
      if (timer !== null) return;
      const eligible = shouldAutoSync({
        ...p, connected: snap.connected, autoSync: snap.settings.autoSync,
        needsKey: snap.settings.needsKey, lastAutoDate: snap.settings.lastAutoDate,
      });
      if (!eligible) return;
      timer = deps.schedule(() => { timer = null; void runAuto(); }, AUTO_SYNC_DELAY_MS);
    },
  };
}
