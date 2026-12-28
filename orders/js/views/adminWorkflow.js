/**
 * Admin pages for "Workflow, budgets & notifications" (permission workflow.edit):
 *   #/settings/workflow       — approval rules (who approves what); budgets are on the Finances page
 *   #/admin/notifications  — email / Teams messages: on/off, per event, wording, log
 * The database enforces both (migration 010); the send-notifications Edge
 * Function delivers the messages (docs/MAINTAINING.md).
 */
import { appUrl } from '../../../shared/onesolar.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, isDeleted, errorBox, setFlash, takeFlash, fmtMoney, fmtDateTime } from '../ui.js';
import { requestFields, fieldOptions, CONDITION_OPS, describeCondition } from '../formFields.js';
import { RULE_TYPES, EVENTS, PLACEHOLDERS, workflowSettings } from '../workflow.js';
import { adminHeader, about } from './admin.js';
import { guardLeaving } from '../leaveGuard.js';
import { ask } from '../../../shared/ask.js';

const move = (list, i, d) => {
  const j = i + d;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
};

/** Warn before leaving a page with unsaved edits (switching pages or closing the tab). */
const guardUnsaved = (el, isDirty) => guardLeaving(el, isDirty);

// ---- Workflow: approval rules + budgets ----------------------------------------------------

