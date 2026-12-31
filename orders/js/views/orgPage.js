/**
 * Admin → Divisions & subsystems: the team's CE divisions and their subsystems, as one list. Who leads each one, how
 * many people are in it and its Space are on the line; renaming, moving and archiving are behind "⋯". Dragging a line is
 * an extra (kanbanDnd.js): "Move up" and "Move down" do the same for keyboards and phones.
 *
 * Who may change what is as it was (the database decides): the list needs "Manage inventory" or "Edit settings"
 * (org_* functions, 050). Orders follows only for someone who may change the same things there (org_may_change_orders,
 * 146), so what the page says after a rename is read back from Orders' form. Choosing a lead gives a role, so it needs whoever may give that role (org_choose_leads, 146).
 */
import { supabase } from '../supabase.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { esc, isDeleted, initials, about, errorBox, moreMenu, softReads, takeFlash, askText } from '../ui.js';
import { SUBSYSTEM_ICONS, divisionDot, kindTile, loadDivisionColors, subsystemIcon, subsystemTile } from '../../../shared/look.js';
import { toast } from '../../../shared/toast.js';
import { appUrl } from '../../../shared/onesolar.js';
import { inv } from '../inventory/api.js';
import { bindKanbanDnd } from '../kanbanDnd.js';
import { openPicker } from './projects/pick.js';
import { adminHeader } from './admin.js';
import { ceRole, leadRole, loadOrg } from './peopleOrg.js';
import { nameKey } from './orgChoices.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const onTeam = (p) => (p.roles || []).some((r) => r !== 'guest' && r !== 'alumni');
const nameOf = (p) => p.full_name || p.email;
const and = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

