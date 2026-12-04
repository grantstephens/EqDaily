// Garmin's servers answer CORS preflight with 403, so a browser page cannot call them: no key store here.
export const garminSupported = false;

export async function getGarminKey(): Promise<string | null> { return null; }
export async function setGarminKey(_key: string): Promise<void> { throw new Error('Garmin sync is not available in the browser'); }
export async function clearGarminKey(): Promise<void> {}
