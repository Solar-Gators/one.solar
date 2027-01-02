/**
 * Projects pages: what they share. The base data (projects, people, CE divisions, what I may do where) and each
 * project's configuration are loaded once and kept until something changes. The form fields, the "move" (workflow
 * transition) dialog, the create dialog and the filter bar are the same on every page, and every one of them is
 * built from the project's configuration, never from a list in the code.
 */
import { EXPIRED_TEXT, OFFLINE_TEXT, RETRY_TEXT } from '../../messages.js';
import { whenShown } from '../../../../shared/filter-sheet.js';
import { bindViewBar, filtersOn, viewBar, viewField } from '../../viewBar.js';
import { touched, kept } from '../../../../shared/half-filled.js';
import { auth } from '../../auth.js';
import { api } from '../../api.js';
import { esc, errorBox, fmtDate, renderRichText, plainText } from '../../ui.js';
import { appIcon, icon } from '../../../../shared/icons.js';
import { dateChip, face, initials, kindTile, loadDivisionColors, noOwner, rememberSteps, statusMark, statusPill, subsystemTile, workKind } from '../../../../shared/look.js';
import { appUrl } from '../../../../shared/onesolar.js';
import { pm } from '../../projects/api.js';
import { supabase } from '../../supabase.js';
import { giveGroups } from '../../../../shared/my-groups.js';
import { cycleForNew } from './cycles.js';
import { holdsValue, isProcess, kindIcon, PRIORITIES, CATEGORIES, newId, fieldLabel, layoutFor, moveNeeds, treeOrder, linksToWiring, asksFor } from '../../projects/core.js';
import { evalFormula } from '../../projects/formula.js';
import { todayISO } from '../../projects/schedule.js';
import { openPicker, pickPerson } from './pick.js';
import { factInner } from './itemTop.js';
import { filesIn } from '../../attachments.js';
import { forText, givePictures, isPicture } from '../../textPictures.js';   // 161: also switches pictures in texts on
import { answerHtml, answerBox, giveFiles, isAnswer, takes } from '../../answers.js';
import { pictureAsk, bindPictureAsk } from './pictureAsk.js';
import { withTried } from './whatIf.js';
import { spaceLine } from './spaceWords.js';
import { toast } from '../../../../shared/toast.js';
import { kindTiles, bindKindTiles, soonButtons } from './kindTiles.js';

export const canCreateProjects = () => auth.can('projects.create') || auth.can('projects.manage');
/** 063: leads (and Admins) change the team's kinds of work. */
export const canEditKinds = () => auth.can('projects.kinds') || auth.can('projects.manage');

/** The database has Projects (051)? Otherwise pages say so instead of failing. */
export function needsDatabase(config) {
  if (Number(config.schemaVersion) >= 51) return '';
  return `<section class="card no-access"><h1>Workbench isn't set up yet</h1>
    <p>The database needs the update <code>supabase/migrations/051_projects.sql</code>. ${auth.can('settings.edit') ? 'See the yellow banner above.' : 'Ask an Admin.'}</p></section>`;
}

// ---- data ------------------------------------------------------------------------------------------
let base = null;
const configs = new Map();
let ranScheduled = false;
let commandsOn = false;

/** Projects, programs, people, CE divisions and what I may do in each project. Kept until invalidate(). */
export async function loadBase({ fresh = false } = {}) {
  base?.then((b) => (pm.newCar = cycleForNew(b) || null)).catch(() => {});
  if (!commandsOn) {
    commandsOn = true;
    import('./command.js').then((m) => m.installCommands()).catch(() => {});   // Ctrl+K and the shortcuts
    // "@" in any Workbench text box (comments, description, "Done means", text fields) picks a person (093)
    import('../../mentions.js').then((m) => m.bindMentions(document, { people: async () => (await loadBase()).people, selector: 'textarea[data-mentions]' })).catch(() => {});
  }
  if (!base || fresh) {
    base = Promise.all([pm.projects(), pm.programs(), api.listProfiles(), pm.divisions(), pm.subsystems(), pm.myCaps(),
      pm.myOrg(auth.user?.id), pm.kinds()])
      .then(([projects, programs, profiles, divisions, subsystems, caps, myOrg, kinds]) => {
        // The side menu's rows for your own groups come from the same reading: it asks nothing itself here
        if (auth.user) loadDivisionColors(supabase).then((colors) => giveGroups(auth.user?.id, { places: myOrg, subsystems, spaces: projects, colors })).catch(() => {});
        const people = profiles.filter((p) => (p.roles || []).some((r) => r !== 'guest' && r !== 'alumni'));
        return {
          projects, programs, people, divisions, subsystems, caps, me: auth.user?.id, kinds,
          myOrg: myOrg[0] || null,   // my main division / subsystem: the default for new items
          projectById: new Map(projects.map((p) => [p.id, p])),
          projectByKey: new Map(projects.map((p) => [p.key, p])),
          personById: new Map(profiles.map((p) => [p.id, p])),
          divisionById: new Map(divisions.map((d) => [d.id, d])),
          subsystemById: new Map(subsystems.map((s) => [s.id, s])),
        };
      })
      .catch((e) => {
        base = null;
        throw e;
      });
    // Timed rules and reminders: a nudge when someone opens Projects (the database does them at most every 30 minutes).
    if (!ranScheduled) {
      ranScheduled = true;
      pm.runScheduled().catch(() => {});
    }
  }
  base.then((b) => (pm.newCar = cycleForNew(b) || null)).catch(() => {});
  return base;
}
/** A project's configuration with lookups. */
export async function loadConfig(b, projectId, { fresh = false } = {}) {
  if (!configs.has(projectId) || fresh) {
    configs.set(projectId, pm.config(projectId).then((c) => withLookups(b, b.projectById.get(projectId), c)).catch((e) => {
      configs.delete(projectId);
      throw e;
    }));
  }
  return configs.get(projectId);
}
export function withLookups(b, project, c) {
  rememberSteps(c.statuses);   // each status's shape fills in its own workflow's order
  // 159: a move can be limited to a level; the database decides the same way (pmx_may_press)
  const takes = { manager: 'members', contributor: 'edit' };
  const mine = !project ? [] : (c.roles || []).filter((r) => r.key !== 'builder' && can(b, project.id, takes[r.key] || 'transition')).map((r) => r.id);
  return {
    ...c, project,
    statusById: new Map(c.statuses.map((s) => [s.id, s])),
    typeById: new Map(c.types.map((t) => [t.id, t])),
    who: { roleIds: mine, manage: auth.can('projects.manage'), lead: !!project && can(b, project.id, 'members'), me: b.me },
  };
}
export const invalidate = (projectId = null) => {
  if (projectId) configs.delete(projectId);
  else {
    base = null;
    configs.clear();
  }
};
export const can = (b, projectId, cap) => !!b.caps[projectId]?.includes(cap);

// ---- small pieces ----------------------------------------------------------------------------------
export const itemHref = (key) => `#/projects/item/${encodeURIComponent(key)}`;
export const projectHref = (key, tab = '') => `#/projects/p/${encodeURIComponent(key)}${tab ? `/${tab}` : ''}`;
/** What whoRuns.js needs to say why somebody runs a Space. */
export const whoAt = (b, cfg, id) => ({ roles: auth.roles, levels: cfg.roles, has: b.people.find((p) => p.id === id)?.roles || [] });
export const personName = (b, id) => {
  const p = b.personById.get(id);
  return p ? p.full_name || p.email : id ? 'Someone' : '';
};
export const avatar = (b, id) => (id
  ? `<span class="pm-avatar" role="img" title="${esc(personName(b, id))}" aria-label="${esc(personName(b, id))}">${esc(initials(personName(b, id)))}</span>`
  : '<span class="pm-avatar is-none" title="No owner" aria-label="No owner">–</span>');
