/**
 * Answer in the Inbox (mem-05, mem-01): one line under what somebody said, and Enter sends it as a comment on the same work item, request,
 * part or event, with their name in it, so they are told. Evaluations are left out: what is said there stays on their own page.
 *
 *   answerBox(r)          its html, or '' when it can't be answered from here. r: a row with its href, and who asks (thing.who, or help)
 *   sendAnswer(r, text)   → what was sent
 */
import { supabase } from './supabase.js';
import { esc } from './ui.js';
import { addComment } from './activity.js';
import { pm } from './projects/api.js';

const PLACES = [[/^projects\/#\/projects\/item\/([^/?]+)/, 'item'], [/^orders\/#\/requests\/([^/?]+)/, 'request'], [/^inventory\/#\/inventory\/items\/([0-9a-f-]{36})/, 'part'], [/^events\/#\/events\/e\/([0-9a-f-]{36})/, 'event']];
/** What the row's link leads to: { kind, name (its key, number or id) }, or null. */
export function placeOf(r) {
  for (const [re, kind] of PLACES) {
    const m = re.exec(r.href || '');
    if (m) return { kind, name: decodeURIComponent(m[1]) };
  }
  return null;
}
const typed = new Map();   // what was typed and not sent yet, while the page is drawn again or another row is looked at
const asker = (r) => r.help?.who || (r.thing?.who === 'Someone' ? '' : r.thing?.who) || '';

export const answerBox = (r) => (!placeOf(r) ? '' : `<form class="os-inbox-answer" data-answer-form>
    <input type="text" name="answer" maxlength="2000" autocomplete="off" placeholder="Answer${asker(r) ? ` ${esc(asker(r).split(' ')[0])}` : ''}…" aria-label="Your answer" value="${esc(typed.get(r.href) || '')}">
    <button type="submit" class="btn btn-primary">Answer</button></form>`);
export const keepAnswer = (r, text) => void (text ? typed.set(r.href, text) : typed.delete(r.href));

const one = async (query) => {
  const { data, error } = await query;
  if (error) throw error;
  if (!data?.length) throw new Error("It isn't there any more, or you can't open it.");
  return data;
};
export async function sendAnswer(r, text) {
  const { kind, name } = placeOf(r), who = asker(r);
  const body = who && !text.toLowerCase().includes(`@${who.toLowerCase()}`) ? `@${who} ${text}` : text;
  if (kind === 'item') {
    const id = r.help?.item || (await one(supabase.from('pm_items').select('id').eq('key', name)))[0].id;
    const to = r.help ? [r.help.who_id] : who ? (await supabase.from('profiles').select('id').eq('full_name', who)).data?.map((p) => p.id) || [] : [];
    await pm.comment(id, body, to);
  } else await addComment(kind, kind === 'request' ? (await one(supabase.from('requests').select('id').eq('request_number', name)))[0].id : name, body);
  typed.delete(r.href);
  return body;
}
