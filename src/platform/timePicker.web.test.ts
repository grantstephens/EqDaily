import { pickTime } from './timePicker.web';

/** The parts of a DOM element pickTime uses; `dialog` closes as the browser's does. */
class FakeElement extends EventTarget {
  style = {};
  value = '';
  returnValue = '';
  textContent = '';
  constructor(readonly tag: string) { super(); }
  setAttribute() {}
  append() {}
  remove() {}
  showModal() {}
  close(value?: string) {
    if (value !== undefined) this.returnValue = value;
    this.dispatchEvent(new Event('close'));
  }
}

let made: FakeElement[];
const find = (tag: string, text = '') => made.find((e) => e.tag === tag && e.textContent === text)!;

beforeEach(() => {
  made = [];
  (globalThis as { document?: unknown }).document = {
    body: new FakeElement('body'),
    createElement: (tag: string) => { const e = new FakeElement(tag); made.push(e); return e; },
  };
});
afterEach(() => { delete (globalThis as { document?: unknown }).document; });

test('a half-typed time is not committed; OK commits what the field then holds', async () => {
  const picked = pickTime('22:00');
  const input = find('input');
  for (const partial of ['00:00', '07:00', '07:30']) {
    input.value = partial;
    input.dispatchEvent(new Event('change'));
  }
  find('dialog').close(find('button', 'OK').value);
  await expect(picked).resolves.toBe('07:30');
});
test('Cancel and Escape resolve null, whatever was typed', async () => {
  const cancelled = pickTime('22:00');
  find('input').value = '07:30';
  find('button', 'Cancel').dispatchEvent(new Event('click'));
  await expect(cancelled).resolves.toBeNull();

  made = [];
  const escaped = pickTime(null);
  expect(find('input').value).toBe('22:00');
  find('dialog').close();
  await expect(escaped).resolves.toBeNull();
});
