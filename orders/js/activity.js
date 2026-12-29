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
import { face } from '../../shared/look.js';
import { icon } from '../../shared/icons.js';
import { bindMentions } from './mentions.js';
import { enterPosts, enterHint } from './enterPosts.js';
import { carryTyping, clearSent, liveBox, restoreTyping } from './keepTyping.js';
import { ask } from '../../shared/ask.js';
import { draftOwner, keepDraft } from '../../shared/drafts.js';
import { toast } from '../../shared/toast.js';
import { onceOpen, postOnce } from './once.js';
import './textPictures.js';   // pictures in comments
import { friendlyMessage } from './messages.js';

function unwrap({ data, error }) {
  if (error) throw new Error(error.message || 'Something went wrong.');
  return data;
}

export const listComments = async (kind, id) =>
  unwrap(await supabase.from('os_comments').select('id, author_id, author_name, body, created_at, deleted_at').eq('kind', kind).eq('ref_id', id).order('created_at'));
const boxOf = (kind, id) => `comment:${kind}:${id}`;
/** Sent again after a lost connection it's still posted once (once.js). */
export const addComment = (kind, id, body) => postOnce(boxOf(kind, id), 'comment', { kind, id, body },
  async () => unwrap(await supabase.rpc('os_add_comment', { p_kind: kind, p_id: id, p_body: body })));
export const deleteComment = async (id) => unwrap(await supabase.rpc('os_delete_comment', { p_id: id }));

let peopleCache = null;
const team = () => (peopleCache ||= supabase.from('profiles').select('id, full_name, email').order('full_name').then(unwrap).then((all) => all.filter((p) => !isDeleted(p)))
  .catch((e) => ((peopleCache = null), Promise.reject(e))));

const feeds = new Map();   // per record, the feed on the page now: { me, box, comments, refresh }
const sending = new Set();

const sortKey = (e) => String(e.sortAt || (e.dateOnly ? `${String(e.when || '9999').slice(0, 10)}T23:59:59` : e.when || '9999'));

// ---- One line down the side (wb-08): people as faces with what they said in a box, changes as small icons ---------------------
// Every app's feed is drawn with these, Workbench's too (views/projects/item.js).

/** When, in few words: the time today, else the day. The whole date shows when it's pointed at. */
export function shortWhen(iso, dateOnly = false) {
  const full = dateOnly ? fmtDate(iso) : fmtDateTime(iso);
  const [day, now] = [new Date(iso), new Date()];
  const says = !dateOnly && day.toDateString() === now.toDateString() ? day.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    : fmtDate(iso).replace(`, ${now.getFullYear()}`, '');
  return `<time class="os-line-when"${iso ? ` datetime="${esc(iso)}"` : ''} title="${esc(full)}">${esc(says)}</time>`;
}
const row = (mark, html, cls, attrs = '') => `<li class="${cls}" ${attrs}><span class="os-line-mark">${mark}</span><div class="os-line-in">${html}</div></li>`;
/** Something someone said. tools: small buttons, seen when it's pointed at (always on a touch screen). name '' = a rule wrote it. */
export const commentRow = ({ name, when, html, tools = '', pinned = false, edited = false, gone = false, cls = '', attrs = '' }) =>
  row(name ? face(name, { alone: false }) : `<span class="os-line-dot">${icon('admin', 14)}</span>`,
    `<div class="os-line-head"><strong>${esc(name || 'A rule')}</strong> ${shortWhen(when)}${edited ? ' <span class="muted small">edited</span>' : ''}${
      tools ? `<span class="os-line-tools">${tools}</span>` : ''}${pinned ? `<span class="os-line-pinned">${icon('tack', 14)} Pinned</span>` : ''}</div>${html}`,
    `os-line-said${pinned ? ' is-pinned' : ''}${gone ? ' is-gone' : ''} ${cls}`, attrs);
const CHANGE_ICONS = { created: 'plus', updated: 'pencil', status: 'arrow', moved: 'arrow', carry: 'arrow', approval: 'shield', accepted: 'check', approve: 'check', received: 'check', paid_back: 'check',
  reject: 'stop', cancelled: 'stop', request_changes: 'comment', comment: 'comment', ordered: 'cart', order: 'cart', cost: 'finances', deleted: 'trash', archived: 'vault', restored: 'collapse', undone: 'collapse',
  link: 'link', dependency: 'link', document: 'file', file: 'file', members: 'people', plan: 'events', started: 'clock', inventory: 'inventory', stock: 'inventory' };
/** Something that changed: an icon and one grey line. */
export const changeRow = ({ kind, html, when, dateOnly = false, more = '' }) =>
  row(`<span class="os-line-dot">${icon(CHANGE_ICONS[kind] || 'pencil', 14)}</span>`, `<div class="os-line-did">${html} ${shortWhen(when, dateOnly)}</div>${more}`, `tl-${esc(kind)}`);