export const statusChip = statusPill;
/** The icon of a kind of work, in every list and field; withName: its name behind it. */
export const typeBadge = (t, withName = false) => (t ? `${kindTile(workKind(t), { size: 'sm', name: withName ? '' : t.name })}${withName ? ` ${esc(t.name)}` : ''}` : '');
/** The letter and color chosen for a kind: only where they are chosen (settings). */
export const typeSwatch = (t, withName = false) => `<span class="pm-type tone-${esc(t.color)}" title="${esc(t.name)}">${esc(kindIcon(t))}</span>${withName ? ` ${esc(t.name)}` : ''}`;
export const priorityChip = (p) => {
  const hit = PRIORITIES.find(([k]) => k === p);
  return hit && p !== 'medium' ? `<span class="chip-tone tone-${hit[2]} pm-priority">${hit[1]}</span>` : '';
};
/** The same among quiet words, with an arrow: up for high and urgent, down for low; "" for medium. */
export const priorityWord = (p) => {
  const hit = PRIORITIES.find(([k]) => k === p);
  return hit && p !== 'medium' ? `<span class="pm-pri is-${esc(p)}">${icon('up', 13)}${hit[1]}</span>` : '';
};
/** When it's due: the date chip (shared/look.js); a finished one shows only the date. */
export const dueChip = (item) => dateChip(item.due_date, { done: item.category === 'done' });
/** `crumb`: what the top bar calls this page, e.g. { name: 'Battery' } or { name: 'BATT-3', up: 'Battery', href: '#/projects/p/BATT' }. */
export const crumbAttrs = (c) => (c ? ` data-crumb="${esc(c.name)}" data-crumb-up="${esc(c.up || '')}" data-crumb-href="${esc(c.href || '')}"` : '');
/** "‹ Workbench" above a page's name, where the top bar has no room to say it (narrow windows and phones). */
const up = () => (/^#\/projects\/?(\?|$)|^#\/projects\/item\//.test(location.hash || '#/projects') ? '' : '<a class="back-link pm-up" href="#/projects" data-up>‹ Workbench</a>');
export const header = (title, subtitle = '', actions = '', crumb = null) => `${up()}<div class="page-header pm-head">
  <div><h1${crumbAttrs(crumb)}>${title}</h1>${subtitle ? `<p class="subtitle">${subtitle}</p>` : ''}</div>
  ${actions ? `<div class="card-actions">${actions}</div>` : ''}</div>`;

const PROJECT_TABS = [['board', 'Board'], ['backlog', 'Backlog'], ['timeline', 'Timeline'], ['calendar', 'Calendar'], ['list', 'List'], ['files', 'Files'], ['overview', 'Overview'], ['settings', 'Settings']];
/** The tabs a Space can leave out (Settings → Tabs and planning). Board (where a Space opens), Files and Overview always show. */
export const OPTIONAL_TABS = [['timeline', 'Timeline'], ['calendar', 'Calendar'], ['list', 'List'], ['backlog', 'Backlog (when sprints are on)']];
/** Which page an address after the Space's key means: none is the Board, and addresses from before keep working. */
export const spaceTab = (tab) => ({ '': 'board', summary: 'overview', documents: 'docs' })[tab] ?? tab;
export const sprintsOn = (project, cfg) => !!project.settings?.sprints || !!cfg?.sprints.some((s) => s.status !== 'closed');
/** The page a tab's neighbours share a switch with: List (the table, or the plan's order) and Files (SharePoint, or links). */
const PAIRS = { list: [['list', 'Table'], ['backlog', 'Backlog']], files: [['files', 'SharePoint files'], ['docs', 'Links']] };
/**
 * A Space's top: name, key, and its tabs, all of them in view (on a phone too). Settings is the gear, for people who can change
 * something there. A tab the Space leaves out still opens from a link, and shows while it's open.
 */
/** Only looking at a Space (not even sending requests to it): asking to work there is one click away. */
export const mayAsk = (b, project) => !project.archived_at && !can(b, project.id, 'create');
export function projectTop(b, project, page, actions = '', cfg = null) {
  const sprints = sprintsOn(project, cfg);
  const active = page === 'docs' ? 'files' : page === 'backlog' && !sprints ? 'list' : page;
  const settings = ['configure', 'workflows', 'members', 'automations'].some((c) => can(b, project.id, c));
  const hidden = project.settings?.hidden_tabs || [];
  noteRecentProject(project.key);
  loadDivisionColors(supabase);
  const tile = subsystemTile(b.subsystemById.get(project.subsystem_id) || { name: project.name, division_id: project.division_id });   // as on its card in Spaces
  // W9: the name opens a short list of other projects (recent first); picking one keeps the tab
  const others = b.projects.filter((p) => p.id !== project.id && !p.archived_at).length;
  const name = others ? `<button type="button" class="pm-switch" data-switch-project="${esc(project.key)}" data-switch-tab="${esc(page)}" aria-haspopup="menu" title="Switch to another Space">${esc(project.name)} <span class="pm-switch-caret" aria-hidden="true">▾</span></button>` : esc(project.name);
  const tabs = PROJECT_TABS.filter(([k]) => k === active || (k === 'settings' ? settings : k === 'backlog' ? sprints && !hidden.includes(k) : !hidden.includes(k) || k === 'board'));
  const both = active === 'list' ? pairSwitch(project, page, cfg, 'span role="group"') : '';
  const link = ([k, label]) => `<a href="${projectHref(project.key, k)}" ${k === active ? 'aria-current="page"' : ''}${k === 'settings' ? ' class="pm-tab-gear" aria-label="Settings" title="Settings"><span aria-hidden="true">⚙</span>' : `>${label}`}</a>`;
  return `${header(`${tile} ${name} <span class="pm-key">${esc(project.key)}</span>`,
    `${project.archived_at ? '<span class="chip-tone tone-gray">Archived</span> ' : ''}${project.visibility === 'private' ? '<span class="chip-tone tone-purple" title="Only the people added to this Space can see it">Private</span> ' : ''}${rich(spaceLine(b.me, project), `space:${project.id}`).replace(/^<p>|<\/p>$/g, '')}`, `${mayAsk(b, project) ? `<button type="button" class="btn btn-sm" data-main="Ask to work here" data-main-alone data-ask-access="works:${esc(project.id)}">Ask to work here</button> ` : ''}${linksToWiring(project, b.subsystemById.get(project.subsystem_id)?.name) ? `<a class="btn btn-sm" href="${esc(appUrl('gatorwire/'))}">${appIcon('gatorwire')} Wiring (GatorWire)</a> ` : ''}${actions}`, { name: project.name })}
  <nav class="pm-tabs" aria-label="${esc(project.name)}"><div class="pm-tabs-row">${tabs.map((t) => (t[0] === 'settings' ? both + link(t) : link(t))).join('')}${settings ? '' : both}</div></nav>`;
}
/** On List and Files: the two ways to look at each ('' elsewhere, and on List where sprints have a tab of their own). List's stands at the right end of the tabs, Files' under them. */
export function pairSwitch(project, page, cfg = null, tag = 'nav') {
  const pair = Object.values(PAIRS).find((list) => list.some(([k]) => k === page));
  if (!pair || (pair === PAIRS.list && sprintsOn(project, cfg))) return '';
  return `<${tag} class="pm-subtabs" aria-label="${pair === PAIRS.list ? 'List as' : 'Files'}">${pair.map(([k, l]) => `<a href="${projectHref(project.key, k)}" ${k === page ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</${tag.split(' ')[0]}>`;
}

/** Safe formatting for descriptions and comments (everything escaped first), with @mentions marked. of: whose text it is ('item:<id>'), for its pictures. */
export const rich = (text, of = '') => renderRichText(text, { pictures: of }).replace(/(^|[\s>(])@([A-Z][\w'.-]*(?: [A-Z][\w'.-]*)?)/g, '$1<span class="pm-mention">@$2</span>');

/** A short notice at the bottom of the screen, with optional Undo: the one every app uses (shared/toast.js). */
export { toast };
/** An error in plain words: what happened and what to do, without database codes. */
export function friendly(err, item = null) {
  const m = String(err?.message || err || '');
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(m)) return err?.safeToRetry ? RETRY_TEXT : OFFLINE_TEXT;
  if (/jwt expired|invalid jwt|refresh token/i.test(m)) return EXPIRED_TEXT;
  if (/^permission denied|row-level security/i.test(m)) return `You can't change that${item ? ` on ${item.key}` : ''}; ask whoever runs this Space.`;
  return m || 'Something went wrong. Try again.';
}
/** A save that didn't go through: says why, and offers to ask for access when that's what is missing (159). */
export const refused = (err, item = null) => toast(friendly(err, item), 'bad', err?.access ? { undoLabel: 'Ask for access', undo: () => openAsk(err.access) } : {});
export const openAsk = (what) => { const [level, ...space] = what.split(':'); return import('./access.js').then((m) => m.askAccess(level, space.join(':'))).catch((err) => toast(friendly(err), 'bad')); };
if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
  const btn = e.target.closest?.('[data-ask-access]');
  if (btn) (e.preventDefault(), e.stopPropagation(), openAsk(btn.dataset.askAccess));
});
/** Run something that changes data; a failure shows as a notice instead of breaking the page. Returns its result or undefined. */
export async function attempt(fn, done = '') {
  try {
    const r = await fn();
    if (done) toast(done);
    return r || true;   // a function with no result still counts as done
  } catch (err) {
    refused(err);
    return undefined;
  }
}