export async function renderWorkflow(el, { config, rerender, reloadConfig }) {
  const [people, rolePerms] = await Promise.all([api.listProfiles(), api.listRolePermissions()]);
  const reviewerRoles = new Set(rolePerms.filter((rp) => rp.permission === 'request.review').map((rp) => rp.role));
  const isReviewer = (p) => (p.roles || []).some((r) => reviewerRoles.has(r));
  // Chief Engineers first, then everyone else.
  const everyone = people.filter((p) => !isDeleted(p)).sort((a, b) => isReviewer(b) - isReviewer(a) || (a.full_name || a.email).localeCompare(b.full_name || b.email));
  // 117: someone who left the team never holds a request up: the database leaves them out.
  const onTeam = (id) => (people.find((p) => p.id === id)?.roles || []).some((r) => !['guest', 'alumni'].includes(r));
  const nameOf = (id) => {
    const p = people.find((x) => x.id === id);
    return p ? p.full_name || p.email : 'Someone who left';
  };

  const fields = requestFields(config).filter((f) => f.type !== 'section' && !f.hidden);
  const optionsOf = (f) => (f?.type === 'yesno' ? ['Yes', 'No'] : f ? fieldOptions(f, config) : []);
  // Budgets: a dropdown like Cost center or Subsystem (not Priority or yes/no answers).
  // Rule conditions: dropdowns and yes/no answers (plus any field a saved rule already uses).
  const ruleFields = (current) => fields.filter((f) => ['select', 'yesno'].includes(f.type) || f.key === current);

  const saved = workflowSettings(config);
  const state = structuredClone({ rules: saved.rules });
  let dirty = false;
  let open = null; // index of the rule being edited

  const conditionText = (r) => {
    const parts = [];
    if (r.when?.field) parts.push(describeCondition(r.when, fields));
    if (r.when?.minTotal) parts.push(`total ≥ ${fmtMoney(Number(r.when.minTotal))}`);
    if (r.when?.maxTotal) parts.push(`total < ${fmtMoney(Number(r.when.maxTotal))}`);
    return parts.length ? `When ${parts.join(' and ')}` : 'Every request';
  };
  const actionText = (r) => {
    const t = r.then?.type || 'any';
    if (t === 'auto') return 'approve automatically';
    if (t === 'any') return 'any Chief Engineer approves';
    const names = (r.then.people || []).filter(onTeam).map(nameOf);
    if (!names.length) return r.then.people?.length ? 'any Chief Engineer or Admin approves' : 'specific people (none picked yet → any Chief Engineer)';
    return r.then.needAll && names.length > 1 ? `all of ${names.join(', ')} approve` : `${names.join(' or ')} approves`;
  };

  /** Named by the rule, but no longer on the team: say so, and what happens now. */
  const leftNote = (r) => {
    const picked = r.then?.type === 'people' ? r.then.people || [] : [];
    const gone = picked.filter((id) => !onTeam(id)).map(nameOf);
    if (!gone.length) return '';
    const none = gone.length === picked.length;
    return `<div class="alert alert-warning small" data-left>${esc(gone.join(' and '))} ${gone.length > 1 ? 'are' : 'is'} no longer on the team. ${none
      ? 'Nobody this rule names is left, so any Chief Engineer or Admin can approve. Pick someone new, or delete the rule.'
      : `This rule goes on without ${gone.length > 1 ? 'them' : 'this person'}. Edit it to pick someone new.`}</div>`;
  };

  const ruleEditor = (r, i) => {
    const w = r.when || {};
    const f = fields.find((x) => x.key === w.field);
    const op = CONDITION_OPS.find((o) => o.key === w.op) || CONDITION_OPS[0];
    const values = Array.isArray(w.value) ? w.value : w.value !== undefined && w.value !== '' ? [w.value] : [];
    const opts = optionsOf(f);
    const valueInput = !w.field || !op.needsValue
      ? ''
      : opts.length
        ? op.many
          ? `<span class="cond-multi">${opts.map((o) => `<label class="role-chip ${values.includes(o) ? 'on' : ''}"><input type="checkbox" data-w="multi" value="${esc(o)}" ${values.includes(o) ? 'checked' : ''}>${esc(o)}</label>`).join('')}</span>`
          : `<select data-w="value" aria-label="Value"><option value="">Choose…</option>${opts.map((o) => `<option value="${esc(o)}" ${values[0] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
        : `<input type="text" data-w="value" aria-label="Value" value="${esc(values.join(', '))}" placeholder="${op.many ? 'Values, separated by commas' : 'Value'}">`;
    const type = r.then?.type || 'any';
    const picked = r.then?.people || [];
    return `<div class="rules-panel">
      <div class="rule"><strong>Name</strong><input type="text" data-w="name" aria-label="Rule name" value="${esc(r.name || '')}" placeholder="e.g. Battery orders" maxlength="60"></div>
      <div class="rule"><strong>Applies when</strong>
        <select data-w="field" aria-label="Field to check"><option value="">Any request</option>${ruleFields(w.field).map((x) => `<option value="${esc(x.key)}" ${x.key === w.field ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
        ${w.field ? `<select data-w="op">${CONDITION_OPS.map((o) => `<option value="${o.key}" ${o.key === op.key ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${valueInput}` : ''}
      </div>
      <div class="rule"><strong>and the total is</strong>
        <input type="number" min="0" step="0.01" data-w="minTotal" aria-label="Total at least" value="${esc(w.minTotal ?? '')}" placeholder="at least $"> <span class="muted">and under</span>
        <input type="number" min="0" step="0.01" data-w="maxTotal" aria-label="Total under" value="${esc(w.maxTotal ?? '')}" placeholder="any $">
        <span class="hint">Totals include shipping. Leave blank for any amount.</span></div>
      <div class="rule"><strong>Then</strong>
        <select data-w="type">${RULE_TYPES.map((t) => `<option value="${t.key}" ${t.key === type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
        <span class="hint">${esc(RULE_TYPES.find((t) => t.key === type).hint)}</span></div>
      ${
        type === 'people'
          ? `<div class="rule"><strong>Who</strong><span class="role-chips">${everyone
              .filter((p) => onTeam(p.id) || picked.includes(p.id))
              .map((p) => `<label class="role-chip ${picked.includes(p.id) ? 'on' : ''}"><input type="checkbox" data-w="person" value="${p.id}" ${picked.includes(p.id) ? 'checked' : ''}>${esc(p.full_name || p.email)}${!onTeam(p.id) ? ' <span class="chip-tone tone-red">no longer on the team</span>' : isReviewer(p) ? ' <span class="muted small" title="Their role can approve requests">can approve</span>' : ''}</label>`)
              .join('')}</span></div>
            <div class="rule"><strong>Needs</strong>
              <label class="role-chip ${r.then.needAll ? '' : 'on'}"><input type="radio" name="need-${i}" data-w="needAll" value="" ${r.then.needAll ? '' : 'checked'}>Any one of them</label>
              <label class="role-chip ${r.then.needAll ? 'on' : ''}"><input type="radio" name="need-${i}" data-w="needAll" value="1" ${r.then.needAll ? 'checked' : ''}>All of them (each must approve)</label>
              ${r.then.needAll ? '<span class="hint">An Admin can request changes or reject, but an Admin\'s approval doesn\'t replace theirs.</span>' : ''}</div>
            <p class="hint">Only an Admin can take the people named here off the team.</p>`
          : ''
      }
    </div>`;
  };

  const rulesList = () =>
    state.rules.length
      ? `<ol class="workflow-rules">${state.rules
          .map(
            (r, i) => `<li class="${r.disabled ? 'is-off' : ''}" data-i="${i}">
              <div class="workflow-rule-head">
                <span class="rule-order">${i + 1}</span>
                <div class="rule-text"><strong>${esc(r.name || `Rule ${i + 1}`)}</strong>
                  <span class="muted small">${esc(conditionText(r))} → ${esc(actionText(r))}</span></div>
                <span class="column-actions">
                  <label class="small" title="Turn this rule off without deleting it"><input type="checkbox" data-act="toggle" ${r.disabled ? '' : 'checked'}> On</label>
                  <button type="button" class="btn btn-sm" data-act="edit">${open === i ? 'Done' : 'Edit'}</button>
                  <button type="button" class="icon-btn" data-act="up" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
                  <button type="button" class="icon-btn" data-act="down" aria-label="Move down" ${i === state.rules.length - 1 ? 'disabled' : ''}>↓</button>
                  <button type="button" class="icon-btn" data-act="delete" aria-label="Delete rule">✕</button>
                </span>
              </div>
              ${leftNote(r)}
              ${open === i ? ruleEditor(r, i) : ''}
            </li>`
          )
          .join('')}</ol>`
      : '<p class="empty small">No rules: any Chief Engineer can approve any request.</p>';

  const draw = () => {
    el.querySelector('#rules').innerHTML = rulesList();
    // (Budgets are edited on the Finances page.)
  };

  el.innerHTML = `
    ${takeFlash()}
    ${adminHeader('workflow', 'Who approves which requests. Budgets are set by the Treasurer on the <a href="#/finances">Finances page</a>.')}
    <div id="wf-errors"></div>
    <section class="card">
      <div class="card-head"><h2>Approval rules</h2><button type="button" class="btn btn-sm" id="add-rule">+ Add rule</button></div>
      <p class="muted small">The <strong>first rule that matches</strong> a submitted request decides who approves it.</p>
      ${about(`<p>Rules are checked from the top. If none match, any Chief Engineer can approve.
        Examples: small orders approved automatically, Battery orders go to the Battery lead, anything over $1,000 needs two CEs.</p>`, 'How this works', 'admin-approval-rules')}
      <div id="rules"></div>
    </section>
    <div class="form-actions sticky-actions">
      <span class="muted small" id="wf-dirty" hidden>Unsaved changes</span>
      <button type="button" class="btn btn-primary" id="wf-save" disabled>Save workflow</button>
    </div>`;

  const markDirty = () => {
    dirty = true;
    el.querySelector('#wf-save').disabled = false;
    el.querySelector('#wf-dirty').hidden = false;
  };

  el.addEventListener('input', (e) => {
    const t = e.target;
    const li = t.closest('li[data-i]');
    if (li && t.dataset.w) {
      const r = state.rules[Number(li.dataset.i)];
      r.when ||= {};
      r.then ||= { type: 'any' };
      const k = t.dataset.w;
      if (k === 'name') r.name = t.value;
      else if (k === 'minTotal' || k === 'maxTotal') r.when[k] = t.value;
      else if (k === 'value' && t.tagName === 'INPUT') {
        const op = CONDITION_OPS.find((o) => o.key === r.when.op) || CONDITION_OPS[0];
        r.when.value = op.many ? t.value.split(',').map((s) => s.trim()).filter(Boolean) : t.value;
      } else return; // selects / checkboxes are handled on change
      markDirty();
      const text = li.querySelector('.rule-text');
      text.querySelector('strong').textContent = r.name || `Rule ${Number(li.dataset.i) + 1}`;
      text.querySelector('.muted').textContent = `${conditionText(r)} → ${actionText(r)}`;
    }
  });

  el.addEventListener('change', (e) => {
    const t = e.target;
    const li = t.closest('li[data-i]');
    if (li && t.dataset.act === 'toggle') {
      state.rules[Number(li.dataset.i)].disabled = !t.checked;
      markDirty();
      return draw();
    }
    if (li && t.dataset.w) {
      const r = state.rules[Number(li.dataset.i)];
      const k = t.dataset.w;
      if (k === 'field') r.when = { ...r.when, field: t.value, op: 'equals', value: '' };
      else if (k === 'op') {
        const op = CONDITION_OPS.find((o) => o.key === t.value);
        r.when.op = t.value;
        r.when.value = op.many ? [] : '';
      } else if (k === 'value' && t.tagName === 'SELECT') r.when.value = t.value;
      else if (k === 'multi') r.when.value = [...li.querySelectorAll('[data-w="multi"]:checked')].map((x) => x.value);
      else if (k === 'type') r.then = { type: t.value, people: r.then?.people || [], needAll: !!r.then?.needAll };
      else if (k === 'person') r.then.people = [...li.querySelectorAll('[data-w="person"]:checked')].map((x) => x.value);
      else if (k === 'needAll') r.then.needAll = t.value === '1';
      else return;
      markDirty();
      return draw();
    }
  });

  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const li = btn.closest('li[data-i]');
    const i = li ? Number(li.dataset.i) : -1;
    const act = btn.dataset.act;
    if (btn.id === 'add-rule') {
      state.rules.push({ name: '', when: {}, then: { type: 'people', people: [], needAll: false } });
      open = state.rules.length - 1;
      markDirty();
      draw();
    } else if (act === 'edit') {
      open = open === i ? null : i;
      draw();
    } else if (act === 'up' || act === 'down') {
      move(state.rules, i, act === 'up' ? -1 : 1);
      open = null;
      markDirty();
      draw();
    } else if (act === 'delete') {
      if (!(await ask({ title: `Delete "${state.rules[i].name || `Rule ${i + 1}`}"?`, ok: 'Delete rule', danger: true }))) return;
      state.rules.splice(i, 1);
      open = null;
      markDirty();
      draw();
    } else if (btn.id === 'wf-save') {
      btn.disabled = true;
      try {
        // Keep the budgets as the Treasurer last saved them (they may have changed since this page opened).
        const latest = (await api.getSettings()).workflow || {};
        await api.updateSettings('workflow', { ...latest, rules: state.rules });
        await reloadConfig();
        dirty = false;
        setFlash('Workflow saved. New rules apply to requests submitted from now on.');
        await rerender();
      } catch (err) {
        el.querySelector('#wf-errors').innerHTML = errorBox(err);
        btn.disabled = false;
      }
    }
  });

  guardUnsaved(el, () => dirty);
  draw();
}

// ---- Notifications ---------------------------------------------------------------------------

/** Same filling rules as the Edge Function (lines whose placeholders are all empty are dropped). */
function fill(template, values) {
  return String(template || '')
    .split('\n')
    .filter((line) => {
      const keys = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => k in values);
      return !keys.length || keys.some((k) => values[k] !== '');
    })
    .map((line) => line.replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m)))
    .join('\n')
    .trim();
}

const SAMPLE = {
  request_number: 'SG26-014', title: 'Steering hardware', requester: 'Austin Stang', first_name: 'Austin',
  total: '$123.45', vendor: 'McMaster-Carr', approver: 'Griffin York', comment: 'Looks good', ticket: 'PO-1234',
  where: 'In our office', received_by: 'Cara Lopez',
  status: 'Approved', rule: 'Battery orders', link: '…/#/requests/SG26-014',
};
/** Sample values for the alumni hub's message (052). */
const SGAA_SAMPLE = { ...SAMPLE, from_name: 'Alex Alum', from_kind: 'an alum', need: 'Carbon fiber prepreg', what: 'Carbon fiber prepreg',
  details: 'Happy to help with layups.' };

const STATUS_TONE = { sent: 'tone-green', pending: 'tone-amber', sending: 'tone-blue', failed: 'tone-red', cancelled: 'tone-gray' };

/** Failed, or waiting for its next try: what "Retry all failed" sends again. */
const needsRetry = (m) => m.event !== 'test' && ((m.status === 'failed' && !m.maybe_arrived) || (m.status === 'pending' && m.attempts > 0));

/** 134: over the sender's daily limit, so it waits for an Admin. */
const isHeld = (m) => m.status === 'failed' && /^Held: /.test(m.error || '');

/** A message's status in words. Teams only tells us it took the message, not that it arrived. */
function statusText(m) {
  if (m.status === 'sent' && m.channel === 'teams') return 'handed to Teams';
  if (m.status === 'pending' && m.attempts > 0) return 'trying again';
  if (m.maybe_arrived) return 'may have arrived';
  return m.status;
}

/** "3 emails sent, 2 messages handed to Teams". */
function sentText(r) {
  const some = (n, one, many) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  if (r.teams === undefined) return some(r.sent, 'message sent', 'messages sent').join(''); // the sender from before 124 doesn't say
  const teams = r.teams;
  return [...some(r.sent - teams, 'email sent', 'emails sent'), ...some(teams, 'message handed to Teams', 'messages handed to Teams')].join(', ');
}

export async function renderNotifications(el, { config, rerender, reloadConfig }) {
  const saved = config.notifications || {};
  const state = {
    enabled: !!saved.enabled,
    siteUrl: saved.siteUrl || appUrl('orders/'),
    approvalDelayMinutes: saved.approvalDelayMinutes ?? 30,
    events: structuredClone(saved.events || {}),
    templates: structuredClone(saved.templates || {}),
  };
  let dirty = false;
  let editing = null;
  let log = [];
  let logError = null;
  try {
    log = await api.listNotifications();
  } catch (err) {
    logError = err;
  }

  // One heading row per app: Orders' request events, then Sponsors, then Solar Evals.
  const appOfEvent = (ev) => ev.app || 'Orders';
  // Events from a later database update (e.g. SGAA, 052) appear once it's run.
  const events = EVENTS.filter((ev) => !ev.schema || Number(config.schemaVersion) >= ev.schema);
  const eventRows = () =>
    events.map((ev, i) => {
      // An email-only event (SGAA messages) is on unless turned off, like the database treats it.
      const on = ev.emailOnly ? { email: state.events[ev.key]?.email !== false } : state.events[ev.key] || {};
      const heading = i === 0 || appOfEvent(events[i - 1]) !== appOfEvent(ev)
        ? `<tr class="group-row"><th colspan="4" scope="colgroup">${esc(appOfEvent(ev))}</th></tr>` : '';
      const t = state.templates[ev.key] || {};
      return `${heading}<tr data-ev="${ev.key}">
        <td class="cell-primary" data-label=""><strong>${esc(ev.label)}</strong><div class="muted small">${esc(ev.who)}</div></td>
        <td class="center" data-label="Email"><input type="checkbox" data-ch="email" aria-label="Email for ${esc(ev.label)}" ${on.email ? 'checked' : ''}></td>
        <td class="center" data-label="Teams">${ev.emailOnly ? `<span class="muted small" title="${esc(ev.emailOnlyWhy || 'Email only')}">—</span>`
          : `<input type="checkbox" data-ch="teams" aria-label="Teams for ${esc(ev.label)}" ${on.teams ? 'checked' : ''}>`}</td>
        <td data-label=""><button type="button" class="btn btn-sm" data-edit>${editing === ev.key ? 'Done' : 'Edit message'}</button></td>
      </tr>
      ${
        editing === ev.key
          ? `<tr class="rules-row"><td colspan="4" data-label=""><div class="template-editor">
              <div>
                <div class="field"><label>Subject / Teams title</label><input type="text" data-t="subject" value="${esc(t.subject || '')}" maxlength="200"></div>
                <div class="field"><label>Message</label><textarea data-t="body" rows="5">${esc(t.body || '')}</textarea>
                  <div class="hint">A line whose placeholders are all empty is left out, e.g. "Comment: {comment}" when there's no comment. A button linking to the request is added automatically.</div></div>
              </div>
              <div class="template-preview"><div class="muted small">Preview</div><div id="preview">${preview(t)}</div></div>
            </div></td></tr>`
          : ''
      }`;
    }).join('');

  function preview(t) {
    const sgaa = editing === 'sgaa_message';
    const sample = sgaa ? SGAA_SAMPLE : SAMPLE;
    return `<strong>${esc(fill(t.subject, sample).split('\n')[0] || '(no subject)')}</strong>
      ${fill(t.body, sample).split('\n').filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('')}
      <span class="btn btn-sm btn-primary" aria-hidden="true">${sgaa ? 'See your alumni messages' : 'Open SG26-014'}</span>`;
  }

  const logTable = () => {
    if (logError) return errorBox(logError);
    if (!log.length) return '<p class="empty small">Nothing sent yet.</p>';
    return `<p class="muted small">A message that doesn't go out is tried again after 5 minutes, 30 minutes, 2 hours and 12 hours, then marked failed.
        "Handed to Teams" means Teams took it. one.solar can't see whether it arrived.</p>
      <div class="table-wrap flat"><table class="table notif-log stack-mobile">
      <thead><tr><th>When</th><th>Event</th><th>To</th><th>Via</th><th>Status</th><th></th></tr></thead>
      <tbody>${log
        .map(
          (m) => `<tr>
          <td class="nowrap" data-label="When">${fmtDateTime(m.created_at)}</td>
          <td data-label="Event">${esc(EVENTS.find((e) => e.key === m.event)?.label || (m.event === 'test' ? 'Test' : m.event))}${m.payload?.request_number ? ` <a class="mono small" href="#/requests/${esc(m.payload.request_number)}">${esc(m.payload.request_number)}</a>` : ''}</td>
          <td data-label="To">${esc(m.email)}</td>
          <td data-label="Via">${m.channel === 'teams' ? 'Teams' : 'Email'}</td>
          <td data-label="Status"><span class="badge ${m.maybe_arrived ? 'tone-amber' : STATUS_TONE[m.status] || ''}">${esc(statusText(m))}</span>${m.attempts > 1 ? ` <span class="muted small">${m.attempts} tries</span>` : ''}
            ${m.status === 'pending' && m.attempts ? `<div class="muted small">Next try ${fmtDateTime(m.send_after)}</div>` : ''}
            ${m.error ? `<div class="small error-text">${esc(m.error)}</div>` : ''}</td>
          <td>${m.status === 'failed' ? `<button type="button" class="btn btn-sm" data-retry="${m.id}">Retry</button>` : ''}</td>
        </tr>`
        )
        .join('')}</tbody></table></div>`;
  };

  const draw = () => {
    el.querySelector('#events').innerHTML = eventRows();
    drawLog();
  };
  const drawLog = () => {
    el.querySelector('#log').innerHTML = logTable();
    el.querySelector('#retry-all').hidden = !log.some((m) => needsRetry(m) && !isHeld(m));
    el.querySelector('#send-held').hidden = !log.some(isHeld);
  };

  el.innerHTML = `
    ${takeFlash()}
    ${adminHeader('notifications', 'Email and Microsoft Teams messages from every app (Orders, Sponsors, Solar Evals and Workbench): what gets sent and how it\'s worded. Each person picks which messages they get on <a href="../account/">My account</a>.')}
    <div id="n-errors"></div>
    <div class="two-col">
      <section class="card">
        <h2>Settings</h2>
        <label class="rule-toggle"><input type="checkbox" id="n-enabled" ${state.enabled ? 'checked' : ''}>
          <span>Send notifications <span class="hint">Messages go to each person's UF email / Teams account. People can turn them off on their Account page.</span></span></label>
        <div class="field"><label for="n-site">Website address (for links)</label>
          <input type="url" id="n-site" value="${esc(state.siteUrl)}" placeholder="https://one.ufsolargators.org/orders/"></div>
        <div class="field"><label for="n-delay">Wait before sending "needs your approval"</label>
          <div class="inline-input"><input type="number" id="n-delay" min="0" max="1440" step="1" value="${esc(state.approvalDelayMinutes)}"> <span class="muted">minutes</span></div>
          <div class="hint">Skipped if the request is handled before then (e.g. a CE approving their own order). 0 = send right away.</div></div>
        ${about(`<p>Delayed messages go out the next time the sender runs, so it should be scheduled to run every 5–10 minutes in Supabase (Integrations → Cron).</p>
          <p>Sending needs a one-time setup in Supabase (email account and/or a Power Automate flow for Teams).
          ${auth.can('users.manage') ? 'The steps are in <code>docs/MAINTAINING.md</code> → "Email &amp; Teams notifications".' : 'Ask whoever maintains the site.'}</p>`, 'Setup notes')}
      </section>
      <section class="card">
        <h2>Try it</h2>
        <p class="muted small">Sends a test message to you (${esc(auth.user.email)}) and shows any setup problem.</p>
        <div class="stack-buttons">
          <button type="button" class="btn" data-test="email">Send me a test email</button>
          <button type="button" class="btn" data-test="teams">Send me a test Teams message</button>
        </div>
        <div id="test-result"></div>
      </section>
    </div>

    <section class="card">
      <h2>Who gets what</h2>
      <div class="table-wrap flat"><table class="table events-table stack-mobile">
        <thead><tr><th>When…</th><th class="center">Email</th><th class="center">Teams</th><th></th></tr></thead>
        <tbody id="events"></tbody>
      </table></div>
      <details class="placeholders"><summary class="small">Placeholders you can use in messages</summary>
        <dl class="meta-grid compact">${PLACEHOLDERS.map(([k, d]) => `<div><dt><code>{${k}}</code></dt><dd>${esc(d)}</dd></div>`).join('')}</dl></details>
    </section>

    <section class="card">
      <div class="card-head"><h2>Recent messages</h2><div class="card-actions"><button type="button" class="btn btn-sm" id="retry-all" hidden>Retry all failed</button>
        <button type="button" class="btn btn-sm" id="send-held" hidden>Send held messages</button>
        <button type="button" class="btn btn-sm" id="send-now">Send waiting messages now</button></div></div>
      <div id="send-result"></div>
      <div id="log"></div>
    </section>

    <div class="form-actions sticky-actions">
      <span class="muted small" id="n-dirty" hidden>Unsaved changes</span>
      <button type="button" class="btn btn-primary" id="n-save" disabled>Save notifications</button>
    </div>`;

  const markDirty = () => {
    dirty = true;
    el.querySelector('#n-save').disabled = false;
    el.querySelector('#n-dirty').hidden = false;
  };
  const reloadLog = async () => {
    try {
      log = await api.listNotifications();
      logError = null;
    } catch (err) {
      logError = err;
    }
    drawLog();
  };
  const sendNow = async (box, note = '') => {
    box.innerHTML = '<p class="muted small">Sending…</p>';
    try {
      const r = await api.sendNotificationsNow();
      box.innerHTML = r.failed
        ? errorBox(Object.assign(new Error(`${r.failed} message${r.failed === 1 ? '' : 's'} didn't go out${r.sent ? ` (${sentText(r)})` : ''}. The list below says what happens next.`), { details: r.errors || [] })) + note
        : `<div class="alert alert-success">${r.sent ? `${sentText(r)}.` : log.some((m) => m.status === 'pending' && m.attempts > 0) ? 'Nothing is due yet. The list below says when each message is tried again.' : 'Nothing was waiting.'}${r.teams ? ' Look in Teams to see that it arrived.' : ''}</div>${note}`;
    } catch (err) {
      box.innerHTML = errorBox(err) + note;
    }
    await reloadLog();
  };

  el.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'n-site') {
      state.siteUrl = t.value.trim();
      markDirty();
    } else if (t.id === 'n-delay') {
      state.approvalDelayMinutes = Math.max(0, Math.min(1440, Math.round(Number(t.value) || 0)));
      markDirty();
    } else if (t.dataset.t && editing) {
      state.templates[editing] = { ...(state.templates[editing] || {}), [t.dataset.t]: t.value };
      el.querySelector('#preview').innerHTML = preview(state.templates[editing]);
      markDirty();
    }
  });
  el.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'n-enabled') {
      state.enabled = t.checked;
      markDirty();
    } else if (t.dataset.ch) {
      const ev = t.closest('tr[data-ev]').dataset.ev;
      state.events[ev] = { ...(state.events[ev] || {}), [t.dataset.ch]: t.checked };
      markDirty();
    }
  });
  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.edit !== undefined) {
      const ev = btn.closest('tr[data-ev]').dataset.ev;
      editing = editing === ev ? null : ev;
      el.querySelector('#events').innerHTML = eventRows();
    } else if (btn.dataset.test) {
      const box = el.querySelector('#test-result');
      btn.disabled = true;
      try {
        if (dirty) throw new Error('Save your changes first.');
        await api.queueTestNotification(btn.dataset.test);
        await sendNow(box);
      } catch (err) {
        box.innerHTML = errorBox(err);
      }
      btn.disabled = false;
    } else if (btn.id === 'send-now') {
      btn.disabled = true;
      await sendNow(el.querySelector('#send-result'));
      btn.disabled = false;
    } else if (btn.id === 'send-held') {
      btn.disabled = true;
      const box = el.querySelector('#send-result');
      try {
        const { sent: n, left_out: left } = await api.sendHeldMessages({ onlyCount: true });
        const note = left ? `<p class="muted small">${left} left out: no longer true (the event or shift is over, cancelled or has another time, or the person isn't on it any more), or a newer message about the same thing goes instead.</p>` : '';
        if (!n) box.innerHTML = `<div class="alert alert-info">None of the held messages are still in date, so there is nothing to send.</div>${note}`;
        else if (await ask({ title: `Send ${n} held message${n === 1 ? '' : 's'}?`, text: 'They waited because one person had reached the daily limit. Only what is still true goes out, and only the latest message about each event or shift. Gmail sends about 500 emails a day for the whole team.', ok: n === 1 ? 'Send it' : 'Send them' })) {
          await api.sendHeldMessages();
          await sendNow(box, note);
        }
      } catch (err) {
        box.innerHTML = errorBox(err);
      }
      btn.disabled = false;
    } else if (btn.id === 'retry-all') {
      btn.disabled = true;
      const box = el.querySelector('#send-result');
      try {
        const { retried: n, left_out: left } = await api.retryFailedNotifications({ onlyCount: true });
        const note = left ? `<p class="muted small">${left} left out: more than a week old, from before "Retry all failed" was added, may have arrived already, no longer true, or the person left the team. Each has its own Retry below.</p>` : '';
        if (!n) box.innerHTML = `<div class="alert alert-info">There is nothing "Retry all failed" can send.</div>${note}`;
        else if (await ask({ title: `Send ${n} message${n === 1 ? '' : 's'} again?`, ok: n === 1 ? 'Send it again' : 'Send them again' })) {
          await api.retryFailedNotifications();
          await sendNow(box, note);
        }
      } catch (err) {
        box.innerHTML = errorBox(err);
      }
      btn.disabled = false;
    } else if (btn.dataset.retry) {
      btn.disabled = true;
      try {
        const id = Number(btn.dataset.retry);
        try {
          await api.retryNotification(id);
        } catch (err) {
          if (err.code !== 'OS428') throw err;
          if (!(await ask({ title: 'Send it anyway?', text: err.message, ok: 'Send it anyway' }))) {
            btn.disabled = false;
            return;
          }
          await api.retryNotificationAnyway(id);
        }
        await sendNow(el.querySelector('#send-result'));
      } catch (err) {
        el.querySelector('#send-result').innerHTML = errorBox(err);
      }
    } else if (btn.id === 'n-save') {
      btn.disabled = true;
      try {
        if (state.siteUrl && !/^https?:\/\/\S+$/.test(state.siteUrl)) throw new Error('The website address must start with https://');
        await api.updateSettings('notifications', { ...saved, ...state });
        await reloadConfig();
        dirty = false;
        setFlash(state.enabled ? 'Notifications saved and turned on.' : 'Notifications saved (turned off).');
        await rerender();
      } catch (err) {
        el.querySelector('#n-errors').innerHTML = errorBox(err);
        btn.disabled = false;
      }
    }
  });

  guardUnsaved(el, () => dirty);
  draw();
}
