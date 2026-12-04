import { defaultGarminSettings } from './garminSettings';
import {
  appendLines, buildLogExport, describeResponse, describeShape, httpLine, MAX_LOG_LINES, redact, stampLine,
} from './garminLog';

const KEY = 'GCDC_37a4356a-23a8-4ea1-a0dd-62cb96b1504f.7f3edf92-e3e8-4fc4-8f81-7df2766e4d37.t/EQf9ChRWsstyl2/u9mOFxPyeSfvNBNxkuRIpSZPYY.841939003';
const JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJzY29wZSI6IkNPTk5FQ1RfUkVBRCJ9.c2lnbmF0dXJlYnl0ZXM';

describe('redact', () => {
  test('a key, a bearer header, a JWT and a bare id never survive', () => {
    const out = redact(`bad key ${KEY}; Authorization: ApiKey ${KEY}; Bearer ${JWT}; token ${JWT}; id 7f3edf92-e3e8-4fc4-8f81-7df2766e4d37`);
    expect(out).not.toMatch(/37a4356a|7f3edf92|eyJ|c2lnbmF0|EQf9ChRW/);
    expect(out).toContain('GCDC_<redacted>');
    expect(out).toContain('<jwt>');
  });
  test("Garmin's real reply for a deleted key stays readable, minus the key id", () => {
    const body = '{"message":"Personal API Key with ID 7f3edf92-e3e8-4fc4-8f81-7df2766e4d37 does not exist.","error":"NotFoundException"}';
    expect(describeResponse(404, body, true)).toBe(
      'error body: {"message":"Personal API Key with ID <id> does not exist.","error":"NotFoundException"}',
    );
  });
  test('whitespace is squeezed and long text is cut', () => {
    expect(redact('a \n\n  b')).toBe('a b');
    expect(redact('x'.repeat(500)).length).toBe(201);
  });
});

describe('describeShape never repeats a value', () => {
  test('an array says its length and the first item\'s fields with types, not contents', () => {
    const body = JSON.stringify([{ calendarDate: '2026-12-03', sleepTimeSeconds: 25080, restingHeartRate: 49, sleepScores: { overall: { value: 77 } } }, { calendarDate: '2026-12-02' }]);
    const shape = describeShape(body);
    expect(shape).toBe('array(2) of {calendarDate:string,sleepTimeSeconds:number,restingHeartRate:number,sleepScores:object}');
    expect(shape).not.toMatch(/25080|49|77|2026-12/);
  });
  test('an object lists its fields, with nested arrays counted', () => {
    expect(describeShape('{"data":[{"a":1},{"a":2}],"userProfilePk":10116185}')).toBe('{data:array(2),userProfilePk:number}');
  });
  test('empty, null, scalar and empty-array bodies', () => {
    expect(describeShape('  ')).toBe('empty body');
    expect(describeShape('null')).toBe('null');
    expect(describeShape('[]')).toBe('array(0)');
    expect(describeShape('42')).toBe('number');
  });
  test('a body that is not JSON says what it starts with, so an HTML error page is recognisable', () => {
    expect(describeShape('<html><body>Access denied</body></html>')).toBe('not JSON, 39 bytes, starts: "<html><body>Access denied</body></html>"');
    expect(describeShape('{"truncated":')).toBe('invalid JSON, 13 bytes');
  });
  test('more than a dozen fields are summarised, not listed', () => {
    const wide = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, i]));
    expect(describeShape(JSON.stringify(wide))).toMatch(/,…\+8\}$/);
  });
});

describe('describeResponse', () => {
  test('a good token is described by length only; a wrong-looking one is called out', () => {
    expect(describeResponse(200, JWT, true)).toBe(`token ${JWT.length} chars, jwt-shaped`);
    expect(describeResponse(200, '{"token":"x"}', true)).toBe('token 13 chars, NOT jwt-shaped ({token:string})');
    expect(describeResponse(200, JWT, true)).not.toContain('eyJ');
  });
  test('204, errors with no body, and data bodies', () => {
    expect(describeResponse(204, '', false)).toBe('no content');
    expect(describeResponse(500, '', false)).toBe('empty error body');
    expect(describeResponse(200, '[]', false)).toBe('array(0)');
  });
});

test('httpLine and stampLine', () => {
  expect(httpLine({ method: 'GET', path: '/x?startDate=2026-12-01', status: 200, ms: 141.6, note: 'array(0)' })).toBe('http GET /x?startDate=2026-12-01 -> 200 142ms: array(0)');
  expect(httpLine({ method: 'POST', path: '/t', status: null, ms: 3, note: 'network error' })).toBe('http POST /t -> ERR 3ms: network error');
  expect(stampLine(new Date(Date.UTC(2026, 11, 4, 6, 24, 31)), 'a\nb')).toBe('2026-12-04T06:24:31Z a b');
  expect(stampLine(new Date(Date.UTC(2026, 11, 4)), 'y'.repeat(900)).length).toBe(401);
});

describe('appendLines', () => {
  test('keeps the newest lines when over the cap', () => {
    const existing = Array.from({ length: MAX_LOG_LINES }, (_, i) => `l${i}`);
    const out = appendLines(existing, ['new1', 'new2']);
    expect(out).toHaveLength(MAX_LOG_LINES);
    expect(out[0]).toBe('l2');
    expect(out.slice(-2)).toEqual(['new1', 'new2']);
  });
  test('under the cap nothing is dropped', () => {
    expect(appendLines(['a'], ['b'])).toEqual(['a', 'b']);
  });
});

describe('buildLogExport', () => {
  const info = (over = {}) => ({ generatedAt: new Date(Date.UTC(2026, 11, 4, 7, 0, 0)), platform: 'android 35', connected: true, settings: { ...defaultGarminSettings(), ...over } });
  test('header names the setup, says what the log never holds, then the lines', () => {
    const text = buildLogExport(info({ needsKey: true, lastOkAt: '2026-12-03T20:00:00Z' }), ['2026-12-04T06:00:00Z sync: begin']);
    expect(text).toContain('Generated 2026-12-04T07:00:00Z');
    expect(text).toContain('Platform: android 35');
    expect(text).toContain('key needs replacing: yes');
    expect(text).toContain('Last good sync: 2026-12-03T20:00:00Z');
    expect(text).toContain('never holds your key');
    expect(text.trimEnd().endsWith('2026-12-04T06:00:00Z sync: begin')).toBe(true);
  });
  test('an empty log says so', () => {
    expect(buildLogExport(info(), [])).toContain('(no entries yet)');
  });
});
