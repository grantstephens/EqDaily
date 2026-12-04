import { createGarminClient, DEFAULT_RETRY_SECONDS, GarminError, MAX_RATE_RETRIES, MAX_RETRY_SECONDS, TOKEN_PATH, TOKEN_TTL_MS, GARMIN_BASE_URL } from './client';
import { empty, fakeFetch, fakeTime, JWT, ok, tokenOk, type FakeCall, type FakeResponse } from './fakes';

const KEY = 'GCDC_secret-key-value';
function make(route: (c: FakeCall, n: number) => FakeResponse | Error, getKey: () => Promise<string | null> = async () => KEY) {
  const { fetch, calls } = fakeFetch(route);
  const time = fakeTime();
  const client = createGarminClient({ fetch, sleep: time.sleep, now: time.now, getKey });
  return { client, calls, time };
}
const isToken = (c: FakeCall) => c.url.endsWith(TOKEN_PATH);
const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as GarminError);

describe('token call', () => {
  test('is a POST to the token endpoint with Accept */* (application/json would get HTTP 406) and the ApiKey header', async () => {
    const { client, calls } = make((c) => (isToken(c) ? tokenOk() : ok([])));
    await client.verifyKey(KEY);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', url: GARMIN_BASE_URL + TOKEN_PATH });
    expect(calls[0]!.headers).toEqual({ Authorization: `ApiKey ${KEY}`, Accept: '*/*' });
  });
  test('the response is a bare text JWT; JSON-looking or empty bodies are rejected', async () => {
    for (const body of ['', '{"token":"x"}', '"aaa.bbb.ccc"', 'not a token']) {
      const { client } = make(() => ({ status: 200, body }));
      expect((await failure(client.verifyKey(KEY)))?.kind).toBe('bad_response');
    }
  });
  test.each([401, 403])('HTTP %i means the key is wrong, expired or revoked', async (status) => {
    const { client } = make(() => ({ status, body: '{"errorId":"x"}' }));
    expect((await failure(client.verifyKey(KEY)))?.kind).toBe('auth');
  });
  test('a deleted or rotated key is HTTP 404 NotFoundException, and is an auth failure, not "bad response"', async () => {
    const body = '{"message":"Personal API Key with ID 7f3edf92 does not exist.","error":"NotFoundException"}';
    const verify = await failure(make(() => ({ status: 404, body })).client.verifyKey(KEY));
    expect(verify).toMatchObject({ kind: 'auth', status: 404 });
    // The same on a data call's token mint: the stored key is dead, so sync asks for a new one.
    const data = await failure(make((c) => (isToken(c) ? { status: 404, body } : ok([]))).client.getJson('/x'));
    expect(data?.kind).toBe('auth');
  });
  test('a 404 on a DATA call is still a bad response (an unknown path), not a key problem', async () => {
    const { client } = make((c) => (isToken(c) ? tokenOk() : { status: 404, body: '{}' }));
    expect((await failure(client.getJson('/x')))?.kind).toBe('bad_response');
  });
  test('network failure, 5xx and an unexpected 4xx are classified', async () => {
    expect((await failure(make(() => new TypeError('Network request failed')).client.verifyKey(KEY)))?.kind).toBe('network');
    expect((await failure(make(() => ({ status: 503 })).client.verifyKey(KEY)))?.kind).toBe('server');
    expect((await failure(make(() => ({ status: 406 })).client.verifyKey(KEY)))?.kind).toBe('bad_response');
  });
});

