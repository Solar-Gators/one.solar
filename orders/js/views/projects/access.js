/**
 * Asking for access to a Space (159). Anything with data-ask-access="works:<space id or key, or an item's name>" opens the question;
 * a refused save offers it by itself (kit.js → refused). Whoever runs the Space answers in their Inbox or in Settings → People.
 */
import { esc } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { formDialog, toast, loadBase, invalidate, personName } from './kit.js';

const WORDS = { works: ['Ask to work in', 'add and change its work'], runs: ['Ask to help run', 'change how it\'s set up and who works in it'] };
const either = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] || 'an Admin');

export async function askAccess(level, space) {
  const b = await loadBase();
  const p = b.projectById.get(space) || b.projectByKey.get(String(space).toUpperCase());
  const now = p ? await pm.myAccess(p.id).catch(() => null) : null;
  const [title, what] = WORDS[level];
  const waiting = now?.waiting && (now.waiting.level === level || now.waiting.level === 'runs');
  const res = await formDialog({
    title: p ? `${title} ${esc(p.name)}` : 'Ask for access', submit: waiting ? '' : 'Ask', cancel: waiting ? 'Close' : '',
    body: waiting ? `<p>You already asked. ${esc(either(now.whom))} will see it in their Inbox, and you'll hear in yours.</p>`
      : `<p>${p ? `You can look at this Space. To ${what}, you need a yes from ${esc(either(now?.whom || []))}.` : 'If this Space exists, whoever runs it gets your question.'}</p>
        <div class="field"><label for="ax-note">What do you want to do? (optional)</label><textarea id="ax-note" name="note" rows="2" maxlength="300" placeholder="I'm wiring the battery box"></textarea></div>`,
    onSubmit: (f) => pm.askAccess(p?.id || space, level, f.elements.note.value),
  });
  if (!res || waiting) return;
  if (res.state !== 'allowed') return void toast(p ? `Asked. You'll hear in your Inbox when ${either(res.asked || [])} answers.` : 'Asked. If the Space exists, you\'ll hear in your Inbox.');
  invalidate();
  toast('You can already do this. The page is up to date now.');
  dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Settings → People: the people waiting for an answer. */
export const waitingRows = (b, waiting) => (!waiting.length ? '' : `<section class="card pm-asking"><h2>Asking for access</h2><ul class="pm-mini">${waiting.map((r) => `<li data-request="${esc(r.id)}"><strong>${esc(personName(b, r.user))}</strong> asks to ${r.level === 'runs' ? 'help run this Space' : 'work here'}${r.note ? `: <span class="muted">${esc(r.note)}</span>` : '.'}
  <span class="card-actions"><button type="button" class="btn btn-sm" data-answer="no">Not now</button><button type="button" class="btn btn-sm btn-primary" data-answer="yes">Allow</button></span></li>`).join('')}</ul></section>`);
