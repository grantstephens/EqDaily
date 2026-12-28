import 'fake-indexeddb/auto';

import { runGarminStoreContract } from './garminContract';
import { runStoreContract } from './storeContract';
import { SqliteStore } from './SqliteStore';
import { IndexedDbStore } from './IndexedDbStore';
import { openNodeSqlite } from './nodeSqlite';

runStoreContract('SqliteStore', async () => SqliteStore.open(openNodeSqlite(':memory:')));

// A fresh database name per store keeps the tests isolated without tearing
// IndexedDB down between them.
let dbCounter = 0;
runStoreContract('IndexedDbStore', async () => IndexedDbStore.open(`eqdaily-test-${dbCounter++}`));

runGarminStoreContract('SqliteStore', async () => SqliteStore.open(openNodeSqlite(':memory:')));

test('IndexedDbStore cannot hold Garmin data: the write rejects instead of silently succeeding', async () => {
  const store = await IndexedDbStore.open(`eqdaily-test-${dbCounter++}`);
  await expect(store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [] })).rejects.toThrow(/not available in the browser/);
  await store.close();
});

test('IndexedDbStore skips Garmin readings in an import (a backup made on Android) and says how many', async () => {
  const store = await IndexedDbStore.open(`eqdaily-test-${dbCounter++}`);
  const garmin = [
    { date: '2026-10-01', metric: 'steps' as const, value: 9000, complete: true },
    { date: '2026-10-02', metric: 'steps' as const, value: 1, complete: true },
  ];
  const r = await store.applyImport({ newQuestions: [], updatedQuestions: [], answers: [], garmin }, true);
  expect(r).toMatchObject({ garminAdded: 0, garminSkipped: 2 });
  expect(await store.garminBetween('2000-01-01', '2100-01-01')).toEqual([]);
  await store.close();
});
