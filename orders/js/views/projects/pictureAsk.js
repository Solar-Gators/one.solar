/**
 * The place under a Build request's description that says a picture goes in it (164): "Paste a picture of the part here", and a tick once
 * one is there. How it asks is the form's own choice (Processes and builders): 'required', 'optional', or nothing.
 */
import { choosePictures } from '../../textPictures.js';

const HAS = /!\[[^\]]*\]\(picture:/;

export const pictureAsk = (need) => (need !== 'required' && need !== 'optional' ? '' : `<div class="pm-pic-ask" data-pic-ask="${need}">
    <button type="button" data-pic-choose><span class="pm-pic-ask-todo">Paste a picture of the part here${need === 'required' ? ' <span class="pm-req" title="Required">*</span>' : ' <span class="muted small">(optional)</span>'}
        <span class="muted small">or click to choose one</span></span><span class="pm-pic-ask-done" role="status"></span></button>
    <p class="field-error" role="alert" hidden></p></div>`);

/** Keeps it up to date while the form is written, and holds back a request that needs a picture and has none. */
export function bindPictureAsk(form) {
  const parts = () => {
    const box = form.querySelector('[data-pic-ask]');
    return box && { box, text: box.closest('.field').querySelector('textarea'), error: box.querySelector('.field-error') };
  };
  const look = () => {
    const p = parts();
    if (!p) return;
    const done = HAS.test(p.text.value);
    if (done === p.box.classList.contains('is-done')) return;
    p.box.classList.toggle('is-done', done);
    p.box.querySelector('.pm-pic-ask-done').textContent = done ? '✓ Picture added' : '';
    if (done) p.error.hidden = true;
  };
  form.addEventListener('input', look);
  form.addEventListener('change', look);
  form.addEventListener('click', (e) => e.target.closest('[data-pic-choose]') && choosePictures(parts().text));
  form.addEventListener('submit', (e) => {
    look();
    const p = parts();
    if (p?.box.dataset.picAsk !== 'required' || p.box.classList.contains('is-done') || !form.checkValidity()) return;   // (another empty question is said first)
    e.preventDefault();
    e.stopImmediatePropagation();
    p.error.textContent = 'This needs a picture. Paste one into the box above, or choose one, then send it again.';
    p.error.hidden = false;
    p.text.focus();
    p.box.scrollIntoView({ block: 'center' });
  }, true);
}
