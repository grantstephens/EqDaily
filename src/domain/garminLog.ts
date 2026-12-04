import { toRfc3339Utc } from './date';
import { GARMIN_TOGGLE_LABELS, GARMIN_TOGGLES } from './garminMetrics';
import type { GarminSettings } from './garminSettings';

/**
 * The Garmin sync log: plain text lines a person can read and send. It exists so a failure like "Garmin sent
 * something EqDaily didn't understand" can be diagnosed. It holds request paths (dates only), HTTP statuses, timings and
 * response SHAPES (field names, counts). Never the key, a token, a header, or any value from a response body.
 */

export const MAX_LOG_LINES = 400;
const MAX_LINE_CHARS = 400;

/** A Garmin token is a bare JWT: three dot-separated base64url parts. */
export const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

const REDACTIONS: [RegExp, string][] = [
  [/GCDC_[^\s"'<>,;]+/g, 'GCDC_<redacted>'],
  [/\b(ApiKey|Bearer)\s+\S+/gi, '$1 <redacted>'],
  [/[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '<jwt>'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>'],
];

/** redact strips anything key-, token- or id-shaped, squeezes whitespace, and cuts to `max` characters. */
export function redact(text: string, max = 200): string {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

const MAX_KEYS = 12;

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `array(${v.length})`;
  return typeof v;
}

/** objectShape lists an object's keys and the TYPE of each value: `{a:number,b:array(3)}`. Never a value. */
function objectShape(o: Record<string, unknown>): string {
  const keys = Object.keys(o);
  const shown = keys.slice(0, MAX_KEYS).map((k) => `${k}:${typeOf(o[k])}`);
  return `{${shown.join(',')}${keys.length > MAX_KEYS ? `,…+${keys.length - MAX_KEYS}` : ''}}`;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * describeShape says what a successful response body looks like without repeating any of it: an array's
 * length and its first item's field names, an object's field names, or why it is not JSON at all.
 */
export function describeShape(text: string): string {
  const t = text.trim();
  if (t === '') return 'empty body';
  let v: unknown;
  try {
    v = JSON.parse(t);
  } catch {
    return /^[{[]/.test(t)
      ? `invalid JSON, ${t.length} bytes`
      : `not JSON, ${t.length} bytes, starts: ${JSON.stringify(redact(t.slice(0, 40), 40))}`;
  }
  if (Array.isArray(v)) return v.length > 0 && isObject(v[0]) ? `array(${v.length}) of ${objectShape(v[0])}` : `array(${v.length})`;
  if (isObject(v)) return objectShape(v);
  return typeOf(v);
}

/** describeResponse is the note on a request line: the shape of a good body, or the redacted text of an error. */
export function describeResponse(status: number, text: string, tokenCall: boolean): string {
  if (tokenCall && status === 200) {
    const t = text.trim();
    return JWT_SHAPE.test(t) ? `token ${t.length} chars, jwt-shaped` : `token ${t.length} chars, NOT jwt-shaped (${describeShape(text)})`;
  }
  if (status === 204) return 'no content';
  if (status >= 200 && status < 300) return describeShape(text);
  const body = text.trim();
  return body === '' ? 'empty error body' : `error body: ${redact(body)}`;
}

export interface HttpLine { method: string; path: string; status: number | null; ms: number; note: string }

/** httpLine: `http GET /x?startDate=a -> 404 120ms: error body: …`; a request that never got a reply says ERR. */
export function httpLine(r: HttpLine): string {
  return `http ${r.method} ${r.path} -> ${r.status ?? 'ERR'} ${Math.max(0, Math.round(r.ms))}ms: ${r.note}`;
}

/** stampLine prefixes the UTC time and caps the line, so one odd message cannot flood the log. */
export function stampLine(at: Date, text: string): string {
  const line = `${toRfc3339Utc(at)} ${text.replace(/\s+/g, ' ')}`;
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
}

/** appendLines adds to the end and drops the oldest beyond `max`. */
export function appendLines(existing: readonly string[], added: readonly string[], max = MAX_LOG_LINES): string[] {
  const all = [...existing, ...added];
  return all.length > max ? all.slice(all.length - max) : all;
}

export interface LogExportInfo { generatedAt: Date; platform: string; connected: boolean; settings: GarminSettings }

/** buildLogExport is the text a person sends: a short header about the setup, then the log. */
export function buildLogExport(info: LogExportInfo, lines: readonly string[]): string {
  const on = GARMIN_TOGGLES.filter((t) => info.settings.metrics[t]).map((t) => GARMIN_TOGGLE_LABELS[t]);
  const header = [
    'EqDaily Garmin sync log',
    `Generated ${toRfc3339Utc(info.generatedAt)}`,
    `Platform: ${info.platform}`,
    `Connected: ${info.connected ? 'yes' : 'no'}; key needs replacing: ${info.settings.needsKey ? 'yes' : 'no'}; auto-sync: ${info.settings.autoSync ? 'on' : 'off'}`,
    `Last good sync: ${info.settings.lastOkAt ?? 'never'}`,
    `Metrics on: ${on.length > 0 ? on.join(', ') : 'none'}`,
    'This log holds request paths, HTTP status codes, timings and the field names/counts of responses.',
    'It never holds your key, any token, or any value from your Garmin data.',
    '---',
  ];
  return [...header, ...(lines.length > 0 ? lines : ['(no entries yet)'])].join('\n') + '\n';
}