// ---- changing things in place (inline.js does the saving) ----------------------------------------------
/** May I change this item's fields? (edit, or create and it's mine) */
export const mayEditItem = (b, i) => !!i && !i.archived_at && (can(b, i.project_id, 'edit') || (can(b, i.project_id, 'create') && (i.owner_id === b.me || i.reporter_id === b.me)));
/** May I change its dates? (planners may, even if they can't edit the rest) */
export const mayDateItem = (b, i) => mayEditItem(b, i) || (!!i && !i.archived_at && can(b, i.project_id, 'plan'));
export const mayMoveItem = (b, i) => !!i && !i.archived_at && can(b, i.project_id, 'transition');
const IE_KEYS = { status: 'S', owner: 'A', due: 'D', priority: 'P', estimate: 'E' };
const IE_LABELS = { status: 'status', owner: 'owner', due: 'due date', start: 'start date', priority: 'priority', type: 'kind', estimate: 'estimate', progress: 'progress' };
/** How a field looks (the inside of its button). look: 'name' (owner with name), 'avatar', 'short', 'badge' (kind icon only). */
export function ieInner(b, cfg, item, field, look = '', more = {}, i = withTried(item)) {   // (withTried: the dates the Timeline's What-if tries)
  if (look === 'fact') return factInner(b, i, field, more);   // the card at the top of an item's page (itemTop.js)
  switch (field) {
    case 'status': if (look === 'shape') return statusMark(cfg?.statusById.get(i.status_id));
      if (look === 'word') return esc(cfg?.statusById.get(i.status_id)?.name || '');
      if (look === 'arrow') return '<span class="pm-caret" aria-hidden="true">▾</span>';
      if (look === 'moves') return 'Change status <span class="pm-caret" aria-hidden="true">▾</span>';
      return (statusChip(cfg?.statusById.get(i.status_id)) || '<span class="muted">—</span>') + (look === 'button' ? '<span class="pm-caret" aria-hidden="true">▾</span>' : '');
    // a face; the name shows on pointing at it or tabbing to it, and is what a screen reader says
    case 'owner': if (look === 'face') return i.owner_id ? `${face(personName(b, i.owner_id), { alone: false })}<span class="pm-who">${esc(personName(b, i.owner_id))}</span>` : noOwner({ may: more.may !== false });
      return look === 'avatar' ? avatar(b, i.owner_id) : i.owner_id ? `${avatar(b, i.owner_id)} ${esc(personName(b, i.owner_id))}` : noOwner({ may: more.may !== false });
    case 'due': if (look === 'date' && i.due_date) return esc(new Date(`${i.due_date.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }));
      return dueChip(i) || `<span class="muted">${{ short: '—', days: 'None' }[look] || 'No due date'}</span>`;
    case 'start': return i.start_date ? esc(fmtDate(i.start_date)) : `<span class="muted">${look === 'short' ? '—' : 'No start date'}</span>`;
    case 'priority': return (look === 'word' && priorityWord(i.priority)) || priorityChip(i.priority) || `<span class="muted">${look === 'quiet' ? '·' : 'Medium'}</span>`;
    case 'type': return typeBadge(cfg?.typeById.get(i.type_id), look !== 'badge') || '<span class="muted">—</span>';
    case 'estimate': return i.estimate_hours === null || i.estimate_hours === undefined || i.estimate_hours === '' ? '<span class="muted">—</span>' : `${Number(i.estimate_hours)} h`;
    case 'progress': return `<progress max="100" value="${Number(i.progress) || 0}"></progress> ${Number(i.progress) || 0}%`;
    default: return '';
  }
}
/** A field you can click to change (or just its value, when I can't change it). */
export function ie(b, cfg, i, field, look = '', more = {}) {
  const said = (label) => (look === 'fact' || look === 'face' ? '' : ` aria-label="${esc(label)}"`);   // a fact or a face says its value; the title, what a click does
  const may = !cfg ? false : field === 'status' ? mayMoveItem(b, i) : field === 'due' || field === 'start' ? mayDateItem(b, i)
    : field === 'owner' ? mayEditItem(b, i) || (!i.archived_at && can(b, i.project_id, 'assign')) : mayEditItem(b, i);
  const inner = ieInner(b, cfg, i, field, look, { ...more, may });
  if (!may) return cfg && !i.archived_at && !cfg.project?.archived_at && !can(b, i.project_id, 'edit')
    ? `<button type="button" class="pm-ie-ro is-ask" data-ask-access="works:${esc(i.project_id)}" title="Only people who work here can change this. Click to ask."${said(`${i.key}: ask to change ${IE_LABELS[field]}`)}>${inner}</button>`
    : `<span class="pm-ie-ro">${inner}</span>`;
  const key = IE_KEYS[field];
  return `<button type="button" class="pm-ie" data-ie="${esc(field)}" data-ie-id="${esc(i.id)}"${look ? ` data-ie-look="${esc(look)}"` : ''} aria-haspopup="listbox" title="Change ${IE_LABELS[field]}${key ? ` (${key})` : ''}"${more.ownerWord ? ` data-ie-word="${esc(more.ownerWord)}"` : ''}${said(`${i.key}: change ${IE_LABELS[field]}`)}>${inner}</button>`;
}

/** A one.solar dialog with a form. onSubmit(form) does the work; its errors show in the dialog. Resolves with its result, or null. */
export function formDialog({ title, body, submit = 'Save', cancel = '', onSubmit, onOpen, wide = false, danger = false }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = `card sheet-dialog pm-dialog${wide ? ' pm-dialog-wide' : ''}`;
    dialog.innerHTML = `<form novalidate>
      <h2>${title}</h2>
      <div class="pm-dialog-error" aria-live="polite"></div>
      ${body}
      <div class="form-actions"><button type="button" class="btn btn-ghost" ${cancel ? 'data-no' : 'data-cancel'}>${esc(cancel || 'Cancel')}</button>
        ${submit ? `<button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-submit>${esc(submit)}</button>` : ''}</div>
    </form>`;
    document.body.append(dialog);
    const form = dialog.querySelector('form');
    let result = null;
    dialog.addEventListener('close', () => (dialog.remove(), resolve(result)));
    dialog.querySelector('[data-cancel], [data-no]').onclick = () => dialog.close();   // data-no ("Don't post") is an answer: half-filled.js asks nothing more
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[data-submit]');
      if (!btn || btn.disabled) return;
      if (!form.checkValidity()) return form.reportValidity();
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = 'Saving…';
      form.querySelector('.pm-dialog-error').innerHTML = '';
      try {
        result = (await onSubmit(form, dialog)) || true;
        dialog.close();
      } catch (err) {
        btn.disabled = false;
        if (err?.stay) return void (btn.textContent === 'Saving…' && (btn.textContent = label));   // the dialog showed something (a preview) and waits for a second press
        const said = form.querySelector('.pm-dialog-error');
        said.innerHTML = errorBox(err);
        said.scrollIntoView({ block: 'nearest' });   // the button is always in view, the top may not be
        btn.textContent = label;
      }
    };
    dialog.showModal();
    const first = document.activeElement;
    onOpen?.(form, dialog);
    // the dialog may have put the cursor somewhere itself (New item: the title, not the kind before it)
    if (document.activeElement === first || !dialog.contains(document.activeElement)) form.querySelector('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea')?.focus();
  });
}

// ---- form fields, built from the project's configuration ---------------------------------------------
const opt = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
const checks = (name, list, picked = []) => `<div class="pm-checks">${list
  .map(([v, label]) => `<label class="pm-check"><input type="checkbox" name="${esc(name)}" value="${esc(v)}" ${picked.includes(v) ? 'checked' : ''}> ${esc(label)}</label>`).join('')}</div>`;

/**
 * One form field by its key ("due_date", "owner", "cf.test_date"…). ctx: { b, cfg, item, parents, collaborators }.
 * Field names are "f:<key>" so readFields() can collect exactly what the form showed.
 */
export function fieldInput(key, ctx, { required = false, label: called = '', hint: help, picture = '' } = {}) {
  const { b, cfg, item = {} } = ctx;
  const name = `f:${key}`;
  const id = `pmf-${key.replace(/\W/g, '-')}`;
  const req = required ? 'required' : '';
  const pics = `data-pictures="${item.id ? `item:${esc(item.id)}` : `space:${esc(cfg.project.id)}`}"`;   // 161
  const label = `<label for="${id}">${esc(called || fieldLabel(key, cfg.fields))}${required ? ' <span class="pm-req" title="Required">*</span>' : ''}</label>`;
  // 148: a request form words its questions itself
  const wrap = (input, usual = '', wide = false, hint = help === undefined ? usual : esc(help)) => `<div class="field${wide ? ' span-4' : ''}" data-field="${esc(key)}">${label}${input}${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  if (key.startsWith('cf.')) {
    const f = cfg.fields.find((x) => x.key === key.slice(3));
    if (!f) return '';
    const v = item.custom?.[f.key] ?? (item.id ? undefined : f.default_value) ?? '';
    const hint = esc(f.description || '');
    if (isAnswer(f)) return wrap(answerHtml(f, id, { required }), hint, true);
    switch (f.type) {
      case 'longtext': case 'richtext': return wrap(`<textarea id="${id}" name="${name}" rows="3" data-rich data-mentions ${pics} ${req}>${esc(v)}</textarea>`, hint, true);
      case 'integer': return wrap(`<input id="${id}" name="${name}" type="number" step="1" ${f.validation?.min !== undefined ? `min="${esc(f.validation.min)}"` : ''} ${f.validation?.max !== undefined ? `max="${esc(f.validation.max)}"` : ''} value="${esc(v)}" ${req}>`, hint);
      case 'decimal': case 'currency': case 'duration': return wrap(`<input id="${id}" name="${name}" type="number" step="any" value="${esc(v)}" ${req}>`, hint || (f.type === 'duration' ? 'Hours' : ''));
      case 'date': return wrap(`<input id="${id}" name="${name}" type="date" value="${esc(v)}" ${req}>`, hint);
      case 'datetime': return wrap(`<input id="${id}" name="${name}" type="datetime-local" value="${esc(String(v).slice(0, 16))}" ${req}>`, hint);
      case 'checkbox': return `<div class="field" data-field="${esc(key)}"><label class="pm-check"><input type="checkbox" name="${name}" value="true" ${v === true ? 'checked' : ''}> ${esc(f.name)}</label>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
      case 'select': return wrap(`<select id="${id}" name="${name}" ${req}>${opt('', '—', !v)}${f.options.map((o) => opt(o, o, o === v)).join('')}</select>`, hint);
      case 'multiselect': return wrap(checks(name, f.options.map((o) => [o, o]), Array.isArray(v) ? v : []), hint, true);
      case 'user': return wrap(peopleField(name, id, b, v, { required }), hint);
      case 'multiuser': return wrap(peopleField(name, id, b, Array.isArray(v) ? v : [], { multi: true }), hint);
      case 'url': return wrap(`<input id="${id}" name="${name}" type="url" placeholder="https://" value="${esc(v)}" ${req}>`, hint);
      case 'tags': return wrap(`<input id="${id}" name="${name}" type="text" value="${esc(Array.isArray(v) ? v.join(', ') : v)}" data-list ${req}>`, hint || 'Separate with commas');
      case 'formula': return `<div class="field" data-field="${esc(key)}"><label>${esc(f.name)}</label><output class="pm-formula">${esc(evalFormula(f.formula, item) ?? '—')}</output><div class="hint">Calculated: <code>${esc(f.formula)}</code></div></div>`;
      default: return wrap(`<input id="${id}" name="${name}" type="text" value="${esc(v)}" maxlength="${esc(f.validation?.maxlen || 500)}" ${req}>`, hint);
    }
  }
  switch (key) {
    case 'description': return wrap(`<textarea id="${id}" name="${name}" rows="5" data-rich data-mentions ${pics} ${req}>${esc(item.description || '')}</textarea>${pictureAsk(picture)}`, 'Type @ to mention someone.', true);
    case 'acceptance': return wrap(`<textarea id="${id}" name="${name}" rows="3" data-rich data-mentions ${pics} ${req}>${esc(item.acceptance || '')}</textarea>`, 'What has to be true for this to count as done.', true);
    case 'priority': return wrap(`<select id="${id}" name="${name}">${PRIORITIES.map(([k, l]) => opt(k, l, (item.priority || 'medium') === k)).join('')}</select>`);
    case 'owner': return wrap(peopleField(name, id, b, item.owner_id, { blank: 'No owner yet', required, faces: !!ctx.quick }), 'The one person accountable.');
    case 'collaborators': return wrap(peopleField(name, id, b, ctx.collaborators || [], { multi: true }));
    case 'division': return wrap(`<select id="${id}" name="${name}" data-division ${req}>${opt('', '—', !item.division_id)}${b.divisions.filter((d) => !d.archived_at || d.id === item.division_id).map((d) => opt(d.id, d.name, d.id === item.division_id)).join('')}</select>`);
    case 'subsystem': return wrap(`<select id="${id}" name="${name}" data-subsystem ${req}>${opt('', '—', !item.subsystem_id)}${b.subsystems.filter((s) => !s.archived_at || s.id === item.subsystem_id)
      .map((s) => `<option value="${esc(s.id)}" data-div="${esc(s.division_id)}" ${s.id === item.subsystem_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`,
      b.subsystems.length ? '' : 'No subsystems yet: an Admin adds them in Admin → Divisions & subsystems.');
    case 'vehicle': return wrap(`<input id="${id}" name="${name}" type="text" maxlength="80" value="${esc(item.vehicle || '')}" ${req}>`);
    case 'start_date': case 'due_date': return wrap(`<input id="${id}" name="${name}" type="date" value="${esc(item[key] || '')}" ${req}>${ctx.quick && key === 'due_date' ? soonButtons() : ''}`);
    case 'estimate_hours': return wrap(`<input id="${id}" name="${name}" type="number" min="0" step="any" value="${esc(item.estimate_hours ?? '')}" ${req}>`, 'Optional. Used for workload and effort-weighted progress.');
    case 'progress': return wrap(`<input id="${id}" name="${name}" type="number" min="0" max="100" step="5" value="${esc(item.progress ?? 0)}">`, 'Percent');
    case 'labels': return wrap(`<input id="${id}" name="${name}" type="text" value="${esc((item.labels || []).join(', '))}" data-list ${req}>`, 'Separate with commas');
    case 'car': {   // 074: the car cycle this work is for
      const cars = (b.programs || []).filter((g) => !g.archived_at || g.id === item.program_id);
      return wrap(`<select id="${id}" name="${name}" ${req}>${opt('', 'No car', !item.program_id)}${cars.map((g) => opt(g.id, g.name, g.id === item.program_id)).join('')}</select>`);
    }
    case 'sprint': return wrap(`<select id="${id}" name="${name}" ${req}>${opt('', 'No sprint', !item.sprint_id)}${cfg.sprints.filter((s) => s.status !== 'closed' || s.id === item.sprint_id).map((s) => opt(s.id, s.name, s.id === item.sprint_id)).join('')}</select>`);
    case 'parent': return wrap(`<select id="${id}" name="${name}" ${req}>${opt('', 'Nothing (top level)', !item.parent_id)}${(ctx.parents || []).filter((p) => p.id !== item.id).map((p) => opt(p.id, `${p.key} · ${p.title}`, p.id === item.parent_id)).join('')}</select>`);
    case 'blocked': return `<div class="field span-4" data-field="blocked"><label class="pm-check"><input type="checkbox" name="${name}" value="true" ${item.blocked ? 'checked' : ''}> Blocked</label>
      <input type="text" name="f:blocked_reason" placeholder="What's it waiting on?" maxlength="500" value="${esc(item.blocked_reason || '')}" aria-label="What is it waiting on"></div>`;
    default: return '';
  }
}

// ---- choosing people: one searchable picker everywhere (pick.js → pickPerson), never a list of every name ----------
const personLabel = (b, id, faced = false) => (faced ? `${face(personName(b, id), { alone: false })} ` : '') + esc(b.personById.get(id)?.full_name || b.personById.get(id)?.email || 'Someone');
const personChip = (b, name, id) => `<span class="pm-person-chip">${personLabel(b, id)}<button type="button" data-person-off aria-label="Remove ${personLabel(b, id)}">×</button><input type="checkbox" name="${esc(name)}" value="${esc(id)}" checked hidden></span>`;
/**
 * A person (or several) as a form field: the chosen names, and a button that opens the same "Find a person"
 * picker as the owner on a card. Single: an input named `name` holds the id (so form.elements[name].value works,
 * and `required` is checked). Several: one ticked hidden box per person, named `name`. `among`: only these ids. `faces`: a face
 * before the name.
 */
export function peopleField(name, id, b, picked, { multi = false, blank = 'Nobody', required = false, among = null, faces = false } = {}) {
  const ids = [].concat(picked || []).filter(Boolean);
  const attrs = `data-people="${esc(name)}" data-multi="${multi ? 1 : 0}" data-blank="${esc(blank)}"${among ? ` data-among="${esc(among.join(','))}"` : ''}${faces ? ' data-faces' : ''}`;
  if (multi) return `<div class="pm-people" ${attrs}>${ids.map((p) => personChip(b, name, p)).join('')}<button type="button" class="btn btn-sm pm-person-add" id="${esc(id)}">+ Add a person</button></div>`;
  return `<div class="pm-people" ${attrs}><span class="pm-person-one">${ids[0] ? personLabel(b, ids[0], faces) : `<span class="muted">${esc(blank)}</span>`}</span>
    <button type="button" class="btn btn-sm pm-person-add" id="${esc(id)}">${ids[0] ? 'Change' : 'Choose…'}</button><input class="pm-person-value" name="${esc(name)}" value="${esc(ids[0] || '')}" ${required ? 'required' : ''} tabindex="-1" aria-label="${esc(blank)}"></div>`;
}
if (typeof document !== 'undefined') {
  document.addEventListener('click', async (e) => {
    const add = e.target.closest('.pm-person-add');
    const off = e.target.closest('[data-person-off]');
    const box = (add || off)?.closest('.pm-people');
    if (!box) return;
    e.preventDefault();
    const changed = () => box.dispatchEvent(new Event('change', { bubbles: true }));
    if (off) return void (off.closest('.pm-person-chip').remove(), changed());
    const b = await loadBase();
    const multi = box.dataset.multi === '1';
    const among = box.dataset.among ? box.dataset.among.split(',') : null;
    const value = box.querySelector('.pm-person-value');
    const v = await pickPerson(add, b, multi ? '' : value.value, { blank: multi ? '' : box.dataset.blank, label: 'Person', among });
    if (v === undefined) return;
    if (multi) {
      if (!v || box.querySelector(`input[value="${CSS.escape(v)}"]`)) return;
      add.insertAdjacentHTML('beforebegin', personChip(b, box.dataset.people, v));
    } else {
      value.value = v;
      value.setCustomValidity('');
      box.querySelector('.pm-person-one').innerHTML = v ? personLabel(b, v, box.dataset.faces !== undefined) : `<span class="muted">${esc(box.dataset.blank)}</span>`;
      add.textContent = v ? 'Change' : 'Choose…';
    }
    changed();
  });
}

/** The sections of a form as HTML. */
export const formSections = (sections, ctx) => sections.map((s) => `<fieldset class="pm-section">${s.title ? `<legend>${esc(s.title)}</legend>` : ''}
  <div class="form-grid">${s.fields.map((f) => fieldInput(f.key, ctx, f)).join('')}</div></fieldset>`).join('');

/** Keep the subsystem list to the chosen division (and pick the division when a subsystem is chosen). */
export function bindOrgPickers(root) {
  const div = root.querySelector('[data-division]');
  const sub = root.querySelector('[data-subsystem]');
  if (!div || !sub) return;
  const fit = () => [...sub.options].forEach((o) => (o.hidden = !!o.dataset.div && !!div.value && o.dataset.div !== div.value));
  div.addEventListener('change', () => {
    if (sub.selectedOptions[0]?.dataset.div && sub.selectedOptions[0].dataset.div !== div.value) sub.value = '';
    fit();
  });
  sub.addEventListener('change', () => {
    if (sub.selectedOptions[0]?.dataset.div) div.value = sub.selectedOptions[0].dataset.div;
    fit();
  });
  fit();
}

/** What a form holds, as pm_create_item / pm_update_item take it. Only the fields the form showed are included. */
export function readFields(form, cfg) {
  const out = {};
  const custom = {};
  const keys = new Set([...form.querySelectorAll('[data-field]')].map((n) => n.dataset.field));
  const val = (key) => form.querySelector(`[name="f:${CSS.escape(key)}"]`);
  const many = (key) => [...form.querySelectorAll(`[name="f:${CSS.escape(key)}"]:checked`)].map((n) => n.value);
  const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  for (const key of keys) {
    if (key.startsWith('cf.')) {
      const f = cfg.fields.find((x) => x.key === key.slice(3));
      if (!f || !holdsValue(f)) continue;
      custom[f.key] = ['multiselect', 'multiuser'].includes(f.type) ? many(key) : f.type === 'checkbox' ? !!val(key)?.checked : f.type === 'tags' ? list(val(key).value)
        : f.type === 'datetime' && val(key).value ? new Date(val(key).value).toISOString() : val(key).value.trim();
    } else if (key === 'owner') out.owner_id = val(key).value || null;
    else if (key === 'division') out.division_id = val(key).value || null;
    else if (key === 'subsystem') out.subsystem_id = val(key).value || null;
    else if (key === 'sprint') out.sprint_id = val(key).value || null;
    else if (key === 'car') out.program_id = val(key).value || null;
    else if (key === 'parent') out.parent_id = val(key).value || null;
    else if (key === 'collaborators') out.collaborators = many(key);
    else if (key === 'labels') out.labels = list(val(key).value);
    else if (key === 'blocked') {
      out.blocked = !!val(key).checked;
      out.blocked_reason = form.querySelector('[name="f:blocked_reason"]').value.trim();
    } else if (['estimate_hours', 'start_date', 'due_date'].includes(key)) out[key] = val(key).value || null;
    else if (key === 'progress') out.progress = Number(val(key).value) || 0;
    else out[key] = val(key).value;
  }
  if (Object.keys(custom).length) out.custom = custom;
  return out;
}

// ---- creating and moving items -----------------------------------------------------------------------
/** Possible parents for a new or edited item: the project's open items of a higher level (most recent first). */
export const loadParents = async (projectId) => (await pm.search({ project: projectId, filter: { f: 'category', op: 'ne', v: 'done' }, sort: 'updated', dir: 'desc', limit: 300 })).items;

/**
 * New item's form (opened through newItem.js): it follows the kind's "create" layout. given: what is decided by where it was opened; choice: the line with the Space, { html, bind }. Resolves with the new item or null.
 */
/** What a new item starts with: me as its owner, and the project's subsystem (or mine). `given` wins. */
export const smartDefaults = (b, project, given = {}) => {
  const org = project?.subsystem_id || project?.division_id
    ? { division_id: project.division_id || b.subsystemById.get(project.subsystem_id)?.division_id || null, subsystem_id: project.subsystem_id || null }
    : b.myOrg ? { division_id: b.myOrg.division_id, subsystem_id: b.myOrg.subsystem_id } : {};
  return { owner_id: b.me, ...org, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) };
};
/** 148: nobody has a new request for a process yet: a builder takes it. */
export const unclaimed = (cfg, typeId, given = {}) => (isProcess(cfg, cfg.typeById.get(typeId)) ? { owner_id: given.owner_id ?? null } : {});
export async function itemForm(b, cfg, { kind = '', ...given } = {}, choice = null) {
  const defaults = smartDefaults(b, cfg.project, given);
  const types = cfg.types.filter((t) => !t.archived_at);
  if (!types.length) return toast('This Space has no kinds of work yet. Add one in Settings → Kinds of work.', 'bad');
  const parents = await loadParents(cfg.project.id).catch(() => []);
  let typeId = defaults.type_id || (types.find((t) => t.name === kind) || types.find((t) => t.level === 1) || types[0]).id;   // `kind`: its name in the Space it was chosen in
  let last = null;
  /*
   * W4: a short form, like Jira's. Title, then the description, then one row of the everyday fields (owner, priority,
   * dates, parent). Any other field the form asks for comes next if it's required, and under "More fields" if not.
   * The project's form (Settings) still decides which fields there are and which are required.
   */
  const fields = () => {
    const type = cfg.typeById.get(typeId);
    const allowed = parents.filter((p) => {
      const pt = cfg.typeById.get(p.type_id);
      return pt && (type.parent_type_ids?.length ? type.parent_type_ids.includes(pt.id) : pt.level < type.level);
    });
    const ctx = { b, cfg, item: { ...type.defaults, ...defaults, ...unclaimed(cfg, typeId, given), custom: defaults.custom || {} }, parents: allowed, collaborators: [], quick: !isProcess(cfg, type) };
    const all = layoutFor(cfg, typeId, 'create').flatMap((s) => s.fields);
    const input = (f) => fieldInput(f.key, ctx, { required: !!f.required });
    // 148: a process's request form shows just what its lead chose, in that order
    if (isProcess(cfg, type)) return formSections(layoutFor(cfg, typeId, 'create'), ctx);
    const desc = all.find((f) => f.key === 'description');
    const picks = all.filter((f) => CREATE_PICKS.includes(f.key));
    const rest = all.filter((f) => f !== desc && !picks.includes(f));
    const must = rest.filter((f) => f.required);
    const more = rest.filter((f) => !f.required);
    return `${desc ? `<div class="pm-create-desc">${input(desc)}</div>` : ''}
      ${picks.length ? `<div class="form-grid pm-create-picks">${picks.map(input).join('')}</div>` : ''}
      ${must.length ? `<div class="form-grid">${must.map(input).join('')}</div>` : ''}
      ${more.length ? `<details class="pm-create-more"><summary>More fields (${more.length})</summary><div class="form-grid">${more.map(input).join('')}</div></details>` : ''}`;
  };
  const request = isProcess(cfg, cfg.typeById.get(typeId));
  let boxes = [];   // 148: its file and picture questions
  let sent = false;   // …though not every file made it: from here each one is saved as it's changed, and waits on the item's page
  const listening = new AbortController();
  let op = newId();   // sent again after a lost connection, it's still one item
  const res = await formDialog({
    title: `New ${request ? 'request' : 'item'}${choice?.html ? '' : ` in ${esc(cfg.project.name)}`}`, submit: request ? 'Send request' : 'Create', wide: true,
    body: `${choice?.html || ''}${request ? '' : kindTiles(types, typeId)}<div class="pm-create-head">${request ? `<label class="sr-only" for="pm-new-type">Kind</label><select id="pm-new-type" class="pm-create-kind">${types.map((t) => opt(t.id, `${t.icon ? `${kindIcon(t)} ` : ''}${t.name}`, t.id === typeId)).join('')}</select>` : ''}
        <label class="sr-only" for="pm-new-title">Title</label><input id="pm-new-title" class="pm-create-title" name="title" type="text" maxlength="200" required placeholder="${request ? 'What do you need made?' : 'Title'}" value="${esc(defaults.title || '')}"></div>
      <div data-fields>${fields()}</div>
      <label class="pm-check pm-create-again"><input type="checkbox" name="again"> Create another <span class="muted small">(keeps the kind and parent)</span></label>`,
    onOpen(form) {
      form.closest('dialog').classList.add('pm-create');
      const grow = () => form.querySelectorAll('.pm-create-desc textarea').forEach((t) => ((t.rows = 2), (t.style.height = ''), (t.style.height = `${Math.min(t.scrollHeight + 2, 320)}px`)));
      const drawFields = () => {
        form.querySelector('[data-fields]').innerHTML = fields();
        bindOrgPickers(form);
        boxes = [...form.querySelectorAll('[data-answer]')].map((n) => answerBox(n, cfg.fields.find((f) => f.key === n.dataset.answer), { onChange: () => !sent && touched(form.closest('dialog')) }));   // pasted, dropped or taken off
        form.querySelectorAll('.pm-create-desc textarea').forEach((t) => ((t.placeholder = 'Add a description…'), t.addEventListener('input', grow)));
        grow();
      };
      drawFields();
      const choose = (id) => ((typeId = id), drawFields());
      form.querySelector('#pm-new-type')?.addEventListener('change', (e) => choose(e.target.value));
      bindKindTiles(form, choose), choice?.bind(form, () => ({ ...readFields(form, cfg), title: form.elements.title.value, kind: cfg.typeById.get(typeId).name }));
      form.addEventListener('click', (e) => {   // "Friday", "In a week"
        const when = e.target.closest('[data-when]');
        if (!when) return;
        form.elements['f:due_date'].value = when.dataset.when;
        touched(form.closest('dialog'));
      });
      form.querySelector('#pm-new-title').focus();
      if (request) bindPictureAsk(form);
      // pasted or dropped anywhere on the form, a picture goes in the description (dropped on a question that takes it: there), a file under
      // the question that takes it; words stay words
      const take = (e, data) => {
        const text = request && form.querySelector('textarea[name="f:description"]');
        const list = (boxes.length || text) && !forText(e.target, data) ? filesIn(data) : [];
        if (!list.length) return;
        const on = boxes.find((x) => x.el.contains(e.target));
        if (text && list.every((f) => isPicture(f) && !(on && takes(on.f, f.name)))) {
          e.preventDefault();
          e.stopPropagation();
          return void givePictures(text, list);
        }
        if (!boxes.length) return;
        e.preventDefault();
        e.stopPropagation();
        giveFiles(boxes, giveFiles(boxes, list, e.target), boxes[0].el);
      };
      const { signal } = listening;
      const dialog = form.closest('dialog');
      document.addEventListener('paste', (e) => (e.target === document.body || dialog.contains(e.target)) && take(e, e.clipboardData), { capture: true, signal });
      dialog.addEventListener('dragover', (e) => (boxes.length || request) && e.dataTransfer?.types?.includes('Files') && (e.preventDefault(), dialog.classList.add('is-dropping')));
      dialog.addEventListener('dragleave', (e) => !dialog.contains(e.relatedTarget) && dialog.classList.remove('is-dropping'));
      dialog.addEventListener('drop', (e) => (dialog.classList.remove('is-dropping'), take(e, e.dataTransfer)), true);
    },
    async onSubmit(form) {
      const made = await pm.createItem(op, { ...defaults, ...unclaimed(cfg, typeId, given), ...readFields(form, cfg), project_id: cfg.project.id, type_id: typeId, title: form.elements.title.value.trim() });
      last = made;
      op = newId();
      let left = 0;
      for (const x of boxes) left += await x.send(made);
      if (left) {
        // it's sent; only its files are still here, each with Try again
        if (!sent) form.addEventListener('change', () => kept(form.closest('dialog')));
        sent = true;
        kept(form.closest('dialog'));
        form.querySelector('[data-submit]').hidden = true;
        form.querySelector('[data-cancel]').textContent = 'Close';
        form.querySelectorAll('.pm-kind-tiles, .pm-create-head, .pm-create-again, .field:not(:has([data-answer]))').forEach((n) => (n.inert = true));
        setTimeout(() => form.querySelector('.pm-dialog-error').scrollIntoView({ block: 'center' }));
        throw new Error(`${made.key} is sent, but ${left === 1 ? 'one file isn\'t' : `${left} files aren't`} with it yet. Press Try again below, or add ${left === 1 ? 'it' : 'them'} later on the page of ${made.key}.`);
      }
      boxes.forEach((x) => x.clear());
      if (!form.elements.again.checked) return made;
      // keep the dialog open for the next one: same kind and parent, a fresh title and description
      toast(`Created ${made.key}. Type the next one.`);
      form.elements.title.value = '';
      form.querySelectorAll('.pm-create-desc textarea').forEach((t) => ((t.value = ''), (t.style.height = '')));
      kept(form.closest('dialog'));
      form.elements.title.focus();
      throw Object.assign(new Error(''), { stay: true });
    },
  });
  listening.abort();
  return res && res !== true ? res : last;
}
const CREATE_PICKS = ['owner', 'priority', 'start_date', 'due_date', 'parent'];

/**
 * Make a workflow move. If the move needs fields or a comment (the project's configuration says so), a dialog
 * asks for them first; the database checks again either way. Returns the item, { pending: true } when it now
 * waits for approval, or null if cancelled or refused. accept: { undo } to accept the work with it (pm_accept_done).
 */
export async function runMove(b, cfg, item, tr, accept = null) {
  const needs = moveNeeds(cfg, item, tr);
  const to = cfg.statusById.get(tr.to_status);
  const send = (extra = {}) => pm[accept ? 'acceptDone' : 'transition'](item.id, tr.id, { version: item.version, ...extra });
  const finish = (res) => {
    if (res?.pending) toast(`Asked for approval to move ${item.key} to "${to.name}". It moves when someone approves.`);
    else toast(`${item.key} is ${accept && res?.accepted_at ? 'done and accepted' : `now "${cfg.statusById.get(res?.status_id)?.name || to.name}"`}.`, 'ok', { undo: accept && res?.accepted_at ? accept.undo : null });
    return res;
  };
  // Nothing to ask: no form for this move, no comment needed, and what it requires is already filled in.
  const col = { owner: 'owner_id', division: 'division_id', subsystem: 'subsystem_id', parent: 'parent_id', sprint: 'sprint_id' };
  const empty = (k) => {
    const v = k.startsWith('cf.') ? item.custom?.[k.slice(3)] : item[col[k] || k];
    return v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  };
  const hasForm = layoutFor(cfg, item.type_id, 'transition', tr.id).length > 0;
  if (!hasForm && !needs.comment && ![...needs.required].some(empty)) {
    try {
      return finish(await send());
    } catch (err) {
      if (!err.needs) return refused(err, item), null;
      needs.keys = err.needs.filter((k) => k !== 'comment');
      needs.required = new Set(needs.keys);
      needs.comment = err.needs.includes('comment');
    }
  }
  const parents = needs.keys.includes('parent') ? await loadParents(cfg.project.id).catch(() => []) : [];
  const res = await formDialog({
    title: `${esc(tr.name)}: ${esc(item.key)} → ${esc(to.name)}`, submit: needs.approval && !can(b, cfg.project.id, 'approve') ? 'Ask for approval' : accept ? 'Accept' : tr.name,
    body: `${tr.description ? `<p class="muted">${esc(tr.description)}</p>` : ''}
      <div class="form-grid">${needs.keys.map((k) => fieldInput(k, { b, cfg, item, parents, collaborators: [] }, { required: needs.required.has(k) })).join('')}</div>
      <div class="field"><label for="pm-move-comment">Comment${needs.comment ? ' <span class="pm-req">*</span>' : ' (optional)'}</label>
        <textarea id="pm-move-comment" name="comment" rows="3" data-rich data-mentions data-pictures="item:${esc(item.id)}" ${needs.comment ? 'required' : ''}></textarea></div>`,
    onOpen: bindOrgPickers,
    onSubmit: (form) => send({ fields: readFields(form, cfg), comment: form.elements.comment.value.trim() }),
  });
  return res ? finish(res) : null;
}

// ---- filters ---------------------------------------------------------------------------------------
// state: { q, owner, category, priority, type, more (an advanced condition) }. bindFilterBar's onChange() when anything changes.
let keepSearch = null;   // where the cursor was in the search box, to put it back after the page redraws
let keepFilterOpen = false;
const searchBox = (state) => `<input type="search" data-f="q" placeholder="Search" aria-label="Search titles and everything written in items" value="${esc(state.q || '')}">`;
const ownerPick = (b, state) => `<select data-f="owner" aria-label="Owner">${opt('', 'Anyone', !state.owner)}${opt('me', 'Me', state.owner === 'me')}${opt('none', 'No owner', state.owner === 'none')}${b.people.map((p) => opt(p.id, p.full_name || p.email, p.id === state.owner)).join('')}</select>`;
/** Status, kind, priority and "More conditions", and how many are set ("Not done" is how the List always starts). */
const filterFields = (state, types) => {
  const typeNames = [...new Set(types.filter((t) => !t.archived_at).map((t) => t.name))].sort();
  return `<label>Status <select data-f="category">${opt('', 'Any status', !state.category)}${opt('open', 'Not done', state.category === 'open')}${CATEGORIES.map(([k, l]) => opt(k, l, state.category === k)).join('')}</select></label>
        <label>Kind <select data-f="type">${opt('', 'Any kind', !state.type)}${typeNames.map((n) => opt(n, n, state.type === n)).join('')}</select></label>
        <label>Priority <select data-f="priority">${opt('', 'Any priority', !state.priority)}${PRIORITIES.map(([k, l]) => opt(k, l, state.priority === k)).join('')}</select></label>
        <button type="button" class="btn btn-sm${state.more ? ' is-on' : ''}" data-more-filters>${state.more ? 'More conditions ●' : 'More conditions…'}</button>`;
};
const filtersSet = (state) => [state.category && state.category !== 'open', state.type, state.priority, state.more].filter(Boolean).length;
const clearButton = (state) => (Object.values({ ...state, category: state.category === 'open' ? '' : state.category }).some(Boolean) ? '<button type="button" class="btn btn-sm btn-ghost" data-clear-filters>Clear</button>' : '');

/**
 * The one row above Board, List, Backlog and Calendar (orders/js/viewBar.js): the quick buttons, search, and "View" with the rest.
 * Its [data-f] controls are the same as filterBar's, so bindFilterBar and bindViewBar wire it. key: which page it is on.
 *   saved: { html, name, current, dirty }   the saved views (saved.js), and the one that's on
 *   look: html                              how the page looks: Group by, Sort by, Stand-up, columns
 *   first, last                             what else the button names: "Stand-up"; "by owner"
 * With a saved view on, the button says that name and only what was changed since.
 */
export function workBar(b, state, { key, types = [], quickHtml = '', saved = null, look = '', first = [], last = [], afterHtml = '' }) {
  const { current = null, dirty = false } = saved || {};
  const owner = state.owner && ({ me: 'only mine', none: 'no owner' }[state.owner] || personName(b, state.owner));
  const words = [...first, current && `${current.name}${dirty ? ' (changed)' : ''}`, ...(current && !dirty ? [] : [owner, ...filtersOn(filtersSet(state)), ...last])].filter(Boolean);
  return viewBar({ key, cls: 'pm-tbar', attrs: 'data-filters', quickHtml, searchHtml: searchBox(state), words, wide: true, afterHtml,
    parts: [['Show only', `<div class="view-fields">${viewField('Owner', ownerPick(b, state))}${filterFields(state, types)}${clearButton(state)}</div>`], saved && [saved.name, saved.html], ['How it looks', look && `<div class="view-fields">${look}</div>`]] });
}

/** The Timeline's filters: search, owner, and the rest under one Filter button that counts what's set. */
export function filterBar(b, state, { types = [] } = {}) {
  const set = filtersSet(state);
  const open = keepFilterOpen;
  keepFilterOpen = false;
  return `<div class="pm-filters" data-filters>
    ${searchBox(state)}
    ${ownerPick(b, state)}
    <details class="pm-pop pm-filter-pop" ${open ? 'open' : ''}><summary class="btn btn-sm${set ? ' is-on' : ''}">Filter${set ? ` · ${set}` : ''}</summary>
      <div class="pm-more-pop pm-filter-body">
        ${filterFields(state, types)}
      </div></details>
    ${clearButton(state)}
  </div>`;
}
/** C3: a "⋯" menu of less-used actions. items: [[data-attribute, label], …] (empty ones are left out). */
export const moreMenu = (items, label = 'More') => {
  const list = items.filter(Boolean);
  return list.length ? `<details class="pm-pop pm-dots"><summary class="btn btn-sm" aria-label="${esc(label)}" title="${esc(label)}">⋯</summary><div class="pm-more-pop">${list.map(([attr, l]) => `<button type="button" ${attr}>${l}</button>`).join('')}</div></details>` : '';
};
// a click outside an open toolbar menu closes it; a click on one of its buttons closes it too
/** An open menu that would leave the screen at the right moves left until it fits. */
export function popInView(d) {
  const body = d.open && d.querySelector(':scope > :not(summary)');
  if (!body) return;
  body.style.translate = '';
  const { left, right } = body.getBoundingClientRect();
  const over = right - (document.documentElement.clientWidth - 8);
  if (over > 0) body.style.translate = `${-Math.min(over, left - 8)}px 0`;
}
let popsBound = false;
export function bindPops() {
  if (popsBound) return;
  popsBound = true;
  document.addEventListener('toggle', (e) => e.target.matches?.('details.pm-pop') && popInView(e.target), true);   // toggle doesn't bubble
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.pm-pop[open]').forEach((d) => {
      if (!d.contains(e.target) || (e.target.closest('button') && !e.target.closest('summary, .pm-g-zoom') && !d.classList.contains('pm-filter-pop'))) d.removeAttribute('open');
    });
  });
}
/** The filter bar's state as a condition for pm_search. */
export function filterOf(state) {
  const all = [];
  if (state.owner === 'none') all.push({ f: 'unassigned' });
  else if (state.owner) all.push({ f: 'owner', v: state.owner });
  if (state.category === 'open') all.push({ f: 'category', op: 'ne', v: 'done' });
  else if (state.category) all.push({ f: 'category', v: state.category });
  if (state.type) all.push({ f: 'type_name', v: state.type });
  if (state.priority) all.push({ f: 'priority', v: state.priority });
  if (state.more) all.push(state.more);
  return all.length ? { all } : null;
}
export function bindFilterBar(root, b, state, onChange, ctx = {}) {
  bindPops();
  const bar = root.querySelector('[data-filters]');
  if (!bar) return;
  if (bar.matches('.view-bar')) bindViewBar(bar);
  let timer;
  const typed = (e) => {
    const k = e.target.dataset.f;
    if (!k) return;
    state[k] = e.target.value;
    if (e.target.closest('.pm-filter-pop')) keepFilterOpen = true;   // the page redraws; the Filter menu stays open
    clearTimeout(timer);
    timer = setTimeout(() => {
      keepSearch = document.activeElement === search ? search.selectionStart : null;
      onChange();
    }, k === 'q' ? 300 : 0);
  };
  const search = bar.querySelector('[data-f="q"]');
  if (search && keepSearch !== null) {
    const at = keepSearch;
    keepSearch = null;
    whenShown(search, () => document.activeElement === document.body && (search.focus({ preventScroll: true }), search.setSelectionRange(at, at)));
  }
  bar.addEventListener('input', (e) => e.target !== search && typed(e));
  search?.addEventListener('input', typed);   // on itself: on a phone it leaves the bar (shared/filter-sheet.js)
  bar.addEventListener('click', async (e) => {
    if (e.target.closest('[data-clear-filters]')) {
      Object.keys(state).forEach((k) => (state[k] = k === 'more' ? null : ''));
      onChange();
    } else if (e.target.closest('[data-more-filters]')) {
      const next = await conditionDialog(b, state.more, ctx);
      if (next !== undefined) {
        state.more = next;
        onChange();
      }
    }
  });
}

/** The fields a condition can test, with the kind of value each takes. */
function conditionFields(b, { fields = [], statuses = [], sprints = [], layouts = [] } = {}, current = null) {
  const uniq = (list) => [...new Map(list.map((x) => [x[0], x])).values()];
  return [
    ['owner', 'Owner', 'person'], ['reporter', 'Reporter', 'person'], ['priority', 'Priority', PRIORITIES.map(([k, l]) => [k, l])],
    ['category', 'Status category', CATEGORIES], ['status_name', 'Status', uniq(statuses.map((s) => [s.name, s.name]))],
    ['been_in', 'Status history', uniq(statuses.map((s) => [s.name, s.name])), 'history'],                   // 069
    ['parent_status', 'Parent\'s status', uniq(statuses.map((s) => [s.name, s.name]))],
    ['division', 'CE division', b.divisions.map((d) => [d.id, d.name])], ['subsystem', 'Subsystem', b.subsystems.map((s) => [s.id, s.name])],
    ['project', 'Space', b.projects.map((p) => [p.id, p.name])], ['program', 'Car cycle', b.programs.map((p) => [p.id, p.name])],
    ...(sprints.length ? [['sprint', 'Sprint', sprints.map((s) => [s.id, s.name])]] : []),
    ['labels', 'Label', 'text'], ['title', 'Title', 'text'], ...(asksFor(layouts, 'vehicle') || JSON.stringify(current || '').includes('"vehicle"') ? [['vehicle', 'Car', 'text']] : []), ['due', 'Due date', 'date'], ['start', 'Start date', 'date'],
    ['created', 'Created', 'date'], ['updated', 'Last changed', 'date'], ['completed', 'Finished on', 'date'], ['estimate', 'Estimate (hours)', 'number'], ['progress', 'Progress %', 'number'],
    ['blocked', 'Is blocked', 'flag'], ['overdue', 'Is overdue', 'flag'], ['open_deps', 'Is waiting on another item', 'flag'], ['milestone', 'Is a milestone', 'flag'],
    ['awaiting', 'Is awaiting approval', 'flag'], ['unassigned', 'Has no owner', 'flag'], ['mine', 'Is mine (owner or collaborator)', 'flag'], ['watching', 'I\'m watching it', 'flag'], ['worked_on', 'I changed it in the last 30 days', 'flag'],
    ['accepted', 'Was formally accepted', 'flag'], ['children_done', 'Everything under it is done', 'flag'],
    ...fields.filter((f) => !f.archived_at && holdsValue(f)).map((f) => [`cf.${f.key}`, f.name,
      ['select', 'multiselect'].includes(f.type) ? f.options.map((o) => [o, o]) : ['user', 'multiuser'].includes(f.type) ? 'person'
        : ['integer', 'decimal', 'currency', 'duration'].includes(f.type) ? 'number' : ['date', 'datetime'].includes(f.type) ? 'date' : f.type === 'checkbox' ? 'cfflag' : 'text']),
  ];
}
const OPS = {
  list: [['eq', 'is'], ['ne', 'is not'], ['empty', 'is empty'], ['notempty', 'is set']],
  text: [['contains', 'contains'], ['eq', 'is exactly'], ['ne', 'is not'], ['empty', 'is empty'], ['notempty', 'is set']],
  number: [['eq', '='], ['gt', 'more than'], ['gte', 'at least'], ['lt', 'less than'], ['lte', 'at most'], ['empty', 'is empty'], ['notempty', 'is set']],
  date: [['within', 'in the next … days'], ['last', 'in the last … days'], ['past', 'more than … days ago'], ['lt', 'before'], ['gt', 'after'], ['eq', 'on'], ['empty', 'is empty'], ['notempty', 'is set']],
  flag: [['is', 'yes'], ['ne', 'no']],
  cfflag: [['notempty', 'yes'], ['empty', 'no']],
  history: [['eq', 'includes'], ['ne', 'doesn\'t include']],   // 069: been_in
};

/**
 * Build a condition: rows joined by "all of" / "any of", with groups one level down. Used for "More filters",
 * automation rules and workflow conditions. Resolves with the condition, null (none), or undefined if cancelled.
 */
export function conditionDialog(b, current, ctx = {}, title = 'Filter') {
  const defs = conditionFields(b, ctx, current);
  const kindOf = (f) => {
    const d = defs.find((x) => x[0] === f);
    return !d ? 'text' : d[3] || (Array.isArray(d[2]) ? 'list' : d[2] === 'person' ? 'list' : d[2]);
  };
  const leaf = (c = {}) => ({ f: c.f || 'owner', op: c.op || '', v: c.v ?? '' });
  const toGroups = (c) => {
    if (!c) return { join: 'all', rows: [leaf()] };
    const join = c.any ? 'any' : 'all';
    const list = c.all || c.any || [c];
    return { join, rows: list.map((x) => (x.all || x.any ? { join: x.any ? 'any' : 'all', rows: (x.all || x.any).map(leaf) } : leaf(x))) };
  };
  const model = toGroups(current);
  const valueInput = (row, path) => {
    const d = defs.find((x) => x[0] === row.f);
    const kind = kindOf(row.f);
    const ops = OPS[kind];
    if (!ops.some(([o]) => o === row.op)) row.op = ops[0][0];
    const opSel = `<select data-op="${path}" aria-label="How">${ops.map(([o, l]) => opt(o, l, o === row.op)).join('')}</select>`;
    if (['empty', 'notempty', 'is'].includes(row.op) || kind === 'flag' || kind === 'cfflag') return opSel;
    let input;
    if (kind === 'list' || kind === 'history') {
      const options = d[2] === 'person' ? [['me', 'Me'], ...b.people.map((p) => [p.id, p.full_name || p.email])] : d[2];
      input = `<select data-val="${path}" aria-label="Value">${options.map(([v, l]) => opt(v, l, String(row.v) === String(v))).join('')}</select>`;
      if (!options.some(([v]) => String(v) === String(row.v))) row.v = options[0]?.[0] ?? '';
    } else if (kind === 'date' && !['within', 'last', 'past'].includes(row.op)) input = `<input type="date" data-val="${path}" value="${esc(row.v)}" aria-label="Date">`;
    else if (kind === 'number' || kind === 'date') input = `<input type="number" data-val="${path}" value="${esc(row.v === '' ? (kind === 'date' ? 7 : '') : row.v)}" aria-label="Number">`;
    else input = `<input type="text" data-val="${path}" value="${esc(row.v)}" aria-label="Value">`;
    return opSel + input;
  };
  const rowHtml = (row, path) => (row.rows
    ? `<div class="pm-cond-group" data-path="${path}"><div class="pm-cond-join"><select data-join="${path}" aria-label="Match">${opt('all', 'All of these', row.join === 'all')}${opt('any', 'Any of these', row.join === 'any')}</select>
        <button type="button" class="btn btn-sm btn-ghost" data-del="${path}" aria-label="Remove group">Remove group</button></div>
        ${row.rows.map((r, i) => rowHtml(r, `${path}.${i}`)).join('')}<button type="button" class="btn btn-sm" data-add="${path}">+ Condition</button></div>`
    : `<div class="pm-cond-row"><select data-field-pick="${path}" aria-label="Field">${defs.map(([k, l]) => opt(k, l, k === row.f)).join('')}</select>${valueInput(row, path)}
        <button type="button" class="btn btn-sm btn-ghost" data-del="${path}" aria-label="Remove condition">✕</button></div>`);
  const at = (path) => path.split('.').filter(Boolean).reduce((node, i) => node.rows[Number(i)], model);
  const draw = (form) => {
    form.querySelector('[data-cond]').innerHTML = `<div class="pm-cond-join"><select data-join="" aria-label="Match">${opt('all', 'All of these', model.join === 'all')}${opt('any', 'Any of these', model.join === 'any')}</select></div>
      ${model.rows.map((r, i) => rowHtml(r, String(i))).join('')}
      <div class="card-actions"><button type="button" class="btn btn-sm" data-add="">+ Condition</button><button type="button" class="btn btn-sm" data-add-group>+ Group</button></div>`;
  };
  const toCond = (node) => {
    if (node.rows) {
      const parts = node.rows.map(toCond).filter(Boolean);
      return parts.length ? { [node.join]: parts } : null;
    }
    const kind = kindOf(node.f);
    if (kind === 'flag') return node.op === 'ne' ? { f: node.f, v: false } : { f: node.f };
    if (['empty', 'notempty'].includes(node.op)) return { f: node.f, op: node.op };
    if (node.v === '' || node.v === null) return null;
    return { f: node.f, op: node.op, v: ['number'].includes(kind) || ['within', 'last', 'past'].includes(node.op) ? Number(node.v) : node.v };
  };
  return new Promise((resolve) => {
    let settled = false;
    formDialog({
      title: esc(title), submit: 'Apply', wide: true,
      body: `<div data-cond class="pm-cond"></div><p><button type="button" class="btn btn-sm btn-ghost" data-none>Remove all conditions</button></p>`,
      onOpen(form, dialog) {
        draw(form);
        form.addEventListener('change', (e) => {
          const t = e.target;
          if (t.dataset.join !== undefined) at(t.dataset.join).join = t.value;
          else if (t.dataset.fieldPick !== undefined) Object.assign(at(t.dataset.fieldPick), { f: t.value, op: '', v: '' });
          else if (t.dataset.op !== undefined) at(t.dataset.op).op = t.value;
          else if (t.dataset.val !== undefined) return void (at(t.dataset.val).v = t.value);
          else return;
          draw(form);
        });
        form.addEventListener('input', (e) => {
          if (e.target.dataset.val !== undefined) at(e.target.dataset.val).v = e.target.value;
        });
        form.addEventListener('click', (e) => {
          const t = e.target.closest('button');
          if (!t) return;
          if (t.dataset.add !== undefined) at(t.dataset.add).rows.push(leaf());
          else if (t.dataset.addGroup !== undefined) model.rows.push({ join: 'any', rows: [leaf(), leaf()] });
          else if (t.dataset.del !== undefined) {
            const parts = t.dataset.del.split('.');
            const i = Number(parts.pop());
            at(parts.join('.')).rows.splice(i, 1);
          } else if (t.dataset.none !== undefined) {
            settled = true;
            resolve(null);
            return dialog.close();
          } else return;
          draw(form);
        });
      },
      onSubmit: () => {
        settled = true;
        resolve(toCond(model));
      },
    }).then(() => !settled && resolve(undefined));
  });
}

/** What an item is held up by, short enough for a table ('' when nothing is). */
/** What a blocked item waits on, in a few words: "Waiting on: Alex, until Friday" (139). */
export const waitWords = (i) => (!i.blocked_reason ? 'Blocked' : /^(waiting|blocked)/i.test(i.blocked_reason) ? i.blocked_reason : `Waiting on: ${i.blocked_reason}`);
/** Why a search found this item, when its title doesn't say so: "In a comment: …hottest next to the main fuse" (139). */
export function foundLine(i) {
  if (!i.found) return '';
  const { in: place, text, q } = i.found;
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  const words = at < 0 ? esc(text) : `${esc(text.slice(0, at))}<mark>${esc(text.slice(at, at + q.length))}</mark>${esc(text.slice(at + q.length))}`;
  return `<div class="pm-found"><span>In ${esc(place)}:</span> ${words}</div>`;
}
export const waitingOn = (i) => [i.blocked && i.category !== 'done' ? `<span class="pm-wait is-bad" title="${esc(i.blocked_reason || 'Blocked')}">Blocked${i.blocked_reason ? `: ${esc(i.blocked_reason)}` : ''}</span>` : '',
  Number(i.open_deps) ? `<span class="pm-wait" title="Can't finish until ${i.open_deps === 1 ? 'it does' : 'they do'}">${Number(i.open_deps)} item${Number(i.open_deps) === 1 ? '' : 's'}</span>` : ''].filter(Boolean).join(' ');

/** What a row can't go on without, at the right of its title: why it's blocked, then how many others come first. */
function stuckOn(i) {
  if (i.category === 'done') return '';
  const [why, n] = [i.blocked_reason || '', Number(i.open_deps) || 0];
  const chips = `${i.blocked ? `<span class="chip-tone tone-red pm-with-ico" title="${esc(waitWords(i))}">${icon('hourglass', 13)}<span>${why ? `<span class="sr-only">Blocked: </span>${esc(why[0].toUpperCase() + why.slice(1))}` : 'Blocked'}</span></span>` : ''}${
    n ? `<span class="chip-tone tone-amber pm-with-ico" title="It can't be finished until ${n === 1 ? 'that is' : 'they are'}">${icon('hourglass', 13)}<span>After ${n} other item${n === 1 ? '' : 's'}</span></span>` : ''}`;
  return chips && `<div class="pm-t-stuck">${chips}</div>`;
}
/** A Space's own icon in its division's color; one without a subsystem has the icon its name asks for. */
export const spaceTile = (b, p, size = 'sm') => (p ? loadDivisionColors(supabase) && subsystemTile(b.subsystemById.get(p.subsystem_id) || { name: p.name, division_id: p.division_id }, { size }) : '');
/**
 * A Space wherever one is listed: its icon, then its name. The link goes to its page (tab: to that tab); the name alone is for inside another link
 * or a button. small: in a line of small text. Not on that Space's own pages, in a sentence, or in an email.
 */
export const spaceName = (b, p, { small = false } = {}) => (p ? `<span class="pm-list-space${small ? ' is-small' : ''}">${spaceTile(b, p)}<span>${esc(p.name)}</span></span>` : '');
export const spaceLink = (b, p, { tab = '', small = false } = {}) => (p ? `<a class="pm-list-space${small ? ' is-small' : ''}" href="${projectHref(p.key, tab)}">${spaceTile(b, p)}<span>${esc(p.name)}</span></a>` : '');
/** Choosing a Space in a form, by icon and name: an input called `project` and the button that fills it. */
export const spaceField = (b, spaces, { id, label = 'Space' }) => `<label for="${id}">${esc(label)}</label><input type="hidden" name="project" value="${esc(spaces[0]?.id || '')}">
  <button type="button" class="pm-space-pick" id="${id}" data-space-pick="${esc(spaces.map((p) => p.id).join(' '))}" data-label="${esc(label)}" aria-haspopup="listbox" aria-label="${esc(`${label}: ${spaces[0]?.name || ''}`)}">${spaceName(b, spaces[0])}<span class="pm-caret" aria-hidden="true">▾</span></button>`;
document.addEventListener('click', async (e) => {
  const btn = e.target.closest?.('[data-space-pick]');
  if (!btn) return;
  const b = await loadBase();
  const input = btn.previousElementSibling, { label } = btn.dataset;
  const v = await openPicker(btn, { label, value: input.value, placeholder: 'Find a Space', width: Math.max(260, btn.offsetWidth),
    options: btn.dataset.spacePick.split(' ').map((id) => b.projectById.get(id)).filter(Boolean).map((p) => ({ value: p.id, label: p.name, hint: p.key, html: spaceName(b, p) })) });
  if (!v || v === input.value) return;
  input.value = v;
  btn.firstElementChild.outerHTML = spaceName(b, b.projectById.get(v));
  btn.setAttribute('aria-label', `${label}: ${b.projectById.get(v).name}`);
  input.dispatchEvent(new Event('change', { bubbles: true }));
});

/** Rows of items as a table. columns: keys from COLS. `cfgOf(item)` gives the item's project configuration (or null). */
export { treeOrder };

export function itemTable(b, items, cfgOf, { columns = ['key', 'title', 'status', 'owner', 'priority', 'due_date'], select = false, empty = 'Nothing here.', inline = true, foot = '', addUnder = null, tree = null, under = null, cls = '', due = 'short' } = {}) {
  if (!items.length) return `<div class="empty">${empty}</div>${foot}`;
  const E = (field, look) => (i, c) => (inline ? ie(b, c, i, field, look) : ieInner(b, c, i, field, look));
  const COLS = {
    key: ['Key', (i) => `<a href="${itemHref(i.key)}" class="pm-keylink">${esc(i.key)}</a>`],
    // the kind's icon, the title with its key and what's linked under it (`under`: 101), and what it is stuck on at the right (wb-11)
    title: ['Item', (i, c) => {
      const extra = `${columns.includes('key') ? '' : `<span class="pm-t-key">${esc(i.key)}</span>`}${under?.(i) || ''}`;
      return `<div class="pm-t"><span class="pm-t-lead">${tree?.kids.size ? treeToggle(i, tree) : ''}${typeBadge(c?.typeById.get(i.type_id))}</span><div class="pm-t-main"><a href="${itemHref(i.key)}">${esc(i.title)}</a>${
        Number(i.children) ? ` <span class="muted small" title="Items under it done">${i.children_done}/${i.children}</span>` : ''}${addUnder ? ` ${addUnder(c, i)}` : ''}${extra ? `<div class="pm-t-under">${extra}</div>` : ''}${foundLine(i)}</div>${stuckOn(i)}</div>`;
    }],
    waiting: ['Waiting on', (i) => waitingOn(i)],
    status: ['Status', E('status')],
    owner: ['Owner', E('owner', 'face')],
    priority: ['Priority', E('priority', 'quiet')],
    due_date: ['Due', E('due', due)],
    start_date: ['Start', E('start', 'short')],
    project: ['Space', (i) => spaceLink(b, b.projectById.get(i.project_id))],
    subsystem: ['Subsystem', (i) => esc(b.subsystemById.get(i.subsystem_id)?.name || b.divisionById.get(i.division_id)?.name || '—')],
    estimate_hours: ['Estimate', E('estimate')],
    progress: ['Progress', E('progress')],
    labels: ['Labels', (i) => (i.labels || []).map((l) => `<span class="chip">${esc(l)}</span>`).join(' ')],
    updated: ['Changed', (i) => esc(fmtDate(i.updated_at))],
  };
  const custom = (key) => (i, c) => {
    const f = c?.fields.find((x) => x.key === key.slice(3));
    const v = f?.type === 'formula' ? evalFormula(f.formula, i) : i.custom?.[key.slice(3)];
    if (v === undefined || v === null || v === '') return '<span class="muted">—</span>';
    if (['user', 'multiuser'].includes(f?.type)) return esc([].concat(v).map((id) => personName(b, id)).join(', '));
    if (choiceChips(f, v)) return choiceChips(f, v);
    return f?.type === 'url' ? `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer">Open</a>` : esc(Array.isArray(v) ? v.join(', ') : v === true ? 'Yes' : ['longtext', 'richtext'].includes(f?.type) ? plainText(v) : v);
  };
  const cols = columns.map((k) => (COLS[k] ? [k, ...COLS[k]] : k.startsWith('cf.') ? [k, k.slice(3).replace(/_/g, ' '), custom(k)] : null)).filter(Boolean);
  return `<div class="table-wrap"><table class="table pm-table${cls ? ` ${cls}` : ''}"><thead><tr>${select ? '<th class="pm-sel-cell"><input type="checkbox" data-select-all aria-label="Select all"></th>' : ''}${cols
    .map(([k, label]) => `<th data-col="${esc(k)}">${esc(label)}</th>`).join('')}</tr></thead><tbody>${items.map((i) => {
    const c = cfgOf(i);
    const depth = tree?.depth.get(i.id) || 0;
    return `<tr data-item="${esc(i.id)}" tabindex="-1" class="${i.category === 'done' ? 'is-done' : ''}${tree ? ' pm-tree-row' : ''}"${tree ? ` style="--depth:${depth}"${tree.hidden.has(i.id) ? ' hidden' : ''}` : ''}>${select ? `<td class="pm-sel-cell"><input type="checkbox" data-select="${esc(i.id)}" aria-label="Select ${esc(i.key)}"></td>` : ''}${cols
      .map(([k, label, fn]) => `<td data-label="${esc(label)}" data-col="${esc(k)}">${fn(i, c)}</td>`).join('')}</tr>`;
  }).join('')}</tbody></table></div>${foot}`;
}
/** W5: the ▸ / ▾ before a title in the List's tree (a spacer when nothing on this page is under it). */
const treeToggle = (i, tree) => (tree.kids.has(i.id)
  ? `<button type="button" class="pm-tree-tog" data-tree-tog="${esc(i.id)}" aria-expanded="${!tree.closed.has(i.id)}" aria-label="${tree.closed.has(i.id) ? 'Show' : 'Hide'} the items under ${esc(i.key)}">${tree.closed.has(i.id) ? '▸' : '▾'}</button>`
  : '<span class="pm-tree-tog is-leaf" aria-hidden="true"></span>');

export const TABLE_COLUMNS = [['key', 'Key'], ['title', 'Item'], ['waiting', 'Waiting on'], ['status', 'Status'], ['owner', 'Owner'], ['priority', 'Priority'], ['due_date', 'Due'], ['start_date', 'Start'],
  ['project', 'Space'], ['subsystem', 'Subsystem'], ['estimate_hours', 'Estimate'], ['progress', 'Progress'], ['labels', 'Labels'], ['updated', 'Changed']];

/** A configuration for items of several projects at once (cross-project pages): each item finds its own project's parts. */
export async function shapesFor(b, projectIds) {
  const s = await pm.shapes(projectIds);
  const per = new Map(projectIds.map((id) => [id, withLookups(b, b.projectById.get(id), {
    statuses: s.statuses.filter((x) => x.project_id === id), types: s.types.filter((x) => x.project_id === id),
    transitions: s.transitions.filter((x) => x.project_id === id), fields: s.fields.filter((x) => x.project_id === id),
    layouts: s.layouts.filter((x) => x.project_id === id), sprints: [], members: [], views: [],
    roles: s.roles.filter((x) => x.project_id === id), builders: s.builders.filter((x) => x.project_id === id),
  })]));
  return { all: s, cfgOf: (item) => per.get(item.project_id) || null, per };
}

/**
 * V8c: a small menu at a point (a right-click, or under a "⋯" button). entries: [{ label, run }]. Closes on a pick,
 * Esc, or a click elsewhere; arrow keys move between entries.
 */
let openMenuEl = null;
export function closeMenu() {
  openMenuEl?.remove();
  openMenuEl = null;
}
export function openMenu(x, y, entries, label = 'Actions') {
  closeMenu();
  const from = document.activeElement;
  const back = () => from?.isConnected && from !== document.body && from.focus({ preventScroll: true });
  const pop = document.createElement('div');
  pop.className = 'pm-more-pop pm-float-menu';
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', label);
  pop.innerHTML = entries.map((e, n) => `<button type="button" role="menuitem" data-n="${n}">${e.iconHtml || ''}${esc(e.label)}</button>`).join('');
  document.body.append(pop);
  const r = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  pop.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  openMenuEl = pop;
  const items = [...pop.querySelectorAll('button')];
  items[0]?.focus();
  pop.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    closeMenu();
    back();
    entries[Number(btn.dataset.n)].run();
  });
  pop.addEventListener('keydown', (e) => {
    const at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') (e.preventDefault(), closeMenu(), back());
    else if (e.key === 'ArrowDown') (e.preventDefault(), items[(at + 1) % items.length].focus());
    else if (e.key === 'ArrowUp') (e.preventDefault(), items[(at - 1 + items.length) % items.length].focus());
  });
  setTimeout(() => document.addEventListener('mousedown', function away(e) {
    if (!pop.contains(e.target)) (closeMenu(), document.removeEventListener('mousedown', away));
  }));
}

