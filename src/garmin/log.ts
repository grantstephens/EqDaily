import { appendLines, stampLine } from '../domain/garminLog';

/** Where the log lives between launches. Implementations: platform/garminLog.native.ts / .web.ts. */
export interface GarminLogSink {
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

export interface GarminLogger {
  /** log timestamps and keeps one line. Synchronous to the caller; persistence happens behind it. Never throws. */
  log(text: string): void;
  /** lines returns every kept line, oldest first, after pending writes land. Never rejects. */
  lines(): Promise<string[]>;
  /** clear forgets every line. Never rejects. */
  clear(): Promise<void>;
}

/**
 * createGarminLogger keeps the newest MAX_LOG_LINES lines in memory and in the sink. Writes are chained, so
 * overlapping log() calls cannot interleave, and a failing sink is swallowed: a diagnostic aid must never
 * be the thing that breaks a sync.
 */
export function createGarminLogger(sink: GarminLogSink, now: () => Date): GarminLogger {
  let kept: string[] = [];
  let loaded: Promise<void> | null = null;
  let chain: Promise<void> = Promise.resolve();

  const load = () => (loaded ??= sink.read().then(
    (text) => { kept = text.split('\n').filter((l) => l !== ''); },
    () => { kept = []; },
  ));
  const persist = () => sink.write(kept.length === 0 ? '' : `${kept.join('\n')}\n`).catch(() => {});
  const enqueue = (job: () => Promise<void>) => { chain = chain.then(job); };

  return {
    log(text) {
      const line = stampLine(now(), text);
      enqueue(async () => {
        await load();
        kept = appendLines(kept, [line]);
        await persist();
      });
    },
    async lines() {
      await chain;
      await load();
      return [...kept];
    },
    async clear() {
      enqueue(async () => {
        await load();
        kept = [];
        await persist();
      });
      await chain;
    },
  };
}
