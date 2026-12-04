import type { SqlDatabase } from './sql';
import { SqliteStore } from './SqliteStore';
import { openNodeSqlite } from './nodeSqlite';

/** Wraps a real database and records the order statements start in. */
function recording(inner: SqlDatabase): SqlDatabase & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    exec: (sql) => { log.push(sql.trim().split(/\s+/)[0]!.toUpperCase()); return inner.exec(sql); },
    run: (sql, params) => inner.run(sql, params),
    all: (sql, params) => { log.push('ALL'); return inner.all(sql, params); },
    each: (sql, params) => {
      log.push('EACH');
      const rows = inner.each<any>(sql, params);
      return (async function* () {
        for await (const r of rows) { log.push('ROW'); yield r; }
      })();
    },
    close: () => inner.close(),
  };
}

describe('SqliteStore.allAnswers', () => {
  test('never streams while a write transaction is open (it is serialised like every other call)', async () => {
    const db = recording(openNodeSqlite(':memory:'));
    const store = await SqliteStore.open(db);
    const q = await store.addQuestion({ label: 'Mood', type: 'scale', config: { min: 0, max: 10 }, hideFromInsights: false });
    await store.setAnswer('2026-10-01', q.id, 1);
    db.log.length = 0;

    const reading = (async () => {
      const seen: string[] = [];
      for await (const a of store.allAnswers()) seen.push(a.date);
      return seen;
    })();
    const writing = Promise.all([2, 3, 4].map((d) => store.setAnswer(`2026-10-0${d}`, q.id, d)));
    await Promise.all([reading, writing]);

    let open = false;
    for (const entry of db.log) {
      if (entry === 'BEGIN') open = true;
      else if (entry === 'COMMIT' || entry === 'ROLLBACK') open = false;
      else if (entry === 'EACH' || entry === 'ROW') expect(open).toBe(false);
    }
  });
});

describe('SqliteStore migration', () => {
  test('a database from before Garmin sync opens, keeps its answers, and gains the Garmin tables', async () => {
    const db = openNodeSqlite(':memory:');
    await db.exec(`
      CREATE TABLE question (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, type TEXT NOT NULL,
        config TEXT NOT NULL, sort INTEGER NOT NULL, archived_at TEXT, created TEXT NOT NULL);
      CREATE TABLE answer (date TEXT NOT NULL, question_id INTEGER NOT NULL REFERENCES question(id),
        value TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY (date, question_id));
      CREATE TABLE option_usage (question_id INTEGER NOT NULL, option TEXT NOT NULL, count INTEGER NOT NULL,
        last_used TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (question_id, option));
      INSERT INTO question (label, type, config, sort, created) VALUES ('Mood', 'scale', '{"min":0,"max":10}', 0, '2026-10-01T00:00:00Z');
      INSERT INTO answer VALUES ('2026-10-01', 1, '7', '2026-10-01T00:00:00Z');
    `);
    const store = await SqliteStore.open(db);
    expect((await store.getAnswers('2026-10-01')).map((a) => a.value)).toEqual([7]);
    await store.applyGarminFetch({ group: 'steps', through: '2026-12-03', rows: [{ date: '2026-12-02', metric: 'steps', value: 9000, complete: true }] });
    expect(await store.garminDayCount()).toBe(1);
    await store.close();
  });
});
