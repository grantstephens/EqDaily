import { defaultGarminSettings, normalizeGarminKey, parseGarminSettings } from './garminSettings';
import { GARMIN_DEFAULT_TOGGLES } from './garminMetrics';

test('defaults', () => {
  expect(defaultGarminSettings()).toEqual({ metrics: GARMIN_DEFAULT_TOGGLES, autoSync: true, lastAutoDate: null, lastOkAt: null, needsKey: false, backfill: [] });
});
test('anything that is not an object reads as the defaults', () => {
  for (const raw of [null, undefined, 'x', 7, [], true]) expect(parseGarminSettings(raw)).toEqual(defaultGarminSettings());
});
test('each field is validated on its own; a bad field falls back, the rest survive', () => {
  const s = parseGarminSettings({
    metrics: { sleep: false, steps: 'yes', bogus: true }, autoSync: 'yes',
    lastAutoDate: '2026-02-30', lastOkAt: '2026-12-03T18:00:00Z', needsKey: true,
  });
  expect(s.metrics.sleep).toBe(false);
  expect(s.metrics.steps).toBe(true); // 'yes' is not a boolean: default
  expect(Object.keys(s.metrics)).not.toContain('bogus');
  expect(s.autoSync).toBe(true);
  expect(s.lastAutoDate).toBeNull();
  expect(s.lastOkAt).toBe('2026-12-03T18:00:00Z');
  expect(s.needsKey).toBe(true);
});
test('a stray secret field is dropped, so the prefs file can never carry the key', () => {
  const s = parseGarminSettings({ key: 'GCDC_secret', apiKey: 'GCDC_secret', autoSync: false });
  expect(Object.keys(s).sort()).toEqual(['autoSync', 'backfill', 'lastAutoDate', 'lastOkAt', 'metrics', 'needsKey']);
  expect(JSON.stringify(s)).not.toContain('GCDC_secret');
});
test('normalizeGarminKey', () => {
  expect(normalizeGarminKey('  GCDC_abc-123  ')).toBe('GCDC_abc-123');
  expect(normalizeGarminKey('')).toBeNull();
  expect(normalizeGarminKey('   ')).toBeNull();
  expect(normalizeGarminKey('abc123')).toBeNull();
  expect(normalizeGarminKey('GCDC_a b')).toBeNull();
  expect(normalizeGarminKey('GCDC_a\nb')).toBeNull();
  expect(normalizeGarminKey('GCDC_' + 'x'.repeat(600))).toBeNull();
});
