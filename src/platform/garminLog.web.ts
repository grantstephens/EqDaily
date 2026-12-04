// Garmin sync does not exist on web (Garmin refuses browser CORS), so there is never anything to keep.
export async function readGarminLog(): Promise<string> { return ''; }
export async function writeGarminLog(): Promise<void> {}
