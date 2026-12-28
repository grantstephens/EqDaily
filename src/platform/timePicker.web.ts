const OK = 'ok';

function button(label: string, type: 'button' | 'submit'): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = type;
  b.textContent = label;
  b.style.cssText = 'font:inherit;padding:8px 16px;min-height:44px';
  return b;
}

/**
 * The time is read only when the dialog is confirmed (OK or Enter). The field's
 * own `change` event is no signal: browsers fire it while a time is half typed.
 */
export function pickTime(current: string | null): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'font:16px system-ui,sans-serif;border:0;border-radius:16px;padding:24px';
    const form = document.createElement('form');
    form.method = 'dialog'; // submitting closes the dialog with the OK button's value
    form.style.cssText = 'display:flex;flex-direction:column;gap:16px';

    const input = document.createElement('input');
    input.type = 'time';
    input.required = true;
    input.value = current ?? '22:00';
    input.setAttribute('aria-label', 'Time');
    input.style.cssText = 'font:inherit;font-size:24px;padding:8px';

    const cancel = button('Cancel', 'button');
    cancel.addEventListener('click', () => dialog.close());
    const ok = button('OK', 'submit');
    ok.value = OK;
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px';
    actions.append(cancel, ok);

    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === OK ? input.value : null);
    });
    form.append(input, actions);
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  });
}
