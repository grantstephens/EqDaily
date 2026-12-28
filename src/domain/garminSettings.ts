import { parseRfc3339, tryParseDate, type JournalDate } from './date';
import { GARMIN_DEFAULT_TOGGLES, GARMIN_GROUPS, GARMIN_TOGGLES, type GarminGroup, type GarminToggle } from './garminMetrics';

export interface GarminSettings {
  metrics: Record<GarminToggle, boolean>;
  autoSync: boolean;
  lastAutoDate: JournalDate | null; // local date of the last SETTLED auto-sync (see syncSettled)
  lastOkAt: string | null;          // RFC3339 UTC of the last sync that delivered data (see syncDelivered)
  needsKey: boolean;                // the last token call was rejected (401/403)
  backfill: GarminGroup[];          // groups owed a full fetch because one of their metrics was switched on
}

export function defaultGarminSettings(): GarminSettings {
  return { metrics: { ...GARMIN_DEFAULT_TOGGLES }, autoSync: true, lastAutoDate: null, lastOkAt: null, needsKey: false, backfill: [] };
}

/**
 * parseGarminSettings reads the persisted JSON. Total: unknown input → defaults; each field is validated
 * independently (a bad field falls back to its default, the rest survive); unknown fields — including a stray
 * "key" — are dropped, so it can never round-trip a secret.
 */
export function parseGarminSettings(raw: unknown): GarminSettings {
  const s = defaultGarminSettings();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return s;
  const r = raw as Record<string, unknown>;
  const m = r.metrics;
  if (typeof m === 'object' && m !== null && !Array.isArray(m)) {
    for (const t of GARMIN_TOGGLES) {
      const v = (m as Record<string, unknown>)[t];
      if (typeof v === 'boolean') s.metrics[t] = v;
    }
  }
  if (typeof r.autoSync === 'boolean') s.autoSync = r.autoSync;
  if (typeof r.lastAutoDate === 'string') s.lastAutoDate = tryParseDate(r.lastAutoDate);
  if (typeof r.lastOkAt === 'string') s.lastOkAt = parseRfc3339(r.lastOkAt);
  if (typeof r.needsKey === 'boolean') s.needsKey = r.needsKey;
  const b = r.backfill;
  if (Array.isArray(b)) s.backfill = GARMIN_GROUPS.filter((g) => b.includes(g));
  return s;
}

/** normalizeGarminKey trims; returns null when empty, containing whitespace, > 512 chars, or not starting with 'GCDC_'. */
export function normalizeGarminKey(raw: string): string | null {
  const k = raw.trim();
  return k.length > 0 && k.length <= 512 && !/\s/.test(k) && k.startsWith('GCDC_') ? k : null;
}
