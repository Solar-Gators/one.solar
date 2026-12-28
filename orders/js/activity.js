/**
 * The Activity feed every record page shows (approved record layout; migration 082, plumbing part 3): what
 * happened to the record, from the page's own history, with comments in between, and a comment box under it.
 * "@" in the box picks a person; "@First Last" in a comment puts it in their Inbox. Requests, Inventory parts and
 * Events use it; Workbench items and sponsor cards keep their own comments (they had them first).
 *
 *   activityFeed(box, { kind: 'request', id, history: [{ when, text (html), comment?, kind?, dateOnly?, sortAt? }] })
 */
import { supabase } from './supabase.js';
import { auth } from './auth.js';
import { esc, fmtDate, fmtDateTime, initials, isDeleted, renderRichText } from './ui.js';
import { bindMentions } from './mentions.js';
import { enterPosts, enterHint } from './enterPosts.js';
import { carryTyping, clearSent, liveBox, restoreTyping } from './keepTyping.js';
import { ask } from '../../shared/ask.js';
import { draftOwner, dropDraft, keepDraft } from '../../shared/drafts.js';
import { toast } from '../../shared/toast.js';

function unwrap({ data, error }) {
  if (error) throw Object.assign(new Error(error.message || 'Something went wrong.'), { refused: !!error.code });   // a code: the database itself said no
  return data;
}

export const listComments = async (kind, id) =>
  unwrap(await supabase.from('os_comments').select('id, author_id, author_name, body, created_at, deleted_at').eq('kind', kind).eq('ref_id', id).order('created_at'));
export const addComment = async (kind, id, body) => unwrap(await supabase.rpc('os_add_comment', { p_kind: kind, p_id: id, p_body: body }));
export const deleteComment = async (id) => unwrap(await supabase.rpc('os_delete_comment', { p_id: id }));

let peopleCache = null;
const team = () => (peopleCache ||= supabase.from('profiles').select('id, full_name, email').order('full_name').then(unwrap).then((all) => all.filter((p) => !isDeleted(p)))
  .catch((e) => ((peopleCache = null), Promise.reject(e))));

const feeds = new Map();   // per record, the feed on the page now: { me, comments, refresh }
const sending = new Set();

const sortKey = (e) => String(e.sortAt || (e.dateOnly ? `${String(e.when || '9999').slice(0, 10)}T23:59:59` : e.when || '9999'));

