import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { strToU8, unzipSync, zipSync } from 'fflate';

import { exportBundle, importBundle } from '../csv/bundle';
import { TOKEN_PATH } from '../garmin/client';
import { garminRoute, ok } from '../garmin/fakes';
import { GarminProvider } from '../GarminContext';
import { makeGarminHarness } from '../testing/garminHarness';
import { makeHarness } from '../testing/harness';
import { ThemeProvider } from '../ThemeContext';
import { SettingsScreen } from './Settings';

jest.mock('../platform/files', () => ({ pickBundle: jest.fn(), saveBundle: jest.fn(async (name: string) => name), saveTextFile: jest.fn(async (name: string) => name) }));
jest.mock('../platform/confirm', () => ({ notify: jest.fn(async () => {}), confirm: jest.fn(async () => true) }));
jest.mock('../platform/onboarding', () => ({ getOnboarded: jest.fn(async () => true), setOnboarded: jest.fn(async () => {}) }));
const mockAnalytics = { enabled: false };
jest.mock('../platform/analytics', () => ({
  getAnalyticsEnabled: jest.fn(async () => mockAnalytics.enabled),
  setAnalyticsEnabled: jest.fn(async (v: boolean) => { mockAnalytics.enabled = v; }),
}));
jest.mock('../platform/themePreference', () => ({ getThemeMode: jest.fn(async () => null), setThemeMode: jest.fn(async () => {}) }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const files = require('../platform/files') as { pickBundle: jest.Mock; saveBundle: jest.Mock; saveTextFile: jest.Mock };
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { notify } = require('../platform/confirm') as { notify: jest.Mock };

// eslint-disable-next-line @typescript-eslint/no-var-requires
const analytics = require('../platform/analytics') as { setAnalyticsEnabled: jest.Mock };

beforeEach(() => { mockAnalytics.enabled = false; analytics.setAnalyticsEnabled.mockClear(); });
beforeEach(() => { files.pickBundle.mockReset(); files.saveBundle.mockClear(); files.saveTextFile.mockReset(); files.saveTextFile.mockImplementation(async (name: string) => name); notify.mockClear(); });

async function openWithData() {
  const h = await makeHarness();
  const q = await h.store.addQuestion({ label: 'Mood', type: 'scale', config: { min: 0, max: 10 }, hideFromInsights: false });
  await h.store.setAnswer('2026-10-01', q.id, 4);
  await h.store.setAnswer('2026-10-02', q.id, 6);
  await render(h.wrap(<ThemeProvider><SettingsScreen /></ThemeProvider>));
  return { ...h, q };
}

test('shows what is stored', async () => {
  await openWithData();
  await screen.findByText('1 question · 2 answers · since 1 Oct 2026');
});

test('export hands a re-importable bundle to saveBundle under a dated name', async () => {
  await openWithData();
  await fireEvent.press(await screen.findByTestId('export-button'));
  await waitFor(() => expect(files.saveBundle).toHaveBeenCalled());
  const [name, bytes] = files.saveBundle.mock.calls[0]!;
  expect(name).toBe('eqdaily-2026-10-05.zip');
  const fresh = await makeHarness();
  const r = await importBundle(fresh.store, bytes, false);
  expect(r).toMatchObject({ errors: [], questionsAdded: 1, answersAdded: 2 });
});

test('importing a valid bundle writes the data and reports a receipt', async () => {
  const source = await openWithData();
  const bytes = await exportBundle(source.store);
  const h = await makeHarness();
  await render(h.wrap(<ThemeProvider><SettingsScreen /></ThemeProvider>));
  files.pickBundle.mockResolvedValue({ name: 'x.zip', bytes });
  await fireEvent.press((await screen.findByTestId('import-button')));
  await waitFor(() => expect(notify).toHaveBeenCalledWith('Import complete', 'Added 2 answers and 1 question, skipped 0.'));
  expect((await h.store.listQuestions()).map((q) => q.label)).toEqual(['Mood']);
});

test('a malformed bundle reports row-numbered errors and changes nothing', async () => {
  const h = await makeHarness();
  await render(h.wrap(<ThemeProvider><SettingsScreen /></ThemeProvider>));
  const bad = zipSync({
    'questions.csv': strToU8('label,type,config_json,sort,archived\nMood,scale,"{""min"":0,""max"":10}",0,\n'),
    'answers.csv': strToU8('date,question,type,value,updated\n2026-02-30,Mood,scale,5,2026-10-01T00:00:00Z\n'),
  });
  files.pickBundle.mockResolvedValue({ name: 'bad.zip', bytes: bad });
  await fireEvent.press((await screen.findByTestId('import-button')));
  await waitFor(() => expect(notify).toHaveBeenCalled());
  const [title, body] = notify.mock.calls[0]!;
  expect(title).toMatch(/nothing was changed/i);
  expect(body).toMatch(/answers\.csv row 2: invalid date/);
  expect(await h.store.listQuestions({ includeArchived: true })).toEqual([]);
});

test('a cancelled pick does nothing and says nothing', async () => {
  await openWithData();
  files.pickBundle.mockResolvedValue(null);
  await fireEvent.press((await screen.findByTestId('import-button')));
  await new Promise((r) => setTimeout(r, 20));
  expect(notify).not.toHaveBeenCalled();
});

test('the overwrite switch is passed through to the import', async () => {
  const h = await openWithData();
  const bytes = await exportBundle(h.store);
  await h.store.setAnswer('2026-10-01', h.q.id, 9);
  files.pickBundle.mockResolvedValue({ name: 'x.zip', bytes });
  await fireEvent.press((await screen.findByTestId('import-button')));
  await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
  expect((await h.store.getAnswers('2026-10-01'))[0]!.value).toBe(9);
  await fireEvent(screen.getByTestId('overwrite-switch'), 'valueChange', true);
  await fireEvent.press(screen.getByTestId('import-button'));
  await waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
  expect((await h.store.getAnswers('2026-10-01'))[0]!.value).toBe(4);
});

test('manage questions opens the editor and back returns', async () => {
  await openWithData();
  await fireEvent.press(await screen.findByTestId('manage-questions'));
  await screen.findByTestId('add-question');
  await fireEvent.press(screen.getByTestId('editor-back'));
  await screen.findByTestId('manage-questions');
});

describe('anonymous usage sharing', () => {
  test('is off until you turn it on, and says what is sent', async () => {
    await openWithData();
    const sw = await screen.findByTestId('analytics-switch');
    expect(sw.props.value).toBe(false);
    expect(screen.getByText(/screen names only/i)).toBeTruthy();
  });

  test('turning it on is remembered', async () => {
    await openWithData();
    await fireEvent(await screen.findByTestId('analytics-switch'), 'valueChange', true);
    expect(analytics.setAnalyticsEnabled).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('analytics-switch').props.value).toBe(true);
  });

  test('shows the saved choice when you come back', async () => {
    mockAnalytics.enabled = true;
    await openWithData();
    await waitFor(() => expect(screen.getByTestId('analytics-switch').props.value).toBe(true));
  });
});

describe('Garmin', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { confirm } = require('../platform/confirm') as { confirm: jest.Mock };
  beforeEach(() => { confirm.mockReset(); confirm.mockResolvedValue(true); });

  const stepsOk = ok([{ calendarDate: '2026-10-04', totalSteps: 9000, stepGoal: 8000 }]);
  async function openG(opts: Parameters<typeof makeGarminHarness>[0] = {}) {
    const h = await makeGarminHarness(opts);
    await render(h.wrap(<ThemeProvider><SettingsScreen /></ThemeProvider>));
    return h;
  }
  const seedRows = (h: Awaited<ReturnType<typeof makeGarminHarness>>) =>
    h.store.applyGarminFetch({ group: 'steps', through: '2026-10-05', rows: [{ date: '2026-10-04', metric: 'steps', value: 9000, complete: true }] });

  test('without a provider there is no Garmin section', async () => {
    await openWithData();
    await screen.findByTestId('export-button');
    expect(screen.queryByTestId('garmin-connect-open')).toBeNull();
    expect(screen.queryByTestId('garmin-web-note')).toBeNull();
  });

  test('on web the section only explains why Garmin is unavailable', async () => {
    const h = await makeHarness();
    await render(h.wrap(<GarminProvider controller={null} supported={false}><ThemeProvider><SettingsScreen /></ThemeProvider></GarminProvider>));
    await screen.findByTestId('garmin-web-note');
    expect(screen.queryByTestId('garmin-connect-open')).toBeNull();
  });

  test('not connected: the disclosure shows and Connect reveals the paste field', async () => {
    await openG({ connected: false });
    await screen.findByTestId('garmin-disclosure');
    expect(screen.queryByTestId('garmin-key-input')).toBeNull();
    await fireEvent.press(screen.getByTestId('garmin-connect-open'));
    await screen.findByTestId('garmin-key-input');
  });

  test('a key Garmin rejects shows an inline error and is never stored', async () => {
    const h = await openG({ connected: false, route: () => ({ status: 401 }) });
    await fireEvent.press(await screen.findByTestId('garmin-connect-open'));
    await fireEvent.changeText(await screen.findByTestId('garmin-key-input'), 'GCDC_bad');
    await fireEvent.press(screen.getByTestId('garmin-connect'));
    const err = await screen.findByTestId('garmin-error');
    expect(err.props.children).toContain("didn't accept");
    expect(h.keyBox.value).toBeNull();
  });

  test('a malformed key is refused without any network call', async () => {
    const h = await openG({ connected: false });
    await fireEvent.press(await screen.findByTestId('garmin-connect-open'));
    await fireEvent.changeText(await screen.findByTestId('garmin-key-input'), 'abc');
    await fireEvent.press(screen.getByTestId('garmin-connect'));
    const err = await screen.findByTestId('garmin-error');
    expect(err.props.children).toContain("doesn't look like a Garmin key");
    expect(h.calls).toHaveLength(0);
  });

  test('a good key connects, runs the first sync, reports it, and the key field goes away', async () => {
    const h = await openG({ connected: false, route: garminRoute({ steps: stepsOk }) });
    await fireEvent.press(await screen.findByTestId('garmin-connect-open'));
    await fireEvent.changeText(await screen.findByTestId('garmin-key-input'), 'GCDC_good');
    await fireEvent.press(screen.getByTestId('garmin-connect'));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Garmin sync', 'Garmin data is up to date.'));
    expect(h.keyBox.value).toBe('GCDC_good');
    const status = await screen.findByTestId('garmin-status');
    expect(String(status.props.children)).toMatch(/^Connected · last synced/);
    expect(screen.queryByTestId('garmin-key-input')).toBeNull();
  });

  test('connected: nine switches with their defaults, and a toggle is persisted', async () => {
    const h = await openG();
    expect((await screen.findByTestId('garmin-toggle-sleep')).props.value).toBe(true);
    expect(screen.getByTestId('garmin-toggle-hydration').props.value).toBe(false);
    for (const t of ['sleep', 'restingHr', 'hrv', 'steps', 'stress', 'bodyBattery', 'spo2', 'weight', 'hydration']) {
      expect(screen.getByTestId(`garmin-toggle-${t}`)).toBeTruthy();
    }
    await fireEvent(screen.getByTestId('garmin-toggle-hydration'), 'valueChange', true);
    await waitFor(() => expect(h.prefsBox.value.metrics.hydration).toBe(true));
  });

  test('Sync now reports the outcome through notify, including a partial one', async () => {
    const h = await openG({ route: garminRoute({ steps: { status: 500 } }) });
    await fireEvent.press(await screen.findByTestId('garmin-sync-now'));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Garmin sync', expect.stringMatching(/^Synced 5 of 6 Garmin data types\./)));
    expect(h.calls.length).toBeGreaterThan(0);
  });

  test('a rejected key explains itself and opens the paste field', async () => {
    const h = await makeGarminHarness({ route: (c) => (c.url.endsWith(TOKEN_PATH) ? { status: 401 } : { status: 200, body: '[]' }) });
    await h.controller.syncNow();
    await render(h.wrap(<ThemeProvider><SettingsScreen /></ThemeProvider>));
    await screen.findByTestId('garmin-key-input');
    expect(String((await screen.findByTestId('garmin-status')).props.children)).toContain("Garmin didn't accept your key");
  });

  test('Disconnect asks twice: key deleted first, data wiped on OK', async () => {
    const h = await openG();
    await seedRows(h);
    await fireEvent.press(await screen.findByTestId('garmin-disconnect'));
    await waitFor(async () => expect(await h.store.garminDayCount()).toBe(0));
    expect(h.keyBox.value).toBeNull();
    expect(confirm.mock.calls.map((c) => c[0])).toEqual(['Disconnect Garmin?', 'Delete Garmin data too?']);
  });

  test('Disconnect can keep the data', async () => {
    const h = await openG();
    await seedRows(h);
    confirm.mockReset();
    confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await fireEvent.press(await screen.findByTestId('garmin-disconnect'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.keyBox.value).toBeNull());
    expect(await h.store.garminDayCount()).toBe(1);
  });

  test('cancelling the first dialog changes nothing', async () => {
    const h = await openG();
    await seedRows(h);
    confirm.mockReset();
    confirm.mockResolvedValueOnce(false);
    await fireEvent.press(await screen.findByTestId('garmin-disconnect'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(h.keyBox.value).toBe('GCDC_test');
    expect(await h.store.garminDayCount()).toBe(1);
  });

  test('Garmin data stays out of the backup', async () => {
    const h = await openG();
    const q = await h.store.addQuestion({ label: 'Mood', type: 'scale', config: { min: 0, max: 10 }, hideFromInsights: false });
    await h.store.setAnswer('2026-10-04', q.id, 4);
    await seedRows(h);
    await fireEvent.press(await screen.findByTestId('export-button'));
    await waitFor(() => expect(files.saveBundle).toHaveBeenCalled());
    const bytes = files.saveBundle.mock.calls[0]![1] as Uint8Array;
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual(['answers.csv', 'questions.csv']);
  });

  describe('sync log', () => {
    const synced = async () => {
      const h = await openG({ route: garminRoute({ steps: stepsOk }) });
      await fireEvent.press(await screen.findByTestId('garmin-sync-now'));
      await waitFor(() => expect(notify).toHaveBeenCalledWith('Garmin sync', expect.any(String)));
      return h;
    };

    test('is there even when not connected, because a failed connect is when you need it', async () => {
      await openG({ connected: false });
      await screen.findByTestId('garmin-log-toggle');
      expect(screen.getByTestId('garmin-log-share')).toBeTruthy();
      expect(screen.queryByTestId('garmin-log')).toBeNull(); // collapsed until asked for
    });

    test('Show log lists what the last sync did, and Hide log closes it', async () => {
      await synced();
      await fireEvent.press(screen.getByTestId('garmin-log-toggle'));
      const text = (await screen.findByTestId('garmin-log-text')).props.children as string;
      expect(text).toContain('manual sync requested');
      expect(text).toContain('group steps');
      expect(text).toContain('http GET /usersummary-service/stats/steps/daily/');
      await fireEvent.press(screen.getByTestId('garmin-log-toggle'));
      expect(screen.queryByTestId('garmin-log')).toBeNull();
    });

    test('a cleared log says so instead of showing a blank box', async () => {
      await openG({ connected: false }); // starts with the "app: ready" line the app writes at launch
      await fireEvent.press(await screen.findByTestId('garmin-log-clear'));
      await fireEvent.press(await screen.findByTestId('garmin-log-toggle'));
      expect((await screen.findByTestId('garmin-log-text')).props.children).toMatch(/No entries yet/);
    });

    test('Share log hands a dated text file to the share sheet, with a setup header and no key', async () => {
      await synced();
      await fireEvent.press(screen.getByTestId('garmin-log-share'));
      await waitFor(() => expect(files.saveTextFile).toHaveBeenCalledTimes(1));
      const [name, text] = files.saveTextFile.mock.calls[0] as [string, string];
      expect(name).toBe('eqdaily-garmin-log-2026-10-05.txt');
      expect(text).toContain('EqDaily Garmin sync log');
      expect(text).toContain('Connected: yes');
      expect(text).toContain('manual sync requested');
      expect(text).not.toContain('GCDC_test');
      expect(text).not.toContain('aaa.bbb.ccc');
    });

    test('a share that fails is reported, not swallowed', async () => {
      await synced();
      files.saveTextFile.mockRejectedValueOnce(new Error('no share target'));
      await fireEvent.press(screen.getByTestId('garmin-log-share'));
      await waitFor(() => expect(notify).toHaveBeenCalledWith('Could not share the log', 'no share target'));
    });

    test('Clear log asks first: cancelling keeps the log, confirming empties it', async () => {
      const h = await synced();
      confirm.mockResolvedValueOnce(false);
      await fireEvent.press(screen.getByTestId('garmin-log-clear'));
      expect((await h.logger.lines()).length).toBeGreaterThan(0);
      await fireEvent.press(screen.getByTestId('garmin-log-clear'));
      await waitFor(async () => expect(await h.logger.lines()).toEqual([]));
    });

    test('the log stays out of the backup', async () => {
      await synced();
      await fireEvent.press(await screen.findByTestId('export-button'));
      await waitFor(() => expect(files.saveBundle).toHaveBeenCalled());
      const names = Object.keys(unzipSync(files.saveBundle.mock.calls[0]![1] as Uint8Array)).sort();
      expect(names).toEqual(['answers.csv', 'questions.csv']);
    });
  });
});
