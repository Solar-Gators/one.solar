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
import { draftOwner, dropDraft, keepDraft, readDraft } from '../../shared/drafts.js';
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

const feeds = new Map();   // per record, the feed on the page now: { me, box, comments, refresh }
const MAYBE = 'one.solar didn\'t answer, so this comment may already be posted. Look for it above before you post it again.';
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
  const mine = `${me} ${name}`;
  const tried = `sent:${name}`;   // kept beside the words from when they're sent until the answer: { words, had: the comments there were }
  const feed = { me, box, comments: before?.me === me ? before.comments : null };
  for (const [key, f] of feeds) if (!f.box.isConnected) feeds.delete(key);   // pages they've left don't stay in memory
  feeds.set(name, feed);
  const latest = () => feeds.get(name) || feed;
  const unanswered = () => {
    try { return JSON.parse(readDraft(tried)?.value); } catch { return null; }
  };
  /** Is the comment that got no answer in this list after all? */
  const landed = (list, t = unanswered()) => !!t && list.some((c) => !t.had.includes(c.id) && c.author_id === me && c.body.trim() === t.words.trim());
  const done = (words) => {
    dropDraft(tried);
    clearSent(name, words);
  };
  /** While the box holds words that got no answer (also after a reload), it says they may be posted already. */
  const warn = () => {
    const line = box.querySelector('.os-comment-error');
    const t = !sending.has(mine) && unanswered();
    if (t && line && box.querySelector('textarea').value.includes(t.words)) line.textContent = MAYBE;
    else if (line?.textContent === MAYBE) line.textContent = '';
  };
  box.addEventListener('input', warn);
  const draw = () => {
    const fresh = document.createElement('div');
    fresh.innerHTML = activityHtml(history, feed.comments, { title, canComment, isAdmin });
    fresh.querySelector('textarea')?.setAttribute('data-typing', name);
    const typeOn = carryTyping(box, fresh, draftOwner());
    box.replaceChildren(...fresh.childNodes);
    typeOn();
    if (box.isConnected) restoreTyping(box);   // (else the page does, once it shows)
    warn();
  };
  feed.refresh = async () => {
    const now = await listComments(kind, id);
    if (!sending.has(mine) && landed(now)) done(unanswered().words);   // sent just before a reload: it's there
    if (JSON.stringify(now) === JSON.stringify(feed.comments)) return;
    feed.comments = now;
    draw();
  };
  draw();

  /** Posts it. No answer: it may have arrived all the same, so look before saying it didn't. */
  const post = async (body, sent) => {
    try {
      await addComment(kind, id, body);
    } catch (err) {
      if (err.refused) throw err;
      if (await listComments(kind, id).then((now) => landed(now, sent), () => false)) return;
      throw Object.assign(new Error(MAYBE), { maybe: true });
    }
  };
  const send = async (form) => {
    const sent = form.querySelector('textarea').value, body = sent.trim();
    if (!body || sending.has(mine)) return;   // Enter twice posts it once
    sending.add(mine);
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    form.querySelector('.os-comment-error').textContent = '';
    // The words stay in the box, and kept in this tab, until there's an answer. What's typed after them stays then too.
    keepDraft(name, sent, '');
    const t = { words: sent, had: (feed.comments || []).map((c) => c.id) };
    keepDraft(tried, JSON.stringify(t));
    let posted = false;
    try {
      try {
        await post(body, t);
      } finally {
        sending.delete(mine);
      }
      if (draftOwner() !== me) return;   // someone else has signed in on this page: their box is theirs
      posted = true;
      done(sent);
      await latest().refresh();   // (the page may have been drawn again meanwhile)
      const on = document.activeElement, now = liveBox(name);
      if (now && (on === document.body || now.form.contains(on))) now.focus();
    } catch (err) {
      if (draftOwner() !== me) return;
      if (!posted && !err.maybe) dropDraft(tried);
      const says = posted ? 'Your comment is posted, but the list could not be read again. Reload the page to see it.' : err.message;
      const now = liveBox(name)?.form;
      if (now) now.querySelector('.os-comment-error').textContent = says;
      else toast(says, posted ? 'ok' : 'bad');   // they went to another page
    } finally {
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
      await latest().refresh();
    } catch (err) {
      del.disabled = false;
      toast(err.message, 'bad');
    }
  });

  await feed.refresh().catch(() => {});
  if (feed.comments) supabase.rpc('os_mentions_seen', { p_kind: kind, p_id: id }).then(() => {}, () => {});
}
