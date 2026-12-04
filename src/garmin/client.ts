import { describeResponse, httpLine, JWT_SHAPE, redact } from '../domain/garminLog';
import type { GarminFailureKind } from '../domain/garminSync';

export const GARMIN_BASE_URL = 'https://personal.connectapi.garmin.com';
export const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
export const TOKEN_TTL_MS = 23 * 60 * 60 * 1000; // JWTs live 24 h; re-mint after 23
export const MAX_RATE_RETRIES = 3;                // 429 retries per request (4 attempts total)
export const DEFAULT_RETRY_SECONDS = 5;
export const MAX_RETRY_SECONDS = 90;

export type FetchLike = (url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string> }) =>
  Promise<{ status: number; text(): Promise<string>; headers: { get(name: string): string | null } }>;

/** GarminError's message is fixed per kind + status: never a key, token, header or response body. */
export class GarminError extends Error {
  constructor(readonly kind: GarminFailureKind, readonly status?: number) {
    super(`Garmin request failed (${kind}${status ? ` ${status}` : ''})`);
    this.name = 'GarminError';
  }
}

export interface GarminClientDeps {
  fetch: FetchLike;
  sleep: (ms: number) => Promise<void>;
  now: () => number; // epoch ms
  getKey: () => Promise<string | null>;
  /** Receives one line per request attempt (path, status, timing, response shape). Never a key, token or value. */
  log?: (text: string) => void;
}

export interface GarminClient {
  /** Mints a token with `key` (one POST) and caches it for that key. Throws GarminError. */
  verifyKey(key: string): Promise<void>;
  /** GET base+path with a bearer token (minted from getKey() when needed). null = empty day. Throws GarminError. */
  getJson(path: string): Promise<unknown | null>;
  forgetToken(): void;
}

interface Reply { status: number; text: string }

/** retryWaitSeconds: the body's retryInSeconds, else Retry-After, else the default; clamped to 1..MAX. */
function retryWaitSeconds(body: string, retryAfter: string | null): number {
  let wait = DEFAULT_RETRY_SECONDS;
  let fromBody: number | null = null;
  try {
    const parsed: unknown = JSON.parse(body);
    const v = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>).retryInSeconds : undefined;
    if (typeof v === 'number' && Number.isFinite(v)) fromBody = v;
  } catch { /* not JSON: fall through to the header */ }
  if (fromBody !== null) wait = fromBody;
  else if (retryAfter !== null && retryAfter.trim() !== '' && Number.isFinite(Number(retryAfter))) wait = Number(retryAfter);
  return Math.min(MAX_RETRY_SECONDS, Math.max(1, wait));
}

export function createGarminClient(deps: GarminClientDeps): GarminClient {
  let cache: { token: string; key: string; mintedAt: number } | null = null;

  /** send performs one request, waiting out 429s, and logs every attempt. A thrown fetch is a network failure. */
  async function send(method: 'GET' | 'POST', url: string, headers: Record<string, string>): Promise<Reply> {
    const path = url.replace(GARMIN_BASE_URL, '');
    const tokenCall = path === TOKEN_PATH;
    for (let attempt = 0; ; attempt++) {
      const started = deps.now();
      let res: Awaited<ReturnType<FetchLike>>;
      try {
        res = await deps.fetch(url, { method, headers });
      } catch (e) {
        const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        deps.log?.(httpLine({ method, path, status: null, ms: deps.now() - started, note: `network error: ${redact(why, 120)}` }));
        throw new GarminError('network');
      }
      let text = '';
      try { text = await res.text(); } catch { /* an unreadable body reads as empty */ }
      deps.log?.(httpLine({ method, path, status: res.status, ms: deps.now() - started, note: describeResponse(res.status, text, tokenCall) }));
      if (res.status !== 429) return { status: res.status, text };
      if (attempt >= MAX_RATE_RETRIES) throw new GarminError('rate', 429);
      const wait = retryWaitSeconds(text, res.headers.get('Retry-After'));
      deps.log?.(`rate limited, waiting ${wait}s (retry ${attempt + 1} of ${MAX_RATE_RETRIES})`);
      await deps.sleep(wait * 1000);
    }
  }

  /** statusError maps the statuses common to the token and data calls; null means "not an error here". */
  function statusError(status: number): GarminError | null {
    if (status >= 500) return new GarminError('server', status);
    if (status === 200 || status === 204) return null;
    return new GarminError('bad_response', status);
  }

  async function mint(key: string): Promise<string> {
    const r = await send('POST', GARMIN_BASE_URL + TOKEN_PATH, { Authorization: `ApiKey ${key}`, Accept: '*/*' });
    // A malformed key gets 401; a key that was deleted or rotated gets 404 NotFoundException ("Personal API Key
    // with ID ... does not exist"). Both mean the same thing to the user: paste a current key.
    if (r.status === 401 || r.status === 403 || r.status === 404) throw new GarminError('auth', r.status);
    const bad = statusError(r.status);
    if (bad !== null) throw bad;
    const token = r.text.trim();
    if (r.status !== 200 || !JWT_SHAPE.test(token)) throw new GarminError('bad_response', r.status);
    cache = { token, key, mintedAt: deps.now() };
    return token;
  }

  async function tokenFor(key: string): Promise<string> {
    if (cache !== null && cache.key === key && deps.now() - cache.mintedAt < TOKEN_TTL_MS) return cache.token;
    return mint(key);
  }

  const get = (path: string, token: string) =>
    send('GET', GARMIN_BASE_URL + path, { Authorization: `Bearer ${token}`, Accept: '*/*' });

  return {
    async verifyKey(key) {
      await mint(key);
    },

    async getJson(path) {
      const key = await deps.getKey();
      if (key === null) throw new GarminError('auth');
      let r = await get(path, await tokenFor(key));
      if (r.status === 401) {
        cache = null;
        r = await get(path, await mint(key));
        if (r.status === 401) throw new GarminError('auth', 401);
      }
      if (r.status === 403) throw new GarminError('forbidden', 403);
      const bad = statusError(r.status);
      if (bad !== null) throw bad;
      if (r.status === 204 || r.text.trim() === '') return null;
      try {
        return (JSON.parse(r.text) as unknown) ?? null;
      } catch {
        throw new GarminError('bad_response', r.status);
      }
    },

    forgetToken() {
      cache = null;
    },
  };
}
