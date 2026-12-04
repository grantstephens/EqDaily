/**
 * The Garmin Personal API key, kept in the platform's secret store (Android Keystore-backed secure
 * storage). Implementations live in garminAccess.native.ts and garminAccess.web.ts;
 * Metro picks by platform. The key never goes anywhere else: not SQLite, not CSV, not prefs, not logs.
 */
/** Whether Garmin sync can exist on this platform: native true, web false. */
export declare const garminSupported: boolean;
/** getGarminKey never rejects: a read failure reads as null (= not connected). */
export declare function getGarminKey(): Promise<string | null>;
/** setGarminKey rejects on failure; on web it always rejects. */
export declare function setGarminKey(key: string): Promise<void>;
/** clearGarminKey rejects on failure; on web it resolves. */
export declare function clearGarminKey(): Promise<void>;
