import { pickBundle } from './files.web';

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

test('dismissing the file picker resolves, so the caller does not stay busy', async () => {
  const input = { click: () => input.oncancel?.(), oncancel: null as null | (() => void) };
  (globalThis as { document?: unknown }).document = { createElement: () => input };
  await expect(pickBundle()).resolves.toBeNull();
});

test('a file that cannot be read rejects, so it is not mistaken for a cancelled pick', async () => {
  const file = { name: 'backup.zip', arrayBuffer: () => Promise.reject(new Error('unreadable')) };
  const input = { files: [file], click: () => input.onchange?.(), onchange: null as null | (() => void) };
  (globalThis as { document?: unknown }).document = { createElement: () => input };
  await expect(pickBundle()).rejects.toThrow('unreadable');
});
