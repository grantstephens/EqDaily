import { toRfc3339Utc, today } from '../domain/date';
import { redact } from '../domain/garminLog';
import type { GarminToggle } from '../domain/garminMetrics';
import { defaultGarminSettings, normalizeGarminKey, type GarminSettings } from '../domain/garminSettings';
import { describeFailure, syncSucceeded, type GarminFailureKind, type SyncOutcome } from '../domain/garminSync';
import { AUTO_SYNC_DELAY_MS, shouldAutoSync, type DayProgress } from '../domain/garminTrigger';
import type { Store } from '../domain/store';
import { GarminError, type GarminClient } from './client';
import { runGarminSync } from './sync';
import type { GarminLogger } from './log';

/** An immutable snapshot: a NEW object on every change, so useSyncExternalStore can compare by reference. */
export interface GarminSnapshot {
  loaded: boolean;                       // init() finished
  connected: boolean;                    // a key is stored
  syncing: boolean;
  lastFailure: GarminFailureKind | null; // of the last attempt; cleared by a fully successful sync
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
  logger: GarminLogger;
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
  logLines(): Promise<string[]>;                      // the kept log lines, oldest first
  clearLog(): Promise<void>;
}

type SyncReason = 'auto' | 'manual' | 'connect';

const NOT_CONNECTED: SyncOutcome = { ran: false, skippedReason: 'not_connected', groupsOk: [], groupsFailed: [], aborted: null, rowsWritten: 0 };

export function createGarminController(deps: GarminControllerDeps): GarminController {
  let snap: GarminSnapshot = {
    loaded: false, connected: false, syncing: false, lastFailure: null, dataVersion: 0, settings: defaultGarminSettings(),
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
  async function execute(reason: SyncReason): Promise<SyncOutcome> {
    if (!snap.connected) return NOT_CONNECTED;
    set({ syncing: true });
    deps.logger.log(`${reason} sync requested`);
    let outcome: SyncOutcome;
    try {
      outcome = await runGarminSync({ store: deps.store, client: deps.client, now: deps.now, log: (t) => deps.logger.log(t) }, snap.settings.metrics);
    } catch (e) {
      deps.logger.log(`sync: unexpected failure: ${redact(e instanceof Error ? `${e.name}: ${e.message}` : String(e), 160)}`);
      outcome = { ran: true, groupsOk: [], groupsFailed: [], aborted: 'storage', rowsWritten: 0 };
    }
    const ok = syncSucceeded(outcome);
    const settings: GarminSettings = ok
      ? { ...snap.settings, lastOkAt: toRfc3339Utc(deps.now()), needsKey: false }
      : outcome.aborted === 'auth' ? { ...snap.settings, needsKey: true } : snap.settings;
    await persist(settings);
    set({
      syncing: false, settings, dataVersion: snap.dataVersion + 1,
      lastFailure: !outcome.ran || ok ? null : (outcome.aborted ?? outcome.groupsFailed[0]?.kind ?? null),
    });
    return outcome;
  }

  /** start joins a run already in flight instead of duplicating it. */
  const start = (reason: SyncReason): Promise<SyncOutcome> => (inflight ??= execute(reason).finally(() => { inflight = null; }));

  async function runAuto(): Promise<void> {
    const day = today(deps.now());
    const outcome = await start('auto');
    if (syncSucceeded(outcome) && snap.settings.lastAutoDate !== day) {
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
        deps.logger.log(`app: ready, connected=${key !== null}, needsKey=${settings.needsKey}, autoSync=${settings.autoSync}`);
        set({ loaded: true, connected: key !== null, settings });
      })();
      return initPromise;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    snapshot: () => snap,

    setToggle: (toggle, on) => saveSettings({ ...snap.settings, metrics: { ...snap.settings.metrics, [toggle]: on } }, true),

    setAutoSync: (on) => saveSettings({ ...snap.settings, autoSync: on }, false),

    async connect(rawKey) {
      const key = normalizeGarminKey(rawKey);
      if (key === null) {
        deps.logger.log('connect: rejected, the pasted text is not shaped like a Garmin key');
        return { ok: false, kind: 'invalid_format', message: "That doesn't look like a Garmin key. It starts with GCDC_ and has no spaces." };
      }
      try {
        await deps.client.verifyKey(key);
      } catch (e) {
        const kind: GarminFailureKind = e instanceof GarminError ? e.kind : 'network';
        deps.logger.log(`connect: key check failed (${kind}${e instanceof GarminError && e.status ? ` http=${e.status}` : ''})`);
        return { ok: false, kind, message: kind === 'auth' ? "Garmin didn't accept this key. It may be wrong, expired or deleted." : describeFailure(kind) };
      }
      try {
        await deps.key.set(key);
      } catch {
        deps.logger.log('connect: Garmin accepted the key but it could not be saved on this device');
        return { ok: false, kind: 'storage', message: "Couldn't save the key on this device." };
      }
      const settings = { ...snap.settings, needsKey: false };
      await persist(settings);
      set({ connected: true, settings, lastFailure: null });
      deps.logger.log('connect: key accepted and stored');
      return { ok: true, outcome: await start('connect') };
    },

    syncNow() {
      cancelTimer();
      return start('manual');
    },

    async disconnect() {
      cancelTimer();
      await deps.key.clear();
      deps.client.forgetToken();
      deps.logger.log('disconnect: key deleted from this device');
      const settings = { ...snap.settings, needsKey: false };
      await persist(settings);
      set({ connected: false, lastFailure: null, settings });
    },

    async wipeData() {
      await deps.store.wipeGarminData();
      set({ dataVersion: snap.dataVersion + 1 });
    },

    dayProgress(p) {
      if (p.date === p.todayDate && !p.nowComplete) { cancelTimer(); return; }
      if (timer !== null) return;
      const eligible = shouldAutoSync({
        ...p, connected: snap.connected, autoSync: snap.settings.autoSync,
        needsKey: snap.settings.needsKey, lastAutoDate: snap.settings.lastAutoDate,
      });
      if (!eligible) return;
      timer = deps.schedule(() => { timer = null; void runAuto(); }, AUTO_SYNC_DELAY_MS);
    },

    logLines: () => deps.logger.lines(),

    clearLog: () => deps.logger.clear(),
  };
}