describe('data calls', () => {
  test('use a bearer token and Accept */*; the token is minted once and reused', async () => {
    const { client, calls } = make((c) => (isToken(c) ? tokenOk() : ok([{ a: 1 }])));
    expect(await client.getJson('/x?startDate=a')).toEqual([{ a: 1 }]);
    await client.getJson('/y');
    expect(calls.filter(isToken)).toHaveLength(1);
    const data = calls.filter((c) => !isToken(c));
    expect(data[0]).toMatchObject({ method: 'GET', url: GARMIN_BASE_URL + '/x?startDate=a' });
    expect(data[0]!.headers).toEqual({ Authorization: `Bearer ${JWT}`, Accept: '*/*' });
  });
  test('204, an empty body, null and [] are empty days, not errors', async () => {
    for (const [r, want] of [[empty(), null], [{ status: 200, body: '' }, null], [{ status: 200, body: '  \n' }, null], [ok(null), null], [ok([]), []]] as [FakeResponse, unknown][]) {
      const { client } = make((c) => (isToken(c) ? tokenOk() : r));
      expect(await client.getJson('/x')).toEqual(want);
    }
  });
  test('bad JSON is bad_response', async () => {
    const { client } = make((c) => (isToken(c) ? tokenOk() : { status: 200, body: '{oops' }));
    expect((await failure(client.getJson('/x')))?.kind).toBe('bad_response');
  });
  test('403 on a data call is forbidden (not a bad key); 500 is server; no key is auth', async () => {
    expect((await failure(make((c) => (isToken(c) ? tokenOk() : { status: 403 })).client.getJson('/x')))?.kind).toBe('forbidden');
    expect((await failure(make((c) => (isToken(c) ? tokenOk() : { status: 500 })).client.getJson('/x')))?.kind).toBe('server');
    const noKey = make(() => tokenOk(), async () => null);
    expect((await failure(noKey.client.getJson('/x')))?.kind).toBe('auth');
    expect(noKey.calls).toHaveLength(0);
  });
});

describe('429', () => {
  test('waits the server\'s retryInSeconds, then succeeds', async () => {
    let n = 0;
    const { client, time } = make((c) => (isToken(c) ? tokenOk() : ++n === 1 ? { status: 429, body: '{"retryInSeconds": 12}' } : ok([1])));
    expect(await client.getJson('/x')).toEqual([1]);
    expect(time.slept).toEqual([12000]);
  });
  test('falls back to Retry-After, then to the default; always clamped to 1..90 s', async () => {
    const cases: [FakeResponse, number][] = [
      [{ status: 429, headers: { 'Retry-After': '7' } }, 7000],
      [{ status: 429 }, DEFAULT_RETRY_SECONDS * 1000],
      [{ status: 429, body: '{"retryInSeconds": 100000}' }, MAX_RETRY_SECONDS * 1000],
      [{ status: 429, body: '{"retryInSeconds": 0}' }, 1000],
      [{ status: 429, body: 'not json' }, DEFAULT_RETRY_SECONDS * 1000],
    ];
    for (const [first, wait] of cases) {
      let n = 0;
      const { client, time } = make((c) => (isToken(c) ? tokenOk() : ++n === 1 ? first : ok([])));
      await client.getJson('/x');
      expect(time.slept).toEqual([wait]);
    }
  });
  test('gives up with kind "rate" after MAX_RATE_RETRIES retries', async () => {
    const { client, calls, time } = make((c) => (isToken(c) ? tokenOk() : { status: 429, body: '{"retryInSeconds": 2}' }));
    expect((await failure(client.getJson('/x')))?.kind).toBe('rate');
    expect(calls.filter((c) => !isToken(c))).toHaveLength(1 + MAX_RATE_RETRIES);
    expect(time.slept).toHaveLength(MAX_RATE_RETRIES);
  });
  test('the token call honours 429 too', async () => {
    let n = 0;
    const { client, time } = make(() => (++n === 1 ? { status: 429, body: '{"retryInSeconds": 3}' } : tokenOk()));
    await client.verifyKey(KEY);
    expect(time.slept).toEqual([3000]);
  });
});

describe('token lifetime', () => {
  test('a 401 on a data call re-mints once and retries; a second 401 is auth', async () => {
    let dataCalls = 0;
    const { client, calls } = make((c) => (isToken(c) ? tokenOk() : ++dataCalls === 1 ? { status: 401 } : ok([1])));
    expect(await client.getJson('/x')).toEqual([1]);
    expect(calls.filter(isToken)).toHaveLength(2);
    const always = make((c) => (isToken(c) ? tokenOk() : { status: 401 }));
    expect((await failure(always.client.getJson('/x')))?.kind).toBe('auth');
    expect(always.calls.filter(isToken)).toHaveLength(2); // one re-mint, no loop
  });
  test('re-minted after 23 hours, reused before', async () => {
    const { client, calls, time } = make((c) => (isToken(c) ? tokenOk() : ok([])));
    await client.getJson('/x');
    time.advance(TOKEN_TTL_MS - 1000);
    await client.getJson('/x');
    expect(calls.filter(isToken)).toHaveLength(1);
    time.advance(2000);
    await client.getJson('/x');
    expect(calls.filter(isToken)).toHaveLength(2);
  });
  test('a replaced key mints a fresh token with the new key', async () => {
    let key = KEY;
    const { client, calls } = make((c) => (isToken(c) ? tokenOk() : ok([])), async () => key);
    await client.getJson('/x');
    key = 'GCDC_other';
    await client.getJson('/x');
    expect(calls.filter(isToken).map((c) => c.headers.Authorization)).toEqual([`ApiKey ${KEY}`, 'ApiKey GCDC_other']);
  });
  test('forgetToken drops the cache', async () => {
    const { client, calls } = make((c) => (isToken(c) ? tokenOk() : ok([])));
    await client.getJson('/x');
    client.forgetToken();
    await client.getJson('/x');
    expect(calls.filter(isToken)).toHaveLength(2);
  });
});

