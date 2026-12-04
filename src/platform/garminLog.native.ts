import { File, Paths } from 'expo-file-system';

const file = new File(Paths.document, 'garmin-log.txt');

export async function readGarminLog(): Promise<string> {
  try { return file.exists ? await file.text() : ''; }
  catch { return ''; }
}
export async function writeGarminLog(text: string): Promise<void> {
  if (file.exists) file.delete();
  file.create();
  file.write(text);
}
