import { File, Paths } from 'expo-file-system';

import { defaultGarminSettings, parseGarminSettings, type GarminSettings } from '../domain/garminSettings';

const file = new File(Paths.document, 'garmin-settings.json');

export async function loadGarminPrefs(): Promise<GarminSettings> {
  try { return file.exists ? parseGarminSettings(JSON.parse(await file.text())) : defaultGarminSettings(); }
  catch { return defaultGarminSettings(); } // a corrupt file reads as a first launch
}
export async function saveGarminPrefs(s: GarminSettings): Promise<void> {
  if (file.exists) file.delete();
  file.create();
  file.writeSync(JSON.stringify(s));
}
