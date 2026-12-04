import type { GarminSettings } from '../domain/garminSettings';

/**
 * Garmin sync's non-secret preferences (metric switches, auto-sync, bookkeeping). Implementations live in
 * garminPrefs.native.ts and garminPrefs.web.ts; Metro picks by platform. The API key is never stored here.
 */
/** loadGarminPrefs never rejects: a missing or corrupt file reads as the defaults. */
export declare function loadGarminPrefs(): Promise<GarminSettings>;
/** saveGarminPrefs rejects on failure; on web it always rejects. */
export declare function saveGarminPrefs(s: GarminSettings): Promise<void>;
