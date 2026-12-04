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