test('no error ever carries the key, the token or the response body', async () => {
  const cases: [FakeResponse | Error, () => Promise<unknown>][] = [];
  for (const status of [401, 403, 406, 500, 429]) {
    const { client } = make(() => ({ status, body: `leaked ${KEY} ${JWT}` }));
    cases.push([{ status }, () => client.verifyKey(KEY)]);
  }
  for (const [, run] of cases) {
    const e = await failure(run());
    expect(e).toBeInstanceOf(GarminError);
    expect(`${e!.message} ${e!.stack ?? ''} ${JSON.stringify(e)}`).not.toContain(KEY);
    expect(`${e!.message} ${JSON.stringify(e)}`).not.toContain(JWT);
    expect(e!.message).not.toContain('leaked');
  }
});

describe('logging', () => {
  const lines: string[] = [];
  beforeEach(() => { lines.length = 0; });
  function logged(route: (c: FakeCall, n: number) => FakeResponse | Error) {
    const { fetch } = fakeFetch(route);
    const time = fakeTime();
    return createGarminClient({ fetch, sleep: time.sleep, now: time.now, getKey: async () => KEY, log: (t) => lines.push(t) });
  }

  test('every request is one line: path, status, timing and the shape of the reply (a token is only measured)', async () => {
    const client = logged((c) => (isToken(c) ? tokenOk() : ok([{ calendarDate: '2026-12-03', restingValue: 49 }])));
    await client.getJson('/x?startDate=2026-12-01&endDate=2026-12-03');
    expect(lines).toEqual([
      `http POST ${TOKEN_PATH} -> 200 0ms: token ${JWT.length} chars, jwt-shaped`,
      'http GET /x?startDate=2026-12-01&endDate=2026-12-03 -> 200 0ms: array(1) of {calendarDate:string,restingValue:number}',
    ]);
  });
  test('no line ever contains the key, the token or a value from a body', async () => {
    const client = logged((c) => (isToken(c) ? tokenOk() : ok([{ restingValue: 4242 }])));
    await client.getJson('/x');
    const text = lines.join('\n');
    for (const secret of [KEY, 'secret-key-value', JWT, '4242']) expect(text).not.toContain(secret);
  });
  test("a deleted key's 404 is logged with Garmin's message but not the key's id", async () => {
    const body = '{"message":"Personal API Key with ID 7f3edf92-e3e8-4fc4-8f81-7df2766e4d37 does not exist.","error":"NotFoundException"}';
    await failure(logged(() => ({ status: 404, body })).verifyKey(KEY));
    expect(lines).toEqual([`http POST ${TOKEN_PATH} -> 404 0ms: error body: {"message":"Personal API Key with ID <id> does not exist.","error":"NotFoundException"}`]);
  });
  test('a rate-limit wait and a network failure are both visible', async () => {
    let n = 0;
    await logged((c) => { if (isToken(c)) return tokenOk(); n++; return n === 1 ? { status: 429, body: '{"retryInSeconds":7}' } : ok([]); }).getJson('/x');
    expect(lines).toContain('rate limited, waiting 7s (retry 1 of 3)');
    expect(lines.some((l) => l.includes('-> 429 0ms: error body: {"retryInSeconds":7}'))).toBe(true);
    lines.length = 0;
    await failure(logged(() => new TypeError('Network request failed')).verifyKey(KEY));
    expect(lines).toEqual([`http POST ${TOKEN_PATH} -> ERR 0ms: network error: TypeError: Network request failed`]);
  });
  test('an HTML error page where JSON was expected is recognisable in the log', async () => {
    const client = logged((c) => (isToken(c) ? tokenOk() : { status: 200, body: '<html>Access Denied</html>' }));
    await failure(client.getJson('/x'));
    expect(lines.at(-1)).toContain('not JSON, 26 bytes, starts: "<html>Access Denied</html>"');
  });
});
