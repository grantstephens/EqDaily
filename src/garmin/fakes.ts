import { GARMIN_ENDPOINTS } from '../domain/garminPlan';
import type { GarminGroup } from '../domain/garminMetrics';
import { TOKEN_PATH, type FetchLike } from './client';
import { createGarminLogger, type GarminLogger } from './log';

export const JWT = 'aaa.bbb.ccc';
export interface FakeResponse { status: number; body?: string; headers?: Record<string, string> }
export interface FakeCall { url: string; method: 'GET' | 'POST'; headers: Record<string, string> }
export const ok = (body: unknown): FakeResponse => ({ status: 200, body: JSON.stringify(body) });
export const empty = (): FakeResponse => ({ status: 204 });
export const tokenOk = (): FakeResponse => ({ status: 200, body: JWT });

/** fakeFetch routes every call through `route`; an Error return makes fetch reject (network failure). */
export function fakeFetch(route: (call: FakeCall, n: number) => FakeResponse | Error): { fetch: FetchLike; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: FakeCall = { url, method: init.method, headers: { ...init.headers } };
    calls.push(call);
    const r = route(call, calls.length);
    if (r instanceof Error) throw r;
    return { status: r.status, text: async () => r.body ?? '', headers: { get: (n) => r.headers?.[n] ?? r.headers?.[n.toLowerCase()] ?? null } };
  };
  return { fetch, calls };
}

/** A clock that only moves when sleep() is called or advance() is. */
export function fakeTime(start = Date.UTC(2026, 11, 3, 12, 0, 0)) {
  let t = start;
  const slept: number[] = [];
  return {
    now: () => t, slept,
    sleep: async (ms: number) => { slept.push(ms); t += ms; },
    advance: (ms: number) => { t += ms; },
  };
}

/**
 * garminRoute answers the token call and, per group, the group's endpoint (matched by its path). Groups
 * not in `bodies` answer 204 (an empty day). Every chunk of a group gets the same response.
 */
export function garminRoute(bodies: Partial<Record<GarminGroup, FakeResponse | Error>>) {
  return (call: FakeCall): FakeResponse | Error => {
    if (call.url.endsWith(TOKEN_PATH)) return tokenOk();
    for (const g of Object.keys(GARMIN_ENDPOINTS) as GarminGroup[]) {
      if (call.url.includes(GARMIN_ENDPOINTS[g].path)) return bodies[g] ?? empty();
    }
    return { status: 404 };
  };
}

/** A timer the test fires by hand. */
export function fakeScheduler() {
  let pending: { fn: () => void; ms: number } | null = null;
  return {
    schedule: (fn: () => void, ms: number) => { const mine = { fn, ms }; pending = mine; return { cancel: () => { if (pending === mine) pending = null; } }; },
    pending: () => pending,
    fire: () => { const p = pending; pending = null; p?.fn(); },
  };
}

/** A real logger over an in-memory sink. `stored()` is what would be on disk; `failWrites` makes the sink reject. */
export function fakeLogger(now: () => Date = () => new Date(Date.UTC(2026, 11, 3, 12, 0, 0))): { logger: GarminLogger; stored: () => string; failWrites: { on: boolean } } {
  const box = { text: '' };
  const failWrites = { on: false };
  const logger = createGarminLogger({
    read: async () => box.text,
    write: async (t) => { if (failWrites.on) throw new Error('disk full'); box.text = t; },
  }, now);
  return { logger, stored: () => box.text, failWrites };
}
