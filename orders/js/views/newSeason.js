/**
 * New season (107): #/admin/new-season/N, seven steps from "who is coming back" to the accounts outside one.solar.
 * Everything is planned first (season_plans) and carried out by one button, start_planned_season(), which Undo reverses.
 * Steps 1 to 3 are kept with their Save button; each Space's lead decides step 4 (here, or on inbox/#/season).
 * After the start, steps 1 and 3 save and carry out right away, and step 6 opens for the Treasurer.
 */
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, fmtDate, fmtMoney, errorBox, setFlash, takeFlash } from '../ui.js';
import { guardLeaving, releaseGuard } from '../leaveGuard.js';
import { openPicker } from './projects/pick.js';
import { ask } from '../../../shared/ask.js';
import { groupSponsors } from '../sponsorGroups.js';
import { carsOf } from './sponsors.js';
import { leftOver, loadSeason } from './financeSeason.js';
import { unfinished } from '../seasonMath.js';
import { stepOf } from '../ledger.js';
import { isFundInKind } from '../sponsorMeans.js';
import { spaceNames } from '../spaceNames.js';
import { seesBudgets } from '../workflow.js';
import { appUrl } from '../../../shared/onesolar.js';
import { ACCOUNTS, accountsOf, accountsProblem, accountSettings } from '../seasonAccounts.js';
import { adminHeader } from './admin.js';
import { notesHref } from './roleNotes.js';
import { companyName, dateChip, figures } from '../../../shared/look.js';

const STEPS = ['Who is coming back?', "Last season's orders and money", "This year's leads", 'Work not finished', 'Start the season', 'Money', 'Outside one.solar'];
export const ANSWERS = [['back', 'Coming back'], ['graduating', 'Graduating'], ['leaving', 'Leaving']];
export const WORK = [['carry', 'Carry on, clear the old dates'], ['archive', 'Archive, can be restored'], ['leave', 'Leave as they are']];
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const select = (attrs, options, value, label) => `<select ${attrs} aria-label="${esc(label)}">${options
  .map(([v, text]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`;
const row = (title, note, control) => `<div class="ns-row"><strong>${title}</strong><span class="muted small">${note}</span><div>${control}</div></div>`;
const go = (id, text) => `<div class="form-actions"><button type="button" class="btn btn-primary" id="${id}">${esc(text)}</button></div>`;

