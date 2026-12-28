import { today } from '../domain/date';
import { enabledMetrics, groupsForToggles, type GarminGroup, type GarminRow, type GarminToggle } from '../domain/garminMetrics';
import { parseGroup } from '../domain/garminParse';
import { chunkDays, chunkRange, endpointPath, GARMIN_ENDPOINTS, planWindows } from '../domain/garminPlan';
import type { GarminFailureKind, SyncOutcome } from '../domain/garminSync';
import type { Store } from '../domain/store';
import { GarminError, type GarminClient } from './client';

export interface SyncDeps { store: Store; client: GarminClient; now: () => Date }

/**
 * runGarminSync performs one routine sync for the enabled toggles. Never rejects: store/client errors
 * become outcome fields. Groups run sequentially and each commits atomically. Groups in `backfill` fetch the
 * full window whatever their watermark says.
 */
export async function runGarminSync(
  deps: SyncDeps, toggles: Record<GarminToggle, boolean>, backfill: readonly GarminGroup[] = [],
): Promise<SyncOutcome> {
  const outcome: SyncOutcome = { ran: false, groupsOk: [], groupsFailed: [], aborted: null, rowsWritten: 0 };
  const groups = groupsForToggles(toggles);
  if (groups.length === 0) return { ...outcome, skippedReason: 'nothing_enabled' };
  outcome.ran = true;
  try {
    const day = today(deps.now());
    const enabled = enabledMetrics(toggles);
    const windows = planWindows({ today: day, groups, enabled, state: await deps.store.garminSyncState(), backfill });
    for (const group of groups) {
      const window = windows[group]!;
      const spec = GARMIN_ENDPOINTS[group];
      const rows: GarminRow[] = [];
      try {
        for (const chunk of chunkRange(window, chunkDays(spec))) {
          const body = await deps.client.getJson(endpointPath(spec, chunk));
          for (const r of parseGroup(group, body, { today: day })) {
            if (enabled.has(r.metric) && r.date >= chunk.from && r.date <= chunk.to) rows.push(r);
          }
        }
      } catch (e) {
        const kind: GarminFailureKind = e instanceof GarminError ? e.kind : 'bad_response';
        if (kind === 'auth' || kind === 'rate' || kind === 'network') { outcome.aborted = kind; return outcome; }
        outcome.groupsFailed.push({ group, kind });
        continue;
      }
      await deps.store.applyGarminFetch({ group, through: day, rows });
      outcome.groupsOk.push(group);
      outcome.rowsWritten += rows.length;
    }
  } catch {
    outcome.aborted = 'storage';
  }
  return outcome;
}