/** rows: [{ change, html }]. Only the ten newest changes show, and what people said; one button shows the rest. newestFirst: how rows come. */
const SHOWN = 10, unfolded = new Set();
export function foldOlder(rows, key, { newestFirst = false } = {}) {
  const changes = rows.filter((r) => r.change);
  const older = new Set(changes.length > SHOWN && !unfolded.has(key) ? (newestFirst ? changes.slice(SHOWN) : changes.slice(0, -SHOWN)) : []);
  let said = false;
  return rows.map((r) => {
    if (!older.has(r)) return r.html;
    const button = said ? '' : `<li class="os-line-more"><button type="button" class="btn btn-sm btn-ghost" data-older-changes="${esc(key)}">Show ${older.size} older change${older.size === 1 ? '' : 's'}</button></li>`;
    said = true;
    return button + r.html.replace('<li ', '<li hidden data-older ');
  }).join('');
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest?.('[data-older-changes]');
  if (!btn) return;
  unfolded.add(btn.dataset.olderChanges);
  const list = btn.closest('ol, ul'), rows = list.querySelectorAll('[data-older]');
  rows.forEach((li) => (li.hidden = false));
  btn.parentElement.remove();
  rows[0].tabIndex = -1;
  rows[0].focus({ preventScroll: true });
});

/** The feed's html: history and comments, oldest first. `comments` null: comments aren't available here. */
export function activityHtml(history, comments, { title = 'Activity', canComment = false, isAdmin = false, key = title } = {}) {
  const me = auth.user?.id;
  const rows = [
    ...history.map((e) => ({ ...e, at: sortKey(e) })),
    ...(comments || []).map((c) => ({ comment: true, c, at: c.created_at })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  const li = (e) => {
    if (!e.c) return changeRow({ kind: e.kind || 'created', html: e.text, when: e.when, dateOnly: e.dateOnly, more: e.comment ? `<blockquote>${esc(e.comment)}</blockquote>` : '' });
    const c = e.c;
    const mayDelete = !c.deleted_at && (c.author_id === me || isAdmin);
    return commentRow({ name: c.author_name || 'Someone', when: c.created_at, gone: !!c.deleted_at, cls: 'tl-comment os-comment', attrs: `id="comment-${esc(c.id)}"`,
      html: `<div class="os-comment-body rt-text">${c.deleted_at ? '<span class="muted">This comment was deleted.</span>' : renderRichText(c.body, { pictures: 'text' })}</div>`,
      tools: mayDelete ? `<button type="button" data-del-comment="${esc(c.id)}" aria-label="Delete this comment">Delete</button>` : '' });
  };
  const meName = auth.user?.full_name || auth.user?.email || '';
  return `<section class="os-record-activity" aria-label="${esc(title)}">
    <h2 class="os-label">${esc(title)}</h2>
    ${rows.length ? `<ol class="timeline os-line">${foldOlder(rows.map((e) => ({ change: !e.c, html: li(e) })), key)}</ol>` : `<p class="muted small">${history.length ? 'Nothing yet.' : 'No comments yet.'}</p>`}
    ${canComment && comments ? `<form class="os-comment-form" data-comment-form>
      <span class="os-avatar os-comment-face is-me" aria-hidden="true">${esc(initials(meName))}</span>
      <div class="os-comment-write">
        <textarea rows="2" placeholder="Leave a comment… use @ to mention someone" aria-label="Comment" data-rich data-pictures="text" required maxlength="5000"></textarea>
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
  const name = boxOf(kind, id);
  const before = feeds.get(name);
  const me = auth.user?.id;
  const mine = `${me} ${name}`;
  const feed = { me, box, comments: before?.me === me ? before.comments : null };
  for (const [key, f] of feeds) if (!f.box.isConnected) feeds.delete(key);   // pages they've left don't stay in memory
  feeds.set(name, feed);
  onceOpen(name);
  // After posting or deleting: this feed, and the newest one, as the page may have been drawn again meanwhile. Not only the newest:
  // a panel left before it had loaded can finish after the page did, and nobody sees that one.
  const refreshAll = () => Promise.all([...new Set([feed, feeds.get(name) || feed])].map((f) => f.refresh()));
  const draw = () => {
    const fresh = document.createElement('div');
    fresh.innerHTML = activityHtml(history, feed.comments, { title, canComment, isAdmin, key: name });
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

  const send = async (form) => {
    const sent = form.querySelector('textarea').value, body = sent.trim();
    if (!body || sending.has(mine)) return;   // Enter twice posts it once
    sending.add(mine);
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    form.querySelector('.os-comment-error').textContent = '';
    // The words stay in the box, and kept in this tab, until there's an answer: sent again, it's still posted once (once.js).
    keepDraft(name, sent, '');
    let posted = false;
    try {
      try {
        await addComment(kind, id, body);
      } finally {
        sending.delete(mine);
      }
      if (draftOwner() !== me) return;   // someone else has signed in on this page: their box is theirs
      posted = true;
      clearSent(name, sent);   // what was typed after it stays
      await refreshAll();
      const on = document.activeElement, now = liveBox(name);
      if (now && (on === document.body || now.form.contains(on))) now.focus();
    } catch (err) {
      if (draftOwner() !== me) return;
      if (err.firstTry) await refreshAll().catch(() => {});   // an earlier try is posted: show it, and keep what's in the box now
      const says = posted ? 'Your comment is posted, but the list could not be read again. Reload the page to see it.' : friendlyMessage(err);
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
      await refreshAll();
    } catch (err) {
      del.disabled = false;
      toast(err.message, 'bad');
    }
  });

  await feed.refresh().catch(() => {});
  if (feed.comments) supabase.rpc('os_mentions_seen', { p_kind: kind, p_id: id }).then(() => {}, () => {});
}
