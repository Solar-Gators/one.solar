/**
 * A small form in a dialog (Finances, Sponsors): title, body (HTML fields), ok (the button), and read(form), which returns
 * the answer or throws what's wrong; that shows in the dialog and it stays open. onOpen(form): once it's on the page.
 * Resolves to the answer, or null if closed.
 */
import { esc, errorBox } from './ui.js';

export function pickDialog({ title, body, ok = 'Save', danger = false, read, onOpen = null }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'card sheet-dialog';
    dialog.innerHTML = `<form method="dialog" novalidate><h2>${esc(title)}</h2>${body}<div data-pick-errors></div>
      <div class="form-actions pick-actions"><button type="button" class="btn btn-ghost" data-pick-cancel>Cancel</button><button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(ok)}</button></div></form>`;
    document.body.appendChild(dialog);
    let answer = null;
    const close = () => (dialog.close(), dialog.remove(), resolve(answer));
    dialog.querySelector('[data-pick-cancel]').addEventListener('click', close);
    dialog.addEventListener('cancel', (e) => (e.preventDefault(), close()));
    const form = dialog.querySelector('form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.checkValidity()) return form.reportValidity();
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        answer = await read(form);
        close();
      } catch (err) {
        const said = form.querySelector('[data-pick-errors]');
        said.innerHTML = errorBox(err);
        said.scrollIntoView({ block: 'nearest' });
        btn.disabled = false;
      }
    });
    dialog.showModal();
    onOpen?.(form);
    form.querySelector('select, input')?.focus();
  });
}
