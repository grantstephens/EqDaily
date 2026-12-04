import { MAX_LOG_LINES } from '../domain/garminLog';
import { fakeLogger } from './fakes';
import { createGarminLogger } from './log';

const at = () => new Date(Date.UTC(2026, 12 - 1, 4, 6, 24, 31));

test('lines are timestamped, kept in order and written to the sink', async () => {
  const { logger, stored } = fakeLogger(at);
  logger.log('first');
  logger.log('second');
  expect(await logger.lines()).toEqual(['2026-12-04T06:24:31Z first', '2026-12-04T06:24:31Z second']);
  expect(stored()).toBe('2026-12-04T06:24:31Z first\n2026-12-04T06:24:31Z second\n');
});

test('overlapping log calls never interleave or lose a line', async () => {
  const { logger } = fakeLogger(at);
  for (let i = 0; i < 120; i++) logger.log(`line ${i}`); // none awaited, as the client does
  const lines = await logger.lines();
  expect(lines).toHaveLength(120);
  expect(lines.map((l) => l.replace(/^\S+ /, ''))).toEqual(Array.from({ length: 120 }, (_, i) => `line ${i}`));
});

test(`only the newest ${MAX_LOG_LINES} lines are kept, in memory and on disk`, async () => {
  const { logger, stored } = fakeLogger(at);
  for (let i = 0; i < MAX_LOG_LINES + 25; i++) logger.log(`n${i}`);
  const lines = await logger.lines();
  expect(lines).toHaveLength(MAX_LOG_LINES);
  expect(lines[0]).toMatch(/ n25$/);
  expect(lines.at(-1)).toMatch(/ n424$/);
  expect(stored().trimEnd().split('\n')).toHaveLength(MAX_LOG_LINES);
});

test('a new logger over the same sink starts from what was left on disk (it survives a restart)', async () => {
  const box = { text: '' };
  const sink = { read: async () => box.text, write: async (t: string) => { box.text = t; } };
  const first = createGarminLogger(sink, at);
  first.log('before the restart');
  await first.lines();
  const second = createGarminLogger(sink, at);
  second.log('after the restart');
  expect(await second.lines()).toEqual(['2026-12-04T06:24:31Z before the restart', '2026-12-04T06:24:31Z after the restart']);
});

test('a failing disk can never break logging: nothing throws or rejects, and the session still has its lines', async () => {
  const { logger, failWrites } = fakeLogger(at);
  failWrites.on = true;
  expect(() => logger.log('still fine')).not.toThrow();
  await expect(logger.lines()).resolves.toEqual(['2026-12-04T06:24:31Z still fine']);
  await expect(logger.clear()).resolves.toBeUndefined();
});

test('an unreadable log file reads as empty rather than failing the app', async () => {
  const logger = createGarminLogger({ read: async () => { throw new Error('EACCES'); }, write: async () => {} }, at);
  logger.log('x');
  expect(await logger.lines()).toEqual(['2026-12-04T06:24:31Z x']);
});

test('clear empties memory and disk, and logging carries on afterwards', async () => {
  const { logger, stored } = fakeLogger(at);
  logger.log('old');
  await logger.clear();
  expect(await logger.lines()).toEqual([]);
  expect(stored()).toBe('');
  logger.log('new');
  expect(await logger.lines()).toEqual(['2026-12-04T06:24:31Z new']);
});
