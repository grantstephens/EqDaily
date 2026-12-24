import { pickBundle } from './files.web';

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

test('dismissing the file picker resolves, so the caller does not stay busy', async () => {
  const input = { click: () => input.oncancel?.(), oncancel: null as null | (() => void) };
  (globalThis as { document?: unknown }).document = { createElement: () => input };
  await expect(pickBundle()).resolves.toBeNull();
});
