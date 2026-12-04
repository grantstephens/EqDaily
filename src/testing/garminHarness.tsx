import React from 'react';

import { defaultGarminSettings, type GarminSettings } from '../domain/garminSettings';
import { createGarminClient } from '../garmin/client';
import { createGarminController } from '../garmin/controller';
import { fakeFetch, fakeLogger, fakeScheduler, fakeTime, garminRoute, type FakeCall, type FakeResponse } from '../garmin/fakes';
import { GarminProvider } from '../GarminContext';
import { makeHarness } from './harness';

/** makeGarminHarness is makeHarness plus a real Garmin controller over fakes: no network, no timers, no secure store. */
export async function makeGarminHarness(opts: { now?: () => Date; connected?: boolean; route?: (c: FakeCall, n: number) => FakeResponse | Error } = {}) {
  const h = await makeHarness(opts.now);
  const keyBox: { value: string | null } = { value: opts.connected === false ? null : 'GCDC_test' };
  const prefsBox: { value: GarminSettings } = { value: defaultGarminSettings() };
  const routeBox = { route: opts.route ?? garminRoute({}) };
  const { fetch, calls } = fakeFetch((c, n) => routeBox.route(c, n));
  const time = fakeTime();
  const sched = fakeScheduler();
  const { logger, stored } = fakeLogger(h.now);
  const client = createGarminClient({ fetch, sleep: time.sleep, now: time.now, getKey: async () => keyBox.value, log: (t) => logger.log(t) });
  const controller = createGarminController({
    store: h.store, now: h.now, client, logger, schedule: sched.schedule,
    key: { get: async () => keyBox.value, set: async (k) => { keyBox.value = k; }, clear: async () => { keyBox.value = null; } },
    prefs: { load: async () => prefsBox.value, save: async (s) => { prefsBox.value = s; } },
  });
  await controller.init();
  const wrap = (ui: React.ReactElement) => h.wrap(<GarminProvider controller={controller} supported>{ui}</GarminProvider>);
  return { ...h, controller, client, calls, sched, keyBox, prefsBox, routeBox, wrap, logger, storedLog: stored };
}
