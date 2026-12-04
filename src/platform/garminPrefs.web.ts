import { defaultGarminSettings, type GarminSettings } from '../domain/garminSettings';

export async function loadGarminPrefs(): Promise<GarminSettings> { return defaultGarminSettings(); }
export async function saveGarminPrefs(_s: GarminSettings): Promise<void> { throw new Error('Garmin sync is not available in the browser'); }
