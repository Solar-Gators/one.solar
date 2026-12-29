/**
 * Events → "What should we do differently next time?" (121). On an event that's over, the people running it get one box;
 * everyone else who can see the event reads the answer. In the form, the last answers for the same event (or its
 * category) are at the top, while there's still time to use them. Empty: nothing shows.
 */
import { esc, renderRichText, errorBox } from '../../ui.js';
import { ev } from '../../events/api.js';
import { phase } from '../../events/core.js';
import { lessonsFor } from '../../events/lessons.js';
import { guardLeaving, releaseGuard } from '../../leaveGuard.js';
import { runs, eventHref, toast } from './kit.js';
import '../../textPictures.js';   // pictures in its texts

const QUESTION = 'What should we do differently next time?';
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
/** What's being written, by event: checking someone in draws the page again, and mustn't lose it.
 * { text, was }: was is the answer it started from, so someone else's newer one isn't written over. */
const drafts = new Map();

/** The card on the event's page. Leaves the box empty when there's nothing to show. */
export function lessonCard(box, e, config) {
  if (Number(config.schemaVersion) < 121 || (e.kind || 'event') !== 'event' || phase(e) !== 'over') return;
  const host = runs(e);
  if (!host && !e.lesson) return;
  const show = () => {
    box.innerHTML = `<section class="card ev-lesson"><div class="card-head"><h2>${QUESTION}</h2>
      ${host ? '<button type="button" class="btn btn-sm" data-lesson-edit>Edit</button>' : ''}</div>
      <div class="rt-text">${renderRichText(e.lesson, { pictures: 'text' })}</div>
      <p class="hint">${e.lesson_by_name ? `${esc(e.lesson_by_name)}, ` : ''}${esc(day(e.lesson_at))}</p></section>`;
    box.querySelector('[data-lesson-edit]')?.addEventListener('click', () => write(true));
  };
  const write = (focus = false) => {
    const was = drafts.get(e.id)?.was ?? (e.lesson || '');
    box.innerHTML = `<section class="card ev-lesson"><form><label for="ev-lesson">${QUESTION}</label>
      <div data-error aria-live="polite"></div>
      <textarea id="ev-lesson" data-rich data-pictures="text" rows="2" maxlength="2000" placeholder="e.g. Bring a second extension cord">${esc(drafts.get(e.id)?.text ?? was)}</textarea>
      <p class="hint">Shown when someone plans this event, or one in its category, again. Everyone who can see this event can read it.</p>
      <div class="form-actions">${was ? '<button type="button" class="btn btn-ghost" data-lesson-cancel>Cancel</button>' : ''}
        <button type="submit" class="btn btn-sm">Save</button></div></form></section>`;
    const text = box.querySelector('textarea');
    if (focus) text.focus();
    text.addEventListener('input', () => (text.value === was ? drafts.delete(e.id) : drafts.set(e.id, { text: text.value, was })));
    guardLeaving(box, () => drafts.has(e.id) && !!box.querySelector('textarea'));
    const done = () => {
      drafts.delete(e.id);
      releaseGuard();
      if (e.lesson) show();
      else write();
    };
    box.querySelector('[data-lesson-cancel]')?.addEventListener('click', done);
    box.querySelector('form').addEventListener('submit', async (x) => {
      x.preventDefault();
      const btn = x.target.querySelector('[type=submit]');
      if (text.value.trim() === was.trim()) return was ? done() : text.focus();
      btn.disabled = true;
      try {
        Object.assign(e, await ev.saveLesson(e.id, text.value, was));
        toast(e.lesson ? 'Saved. It shows when this is planned again.' : 'Cleared');
        done();
      } catch (err) {
        btn.disabled = false;
        box.querySelector('[data-error]').innerHTML = errorBox(err);
      }
    });
  };
  if (e.lesson && !drafts.has(e.id)) show();
  else write();
}

/** At the top of the form: follows the title and category as they're filled in. */
export async function lessonsInForm(box, form, { except, config }) {
  if (Number(config.schemaVersion) < 121) return;
  const rows = await ev.lessons().catch(() => null);
  if (!rows) return void (box.innerHTML = '<p class="hint">Couldn\'t load the notes from past events. You can still plan this one.</p>');
  const draw = () => {
    const list = lessonsFor({ title: form.elements.title.value, category_id: form.elements.category.value }, rows, { except });
    const html = list.length ? `<aside class="ev-lessons" aria-label="Notes from last time"><strong>To do differently this time</strong><ul>${list.map((r) =>
      `<li><div class="rt-text">${renderRichText(r.lesson, { pictures: 'text' })}</div><a class="small" href="${eventHref(r.id)}" target="_blank" rel="noopener">${esc(r.title)}, ${esc(day(r.starts_at))}</a></li>`).join('')}</ul></aside>` : '';
    if (html !== box.dataset.html) box.innerHTML = box.dataset.html = html;
  };
  form.elements.title.addEventListener('input', draw);
  form.elements.category.addEventListener('change', draw);
  draw();
}
