import * as SecureStore from 'expo-secure-store';

const ITEM = 'eqdaily.garmin.apiKey';
export const garminSupported = true;

export async function getGarminKey(): Promise<string | null> {
  try { return await SecureStore.getItemAsync(ITEM); } catch { return null; } // unreadable = not connected, never a crash
}
export async function setGarminKey(key: string): Promise<void> { await SecureStore.setItemAsync(ITEM, key); }
export async function clearGarminKey(): Promise<void> { await SecureStore.deleteItemAsync(ITEM); }