/** The feed's html: history and comments, oldest first. `comments` null: comments aren't available here. */
export function activityHtml(history, comments, { title = 'Activity', canComment = false, isAdmin = false } = {}) {
  const me = auth.user?.id;
  const rows = [
    ...history.map((e) => ({ ...e, at: sortKey(e) })),
    ...(comments || []).map((c) => ({ comment: true, c, at: c.created_at })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  const li = (e) => {
    if (!e.comment || !e.c) {
      return `<li class="tl-${esc(e.kind || 'created')}">
        <div>${e.text}</div>
        <div class="muted small">${e.dateOnly ? fmtDate(e.when) : fmtDateTime(e.when)}</div>
        ${e.comment ? `<blockquote>${esc(e.comment)}</blockquote>` : ''}
      </li>`;
    }
    const c = e.c;
    const name = c.author_name || 'Someone';
    const mayDelete = !c.deleted_at && (c.author_id === me || isAdmin);
    return `<li class="tl-comment os-comment" id="comment-${esc(c.id)}">
      <span class="os-avatar os-comment-face" aria-hidden="true">${esc(initials(name))}</span>
      <div class="os-comment-box${c.deleted_at ? ' is-deleted' : ''}">
        <div class="os-comment-head"><strong>${esc(name)}</strong> <span class="muted small">· ${esc(fmtDateTime(c.created_at))}</span>
          ${mayDelete ? `<button type="button" class="link-btn os-comment-del" data-del-comment="${esc(c.id)}" aria-label="Delete this comment">Delete</button>` : ''}</div>
        <div class="os-comment-body rt-text">${c.deleted_at ? '<span class="muted">This comment was deleted.</span>' : renderRichText(c.body)}</div>
      </div>
    </li>`;
  };
  const meName = auth.user?.full_name || auth.user?.email || '';
  return `<section class="os-record-activity" aria-label="${esc(title)}">
    <h2 class="os-label">${esc(title)}</h2>
    ${rows.length ? `<ol class="timeline">${rows.map(li).join('')}</ol>` : `<p class="muted small">${history.length ? 'Nothing yet.' : 'No comments yet.'}</p>`}
    ${canComment && comments ? `<form class="os-comment-form" data-comment-form>
      <span class="os-avatar os-comment-face is-me" aria-hidden="true">${esc(initials(meName))}</span>
      <div class="os-comment-write">
        <textarea rows="2" placeholder="Leave a comment… use @ to mention someone" aria-label="Comment" data-rich required maxlength="5000"></textarea>
        <div class="os-comment-actions">${enterHint()}<button type="submit" class="btn btn-sm btn-primary">Comment</button></div>
        <div class="os-comment-error" role="alert"></div>
      </div>
    </form>` : ''}
  </section>`;
}

/**
 * Fill `box` with the feed for record (kind, id). The history shows straight away; comments are read and added
 * (and the person's mentions on this record cleared from their Inbox). Before migration 082 it's history only.
 * Drawn again with the page after something else was saved, it starts with the comments it had, so a half-written one
 * stays in its box (keepTyping.js), with the cursor.
 */
export async function activityFeed(box, { kind, id, history = [], title = 'Activity', canComment = true } = {}) {
  if (!box) return;
  const isAdmin = auth.hasRole('admin');
  const name = `comment:${kind}:${id}`;
  const before = feeds.get(name);
  const me = auth.user?.id;
  const feed = { me, comments: before?.me === me ? before.comments : null };
  feeds.set(name, feed);
  const draw = () => {
    const fresh = document.createElement('div');
    fresh.innerHTML = activityHtml(history, feed.comments, { title, canComment, isAdmin });
    fresh.querySelector('textarea')?.setAttribute('data-typing', name);
    const typeOn = carryTyping(box, fresh, draftOwner());
    box.replaceChildren(...fresh.childNodes);
    typeOn();
    if (box.isConnected) restoreTyping(box);   // (else the page does, once it shows)
  };
  feed.refresh = async () => {
    const now = await listComments(kind, id);
    if (JSON.stringify(now) === JSON.stringify(feed.comments)) return;
    feed.comments = now;
    draw();
  };
  draw();

  /** Posts it. No answer: it may have arrived all the same, so look before saying it didn't. Not posted: the words go back. */
  const post = async (body, sent) => {
    const had = new Set((feed.comments || []).map((c) => c.id));
    try {
      await addComment(kind, id, body);
    } catch (err) {
      const arrived = !err.refused && await listComments(kind, id).then((l) => l.some((c) => !had.has(c.id) && c.author_id === me && c.body.trim() === body), () => false);
      if (arrived) return;
      const now = liveBox(name), after = now?.value || '';
      if (now) {
        now.value = after ? `${sent}\n${after}` : sent;
        now.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (err.refused) {
        if (!now) keepDraft(name, sent, '');
        throw err;
      }
      // it can still turn up, so it isn't kept over a reload
      if (now && after) keepDraft(name, after, '');
      else if (now) dropDraft(name);
      throw new Error('one.solar didn\'t answer, so your comment may or may not be posted. Look for it here before you post it again.');
    }
  };
  const send = async (form) => {
    const sent = form.querySelector('textarea').value, body = sent.trim();
    if (!body || sending.has(name)) return;   // Enter twice posts it once
    sending.add(name);
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    form.querySelector('.os-comment-error').textContent = '';
    // It leaves the box, and what's kept in this tab, as it's sent: a reload before the answer comes can't bring back
    // words that were posted. What's typed after it stays.
    clearSent(name, sent);
    try {
      await post(body, sent);
      await feeds.get(name).refresh();   // (the page may have been drawn again meanwhile)
      const on = document.activeElement, now = liveBox(name);
      if (now && (on === document.body || now.form.contains(on))) now.focus();
    } catch (err) {
      const now = liveBox(name)?.form;
      if (now) now.querySelector('.os-comment-error').textContent = err.message;
      else toast(err.message, 'bad');   // they went to another page
    } finally {
      sending.delete(name);
      btn.disabled = false;
    }
  };
  box.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-comment-form]')) return;
    e.preventDefault();
    send(e.target);
  });
  // "@": pick a person, and their name goes in
  bindMentions(box, { people: team });
  enterPosts(box, '[data-comment-form] textarea', (ta) => send(ta.form));
  box.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-comment]');
    if (!del || !(await ask({ title: 'Delete this comment?', text: 'It shows as "deleted" to everyone.', ok: 'Delete comment', danger: true }))) return;
    del.disabled = true;
    try {
      await deleteComment(del.dataset.delComment);
      await feeds.get(name).refresh();
    } catch (err) {
      del.disabled = false;
      toast(err.message, 'bad');
    }
  });

  await feed.refresh().catch(() => {});
  if (feed.comments) supabase.rpc('os_mentions_seen', { p_kind: kind, p_id: id }).then(() => {}, () => {});
}
