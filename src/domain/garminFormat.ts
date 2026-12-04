import { displayDate, today } from './date';
import {
  GARMIN_TOGGLES, GARMIN_TOGGLE_LABELS, type GarminMetric, type GarminRow, type GarminToggle,
} from './garminMetrics';

/** groupThousands rounds and groups: 6120 → '6,120'. No Intl: Hermes' ICU footprint varies. */
export const groupThousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** formatDuration rounds first, so 59.6 minutes is '1h 00m', never '0h 60m'. */
export const formatDuration = (minutes: number): string => {
  const t = Math.round(minutes);
  const h = Math.floor(t / 60);
  const m = t % 60;
  return h === 0 ? `${m}m` : `${h}h ${String(m).padStart(2, '0')}m`;
};

export interface GarminLine { toggle: GarminToggle; label: string; text: string; partial: boolean }

/**
 * todayLines builds the card for one day from that day's rows. Toggle order; a toggle with no usable
 * row, or switched off, yields no line. partial = any used row has complete=false; then text gets ' (so far)'.
 */
export function todayLines(rows: readonly GarminRow[], toggles: Record<GarminToggle, boolean>): GarminLine[] {
  const by = new Map<GarminMetric, GarminRow>(rows.map((r) => [r.metric, r]));
  const lines: GarminLine[] = [];
  for (const toggle of GARMIN_TOGGLES) {
    if (!toggles[toggle]) continue;
    const used: GarminRow[] = [];
    const get = (m: GarminMetric): number | null => {
      const r = by.get(m);
      if (r === undefined) return null;
      used.push(r);
      return r.value;
    };
    const text = lineText(toggle, get);
    if (text === null) continue;
    const partial = used.some((r) => !r.complete);
    lines.push({
      toggle, label: GARMIN_TOGGLE_LABELS[toggle], text: partial ? `${text} (so far)` : text, partial,
    });
  }
  return lines;
}

function lineText(toggle: GarminToggle, get: (m: GarminMetric) => number | null): string | null {
  const joined = (parts: (string | null)[]): string | null => {
    const p = parts.filter((x): x is string => x !== null);
    return p.length > 0 ? p.join(' · ') : null;
  };
  const labelled = (label: string, v: number | null, fmt: (n: number) => string): string | null =>
    v === null ? null : `${label} ${fmt(v)}`;
  switch (toggle) {
    case 'sleep': {
      const total = get('sleep_min');
      if (total === null) return null;
      const stages = [labelled('deep', get('sleep_deep_min'), formatDuration), labelled('light', get('sleep_light_min'), formatDuration),
        labelled('REM', get('sleep_rem_min'), formatDuration), labelled('awake', get('sleep_awake_min'), formatDuration)]
        .filter((x): x is string => x !== null);
      const score = get('sleep_quality');
      return formatDuration(total) + (stages.length > 0 ? ` (${stages.join(', ')})` : '') + (score !== null ? ` · score ${Math.round(score)}` : '');
    }
    case 'restingHr': {
      const v = get('resting_hr');
      return v === null ? null : `${Math.round(v)} bpm`;
    }
    case 'hrv': {
      const v = get('hrv_night');
      return v === null ? null : `${Math.round(v)} ms`;
    }
    case 'steps': {
      const v = get('steps');
      if (v === null) return null;
      const goal = get('step_goal');
      return groupThousands(v) + (goal === null ? '' : ` of ${groupThousands(goal)}`);
    }
    case 'stress':
      return joined([labelled('avg', get('stress_avg'), (n) => String(Math.round(n))), labelled('max', get('stress_max'), (n) => String(Math.round(n)))]);
    case 'bodyBattery':
      return joined([labelled('charged', get('bb_charged'), (n) => String(Math.round(n))), labelled('drained', get('bb_drained'), (n) => String(Math.round(n)))]);
    case 'spo2': {
      const v = get('spo2_avg');
      return v === null ? null : `${Math.round(v)}%`;
    }
    case 'weight': {
      const w = get('weight_kg');
      const fat = get('body_fat_pct');
      return joined([w === null ? null : `${w.toFixed(1)} kg`, fat === null ? null : `body fat ${fat.toFixed(1)}%`]);
    }
    case 'hydration': {
      const v = get('hydration_ml');
      if (v === null) return null;
      const goal = get('hydration_goal_ml');
      return `${groupThousands(v)} ml` + (goal === null ? '' : ` of ${groupThousands(goal)} ml`);
    }
  }
}

/** formatSyncedAt('2026-12-04T02:42:00Z') → 'Thu 3 Dec 2026 18:42' in the device's local time. */
export function formatSyncedAt(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${displayDate(today(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
