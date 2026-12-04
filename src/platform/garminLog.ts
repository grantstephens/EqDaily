/**
 * Where the Garmin sync log is kept between launches: a small text file in the app's own storage, never in the
 * database, never in backups, never sent anywhere. Implementations live in garminLog.native.ts and
 * garminLog.web.ts; Metro picks by platform. Garmin sync is Android-only, so web keeps nothing.
 */
/** readGarminLog never rejects: a missing or unreadable file reads as empty. */
export declare function readGarminLog(): Promise<string>;
/** writeGarminLog replaces the whole file; rejects on failure (the logger swallows that). */
export declare function writeGarminLog(text: string): Promise<void>;
