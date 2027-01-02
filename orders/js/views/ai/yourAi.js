/**
 * account/#/account/ai (130): "Your AI". How to connect an AI app (guides.js), what it asked for that waits for
 * this person's OK, the AIs they connected, each with its level, and what those did. Opened from My account.
 * Everything redraws in place, and the cursor goes to the part that changed.
 */
import { esc, errorBox, fmtDateTime, bindCopyButtons, howItWorks } from '../../ui.js';
import { ask } from '../../../../shared/ask.js';
import { toast } from '../../../../shared/toast.js';
import { setInboxCount } from '../../../../shared/frame.js';
import { api } from '../../api.js';
import { settingName } from '../adminSetup.js';
import { undoOf, undoSeconds, undoable } from '../../undoStep.js';
import { connectSteps, bindGuides, guidesOf } from './guides.js';
import { ai, appSignIn, framed, mayUseAi, TEAM_ONLY_TEXT, AI_ADDRESS, LEVELS, level, levelShown, within, aiName } from './core.js';
import { againIn, loadError } from '../../tryAgain.js';

const DAY = 24 * 60 * 60 * 1000;
/** Roles and settings reach other people, so approving one is asked twice. */
const ASK_TWICE = /role|setting|permission/;
const stateOf = (r) => (r.state === 'waiting' && Date.now() - new Date(r.created_at) >= DAY ? 'expired' : r.state);
const OUTCOME = { done: ['Confirmed', 'tone-green'], refused: ['Not done', 'tone-gray'], expired: ['Expired', 'tone-amber'] };
/** What the database wrote about a request, from the real records: what it is, then "From:" and "To:" (now, and after), then the rest. */
function readSummary(summary) {
  const [first = 'Request', ...lines] = String(summary || '').split('\n').filter((l) => l.trim());
  const title = first.replace(/^(Change the setting )([a-z]+\.\w+)$/, (_, words, key) => `${words}“${settingName(key)}”`);
  const part = (word) => lines.find((l) => l.startsWith(`${word}: `))?.slice(word.length + 2);
  const [from, to] = [part('From'), part('To')];
  const change = from !== undefined && to !== undefined;
  return { title, from, to, change, rest: change ? lines.filter((l) => !/^(From|To): /.test(l)) : lines };
}
/** Which AI asked (an older request may not say). */
const asker = (r) => (r.ai ? `Asked by <bdi>${esc(aiName(r.ai))}</bdi>` : 'Asked');
/**
 * What a waiting request would do, as the database reads the records now (ai_request_facts, 168). The AI's own words are only ever its
 * note, and marked as such. The button says what pressing it does.
 */
