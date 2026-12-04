import { today } from '../domain/date';
import { enabledMetrics, groupsForToggles, type GarminRow, type GarminToggle } from '../domain/garminMetrics';
import { parseGroup } from '../domain/garminParse';
import { redact } from '../domain/garminLog';
import { chunkDays, chunkRange, endpointPath, GARMIN_ENDPOINTS, planWindows } from '../domain/garminPlan';
import type { GarminFailureKind, SyncOutcome } from '../domain/garminSync';
import type { Store } from '../domain/store';
import { GarminError, type GarminClient } from './client';

export interface SyncDeps { store: Store; client: GarminClient; now: () => Date; log?: (text: string) => void }

const describeError = (e: unknown): string => redact(e instanceof Error ? `${e.name}: ${e.message}` : String(e), 160);

/**
 * runGarminSync performs one routine sync for the enabled toggles. Never rejects: store/client errors
 * become outcome fields. Groups run sequentially and each commits atomically.
 */
export async function runGarminSync(deps: SyncDeps, toggles: Record<GarminToggle, boolean>): Promise<SyncOutcome> {
  const outcome: SyncOutcome = { ran: false, groupsOk: [], groupsFailed: [], aborted: null, rowsWritten: 0 };
  const log = (text: string) => deps.log?.(text);
  const groups = groupsForToggles(toggles);
  if (groups.length === 0) {
    log('sync: nothing enabled, nothing to do');
    return { ...outcome, skippedReason: 'nothing_enabled' };
  }
  outcome.ran = true;
  try {
    const day = today(deps.now());
    const enabled = enabledMetrics(toggles);
    log(`sync: begin, today=${day}, groups=${groups.join(',')}`);
    const windows = planWindows({ today: day, groups, enabled, state: await deps.store.garminSyncState() });
    for (const group of groups) {
      const window = windows[group]!;
      const spec = GARMIN_ENDPOINTS[group];
      const rows: GarminRow[] = [];
      let requests = 0;
      let sawContent = false;
      try {
        for (const chunk of chunkRange(window, chunkDays(spec))) {
          requests++;
          const body = await deps.client.getJson(endpointPath(spec, chunk));
          if (body !== null && !(Array.isArray(body) && body.length === 0)) sawContent = true;
          for (const r of parseGroup(group, body, { today: day })) {
            if (enabled.has(r.metric) && r.date >= chunk.from && r.date <= chunk.to) rows.push(r);
          }
        }
      } catch (e) {
        const kind: GarminFailureKind = e instanceof GarminError ? e.kind : 'bad_response';
        const detail = e instanceof GarminError ? (e.status ? ` http=${e.status}` : '') : ` internal error: ${describeError(e)}`;
        log(`group ${group} [${window.from}..${window.to}]: FAILED ${kind}${detail} after ${requests} request(s)`);
        if (kind === 'auth' || kind === 'rate' || kind === 'network') { outcome.aborted = kind; break; }
        outcome.groupsFailed.push({ group, kind });
        continue;
      }
      await deps.store.applyGarminFetch({ group, through: day, rows });
      outcome.groupsOk.push(group);
      outcome.rowsWritten += rows.length;
      const warn = sawContent && rows.length === 0 ? ' WARN: the response had content but no rows could be read from it (field names may have changed)' : '';
      log(`group ${group} [${window.from}..${window.to}]: ok, ${requests} request(s), ${rows.length} rows${warn}`);
    }
  } catch (e) {
    outcome.aborted = 'storage';
    log(`sync: storage error: ${describeError(e)}`);
  }
  log(`sync: end, ${outcome.groupsOk.length} ok, ${outcome.groupsFailed.length} failed${outcome.aborted ? `, aborted (${outcome.aborted})` : ''}, ${outcome.rowsWritten} rows written`);
  return outcome;
}