export async function renderNewSeason(el, ctx) {
  const { config, params, rerender, reloadConfig } = ctx;
  const head = adminHeader('season', '');
  if (Number(config.schemaVersion) < 107) {
    el.innerHTML = `${head}<div class="alert alert-info">The New season page needs database update <code>107_new_season_page.sql</code>.</div>`;
    return;
  }
  const plan = await api.seasonPlan();
  // 138: what Finances still has open, and what is kept with the season that ends. Only for people who see Finances
  const money = Number(config.schemaVersion) >= 138 && !plan.started && seesBudgets() ? await loadSeason(config, plan.from) : null;
  const open = money ? unfinished(money) : { purchases: [], funds: [] };
  const { season, from, started, people, choices, done } = plan;
  const at = Math.min(7, Math.max(1, Number(params?.parts?.[0]) || (started ? 6 : 1)));
  const accounts = accountsOf(config.accounts);
  const toHandOver = accounts.filter((a) => !choices.outside?.[a.key]).length;
  const finished = (n) => (n === 5 ? !!started : !!done[n] && !(n === 7 && toHandOver));   // an account added later is still to do
  const who = new Map(people.map((p) => [p.id, p]));
  const first = (id) => (who.get(id)?.name || 'Someone').split(' ')[0];
  const leaving = (p) => p.answer === 'graduating' || p.answer === 'leaving';
  const leavers = people.filter(leaving);
  const staying = people.filter((p) => !leaving(p));
  const orders = { approved: 'keep', ordered: 'leave', drafts: 'move', submitted: 'leave', ...(choices.orders || {}) };
  const ORDER_GROUPS = [
    ['approved', ['Approved'], [['keep', `Keep in ${from}'s budget`], ['move', `Move to ${season}'s budget`], ...(auth.can('request.order') || orders.approved === 'cancel' ? [['cancel', 'Cancel them']] : [])], 'Move', 'approved, not ordered'],
    ['ordered', ['Ordered'], [['ask', 'Ask each requester: did it arrive?'], ['leave', 'Leave as they are']], '', 'ordered, not arrived'],
    ['drafts', ['Draft', 'Changes Requested'], [['move', `Move to ${season}, new number`], ['delete', 'Delete, can be put back for 90 days'], ['leave', 'Leave as they are']], '', 'drafts and sent back'],
    ['submitted', ['Submitted'], [['leave', 'Leave them for the Chief Engineers to decide'], ['move', `Move to ${season}`]], '', 'waiting for approval'],
  ];
  const inGroup = (key) => plan.requests.filter((r) => ORDER_GROUPS.find(([k]) => k === key)[1].includes(r.status));
  const positions = leadPositions(plan);
  const treasurers = positions.filter((x) => x.role === 'treasurer' && x.to);
  const goingToo = (id) => (id && id !== 'none' && (!who.has(id) || leaving(who.get(id))));   // 128: can't take anything over
  const lostWork = (gets) => leavers.filter((p) => p.items && goingToo(gets?.[p.id]));
  const lostRoles = positions.filter((x) => x.to && x.to !== x.from && goingToo(x.to));
  const undecided = plan.spaces.filter((s) => !choices.work?.[s.id]);
  const pending = started ? stillToDo(plan) : [];
  const approvedCount = inGroup('approved').length;
  const noTreasurer = treasurers.length ? '' : `Nobody is Treasurer yet.${approvedCount ? ` ${many(approvedCount, 'approved order')} would have nobody to place ${approvedCount === 1 ? 'it' : 'them'}.` : ''}`;

  const SUB = [
    started ? (leavers.length ? `${many(leavers.length, 'person', 'people')} still to change` : 'Done when the season started') : leavers.length || people.some((p) => p.answer) ? `${people.filter((p) => p.answer).length} of ${people.length} answered` : `${many(people.length, 'person', 'people')} to ask`,
    started ? 'Done when the season started' : plan.requests.length + open.purchases.length + open.funds.length ? `${many(plan.requests.length + open.purchases.length + open.funds.length, 'thing')} to choose` : 'Nothing left to choose',
    positions.some((p) => !p.to) ? `${many(positions.filter((p) => !p.to).length, 'role')} empty` : 'Everyone has someone',
    `${many(plan.spaces.reduce((n, s) => n + s.open, 0), 'open item')}`,
    started ? `Started ${fmtDate(started.at)}` : 'One button, with undo',
    "Budgets, sponsors, what's left",
    toHandOver ? `${many(toHandOver, 'account')} to hand over` : 'No accounts to hand over',
  ];

  el.innerHTML = `${takeFlash()}${head}
    <section class="card ns">
      <header class="ns-top"><h2>New season: ${esc(season)}</h2>
        <span class="muted">${STEPS.filter((_, i) => finished(i + 1)).length} of 7 done. Chief Engineers and the Treasurer see the same page.</span></header>
      <nav class="ns-steps" aria-label="Steps">${STEPS.map((name, i) => `<a href="#/admin/new-season/${i + 1}" ${i + 1 === at ? 'aria-current="step"' : ''}>
        <span class="ns-dot${finished(i + 1) ? ' is-done' : ''}" aria-hidden="true">${finished(i + 1) ? '✓' : i + 1}</span>
        <span><strong>${esc(name)}</strong>${finished(i + 1) ? '<span class="sr-only"> (done)</span>' : ''}<span class="ns-sub">${esc(SUB[i])}</span></span></a>`).join('')}</nav>
      <div class="ns-body"><div id="ns-errors"></div><h3>${esc(at === 5 && started ? `${season} has started` : STEPS[at - 1])}</h3><div id="ns-step"></div></div>
    </section>`;
  // phones: the steps scroll sideways, so bring the open one into view (once the page is on screen)
  setTimeout(() => { const nav = el.querySelector('.ns-steps'); if (nav) nav.scrollLeft = nav.querySelector('[aria-current]').offsetLeft - 12; }, 60);
  const box = el.querySelector('#ns-step');
  const errors = el.querySelector('#ns-errors');
  const $ = (q) => box.querySelector(q);
  let dirty = false;
  guardLeaving(box, () => dirty);

  /** Run what a button does, once: errors show above, and the page redraws after it worked. */
  const act = (id, fn) => $(id)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    errors.innerHTML = '';
    try {
      if ((await fn()) === false) return void ((btn.disabled = false), btn.focus());
      dirty = false;
      releaseGuard();
      await rerender();
    } catch (err) {
      errors.innerHTML = errorBox(err);
      errors.scrollIntoView({ block: 'center' });
      btn.disabled = false;
    }
  });
  const next = (n) => { releaseGuard(); history.replaceState(history.state, '', `#/admin/new-season/${n}`); };
  /** 115: whoever filled in an answer for someone else is named, and nobody leaves without being named first. */
  const said = (p) => (p.answer_by === undefined ? '' : p.answer_by ? `${p.answer_by} filled this in` : 'Said so themselves');
  const peopleKey = (x) => JSON.stringify([x.people.filter(leaving).map((p) => [p.id, p.answer, p.answer_by]), (x.choices.leads || []).map((l) => [l.role, l.sub, l.from, l.to, l.by])]);
  /**
   * Before anything that changes people: look again, as someone may have answered or picked while this page was open.
   * `question` gets "Ann, Bo leave the team…" ('' when nobody does) and returns what to ask() ('' to go on without asking).
   * true: go on. false: they said no. null: it changed, so nothing is done and the page redraws.
   */
  const agreed = async (question = (names) => names && { title: 'Do this now?', text: names, ok: 'Do it now' }) => {
    const now = await api.seasonPlan();
    if (peopleKey(now) !== peopleKey(plan)) {
      setFlash('Someone changed who leaves or who gets a role while this page was open. Nothing was done. Check it again, then press the button.', 'warning');
      return null;
    }
    const goes = now.people.filter((p) => leaving(p) && !p.leave_problem);
    const q = question(goes.length ? `${goes.map((p) => p.name).join(', ')} ${goes.length === 1 ? 'leaves' : 'leave'} the team and ${goes.length === 1 ? 'loses' : 'lose'} access to its pages.` : '');
    return !q || (await ask(q));
  };
  /** 128: what this page had read for a step, so saving keeps what someone else changed since. */
  const seen = (n) => (n === 1 ? stillLeaving(choices.leavers) : n === 3 ? (choices.leads || []).map(({ role, sub, from: was, to }) => ({ role, sub, from: was, to })) : choices[{ 2: 'orders', 7: 'outside' }[n]]) ?? null;
  const stillLeaving = (gets) => Object.fromEntries(Object.entries(gets || {}).filter(([id]) => leaving(who.get(id) || {})));
  /** Save a step, tick it, and go to the next one. After the start, people changes happen right away. */
  const saveStep = async (n, value) => {
    if (started && (n === 1 || n === 3)) {
      const ok = await agreed();
      if (!ok) return ok;
    }
    await api.saveSeasonStep(season, n, value, true, seen(n));
    if (started && (n === 1 || n === 3)) {
      const failed = await api.finishSeasonPeople();
      setFlash(failed.length ? `Saved. Still to do: ${failed.join(' · ')}` : 'Saved and done.', failed.length ? 'warning' : 'success');
      return;
    }
    setFlash('Saved. Nothing changes until the season starts.');
    next(n + 1);
  };
  /** A searchable list of people behind a button. */
  const personButton = (attrs, id, empty, label) => `<button type="button" class="ns-pick" ${attrs} aria-haspopup="listbox" aria-label="${esc(label)}: ${esc(who.get(id)?.name || empty)}">
      <span${id ? '' : ' class="muted"'}>${esc(who.get(id)?.name || empty)}</span></button>`;
  const pickPerson = (btn, label, value, extra = []) => openPicker(btn, { label, value, search: true, placeholder: 'Type a name', width: Math.min(320, Math.max(240, btn.offsetWidth)),
    options: [...extra, ...staying.map((p) => ({ value: p.id, label: p.name, hint: p.answer ? '' : "hasn't answered" }))] });

  // ---- 1. Who is coming back? -------------------------------------------------------------------------------
  if (at === 1) {
    const gets = { ...(choices.leavers || {}) };
    const count = (a) => people.filter((p) => (p.answer || '') === a).length;
    const holds = (p) => positions.filter((x) => x.from === p.id).map((x) => x.label);
    // An Admin can stand behind what somebody else filled in, without changing it and back.
    const mayConfirm = (p) => auth.hasRole('admin') && p.answer_by;
    const draw = () => {
      box.innerHTML = `<p class="muted">In May everyone gets one question in their Inbox: coming back, graduating, or leaving? You only check the answers.</p>
        <div class="ns-nums">${[...ANSWERS, ['', "Haven't answered"]].map(([k, label]) => `<span><strong>${count(k)}</strong> ${esc(label.toLowerCase())}</span>`).join('')}</div>
        ${leavers.map((p) => row(esc(p.name), `${esc(ANSWERS.find(([k]) => k === p.answer)[1])}${p.answer_by ? ` (${esc(said(p))})` : ''}. ${esc([...holds(p), p.items ? many(p.items, 'open item') : 'no open items'].join(', '))}${p.leave_problem ? `<br><span data-waits>Won't happen yet: ${esc(p.leave_problem)}</span>${mayConfirm(p) ? ` <button type="button" class="btn btn-sm" data-confirm="${p.id}">Confirm: ${esc(p.answer)}</button>` : ''}` : ''}${p.items && goingToo(gets[p.id]) ? `<br><span data-going-too>${esc(who.get(gets[p.id])?.name || 'Who you picked')} is leaving too. Pick someone else, or the work is left without an owner.</span>` : ''}`,
          p.items ? personButton(`data-gets="${p.id}"`, gets[p.id] === 'none' ? '' : gets[p.id], gets[p.id] === 'none' ? 'Leave it without an owner' : `Who takes ${first(p.id)}'s work?`, `Who takes ${p.name}'s work`)
            : '<span class="muted small">Nothing to hand over</span>')).join('') || '<p>Nobody has said they\'re leaving yet.</p>'}
        <details class="ns-more"><summary>Fill in someone's answer</summary><p class="muted small">For people who told you in person. They can still change it themselves until the season starts. ${people.some((p) => p.answer_locked) ? "What someone answered themselves, or an Admin's answer, only they or an Admin can change." : ''}</p>
          ${[...people].sort((a, b) => !!a.answer - !!b.answer || a.name.localeCompare(b.name)).map((p) => row(esc(p.name), p.answer ? esc(said(p)) : "Hasn't answered",
            select(`data-answer="${p.id}"${p.answer_locked ? ` disabled title="${esc(p.answer_locked)}"` : ''}`, [['', 'No answer yet'], ...ANSWERS], p.answer || '', `${p.name}'s answer`))).join('')}</details>
        ${go('ns-save', started ? 'Save and do it now' : leavers.length ? `Make the ${leavers.length === 1 ? 'one who\'s leaving' : leavers.length} alumni when the season starts` : 'Done: nobody is leaving')}
        ${leavers.some((p) => p.answer === 'leaving') ? '<p class="muted small">People who are leaving without graduating are deactivated instead. Their history stays.</p>' : ''}`;
      act('#ns-save', () => saveStep(1, stillLeaving(gets)));
    };
    draw();
    box.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-gets]');
      if (!btn) return;
      const id = btn.dataset.gets;
      const v = await pickPerson(btn, `Who takes ${first(id)}'s work`, gets[id], [{ value: 'none', label: 'Leave it without an owner' }]);
      if (!v) return;
      gets[id] = v;
      dirty = true;
      draw();
      $(`[data-gets="${id}"]`)?.focus();
    });
    const answer = async (id, value) => {
      await api.answerSeason(value, id);
      const p = who.get(id);
      p.answer = value || null;
      p.answer_by = p.id === auth.user?.id ? null : auth.displayName;
      p.leave_problem = '';
      const open = $('.ns-more').open;
      leavers.splice(0, leavers.length, ...people.filter(leaving));
      staying.splice(0, staying.length, ...people.filter((p) => !leaving(p)));
      draw();
      $('.ns-more').open = open;
    };
    box.addEventListener('change', async (e) => {
      const s = e.target.closest('[data-answer]');
      if (!s) return;
      errors.innerHTML = '';
      try {
        await answer(s.dataset.answer, s.value);
        $(`[data-answer="${s.dataset.answer}"]`)?.focus();
      } catch (err) {
        errors.innerHTML = errorBox(err);
        s.value = who.get(s.dataset.answer).answer || '';
      }
    });
    box.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-confirm]');
      if (!btn) return;
      btn.disabled = true;
      errors.innerHTML = '';
      try {
        await answer(btn.dataset.confirm, who.get(btn.dataset.confirm).answer);
      } catch (err) {
        errors.innerHTML = errorBox(err);
        btn.disabled = false;
      }
    });
  }

  // ---- 2. Last season's orders --------------------------------------------------------------------------------
  if (at === 2 && started) {
    box.innerHTML = `<p>These were carried out when the season started. Anything left is in the queues, with its season on it.</p>
      <p><a class="btn" href="${esc(appUrl('orders/'))}#/queue">Open the queue</a></p>`;
  } else if (at === 2) {
    const one = { ...(orders.one || {}) };
    const groups = ORDER_GROUPS.filter(([key]) => inGroup(key).length);
    const mayMoney = auth.can('finances.edit');
    const BUY = [['drop', "We're not buying it"], ['move', `Move it to ${season}`], ['leave', 'Leave it as it is']];
    const COME = [['leave', 'Still waiting for it'], ['gone', "It isn't coming"]];
    const choice = (kind, id, options, value, label) => (mayMoney ? select(`data-${kind}="${esc(id)}"`, options, value, label) : `<span class="muted small">${esc(options.find(([k]) => k === value)[1])}</span>`);
    const buying = (l) => orders.purchases?.[l.purchaseId] || 'leave';
    const coming = (f) => orders.funds?.[f.id] || 'leave';
    box.innerHTML = `<p class="muted">Nothing is left behind by accident. Pick once for each${groups.length ? ' group, or open it to pick one by one' : ''}.</p>
      ${money ? '<h4 class="ns-part">Requests</h4>' : ''}
      ${groups.map(([key, , options, , words]) => {
        const list = inGroup(key);
        const sum = list.reduce((t, r) => t + Number(r.total || 0), 0);
        const older = list.filter((r) => r.season !== from).length;
        return `<div data-group="${key}">${row(`${list.length} ${esc(words)}`, `${fmtMoney(sum)}${older ? ` · ${older} from before ${esc(from)}` : ''}`, select(`data-all="${key}"`, options, orders[key], words))}
          <details class="ns-more"><summary>One by one</summary>${list.map((r) => row(`<a href="${esc(appUrl('orders/'))}#/requests/${esc(r.number)}">${esc(r.number)}</a> ${esc(r.title || 'Untitled request')}`,
            `${esc(r.requester || '')} · ${fmtMoney(r.total || 0)}`, select(`data-one="${r.id}"`, [['', 'Same as the group'], ...options], one[r.id] || '', `${r.number}`))).join('')}</details></div>`;
      }).join('') || `<p>Every request is finished.${money ? '' : ' There\'s nothing to choose.'}</p>`}
      ${money ? `<h4 class="ns-part">Purchases added in Finances</h4>
        ${open.purchases.map((l) => row(esc(l.description || 'No name'), `${l.amount === null ? 'No cost yet' : fmtMoney(l.amount)} · ${esc(stepOf(l.status).label)}, never ordered`, choice('buy', l.purchaseId, BUY, buying(l), `${l.description || 'No name'}: what happens to it`))).join('') || '<p>Every purchase is ordered or cancelled.</p>'}
        <h4 class="ns-part">Money that hasn't come in</h4>
        ${open.funds.map((f) => row(companyName(f.name), f.expected_on ? dateChip(f.expected_on) : 'No date', `<p class="ns-come"><strong>${fmtMoney(f.toCome)}</strong> of ${fmtMoney(f.expected)} still to come${Number(f.sponsorDue) ? ', without what sponsors promised' : ''}</p>${choice('come', f.id, COME, coming(f), `${f.name}: is it still coming`)}`)).join('') || '<p>Everything expected is in.</p>'}
        ${mayMoney || !(open.purchases.length + open.funds.length) ? '' : '<p class="muted small">The Treasurer picks these.</p>'}` : ''}
      ${go('ns-save', groups.length + open.purchases.length + open.funds.length ? 'Save these choices' : 'Done')}`;
    box.addEventListener('change', () => (dirty = true));
    act('#ns-save', async () => {
      const value = { one: {} };
      box.querySelectorAll('[data-all]').forEach((s) => (value[s.dataset.all] = s.value));
      box.querySelectorAll('[data-one]').forEach((s) => s.value && (value.one[s.dataset.one] = s.value));
      if (money && mayMoney) {
        value.purchases = Object.fromEntries([...box.querySelectorAll('[data-buy]')].map((s) => [s.dataset.buy, s.value]));
        value.funds = Object.fromEntries([...box.querySelectorAll('[data-come]')].map((s) => [s.dataset.come, s.value]));
      } else {
        for (const k of ['purchases', 'funds']) if (orders[k]) value[k] = orders[k];   // the Treasurer's, as they are
      }
      const gone = plan.requests.filter((r) => ['cancel', 'delete'].includes(value.one[r.id] || value[ORDER_GROUPS.find(([, st]) => st.includes(r.status))[0]])).length;
      if (gone && !(await ask({ title: 'Save these choices?', text: `${many(gone, 'order')} will be cancelled or deleted when the season starts.`, ok: 'Save these choices' }))) return false;
      return saveStep(2, value);
    });
  }

  // ---- 3. This year's leads -----------------------------------------------------------------------------------
  if (at === 3) {
    // 116: your own role's notes, and for an Admin every role's (also of roles nobody has now)
    const kept = Number(config.schemaVersion) >= 116 && auth.user.roles?.includes('admin') ? (await api.myRoleNotes().catch(() => ({ all: [] }))).all : [];
    const notesLink = (x, text) => `<a href="${esc(appUrl('account/'))}${notesHref(x.role, x.sub)}">${esc(text)}</a>`;
    const notesOf = (x) => (Number(config.schemaVersion) >= 116 && x.from === auth.user.id ? ` · ${notesLink(x, x.to && x.to !== x.from ? `Leave notes for ${who.get(x.to)?.name || x.toName || 'them'}` : 'Notes for this role')}`
      : kept.some((k) => k.role === x.role && k.sub === x.sub) ? ` · ${notesLink(x, 'Read the notes')}` : '');
    const others = kept.filter((k) => !positions.some((x) => x.role === k.role && x.sub === k.sub));
    const blocked = [...new Set(positions.filter((x) => x.problem).map((x) => x.label))];
    const draw = () => {
      const empty = positions.some((x) => x.role === 'treasurer' && x.to) ? '' : noTreasurer || 'Nobody is Treasurer yet.';
      box.innerHTML = `<p class="muted">Last year's person is on the left. ${started ? 'New roles start as soon as you save.' : 'New roles start the day the season starts, so nobody loses access early.'}</p>
        ${positions.map((x, i) => {
          const p = who.get(x.from);
          const from = x.extra && !x.to ? 'Taken out when you save' : x.check ? `${x.byName ? `Picked by ${esc(x.byName)}` : 'Not known who picked this'}. ${x.problem ? 'An Admin has to check it' : 'Check it before you save'}` : '';   // 115
          return row(esc(x.label), (from || (p ? (x.theirs && !started ? `${esc(p.name)} chose who takes over` : leaving(p) ? `Was ${esc(p.name)}, ${p.answer}` : started ? 'Now' : `${esc(p.name)} ${p.answer ? 'is coming back' : "hasn't answered"}`) : 'Nobody now')) + (x.to !== x.from && goingToo(x.to) ? `<br><span data-going-too>${esc(who.get(x.to)?.name || x.toName || 'Who was picked')} is leaving too. Pick someone else.</span>` : '') + notesOf(x),
            personButton(`data-lead="${i}"${x.problem ? ` disabled title="${esc(x.problem)}"` : ''}`, x.to, x.toName || (x.problem ? 'An Admin picks this' : 'Pick someone'), x.label));
        }).join('')}
        ${empty ? `<div class="alert alert-warning">${esc(empty)}</div>` : ''}
        ${blocked.length ? `<p class="muted small">Only an Admin can pick who gets ${esc(blocked.join(', '))}, or whoever has ${blocked.length === 1 ? 'it' : 'them'} now (from their Inbox).</p>` : ''}
        ${others.length ? `<p class="muted small">Notes for roles that aren't listed here: ${others.map((k) => notesLink(k, k.label)).join(', ')}.</p>` : ''}
        ${go('ns-save', started ? 'Save and do it now' : 'Save the leads')}`;
      act('#ns-save', async () => {
        const unsure = positions.filter((x) => x.check && x.to && !x.problem);   // 115: saving makes them yours, so that's asked
        if (unsure.length && !(await ask({ title: unsure.length === 1 ? 'Is this pick right?' : 'Are these picks right?', ok: 'Save as my picks',
          text: `Saving makes these your picks: ${unsure.map((x) => `${who.get(x.to)?.name || x.toName} as ${x.label}`).join(', ')}. ${unsure.length === 1 ? "It isn't" : "They aren't"} confirmed by anyone who may give the role yet.` }))) return false;
        return saveStep(3, positions.filter((x) => x.to && (x.to !== x.from || (x.from !== auth.user?.id && handedOver(plan, x)))).map(({ role, sub, from: was, to }) => ({ role, sub, from: was, to })));
      });
    };
    draw();
    box.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-lead]');
      if (!btn) return;
      const x = positions[btn.dataset.lead];
      const v = await pickPerson(btn, x.label, x.to, x.extra ? [{ value: 'none', label: 'Nobody: take this out' }] : []);
      if (!v) return;
      x.to = v === 'none' ? '' : v;
      x.toName = '';
      x.theirs = false;
      dirty = true;
      draw();
      $(`[data-lead="${btn.dataset.lead}"]`)?.focus();
    });
  }

  // ---- 4. Work not finished -----------------------------------------------------------------------------------
  if (at === 4) {
    const sum = (k) => plan.spaces.reduce((n, s) => n + s[k], 0);
    const asked = choices.work_asked;
    const spaceHtml = await spaceNames(plan.spaces);
    box.innerHTML = `<p class="muted">Each lead decides for their own Space, so this isn't one person's job.</p>
      <div class="ns-nums"><span><strong>${sum('open')}</strong> open items</span><span><strong>${sum('late')}</strong> past their date</span><span><strong>${sum('unowned')}</strong> without an owner</span></div>
      ${plan.spaces.map((s) => {
        const c = choices.work?.[s.id];
        const fixed = started && ['carry', 'archive'].includes(c?.choice);
        return row(spaceHtml(s), `${s.open} open, ${s.late} late${c ? ` · ${esc(c.by || 'Someone')} decided` : ''}`, s.mine && !fixed
          ? select(`data-work="${s.id}"`, [...(c ? [] : [['', 'Lead still to decide']]), ...WORK], c?.choice || '', `${s.name}'s unfinished work`)
          : `<span class="muted small">${esc(WORK.find(([k]) => k === c?.choice)?.[1] || 'Lead still to decide')}</span>`);
      }).join('') || '<p>No open work in the Spaces you can see.</p>'}
      ${asked ? `<p class="muted small">The leads were asked on ${fmtDate(asked)}. It stays in their Inbox until they decide.</p>` : ''}
      ${go('ns-save', undecided.length && !asked ? "Ask the leads who haven't decided" : 'Done')}`;
    box.addEventListener('change', async (e) => {
      const s = e.target.closest('[data-work]');
      if (!s?.value) return;
      const name = plan.spaces.find((x) => x.id === s.dataset.work).name;
      if (started && s.value !== 'leave' && !(await ask({ title: `Do this now for ${name}?`, text: `${WORK.find(([k]) => k === s.value)[1]}.`, ok: 'Do it now' }))) return void (s.value = choices.work?.[s.dataset.work]?.choice || '');
      errors.innerHTML = '';
      try {
        await api.decideSeasonWork(s.dataset.work, s.value);
        await rerender();
      } catch (err) {
        errors.innerHTML = errorBox(err);
      }
    });
    act('#ns-save', () => saveStep(4, {}));
  }

  // ---- 5. Start the season --------------------------------------------------------------------------------------
  if (at === 5 && started) {
    const canFinish = pending.some((x) => !x.problem);
    const stays = started.undo_leads || [];   // 128
    box.innerHTML = `<div class="alert alert-success" id="season-started">Started by ${esc(started.by || 'someone')} on ${fmtDate(started.at)}. New requests are numbered from ${esc(config.seasonPrefix || '')}-001.</div>
      ${pending.length ? `<div class="alert alert-warning" id="ns-pending"><strong>${canFinish ? 'Still to do' : 'An Admin needs to finish'}:</strong> ${esc(pending.map((x) => x.text).join(' · '))}
        ${canFinish ? '<p><button type="button" class="btn" id="ns-finish">Finish these now</button></p>' : ''}</div>` : ''}
      ${started.undo_problem ? `<p class="muted">${started.undo_wait ? '' : "It can't be undone any more: "}${esc(started.undo_problem)}</p>` : `
      <div class="form-actions"><button type="button" class="btn" id="undo-season">Undo, go back to ${esc(from)}</button></div>
      ${stays.map((x) => `<p class="muted small" data-undo-stays>${esc(x)}</p>`).join('')}
      <p class="muted small">Undo puts numbers, budgets, orders, work and roles back. It works until the first new request is submitted, or money is added to ${esc(season)}.</p>`}
      ${started.unowned?.length ? `<details class="ns-more" open id="ns-unowned"><summary>${many(started.unowned.length, 'open item')} without an owner</summary>
        <p class="muted small">Whoever was picked to take this work left too.</p>
        ${started.unowned.map((i) => row(`<a href="${esc(appUrl('projects/'))}#/projects/item/${encodeURIComponent(i.key)}">${esc(i.key)}</a> ${esc(i.title)}`, `Was ${esc(i.was || 'someone')}'s`, `<span class="muted small">Picked: ${esc(i.picked || 'someone who left')}</span>`)).join('')}</details>` : ''}`;
    act('#ns-finish', async () => {
      const ok = await agreed();
      if (!ok) return ok;
      const failed = await api.finishSeasonPeople();
      setFlash(failed.length ? `Still to do: ${failed.join(' · ')}` : 'Everyone is set for the new season.', failed.length ? 'warning' : 'success');
    });
    act('#undo-season', async () => {
      if (!(await ask({ title: `Go back to ${from}?`, text: `Everything starting ${season} changed is put back, and drafts begun since get a ${from} number. Your plan is kept.${stays.length ? ` ${stays.join(' ')}` : ''}`, ok: `Go back to ${from}`, danger: true }))) return false;
      await api.undoNewSeason();
      await reloadConfig();
      setFlash(`Back to ${from}.`);
    });
  } else if (at === 5) {
    const chosen = (key, v) => inGroup(key).filter((r) => (orders.one?.[r.id] || orders[key]) === v).length;
    const moved = chosen('approved', 'move') + chosen('drafts', 'move') + chosen('submitted', 'move');
    const gone = chosen('approved', 'cancel') + chosen('drafts', 'delete');
    const changes = (choices.leads || []).filter((l) => l.to && l.to !== l.from);   // as saved, so nothing is left out
    const roles = changes.length;
    const waits = leavers.filter((p) => p.leave_problem).length;   // 117: named below, with why
    const prefix = `${config.requestIdPrefix || 'SG'}${season.slice(2, 4)}`;
    const budgets = Object.keys(config.workflow?.budgets?.amounts || {}).length;
    const warn = [
      noTreasurer,
      ...[1, 2, 3].filter((n) => !finished(n)).map((n) => `Step ${n} isn't finished: ${STEPS[n - 1].replace(/\?$/, '').toLowerCase()}.`),
      undecided.length ? `${many(undecided.length, 'Space')} still to decide about unfinished work. ${undecided.length === 1 ? 'It stays' : 'They stay'} as ${undecided.length === 1 ? 'it is' : 'they are'}, and the lead can decide later.` : '',
      ...lostWork(choices.leavers).map((p) => `${who.get(choices.leavers[p.id])?.name || 'Whoever was picked'} is leaving too, so ${p.name}'s ${many(p.items, 'open item')} will have no owner. Pick someone else in step 1.`),
      ...lostRoles.map((x) => `${who.get(x.to)?.name || 'Whoever was picked'} is leaving too, so nobody will be ${x.label}. Pick someone else in step 3.`),
      leaving(who.get(auth.user?.id) || {}) ? `You're leaving too, but nobody can take themselves off the team. Someone else who may do it presses "Finish these now" here after the start.` : '',
      changes.some((l) => l.role === 'admin' && l.from === auth.user?.id) ? "You're handing over Admin. The start does everything else first, so it all happens in one go. After that you may not be able to undo it yourself: an Admin can." : '',
    ].filter(Boolean);
    const noLead = plan.no_lead || [];   // 128: since an Undo
    box.innerHTML = `${noLead.length ? `<div class="alert alert-warning" id="ns-no-lead">The last season change was undone, and nobody leads ${esc(noLead.join(', '))}. <a href="${esc(appUrl('people/'))}#/people">Choose someone</a></div>` : ''}
      <p class="muted">Nothing changes until you press the button.</p>
      ${money ? keptBox(prefix) : row('Numbers', 'New requests', `Start at ${esc(prefix)}-001`)}
      ${money ? '' : row('Budgets', `${budgets ? `${many(budgets, 'amount')} kept` : 'Kept'} with ${esc(from)}`, 'Start empty; step 6 can copy them')}
      ${row('People', 'From steps 1 and 3', `${leavers.length - waits} leave${waits ? ` (${waits} more ${waits === 1 ? 'waits' : 'wait'})` : ''}, ${roles} get${roles === 1 ? 's' : ''} a new role`)}
      ${leavers.length ? `<details class="ns-more" open id="ns-leave"><summary>Who leaves</summary>${leavers.map((p) => row(esc(p.name), p.leave_problem ? `Won't happen yet: ${esc(p.leave_problem)}` : esc(said(p)), p.answer === 'graduating' ? 'Graduating: becomes alumni' : 'Leaving: deactivated')).join('')}</details>` : ''}
      ${changes.length ? `<details class="ns-more" open><summary>Who gets a role</summary>${changes.map((l) => row(esc(roleName(plan, l)), l.problem ? `Won't happen yet: ${esc(l.problem)}` : isTheirs(plan.handed || [], l) ? `Handed over by ${esc(who.get(l.from)?.name || 'whoever has it')}` : l.by_name ? `Picked by ${esc(l.by_name)}` : '', esc(l.to_name || who.get(l.to)?.name || 'Someone'))).join('')}</details>` : ''}
      ${row('Orders', 'Your choices in step 2', `${moved} move, ${gone} cancelled or deleted, ${plan.requests.length - moved - gone} stay`)}
      ${warn.length ? `<div class="alert alert-warning"><ul>${warn.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      ${go('start-season', `Start ${season}`)}
      <p class="muted small">It asks if you're sure first, and it can be undone until the first new request is submitted.</p>`;
    act('#start-season', async () => {
      const month = new Date().getMonth(); // seasons change in summer: May to August
      const odd = month < 4 || month > 7 ? `It's ${new Date().toLocaleDateString('en-US', { month: 'long' })}, and seasons usually change between May and August. ` : '';
      const ok = await agreed((names) => ({ title: `Start the ${season} season now?`, ok: `Start ${season}`,
        text: `${odd}${names}${names ? ' ' : ''}New requests will be numbered from ${prefix}-001, and your choices in steps 1 to 4 are carried out. You can undo it until the first new request is submitted.` }));
      if (!ok) return ok;
      const res = await api.startPlannedSeason(season);
      await reloadConfig();
      setFlash(`Welcome to ${season}! New requests will be numbered ${res.prefix}-001, ${res.prefix}-002, …`);
      next(5);
    });
  }

  /** 138: what is kept with the season that ends, as it is today with the choices of step 2. */
  function keptBox(prefix) {
    const { table, funding, funds, sponsors, bought } = money;
    const list = Object.keys(config.workflow?.budgets?.amounts || {}).length;
    const never = money.never - open.purchases.filter((l) => orders.purchases?.[l.purchaseId] === 'move').length - inGroup('approved').filter((r) => (orders.one?.[r.id] || orders.approved) === 'move' && r.season === from).length;
    const sources = funds.filter((f) => !isFundInKind(f.kind)).length;
    const toCome = Math.max(0, funding.expected - funding.received - open.funds.filter((f) => orders.funds?.[f.id] === 'gone').reduce((t, f) => t + f.toCome, 0));
    const line = (name, value, note = '') => `<div class="ns-keep"><span>${name}${note ? `<span class="muted small">${note}</span>` : ''}</span><strong>${value}</strong></div>`;
    return `<section class="ns-kept"><h4>Kept with ${esc(from)}, as it is on the day you start</h4>
      ${line('Budgets', fmtMoney(table.total.budget), `${many(list, 'category', 'categories')}, with their names, order and amounts`)}
      ${line('Purchases', fmtMoney(table.total.spent), `${bought} bought${never ? `. ${never} never bought, not counted` : ''}`)}
      ${line('Money that came in', fmtMoney(funding.received), `${many(sources, 'source')}${sponsors.cards.length ? ', with sponsors' : ''}${toCome ? `. ${fmtMoney(toCome)} still to come` : ''}`)}
      ${line(funding.onHand < 0 ? 'Short' : 'Left over', fmtMoney(Math.abs(funding.onHand)), 'You choose in step 6 whether to bring it along')}
      ${line('Notes', money.notes.trim() ? 'Kept' : 'None')}
      ${line('People', many(people.length, 'person', 'people'), 'Who was in which subsystem, and who led it')}
      <p class="muted small">Renaming a category or a subsystem later doesn't change it.</p></section>
      ${row(`Starts fresh in ${esc(season)}`, `New requests start at ${esc(prefix)}-001`, 'Budgets start empty; step 6 can copy them')}`;
  }

  // ---- 6. Money ------------------------------------------------------------------------------------------------
  if (at === 6) await drawMoney();
  async function drawMoney() {
    if (!started) return void (box.innerHTML = `<p>This opens once ${esc(season)} has started, for the new Treasurer. It also shows in their Inbox until it's done.</p>`);
    if (done[6]) return void (box.innerHTML = `<p>${esc(done[6].by || 'Someone')} set up the money on ${fmtDate(done[6].at)}.</p><p><a class="btn" href="${esc(appUrl('finances/'))}#/finances">Open Finances</a></p>`);
    const mayMoney = auth.can('finances.edit') && auth.can('request.order');
    if (!mayMoney) return void (box.innerHTML = `<p>This part is for the Treasurer. It's in their Inbox until it's done.</p>`);
    box.innerHTML = '<p class="muted">Adding up last season…</p>';
    const [last, left, cards, funds] = await Promise.all([api.lastSeasonBudgets(season), leftOver(config, from), auth.can('sponsors.edit') ? api.listSponsorCards() : null, api.listFunds(season)]);
    const paid = new Set((config.sponsors?.stages || []).filter((s) => ['received', 'done'].includes(s.kind)).map((s) => s.key));
    const again = cards ? [...groupSponsors(cards).values()].filter((list) => list.some((c) => c.season === from && paid.has(c.stage)) && !list.some((c) => c.season === season)).map((list) => list[0]) : [];
    const amounts = Object.values(last?.budgets?.amounts || {});
    const total = Object.entries(last?.budgets?.amounts || {}).filter(([k]) => !last.budgets.parents?.[k]).reduce((t, [, v]) => t + Number(v || 0), 0);
    const leftName = `Left over from ${from}`;
    const lateOnly = funds.find((f) => f.name === leftName && f.notes === `Came after ${from} ended`);   // 138: only late money so far, not what was left over
    const already = !lateOnly && funds.some((f) => f.name === leftName);
    const short = left.onHand < 0;
    box.innerHTML = `<p class="muted">For the new Treasurer. It also shows in their Inbox until it's done.</p>
      ${amounts.length ? row('Budgets', `${esc(last.season)} had ${fmtMoney(total)} in ${many(amounts.length, 'category', 'categories')}`, select('id="m-budgets"', [['copy', "Copy last year's amounts"], ['empty', 'Start empty']], 'copy', 'Budgets')) : ''}
      ${row('What was left over', figures([{ lead: true, label: short ? 'Short' : 'Left', value: fmtMoney(Math.abs(left.onHand)), bad: short }, { label: 'Took in', value: fmtMoney(left.received) }, { label: 'Spent', value: fmtMoney(left.spent) }], { small: true }),
        already ? '<span class="muted small">Already in Finances</span>' : left.onHand ? select('id="m-left"', [['out', 'Leave it out'], ['in', `Bring it into ${season}`]], 'out', 'What was left over') : '<span class="muted small">Nothing to bring in</span>')}
      ${cards ? again.length ? `${row('Sponsors to ask again', `${many(again.length, 'sponsor')} gave last time`, select('id="m-sponsors"', [['all', `Add all ${again.length} to the board`], ['some', 'Pick some'], ['none', 'Not now']], 'all', 'Sponsors to ask again'))}
        <div id="m-some" class="ns-ticks" hidden>${again.map((c) => `<label><input type="checkbox" value="${c.id}" checked> ${companyName(c.name)}</label>`).join('')}</div>` : row('Sponsors to ask again', 'Everyone who gave last time is on the board', '')
        : row('Sponsors to ask again', "Whoever runs the Sponsors board does this: Sponsors → Ask again", '')}
      ${go('ns-save', 'Set up the money')}
      ${started.undo_problem ? '' : `<p class="muted small">Bringing in what was left over means starting ${esc(season)} can't be undone any more.</p>`}`;
    $('#m-sponsors')?.addEventListener('change', (e) => ($('#m-some').hidden = e.target.value !== 'some'));
    box.addEventListener('change', () => (dirty = true));
    act('#ns-save', async () => {
      const value = { budgets: $('#m-budgets')?.value || '', left: $('#m-left')?.value || '', sponsors: $('#m-sponsors')?.value || '' };
      if (value.budgets === 'copy') await api.copySeasonBudgets(last.season);
      if (value.sponsors === 'all' || value.sponsors === 'some') {
        const ids = value.sponsors === 'all' ? again.map((c) => c.id) : [...box.querySelectorAll('#m-some input:checked')].map((i) => i.value);
        if (ids.length) await api.askSponsorsAgain(ids, season, carsOf(cards)[0] || '');
      }
      // last: a second try after something failed must not add it twice (its name is checked above, and here)
      if (value.left === 'in' && !(await api.listFunds(season)).some((f) => f.name === leftName && f.id !== lateOnly?.id)) {
        await api.saveFund(lateOnly?.id || null, { season, name: leftName, kind: 'Other', expected: String(left.onHand), received: String(left.onHand), notes: 'Added on the New season page' });
      }
      await api.saveSeasonStep(season, 6, value, true);
      await reloadConfig();
      setFlash(`The money for ${season} is set up.`);
    });
  }

  // ---- 7. Outside one.solar -------------------------------------------------------------------------------------
  if (at === 7) {
    const ticks = { ...(choices.outside || {}) };
    const mine = auth.displayName || 'you';
    box.innerHTML = `<p class="muted">The site can't check these, so each one needs a name and a tick.</p>
      ${accounts.map(({ key, name, note }) => row(esc(name), esc(note), select(`data-out="${key}"`, [['', 'Not done'], ['yes', `Done, checked by ${ticks[key]?.by || mine}`]], ticks[key] ? 'yes' : '', name))).join('')}
      ${Number(config.schemaVersion) >= 191 ? '<p><button type="button" class="link-btn" id="ns-edit">Edit the list</button></p>' : ''}
      ${go('ns-save', 'Save')}`;
    $('#ns-edit')?.addEventListener('click', editAccounts);
    const label = () => $('#ns-save') && ($('#ns-save').textContent = [...box.querySelectorAll('[data-out]')].every((s) => s.value) ? 'Finish' : 'Save');
    label();
    box.addEventListener('change', () => ((dirty = true), label()));
    act('#ns-save', async () => {
      const value = Object.fromEntries([...box.querySelectorAll('[data-out]')].filter((s) => s.value).map((s) => [s.dataset.out, ticks[s.dataset.out] || { by: mine, at: new Date().toISOString() }]));
      const all = accounts.every((a) => value[a.key]);
      await api.saveSeasonStep(season, 7, value, all, seen(7));
      setFlash(all ? 'All of them are handed over.' : 'Saved.');
    });
  }
  /** The list itself: add, rename, move, remove. Ticks stay with their account. */
  function editAccounts() {
    let rows = accounts.map((a) => ({ ...a }));
    const read = () => box.querySelectorAll('[data-row]').forEach((r, i) => Object.assign(rows[i], { name: r.querySelector('[data-f="name"]').value, note: r.querySelector('[data-f="note"]').value }));
    const drawRows = (focus) => {
      box.innerHTML = `${rows.map((r, i) => `<div class="ns-account" data-row>
          <input type="text" data-f="name" value="${esc(r.name)}" maxlength="60" placeholder="Name" aria-label="Account ${i + 1}">
          <input type="text" data-f="note" value="${esc(r.note || '')}" maxlength="120" placeholder="Never a password" aria-label="What account ${i + 1} is for">
          <span><button type="button" class="icon-btn" data-do="up" ${i ? '' : 'disabled'} aria-label="Move account ${i + 1} up">↑</button><button type="button" class="icon-btn" data-do="down" ${i < rows.length - 1 ? '' : 'disabled'} aria-label="Move account ${i + 1} down">↓</button><button type="button" class="icon-btn" data-do="remove" aria-label="Remove account ${i + 1}">✕</button></span></div>`).join('')}
        <p><button type="button" class="link-btn" data-do="add" ${rows.length < 20 ? '' : 'disabled'}>+ Add an account</button> <button type="button" class="link-btn" data-do="standard">Use the standard list</button></p>
        <div class="form-actions"><button type="button" class="btn" id="ns-cancel">Cancel</button><button type="button" class="btn btn-primary" id="ns-list">Save the list</button></div>`;
      if (focus) $(focus)?.focus();
      $('#ns-cancel').onclick = () => ((dirty = false), releaseGuard(), rerender());
      act('#ns-list', async () => {
        read();
        const wrong = accountsProblem(rows);
        if (wrong) throw new Error(wrong);
        await api.updateSettings('accounts', accountSettings(rows));
        await reloadConfig();
        setFlash('The list is saved.');
      });
    };
    box.onclick = (e) => {
      const what = e.target.closest('[data-do]')?.dataset.do;
      if (!what) return;
      read();
      dirty = true;
      const i = [...box.querySelectorAll('[data-row]')].indexOf(e.target.closest('[data-row]'));
      if (what === 'add') rows.push({ key: crypto.randomUUID(), name: '', note: '' });
      else if (what === 'standard') rows = ACCOUNTS.map((a) => ({ ...a }));
      else {
        const [r] = rows.splice(i, 1);
        if (what !== 'remove') rows.splice(i + (what === 'up' ? -1 : 1), 0, r);
      }
      drawRows(what === 'add' ? '[data-row]:last-of-type [data-f="name"]' : '');
    };
    box.addEventListener('input', () => (dirty = true));
    drawRows('[data-f="name"]');
  }
}

/** 108: was this pick made by the person who has the role? Then it needs nobody else's permission. */
const isTheirs = (handed, l) => handed.some((h) => h.role === l.role && h.sub === (l.sub || '') && h.from === l.from && h.to === l.to);

/** 128: did whoever has it choose a successor? Then "it stays with them" has to be saved too, or their choice counts. */
const handedOver = ({ handed = [] }, l) => handed.some((h) => h.role === l.role && h.sub === (l.sub || '') && h.from === l.from);

/** "Treasurer", or "Battery lead". */
const roleName = ({ roles, subsystems }, l) => (l.sub ? `${subsystems.find((s) => s.id === l.sub)?.name || 'A subsystem'} lead` : roles.find((r) => r.key === l.role)?.label || l.role);

/**
 * Every lead position: who holds it (from) and who will (to: the plan's pick, or the same person if they're not leaving).
 * Chief Engineer and Treasurer always have a line, and so does every subsystem.
 */
function leadPositions(plan) {
  const { roles, people, places, subsystems, choices, handed = [] } = plan;
  const answer = new Map(people.map((p) => [p.id, p.answer]));
  const stays = (id) => (['graduating', 'leaving'].includes(answer.get(id)) ? '' : id);
  const out = [];
  const add = (role, sub, label, from) => {
    const pick = (choices.leads || []).find((l) => l.role === role.key && (l.sub || '') === sub && (l.from || '') === from);
    // already handed over: the plan's new person now holds it
    if (!from && !pick && (choices.leads || []).some((l) => l.role === role.key && (l.sub || '') === sub)) return;
    out.push({ role: role.key, sub, label, from, to: (answer.has(pick?.to) && pick.to) || (from && stays(from)) || '',
      check: !!pick?.problem && !pick.by && pick.to !== from, theirs: !!pick && isTheirs(handed, pick), problem: (from && from === auth.user?.id) || (pick && isTheirs(handed, pick)) ? '' : role.problem });   // 108: whoever has it may hand it over
  };
  for (const role of roles.filter((r) => !r.lead)) {
    const holders = people.filter((p) => p.roles.includes(role.key));
    for (const p of holders) add(role, '', role.label, p.id);
    if (!holders.length && ['treasurer', 'ce'].includes(role.key)) add(role, '', role.label, '');
  }
  const lead = roles.find((r) => r.lead);
  for (const s of lead ? subsystems : []) {
    const holders = people.filter((p) => p.roles.includes(lead.key) && places.some((x) => x.user === p.id && x.sub === s.id && x.leads !== false));
    for (const p of holders) add(lead, s.id, `${s.name} lead`, p.id);
    if (!holders.length) add(lead, s.id, `${s.name} lead`, '');
  }
  // 115: anything else that was saved shows too, so nothing happens at the start that nobody saw
  const done = (l) => people.some((p) => p.id === l.to && p.roles.includes(l.role)) && (!l.sub || places.some((x) => x.user === l.to && x.sub === l.sub && x.leads !== false));
  for (const l of choices.leads || []) {
    if (!l.to || l.to === l.from || done(l) || out.some((x) => x.role === l.role && x.sub === (l.sub || '') && x.from === (l.from || '') && x.to === l.to)) continue;
    out.push({ role: l.role, sub: l.sub || '', label: roleName(plan, l), from: l.from || '', to: l.to, toName: answer.has(l.to) ? '' : l.to_name, extra: true, check: true, byName: l.by_name,
      problem: roles.find((r) => r.key === l.role)?.problem || '' });
  }
  return out.sort((a, b) => !!b.extra - !!a.extra || !!(a.to && a.to === a.from) - !!(b.to && b.to === b.from));   // the ones that need a pick (or got one) first
}

/** After the start: the plan's people changes that haven't happened, and why this person can't do them ('' when they can). */
function stillToDo({ choices, people, roles, places, subsystems, handed = [] }) {
  const who = new Map(people.map((p) => [p.id, p]));
  const manage = auth.can('users.manage') ? '' : 'needs "Manage people"';
  return [
    ...(choices.leads || []).filter((l) => who.has(l.to) && (!who.get(l.to).roles.includes(l.role)
      || (l.sub && !places.some((x) => x.user === l.to && x.sub === l.sub && x.leads !== false)))).map((l) => {
      const role = roles.find((r) => r.key === l.role);
      return { text: `${who.get(l.to).name} becomes ${l.sub ? roleName({ roles, subsystems }, l) : role?.label || l.role}`, problem: l.problem ?? (isTheirs(handed, l) ? '' : role?.problem || '') };
    }),
    ...people.filter((p) => ['graduating', 'leaving'].includes(p.answer)).map((p) => ({ text: `${p.name} is ${p.answer}${p.answer_by ? ` (${p.answer_by} filled this in)` : ''}${p.leave_problem ? `: ${p.leave_problem.replace(/\.$/, '')}` : ''}`,
      problem: manage || p.leave_problem || roles.find((r) => r.problem && p.roles.includes(r.key))?.problem || '' })),
  ];
}