const WHAT = {
  approve: ['Approve this order?', 'Approve the order'], request_changes: ['Send this order back for changes?', 'Send it back'], reject: ['Reject this order?', 'Reject the order'],
  ordered: ['Mark this order as ordered?', 'Mark as ordered'], roles: ['Change what this person may do?', 'Change the roles'], setting: ['Change this setting?', 'Change the setting'],
};
/** An ability (173) brings its own two sentences, from the database. */
const words = (f) => { const [title, yes] = f?.what === 'ability' ? [f.title, f.yes] : WHAT[f?.what] || ['This record is gone', 'Approve']; return { title, yes }; };
/** A row's value, all of it; a change as what it is now, and under it what it will be. */
const factHtml = ([, now, after]) => (after === undefined ? esc(now) : `<span class="ai-was"><b>Now:</b> ${esc(now || 'Nothing')}</span><span class="ai-will"><b>After:</b> ${esc(after || 'Nothing')}</span>`);
const factsHtml = (f) => (f.gone ? '<p>The record this was about isn\'t there any more, so there is nothing to approve.</p>' : `
  <p class="ai-about">${f.link ? `<a href="../${esc(f.link)}" target="_blank" rel="noopener"><bdi>${esc(f.name)}</bdi></a>` : `<bdi>${esc(f.what === 'setting' ? settingName(f.name) : f.name)}</bdi>`}</p>
  ${f.what === 'ability' && !f.before && !f.after ? '' : `<dl class="ai-change"><div><dt>Now</dt><dd>${esc(f.before || 'Nothing')}</dd></div><div><dt>After</dt><dd>${esc(f.after || 'Nothing')}</dd></div></dl>`}
  ${f.warning ? `<p class="hint hint-warn">${esc(f.warning)}</p>` : ''}
  ${f.rows?.length ? `<dl class="ai-facts">${f.rows.map((r) => `<div><dt>${esc(r[0])}</dt><dd>${factHtml(r)}</dd></div>`).join('')}</dl>` : ''}
  ${f.items?.length ? `<details class="ai-items"${f.what === 'ability' || f.items.length <= 5 ? ' open' : ''}><summary>${f.items.length === 1 ? '1 item' : `${f.items.length} items`}</summary><ul>${f.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>` : ''}
  ${f.note ? `<div class="ai-note"><span>${f.what === 'approve' || f.what === 'ordered' ? 'Note' : 'Reason'} your AI wrote. It is saved under your name:</span><q>${esc(f.note)}</q></div>` : ''}`);

/** What a tool did, and what it tried to do when it was turned down. */
const DID = {
  spending: ['Added up spending', 'add up spending'], subsystem_overview: ['Looked at a subsystem', 'look at a subsystem'],
  whoami: ['Checked who you are', 'check who you are'], search: ['Searched one.solar', 'search one.solar'], my_work: ['Looked at your work', 'look at your work'],
  list_items: ['Listed Workbench items', 'list Workbench items'], get_item: ['Opened a Workbench item', 'open a Workbench item'],
  vault_list: ['Looked in the Vault', 'look in the Vault'], vault_find: ['Searched the Vault', 'search the Vault'], list_events: ['Listed events', 'list events'],
  list_orders: ['Listed orders', 'list orders'], get_order: ['Opened an order', 'open an order'], budget_summary: ['Looked at the budget', 'look at the budget'],
  inventory_find: ['Looked for parts', 'look for parts'], people_find: ['Looked for people', 'look for people'], team_files_find: ['Looked for team files', 'look for team files'],
  evals: ['Looked at evals', 'look at evals'], scope_map: ['Looked at the CE Scope Map', 'look at the CE Scope Map'],
  comment: ['Wrote a comment', 'write a comment'], create_item: ['Added a Workbench item', 'add a Workbench item'], update_item: ['Changed a Workbench item', 'change a Workbench item'],
  answer_event: ['Answered an invitation', 'answer an invitation'], create_order_draft: ['Saved an order as a draft', 'save an order as a draft'],
  vault_add_folder: ['Added a Vault folder', 'add a Vault folder'], vault_add_file: ['Added a Vault file', 'add a Vault file'],
  request_role_change: ['Asked you to change roles', 'ask for a role change'], request_setting_change: ['Asked you to change a setting', 'ask for a setting change'],
  abilities: ['Looked at what it can do', 'look at what it can do'], look_up: ['Looked something up', 'look something up'], do: ['Made a change', 'make a change'],
  request_order_decision: ['Prepared a decision on an order', 'prepare a decision on an order'],
  // what may be done as a list (185)
  record_watch: ['Changed what you watch', 'change what you watch'], workbench_change_item: ['Changed a Workbench item', 'change a Workbench item'],
  workbench_link_items: ['Changed which item waits for which', 'change which item waits for which'], workbench_link_record: ['Changed what an item is linked to', 'change what an item is linked to'],
  inventory_take: ['Took parts out', 'take parts out'], inventory_put_back: ['Put parts back', 'put parts back'], inventory_move: ['Moved stock', 'move stock'],
  inventory_save_part: ['Added or changed a part', 'add or change a part'], inventory_save_lot: ['Changed a lot', 'change a lot'],
  orders_budget_line: ['Changed the budget line of an order', 'change the budget line of an order'], events_save_shift: ['Added or changed a shift', 'add or change a shift'],
  sponsors_contact: ['Wrote down a contact with a sponsor', 'write down a contact with a sponsor'],
};
/** An ability's own title comes with the row: "Change a wire". */
const didText = (r) => { if (r.title) return r.ok ? r.title : `Tried: ${r.title}`; const [did, tried] = DID[r.tool] || ['Used a tool', 'use a tool']; return r.ok ? did : `Tried to ${tried}`; };
/** Records without a number of their own: what kind of thing it was, as a link. */
const KINDS = { item: 'an item', order: 'an order', part: 'a part', sponsor: 'a sponsor', event: 'an event', shift: 'a shift', poll: 'a poll', schedule: 'a shift schedule', space: 'a Space', purchase: 'a purchase' };
const recordHtml = (r) => { const word = esc(r.number || KINDS[r.kind] || 'a record'); return r.link ? `<a href="../${esc(r.link)}">${word}</a>` : word; };
/** One change, or a list of them in one go: "Changed a Workbench item, 21 at once". The database gives the numbers (ai_about_shown). */
function changeHtml(r) {
  const none = r.refused >= r.times;
  const what = didText({ ...r, title: DID[r.tool] ? '' : r.title, ok: !none });
  return `${esc(what)}${r.times > 1 ? `, ${r.times} at once` : ''}${none ? ' <span class="chip-tone tone-amber">Didn\'t work</span>' : r.refused ? ` <span class="chip-tone tone-amber">${r.refused} didn't work</span>` : ''}${
    r.about?.length ? `<span class="ai-records">${r.about.map(recordHtml).join(' ')}</span>` : ''}`;
}
const LOG_STEP = 5;

export async function renderYourAi(el, { config }) {
  const guides = guidesOf(config.aiSteps);
  const head = `<div class="page-header"><div><h1>Your AI</h1><p class="subtitle"><a href="#/account">Back to My account</a></p></div></div>`;
  if (framed()) {
    el.innerHTML = `${head}<div class="account-page"><section class="card"><p>For your safety, this page doesn't work inside another page. Open one.solar in its own tab.</p></section></div>`;
    return;
  }
  const closed = () => { el.innerHTML = `${head}<div class="account-page"><section class="card"><p>${TEAM_ONLY_TEXT}</p></section></div>`; };
  if (!mayUseAi()) return closed();
  let home;
  let log;   // null: it didn't load, which doesn't stop the rest
  const shown = { changes: LOG_STEP, looked: LOG_STEP };
  const load = async () => { [home, log] = await Promise.all([ai.home(), ai.log().then((l) => ({ changes: l?.changes || [], looked: l?.looked || [] }), () => null)]); };
  const redraw = async (focus) => {
    await load();
    if (home.open === false) return closed();
    draw();
    el.querySelector(focus)?.focus();
  };

  const rowHtml = { changes: changeHtml, looked: (r) => `${esc(didText(r))}${r.ok ? '' : ' <span class="chip-tone tone-amber">Didn\'t work</span>'}` };
  const logRows = (k) => log[k].slice(0, shown[k]).map((r) => `<li tabindex="-1"><span>${rowHtml[k](r)}</span>
    <span class="muted small">${r.ai ? `<bdi>${esc(aiName(r.ai))}</bdi>, ` : ''}${esc(fmtDateTime(r.at))}</span></li>`).join('');
  const logMore = (k) => (log[k].length > shown[k] ? '<button type="button" class="btn" data-more>Show more</button>' : '');
  const logCard = (k, title, about, none) => `<section class="card" data-log="${k}"><h2>${title}</h2>
    ${log === null ? '<p class="muted">This list didn\'t load. Open the page again to try once more.</p>'
    : log[k].length ? `<p class="muted">${about}</p><ul class="ai-log">${logRows(k)}</ul><div data-more-at>${logMore(k)}</div>`
      : `<div class="empty"><p>${none}</p></div>`}</section>`;
  const logCards = () => logCard('changes', 'What your AI changed', 'The latest first. Open a record to see in its History what changed. Only you see this list.', 'Nothing changed yet.')
    + (log === null ? '' : logCard('looked', 'What else it did', 'What it looked up isn\'t kept, only what kind of thing it did.', 'Nothing yet.'));

  /** The number on the bell counts what waits here too. */
  const recount = () => api.myInbox().then((rows) => setInboxCount(rows.length), () => {});

  function requestCard(r, i) {
    const on = home.on && home.ready;
    const f = r.facts || { gone: true };
    const w = words(f);
    const can = on && !f.gone && !f.changed;
    return `<article class="ai-request" data-request="${esc(r.id)}" aria-labelledby="ai-r-${i}">
      <h3 id="ai-r-${i}">${esc(w.title)}</h3>
      <p class="muted small">${asker(r).replace('Asked by', 'Prepared by').replace(/^Asked$/, 'Prepared')}, ${esc(fmtDateTime(r.created_at))}. Waits until ${esc(fmtDateTime(new Date(new Date(r.created_at).getTime() + DAY).toISOString()))}.</p>
      <div class="ai-summary">${factsHtml(f)}</div>
      ${f.changed ? '<p class="hint hint-warn">This changed after your AI prepared it, so it can\'t be approved any more. Have your AI prepare it again.</p>' : ''}
      <div data-errors></div>
      <div class="ai-buttons"><button type="button" class="btn btn-primary" data-yes ${can ? '' : 'disabled'} aria-describedby="ai-r-${i}${on ? '' : ` ai-off-${i}`}">${esc(w.yes)}</button>
        <button type="button" class="btn" data-no aria-describedby="ai-r-${i}">Don't do this</button></div>
      ${on ? '' : `<p class="muted small ai-off" id="ai-off-${i}">Turned off: nothing can be approved while AI access is off. You can still say no.</p>`}</article>`;
  }

  function connectionRow(c, i) {
    const over = !within(c.level, home.ceiling);
    const today = Number(c.calls_today) || 0;
    return `<div class="ai-row" data-client="${esc(c.client_id)}">
      <div><strong><bdi>${esc(aiName(c.name))}</bdi></strong>
        <div class="muted small">Connected ${esc(fmtDateTime(c.connected_at))} · ${c.last_used ? `Last used ${esc(fmtDateTime(c.last_used))}` : 'Not used yet'}${today ? ` · Used ${today} time${today === 1 ? '' : 's'} today` : ''}</div>
        ${over ? `<div class="hint hint-warn">Works as "${esc(level(home.ceiling).label)}" for now, because of the team's limit.</div>` : ''}</div>
      <div class="ai-row-do"><label class="sr-only" for="ai-l-${i}">What ${esc(aiName(c.name))} may do</label>
        <select id="ai-l-${i}" data-level>${LEVELS.map((l) => `<option value="${l.key}" ${l.key === levelShown(c.level) ? 'selected' : ''} ${within(l.key, home.ceiling) || l.key === levelShown(c.level) ? '' : 'disabled'}>${esc(l.label)}</option>`).join('')}</select>
        <button type="button" class="btn" data-disconnect aria-label="Disconnect ${esc(aiName(c.name))}">Disconnect</button></div></div>`;
  }

  function draw() {
    const { ceiling } = home;
    const on = home.on && home.ready;
    const connections = home.connections || [];
    const requests = (home.requests || []).map((r) => ({ ...r, state: stateOf(r) }));
    const waiting = requests.filter((r) => r.state === 'waiting');
    const past = requests.filter((r) => r.state !== 'waiting').slice(0, 8);
    el.innerHTML = `${head}
      <div class="account-page ai-page">
        <p class="ai-lead">Connect the AI you already use, like ChatGPT, Claude or Gemini, and ask it about your work on one.solar. It signs in as you, so it never sees or does more than you can.</p>
        ${waiting.length ? `<section class="card ai-waiting"><h2 id="ai-waiting" tabindex="-1">Waiting for your OK</h2>
          <p class="muted">Your AI prepared ${waiting.length === 1 ? 'this' : 'these. Each one needs its own answer'}. Nothing happens until you confirm. What you see is read from the records now.</p>
          ${waiting.map(requestCard).join('')}</section>` : ''}
        ${on ? `<section class="card"><h2>Connect an AI</h2>
          ${connectSteps(`<div class="ai-address"><input id="ai-address" type="text" readonly value="${esc(AI_ADDRESS)}" aria-label="one.solar's address for an AI">
            <button type="button" class="btn btn-primary" data-copy="${esc(AI_ADDRESS)}" data-copied-label="Copied">Copy address</button></div>`, guides)}
          ${within('act', ceiling) ? '' : `<p class="ai-limit"><strong>The team's limit is "${esc(level(ceiling).label)}".</strong> ${esc(level(ceiling).short)} ${home.admin ? 'You can change the limit in <a href="../admin/#/admin/ai">Admin, under AI access</a>.' : 'An Admin can change the limit.'}</p>`}
          ${howItWorks(`<p>What your AI looks up is sent to the company that makes it, like anything you type into it.</p>
            <p>Changes it makes show your name. For most changes, one.solar keeps which record it was, never what it said. Only you see that list, here or through your own AI. It also notes when your AI used which tool and if it worked. Admins see only how often, how often it didn't work, and when last. All this is kept for 180 days.</p>
            <p>It doesn't keep what you asked or looked up, except the requests that need your OK. For a short while it keeps a code of each new thing, to notice when the same is made twice.</p>
            <p>Disconnect it here at any time and it's cut off at once.</p>`)}</section>`
    : `<section class="card"><h2>${connections.length ? 'Turned off' : 'Not turned on yet'}</h2><p>${connections.length ? 'AI access is off for the team.' : 'The team hasn\'t turned on connecting an AI.'} ${home.admin ? 'You can turn it on in <a href="../admin/#/admin/ai">Admin, under AI access</a>.' : 'If you\'d use it, tell an Admin. There\'s nothing else you need to do.'}</p>
          ${connections.length ? '<p class="muted">The AIs below stay on your list but can\'t reach anything while this is off.</p>' : ''}</section>`}
        ${on || connections.length ? `<section class="card"><h2 id="ai-connected" tabindex="-1">Connected</h2>
          ${connections.length ? connections.map(connectionRow).join('') : '<div class="empty"><p>No AI connected yet. Copy the address above to add one.</p></div>'}
          ${on && connections.some((c) => within('act', c.level) && within('act', ceiling)) ? `<p class="muted" data-prepares>With "${esc(level('act').label)}", your AI can now also prepare approvals, money, roles, settings and access, where you could do it yourself. That includes an AI you connected before. Each one waits on this page until you confirm it. Don't want that? "${esc(level('read').label)}" stops it, and everyday changes too.</p>` : ''}
          <div id="ai-errors"></div></section>` : ''}
        ${connections.length || log?.changes.length || log?.looked.length ? logCards() : ''}
        ${past.length ? `<section class="card"><h2 id="ai-past" tabindex="-1">Earlier requests</h2>
          ${past.map((r) => { const [word, tone] = OUTCOME[r.state] || [r.state, 'tone-gray']; const s = readSummary(r.summary); return `<div class="ai-past"><div><strong>${esc(s.title)}</strong>${s.change ? `<p class="small">${esc(s.from || 'Nothing')} → ${esc(s.to || 'Nothing')}</p>` : ''}${r.state === 'expired' ? '<p class="muted small">It wasn\'t approved within a day, or the AI was disconnected. Nothing changed.</p>' : ''}${r.result && r.result !== 'Done.' ? `<p class="small">${esc(r.result)}</p>` : ''}
            <div class="muted small">${asker(r)}, ${esc(fmtDateTime(r.created_at))}</div></div><span class="chip-tone ${tone}">${esc(word)}</span></div>`; }).join('')}</section>` : ''}
      </div>`;
    bind(waiting);
  }

  function bind(waiting) {
    bindGuides(el, guides);
    el.querySelector('#ai-address')?.addEventListener('focus', (e) => e.target.select());
    el.querySelectorAll('[data-log]').forEach((card) => card.querySelector('[data-more-at]')?.addEventListener('click', (e) => {
      if (!e.target.closest('[data-more]')) return;
      const k = card.dataset.log;
      const first = shown[k];
      shown[k] += LOG_STEP * 2;
      card.querySelector('.ai-log').innerHTML = logRows(k);
      card.querySelector('[data-more-at]').innerHTML = logMore(k);
      card.querySelectorAll('.ai-log li')[first]?.focus();
    }));
    el.querySelectorAll('[data-request]').forEach((card) => {
      const r = waiting.find((x) => x.id === card.dataset.request);
      const buttons = card.querySelectorAll('button');
      const decide = async (yes) => {
        const f = r.facts || {};
        if (yes && (f.twice || ASK_TWICE.test(r.action)) && !(await ask({ title: words(f).title, text: [f.what === 'setting' ? settingName(f.name) : f.name, ...(f.before || f.after ? [`Now: ${f.before || 'Nothing'}`, `After: ${f.after || 'Nothing'}`] : []), f.warning, 'It happens right away.'].filter(Boolean).join('\n\n'), ok: words(f).yes }))) return;
        buttons.forEach((b) => (b.disabled = true));
        const done = [], undo = undoOf(done, config, () => redraw('#ai-past'));
        try {
          const did = await (yes ? ai.confirm(r.id, f.seen) : ai.refuse(r.id));
          recount();
          // approved or ordered: the same few seconds to undo it as on the request's own page
          if (yes && undoSeconds(config)) done.push(...await undoable(r.id).catch(() => []));
          toast(!yes ? 'Nothing changed.' : r.action === 'ability' ? `${did?.said || 'Done.'} It stays listed under Earlier requests.` : 'Done. The history says your AI prepared it and you confirmed it.', 'ok', undo());
          await redraw(waiting.length > 1 ? '#ai-waiting' : '#ai-past');
        } catch (err) {
          // the records moved while the page was open: show them as they are now
          if (err.code === 'OS409') {
            const at = card.dataset.request;
            await redraw('#ai-waiting').catch(() => {});
            const now = el.querySelector(`[data-request="${CSS.escape(at)}"] [data-errors]`);
            if (now) { now.innerHTML = errorBox(err); return; }
          }
          card.querySelector('[data-errors]').innerHTML = errorBox(err);
          buttons.forEach((b) => (b.disabled = 'yes' in b.dataset && !(home.on && home.ready)));
        }
      };
      card.querySelector('[data-yes]').onclick = () => decide(true);
      card.querySelector('[data-no]').onclick = () => decide(false);
    });
    el.querySelectorAll('[data-client]').forEach((row) => {
      const c = home.connections.find((x) => x.client_id === row.dataset.client);
      const name = aiName(c.name);
      const select = row.querySelector('[data-level]');
      const fail = (err) => { el.querySelector('#ai-errors').innerHTML = errorBox(err); };
      const change = async (to, undo) => {
        const from = c.level;
        select.disabled = true;
        try {
          await ai.setLevel(c.client_id, to);
          await redraw(`#${select.id}`);
          toast(`Saved for ${name}.`, 'ok', undo && within(from, home.ceiling) ? { undo: () => change(levelShown(from), false) } : {});
        } catch (err) {
          select.disabled = false;
          select.value = from;
          fail(err);
        }
      };
      select.onchange = () => change(select.value, true);
      row.querySelector('[data-disconnect]').onclick = async () => {
        if (!(await ask({ title: `Disconnect ${name}?`, text: `You connected it ${fmtDateTime(c.connected_at)}. It's cut off at once. Anything it asked for that still waits for your OK is dropped. To use it again, connect it again.`, ok: 'Disconnect', danger: true }))) return;
        try {
          await ai.disconnect(c.client_id).then(recount);   // this is what cuts it off; Supabase forgetting its sign-in is tidying up
          const tidy = await appSignIn.revoke(c.client_id).then(() => true, () => false);
          await redraw('#ai-connected');
          toast(tidy ? `${name} is disconnected.` : `${name} is disconnected and can't reach anything. Supabase still lists its sign-in; that goes the next time you connect an AI.`);
        } catch (err) { fail(err); }
      };
    });
  }

  try {
    await load();
  } catch (err) {
    el.innerHTML = `${head}<div class="account-page">${loadError(err)}</div>`;
    againIn(el, () => renderYourAi(el, { config }));
    return;
  }
  if (home.open === false) return closed();   // the role went since this page was opened
  bindCopyButtons(el);
  draw();
}