export async function renderOrgPage(el, ctx) {
  if (Number(ctx.config.schemaVersion) < 50) {
    el.innerHTML = `${adminHeader('org')}<p class="alert alert-warning">This needs the database update 050_inventory.sql.</p>`;
    return;
  }
  const edit = auth.can('inventory.manage') || auth.can('settings.edit');
  const lead = leadRole();
  const ce = ceRole();
  let org, people, spaces, load, choices = [];
  const read = async () => {
    load = softReads();
    [org, people, spaces, choices] = await Promise.all([
      loadOrg(),
      load(api.listProfiles().then((all) => all.filter((p) => !isDeleted(p))), [], 'who leads each one'),
      load(supabase.from('pm_projects').select('key, subsystem_id, archived_at').is('archived_at', null).then(({ data, error }) => {
        if (error) throw error;
        return data;
      }), [], 'their Spaces'),
      load(api.getSettings().then((s) => (s.form?.subsystems || []).map(nameKey)), [], 'Orders\' choices'),
    ]);
    people = people.filter(onTeam);
  };
  // whoever may not give the Subsystem Lead role sees who leads, and can't change it
  const [, why] = await Promise.all([read(), !lead || !auth.can('users.manage') ? 'no'
    : auth.hasRole('admin') ? '' : api.roleChangeProblems([lead]).then((x) => x[lead] || '', () => 'no')]);
  const mayLead = !why && Number(ctx.config.schemaVersion) >= 146;

  const placesOf = (p) => org.byUser.get(p.id) || [];
  const inOrders = (name) => choices.includes(nameKey(name));
  /** After a change here: does Orders offer the same? Only for someone who may change it there. was: the name before a rename. */
  const orNot = (names, was = '') => {
    const there = 'in Orders → Settings → Dropdowns & rules';
    if (was && inOrders(was) && !org.subs.some((s) => !s.archived_at && nameKey(s.name) === nameKey(was))) return `. Orders still says ${was}: an Admin or the Treasurer can link the old choice ${there}.`;
    if (names.every(inOrders)) return ', in Orders too.';
    // renamed before, and Orders didn't follow then either: a second choice would be wrong
    return was ? `. Orders doesn't have that name. If it still has an old one, an Admin or the Treasurer can link the old choice ${there}.`
      : `. Orders doesn't offer it yet: an Admin or the Treasurer can tick it ${there}.`;
  };
  const inSub = (id) => people.filter((p) => placesOf(p).some((r) => r.subsystem_id === id));
  const leadsOf = (id) => people.filter((p) => placesOf(p).some((r) => r.subsystem_id === id && r.leads));
  const inDiv = (id) => people.filter((p) => placesOf(p).some((r) => r.division_id === id));
  const live = (list) => list.filter((x) => !x.archived_at);
  const subsOf = (id) => org.subs.filter((s) => s.division_id === id);
  const divs = () => live(org.divs);

  const avatar = (p) => `<span class="os-avatar" aria-hidden="true">${esc(initials(nameOf(p)))}</span>`;
  const leadCell = (s) => {
    const list = leadsOf(s.id);
    const who = list.length ? `${avatar(list[0])}<span class="orgl-who" title="${esc(list.map(nameOf).join(', '))}">${esc(list.map(nameOf).join(', '))}</span>` : `<span class="muted">${mayLead ? 'Choose a lead' : 'Nobody yet'}</span>`;
    return mayLead
      ? `<button type="button" class="orgl-lead" data-lead="${esc(s.id)}" aria-haspopup="dialog" aria-label="Lead of ${esc(s.name)}: ${esc(list.map(nameOf).join(', ') || 'nobody yet')}. Change">${who}<span class="orgl-v" aria-hidden="true">▾</span></button>`
      : `<span class="orgl-lead">${who}</span>`;
  };
  const peopleLink = (n, query, label) => (n ? `<a href="${esc(appUrl('people/'))}#/people?${query}" aria-label="${count(n, 'person', 'people')} in ${esc(label)}">${count(n, 'person', 'people')}</a>` : '<span class="muted">Nobody</span>');
  const act = (what, id, label, off = false) => `<button type="button" data-act="${what}" data-id="${esc(id)}" ${off ? 'disabled' : ''}>${label}</button>`;
  const subMenu = (s, list) => {
    if (!edit) return '';
    const i = list.indexOf(s);
    return moreMenu([act('rename-sub', s.id, 'Rename'), !s.archived_at && act('icon-sub', s.id, 'Choose an icon…'), org.divs.length > 1 && act('move-sub', s.id, 'Move to another division…'),
      ...(s.archived_at ? [act('restore-sub', s.id, 'Restore')]
        : [act('up-sub', s.id, 'Move up', i === 0), act('down-sub', s.id, 'Move down', i === list.length - 1), act('archive-sub', s.id, 'Archive')])], `More for ${s.name}`);
  };
  const subRow = (s, list) => {
    const space = spaces.find((x) => x.subsystem_id === s.id);
    return `<li class="orgl-row${s.archived_at ? ' is-archived' : ''}" data-card="${esc(s.id)}" ${edit && !s.archived_at ? 'draggable="true"' : ''}>
      <span class="orgl-grip" aria-hidden="true">⠿</span>
      <span class="orgl-name">${subsystemTile(s, { size: 'sm' })} ${esc(s.name)}</span>${s.archived_at ? '<span class="orgl-lead muted">Archived</span>' : leadCell(s)}
      <span class="orgl-n">${peopleLink(inSub(s.id).length, `subsystem=${encodeURIComponent(s.id)}`, s.name)}</span>
      <span class="orgl-space">${space ? `<a href="${esc(appUrl('projects/'))}#/projects/p/${encodeURIComponent(space.key)}" aria-label="Open the ${esc(s.name)} Space">Open Space</a>` : s.archived_at ? '' : '<span class="muted">No Space</span>'}</span>
      <span class="orgl-more">${subMenu(s, list)}</span></li>`;
  };
  const divCard = (d, i, all) => {
    const subs = live(subsOf(d.id));
    const old = subsOf(d.id).filter((s) => s.archived_at);
    const chiefs = ce ? inDiv(d.id).filter((p) => p.roles.includes(ce)) : [];
    return `<section class="card orgl-div${d.archived_at ? ' is-archived' : ''}" data-drop="${esc(d.id)}" aria-label="${esc(d.name)}">
      <header class="orgl-head" data-card="${esc(d.id)}" ${edit && !d.archived_at ? 'draggable="true"' : ''}>
        <span class="orgl-grip" aria-hidden="true">⠿</span>
        <div class="orgl-title"><h3>${divisionDot(d.id)} ${esc(d.name)}</h3> <span class="muted small">${d.archived_at ? 'Archived' : chiefs.length ? `Chief Engineer${chiefs.length > 1 ? 's' : ''}: ${esc(and(chiefs.map(nameOf)))}` : 'No Chief Engineer'}</span></div>
        <span class="orgl-n">${peopleLink(inDiv(d.id).length, `division=${encodeURIComponent(d.id)}`, d.name)}</span>
        <span class="orgl-more">${edit ? moreMenu([act('rename-div', d.id, 'Rename'), ...(d.archived_at ? [act('restore-div', d.id, 'Restore')]
          : [act('up-div', d.id, 'Move up', i === 0), act('down-div', d.id, 'Move down', i === all.length - 1), act('archive-div', d.id, 'Archive')])], `More for ${d.name}`) : ''}</span>
      </header>
      <ul class="orgl-subs">${subs.map((s) => subRow(s, subs)).join('')}</ul>
      ${edit && !d.archived_at || old.length ? `<footer class="orgl-foot">${edit && !d.archived_at ? `<button type="button" class="orgl-add" data-act="add-sub" data-id="${esc(d.id)}">+ Add subsystem</button>` : '<span></span>'}
        ${old.length ? `<button type="button" class="orgl-old" data-old="${esc(d.id)}" aria-expanded="${opened.has(d.id)}">${old.length} archived <span aria-hidden="true">${opened.has(d.id) ? '▾' : '▸'}</span></button>` : ''}</footer>` : ''}
      ${old.length && opened.has(d.id) ? `<ul class="orgl-subs">${old.map((s) => subRow(s, old)).join('')}</ul>` : ''}</section>`;
  };

  loadDivisionColors(supabase);
  const opened = new Set();   // whose archived subsystems are unfolded
  // The CE Scope Map is offered to the people who can change it (scopex_edits, 162). Everybody else has its link, on purpose.
  const mapLine = auth.can('site.admin') || (ce && auth.hasRole(ce))
    ? `<p class="small" data-scope-map>A topic on the car moves to another division, or who decides isn't clear? That's on the <a href="${esc(appUrl('scope-map/'))}">CE Scope Map</a>.</p>` : '';
  el.innerHTML = `${takeFlash()}${adminHeader('org', 'The divisions of the team, the subsystems in each, and who leads them.')}${mapLine}<div data-org></div>`;
  const box = el.querySelector('[data-org]');
  const draw = (focus = '') => {
    const now = divs();
    const gone = org.divs.filter((d) => d.archived_at);
    box.innerHTML = `${load.note()}<div class="orgl-top"><h2>Divisions &amp; subsystems</h2>
        <span class="muted small">${count(now.length, 'division')} · ${count(now.reduce((n, d) => n + live(subsOf(d.id)).length, 0), 'subsystem')}</span>
        ${edit ? '<button type="button" class="btn btn-sm" data-act="add-div" data-main="Add a division">+ Add division</button>' : ''}</div>
      <div data-err></div>
      ${now.map((d, i) => divCard(d, i, now)).join('') || `<p class="empty">No divisions yet.${edit ? ' Add them, or <button type="button" class="link-btn" data-act="copy">copy the CE tracks from Solar Evals</button>.' : ''}</p>`}
      ${gone.length ? `<button type="button" class="orgl-old" data-old="divisions" aria-expanded="${opened.has('divisions')}">${count(gone.length, 'archived division')} <span aria-hidden="true">${opened.has('divisions') ? '▾' : '▸'}</span></button>
        ${opened.has('divisions') ? gone.map((d, i) => divCard(d, i, gone)).join('') : ''}` : ''}
      ${about('<p>A new name shows wherever people pick a subsystem, and in Orders: its form, requests, approval rules and budget line. Its Workbench Space gets the new name too, unless someone gave the Space a name of its own. Orders follows when a Chief Engineer renames it, or someone who can change those things there; for anyone else Orders keeps the old name until an Admin or the Treasurer links the old choice. A rename never takes over one of Orders\' own choices, like Other, or its requests.</p><p>Archiving hides one from new choices; nothing about it is deleted. Moving a subsystem to another division takes its people along; parts it used before stay with the old division.</p><p>Choosing a lead gives them the Subsystem Lead role, so it needs someone who may give that role.</p>', 'How this works', 'org-list')}`;
    // (on a laptop the page's own button is the one in the top bar)
    if (focus) [box.querySelector(focus), box.querySelector('[data-act="add-div"]'), document.querySelector('.os-create-btn')].find((b) => b?.offsetParent)?.focus({ preventScroll: true });
  };
  draw();
  if (!edit && !mayLead) return void box.addEventListener('click', unfold);

  function unfold(e) {
    const b = e.target.closest('[data-old]');
    if (!b) return false;
    if (!opened.delete(b.dataset.old)) opened.add(b.dataset.old);
    draw(`[data-old="${b.dataset.old}"]`);
    return true;
  }

  /** Do it, read the list again, say what happened. `undo` runs the opposite the same way. */
  const save = async (fn, said, { undo = null, focus = '' } = {}) => {
    box.setAttribute('aria-busy', 'true');
    try {
      await fn();
      await read();
      draw(focus);
      toast(typeof said === 'function' ? said() : said, 'ok', undo ? { undo: () => save(undo, 'Put back.', { focus }) } : {});
    } catch (err) {
      await read().then(() => draw(focus), () => {});
      box.querySelector('[data-err]').innerHTML = errorBox(err);
      box.querySelector('[data-err]').scrollIntoView({ block: 'nearest' });
    } finally {
      box.removeAttribute('aria-busy');
    }
  };

  /** Put a subsystem in this division, before `before` (or last). */
  const place = (s, divisionId, before) => {
    const ids = live(subsOf(divisionId)).map((x) => x.id).filter((id) => id !== s.id);
    const at = before ? ids.indexOf(before) : -1;
    ids.splice(at < 0 ? ids.length : at, 0, s.id);
    const was = { division: s.division_id, ids: live(subsOf(s.division_id)).map((x) => x.id) };
    if (divisionId === s.division_id && ids.join() === was.ids.join()) return;
    const go = async (div, list) => {
      if (org.subById.get(s.id).division_id !== div) await inv.saveSubsystem(s.id, div, s.name, null);
      await inv.reorderOrg('subsystem', list);
    };
    save(() => go(divisionId, ids), divisionId === s.division_id ? 'Moved.' : `${s.name} is in ${org.divById.get(divisionId).name} now.`,
      { undo: () => go(was.division, was.ids), focus: `[data-card="${s.id}"] summary` });
  };
  const placeDiv = (id, before) => {
    const was = divs().map((d) => d.id);
    const ids = was.filter((x) => x !== id);
    const at = before ? ids.indexOf(before) : -1;
    ids.splice(at < 0 ? ids.length : at, 0, id);
    if (ids.join() !== was.join()) save(() => inv.reorderOrg('division', ids), 'Moved.', { undo: () => inv.reorderOrg('division', was), focus: `.orgl-head[data-card="${id}"] summary` });
  };

  const chooseLead = async (anchor, s, several = false) => {
    const now = leadsOf(s.id);
    const admin = auth.hasRole('admin');
    const offFor = (p) => (admin ? '' : p.id === auth.user.id ? "You can't make yourself a lead. Ask an Admin."
      : p.roles.includes('admin') && !p.roles.includes(lead) ? "Only an Admin can change an Admin's roles." : '');
    const here = new Set(inSub(s.id).map((p) => p.id));
    const list = [...people].sort((a, b) => here.has(b.id) - here.has(a.id) || nameOf(a).localeCompare(nameOf(b)));
    const options = list.map((p) => ({ value: p.id, label: nameOf(p), group: here.has(p.id) ? `In ${s.name}` : 'Everyone else', off: offFor(p),
      hint: offFor(p) || (here.has(p.id) ? '' : placesOf(p).map((r) => org.subById.get(r.subsystem_id)?.name).filter(Boolean).join(', ')) }));
    const multi = several || now.length > 1;
    const picked = await openPicker(anchor, { label: `Who leads ${s.name}?`, placeholder: 'Find someone', search: true, width: 300, value: now[0]?.id,
      ...(multi ? { multi: now.map((p) => p.id), options } : {
        options: now.length ? [...options, { value: '', label: 'Nobody', group: 'Or' }] : options,
        extra: (foot, done) => {
          foot.innerHTML = '<div class="pm-pick-save"><button type="button" class="link-btn small">More than one lead…</button></div>';
          foot.querySelector('button').onclick = () => done('several');
        } }) });
    if (picked === 'several') return chooseLead(anchor, s, true);
    if (picked === undefined) return;
    const next = multi ? picked : picked ? [picked] : [];
    if (next.length === now.length && now.every((p) => next.includes(p.id))) return;
    const off = !multi && picked && offFor(people.find((p) => p.id === picked));
    if (off) return void toast(off, 'bad');
    await save(async () => {
      const { error } = await supabase.rpc('org_choose_leads', { p_subsystem: s.id, p_people: next });
      if (error) throw error;
    }, () => {
      const names = leadsOf(s.id).map(nameOf);
      const idle = now.filter((p) => !next.includes(p.id)).map((p) => people.find((x) => x.id === p.id)).filter((p) => p?.roles.includes(lead) && !placesOf(p).some((r) => r.leads));
      return `${names.length ? `${and(names)} ${names.length === 1 ? 'leads' : 'lead'} ${s.name} now.` : `Nobody leads ${s.name} now.`}${idle.length
        ? ` ${and(idle.map(nameOf))} still ${idle.length === 1 ? 'has' : 'have'} the Subsystem Lead role: change it in People if they're done.` : ''}`;
    }, { focus: `[data-lead="${s.id}"]` });
  };

  const actions = {
    'add-div': async () => {
      const name = await askText({ title: 'Add a division', label: 'Name', placeholder: 'e.g. Mechanical', ok: 'Add' });
      if (name) await save(() => inv.saveDivision(null, name), `${name} added.`, { focus: '[data-act="add-div"]' });
    },
    copy: () => save(() => inv.copyDivisionsFromEvals(), 'Copied from Solar Evals.', { focus: '[data-act="add-div"]' }),
    'rename-div': async (id) => {
      const d = org.divById.get(id);
      const name = await askText({ title: `Rename ${d.name}`, label: 'Name', value: d.name, ok: 'Rename' });
      if (name && name !== d.name) await save(() => inv.saveDivision(id, name, d.sort), `${d.name} is ${name} now.`, { undo: () => inv.saveDivision(id, d.name, d.sort), focus: `.orgl-head[data-card="${id}"] summary` });
    },
    'archive-div': (id) => save(() => inv.archiveDivision(id, true), `${org.divById.get(id).name} is archived.`, { undo: () => inv.archiveDivision(id, false) }),
    'restore-div': (id) => save(() => inv.archiveDivision(id, false), `${org.divById.get(id).name} is back.`, { focus: `.orgl-head[data-card="${id}"] summary` }),
    'add-sub': async (id) => {
      const text = await askText({ title: `Add subsystems to ${org.divById.get(id).name}`, label: 'Name, or several: one per line', multiline: true, ok: 'Add' });
      const names = (text || '').split('\n').map((x) => x.trim()).filter(Boolean);
      if (names.length) await save(() => inv.addSubsystems(id, names), () => `${and(names)} added${orNot(names)}`, { focus: `[data-act="add-sub"][data-id="${id}"]` });
    },
    'rename-sub': async (id) => {
      const s = org.subById.get(id);
      const name = await askText({ title: `Rename ${s.name}`, label: 'Name', value: s.name, ok: 'Rename' });
      if (name && name !== s.name) await save(() => inv.saveSubsystem(id, s.division_id, name, s.sort), () => `${s.name} is ${name} now${orNot([name], s.name)}`, { undo: () => inv.saveSubsystem(id, s.division_id, s.name, s.sort), focus: `[data-card="${id}"] summary` });
    },
    'icon-sub': async (id, btn) => {
      const s = org.subById.get(id), was = s.icon || '';
      const own = subsystemIcon({ name: s.name });
      const html = (k, label) => `${kindTile(k, { size: 'sm', name: '', division: s.division_id })} <span>${esc(label)}</span>`;
      const to = await openPicker(btn.closest('details')?.querySelector('summary') || btn, { label: `Icon for ${s.name}`, value: was, search: true, placeholder: 'Find an icon',
        options: [{ value: '', label: 'Fits its name', html: html(own, 'Fits its name') }, ...SUBSYSTEM_ICONS.map(([k, label]) => ({ value: k, label, html: html(k, label) }))] });
      if (to !== undefined && to !== was) await save(() => inv.subsystemIcon(id, to), `${s.name} has a new icon.`, { undo: () => inv.subsystemIcon(id, was), focus: `[data-card="${id}"] summary` });
    },
    'move-sub': async (id, btn) => {
      const s = org.subById.get(id);
      const to = await openPicker(btn.closest('details')?.querySelector('summary') || btn, { label: `Move ${s.name} to`, options: divs().filter((d) => d.id !== s.division_id).map((d) => ({ value: d.id, label: d.name })) });
      if (to) place(s, to);
    },
    'archive-sub': (id) => save(() => inv.archiveSubsystem(id, true), `${org.subById.get(id).name} is archived.`, { undo: () => inv.archiveSubsystem(id, false), focus: `[data-act="add-sub"][data-id="${org.subById.get(id).division_id}"]` }),
    'restore-sub': (id) => save(() => inv.archiveSubsystem(id, false), `${org.subById.get(id).name} is back.`, { focus: `[data-card="${id}"] summary` }),
  };
  /** One place up or down, in a list of ids. */
  const step = (ids, id, by) => (by < 0 ? ids[ids.indexOf(id) - 1] : ids[ids.indexOf(id) + 2]);
  for (const [k, by] of [['up', -1], ['down', 1]]) {
    actions[`${k}-sub`] = (id) => { const s = org.subById.get(id); place(s, s.division_id, step(live(subsOf(s.division_id)).map((x) => x.id), id, by)); };
    actions[`${k}-div`] = (id) => placeDiv(id, step(divs().map((d) => d.id), id, by));
  }

  box.addEventListener('click', (e) => {
    if (unfold(e)) return;
    const led = e.target.closest('button[data-lead]');
    if (led) return void chooseLead(led, org.subById.get(led.dataset.lead));
    const btn = e.target.closest('[data-act]');
    if (btn && !btn.disabled) actions[btn.dataset.act](btn.dataset.id, btn);
  });
  if (edit) {
    bindKanbanDnd(box, { card: '.orgl-row', onDrop: (id, div, before) => !org.divById.get(div)?.archived_at && place(org.subById.get(id), div, before === id ? undefined : before) });
    bindKanbanDnd(box, { card: '.orgl-head', onDrop: (id, div, before) => {
      if (org.divById.get(div)?.archived_at) return;
      const ids = divs().map((d) => d.id);
      placeDiv(id, before || ids[ids.indexOf(div) + 1]);
    } });
  }
}