/**
 * A dropdown field's value(s) as colored chips, using the colors picked for its choices (069, option_tones).
 * Null when the field isn't a dropdown or none of these choices has a color (show the plain text then).
 */
export function choiceChips(f, v) {
  const tones = f?.option_tones || {};
  if (!f || !['select', 'multiselect'].includes(f.type) || !Object.keys(tones).length) return null;
  const list = [].concat(v).filter((x) => x !== null && x !== undefined && x !== '');
  if (!list.some((x) => tones[x])) return null;
  return list.map((x) => (tones[x] ? `<span class="chip-tone tone-${esc(tones[x])}">${esc(x)}</span>` : `<span class="chip">${esc(x)}</span>`)).join(' ');
}

/**
 * C10: a short line stays on the page; the longer explanation opens in place from an ⓘ. Nothing is lost, it's
 * just folded. `text` is HTML (escape what needs it).
 */
export const infoTip = (html, label = 'More about this') =>
  `<details class="pm-info"><summary aria-label="${esc(label)}" title="${esc(label)}">ⓘ</summary><div class="pm-info-body">${html}</div></details>`;

// ---- W9: switch projects from the project's name --------------------------------------------------------
const RECENT_PROJECTS = 'pm.recentProjects';
function recentProjectKeys() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_PROJECTS) || '[]');
  } catch {
    return [];
  }
}
function noteRecentProject(key) {
  try {
    localStorage.setItem(RECENT_PROJECTS, JSON.stringify([key, ...recentProjectKeys().filter((k) => k !== key)].slice(0, 8)));
  } catch { /* private window: not remembered */ }
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest?.('[data-switch-project]');
  if (!btn) return;
  const b = await loadBase();
  const here = btn.dataset.switchProject;
  const tab = btn.dataset.switchTab;
  const open = b.projects.filter((p) => !p.archived_at && p.key !== here);
  const rank = new Map(recentProjectKeys().map((k, n) => [k, n]));
  const list = open.sort((x, y) => (rank.get(x.key) ?? 99) - (rank.get(y.key) ?? 99) || x.name.localeCompare(y.name)).slice(0, 8);
  const r = btn.getBoundingClientRect();
  openMenu(r.left, r.bottom + 4, [
    ...list.map((p) => ({ label: `${p.name} (${p.key})`, iconHtml: spaceTile(b, p), run: () => (location.hash = projectHref(p.key, tab)) })),
    { label: 'All Spaces…', run: () => (location.hash = '#/projects/all') },
  ], 'Switch Space');
});
