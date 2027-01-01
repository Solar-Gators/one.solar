/**
 * Admin → one.solar → AI access (130): whether people may connect their own AI, how far any of them may go, which apps are
 * left out, and who has connected one (how much, never what they asked). Needs site.admin; ai_save_team checks it.
 */
import { esc, errorBox, fmtDateTime } from '../../ui.js';
import { setGroup, setRow, setSwitch } from '../../setRows.js';
import { ask } from '../../../../shared/ask.js';
import { toast } from '../../../../shared/toast.js';
import { adminHeader } from '../admin.js';
import { ai, level, levelChoices, levelShown } from './core.js';
import { againIn, loadError } from '../../tryAgain.js';
import { renderGuides } from './adminGuides.js';

/** The apps an AI's tools belong to (ai_tools in migration 130). */
export const AI_APPS = [['projects', 'Workbench'], ['events', 'Events'], ['orders', 'Orders'], ['finances', 'Finances'],
  ['sponsors', 'Sponsors'], ['inventory', 'Inventory'], ['people', 'People'], ['files', 'Team files'], ['evals', 'Solar Evals'],
  ['gatorwire', 'GatorWire'], ['sgaa', 'Alumni hub']];

export async function renderAdminAi(el, { config, reloadConfig }) {
  const head = adminHeader('ai', 'Everyone on the team can connect their own AI, like ChatGPT, Claude or Gemini. It signs in as them and never gets more than they have.');
  let home;
  let log;
  try {
    [home, log] = await Promise.all([ai.home(), ai.log()]);
  } catch (err) {
    el.innerHTML = `${head}${loadError(err)}`;
    againIn(el, () => renderAdminAi(el, { config, reloadConfig }));
    return;
  }
  const team = { on: !!home.on, ceiling: home.ceiling, apps_off: home.apps_off || [] };

  el.innerHTML = `${head}
    <div class="card set-card">
      ${setGroup('Connecting an AI', [
        setRow({ id: 'ai-on', name: 'Let people connect their own AI', line: `Off stops every connected AI at once<span id="ai-yours" ${team.on ? '' : 'hidden'}> · <a href="../account/#/account/ai">Connect yours on Your AI</a></span>`,
          help: 'Each person connects their own. What an AI looks up is sent to the company that makes it, as that person. The limit and the left-out apps apply to everyone, Admins too, and at once.',
          control: setSwitch({ id: 'ai-on', on: team.on, off: !home.ready && !team.on }) }),
        home.ready ? '' : '<p class="alert alert-warning">This can\'t be turned on yet. The database still needs its check on every AI request. The steps are in docs/ai-access.md, for whoever looks after the site.</p>',
      ])}
      ${setGroup('Limits', [
        setRow({ name: 'The most any AI may do', line: 'People choose a level when they connect, up to this one', wide: true, spot: 'ai-limit',
          control: `<div class="ai-choices" role="radiogroup" aria-label="The most any AI may do">${levelChoices('ceiling', team.ceiling)}</div>` }),
        setRow({ name: 'Apps an AI may use', line: "Untick an app to leave it out for everyone's AI", wide: true, spot: 'ai-apps',
          control: `<div class="ai-apps" role="group" aria-label="Apps an AI may use">${AI_APPS.map(([key, label]) => `<label><input type="checkbox" data-app="${key}" ${team.apps_off.includes(key) ? '' : 'checked'}> ${esc(label)}</label>`).join('')}</div>` }),
      ])}<div id="ai-guides"></div></div>
    <div id="ai-errors"></div>
    <section class="card" data-spot="ai-who"><h2>Who has connected one</h2>
      ${peopleTable(log?.team)}</section>`;

  if (Number(config.schemaVersion) >= 190) renderGuides(el.querySelector('#ai-guides'), { saved: config.aiSteps, reload: reloadConfig });

  // Each choice saves at once. A save that fails puts the page back to what's true.
  const controls = () => [...el.querySelectorAll('#ai-on, [name="ceiling"], [data-app]')];
  const show = () => {
    el.querySelector('#ai-on').checked = team.on;
    el.querySelector('#ai-yours').hidden = !team.on;
    el.querySelectorAll('[name="ceiling"]').forEach((r) => (r.checked = r.value === levelShown(team.ceiling)));
    el.querySelectorAll('[data-app]').forEach((b) => (b.checked = !team.apps_off.includes(b.dataset.app)));
  };
  const save = async (change, words, undo = true) => {
    const before = { ...team };
    const at = document.activeElement;
    controls().forEach((c) => (c.disabled = true));
    el.querySelector('#ai-errors').innerHTML = '';
    try {
      await ai.saveTeam({ ...team, ...change });
      Object.assign(team, change);
      toast(words, 'ok', undo ? { undo: () => save(before, 'Put back.', false) } : {});
    } catch (err) {
      el.querySelector('#ai-errors').innerHTML = errorBox(err);
    }
    show();
    controls().forEach((c) => (c.disabled = c.id === 'ai-on' && !home.ready && !team.on));
    at?.focus?.();
  };
  el.querySelector('#ai-on').onchange = async (e) => {
    const on = e.target.checked;
    if (on && !(await ask({ title: 'Let people connect their own AI?', text: `Everyone on the team can then connect one, up to "${level(team.ceiling).label}". What it looks up is sent to the company that makes it.`, ok: 'Turn it on' }))) return show();
    save({ on }, on ? 'People can connect an AI now.' : 'Off. Every connected AI is cut off.');
  };
  el.querySelectorAll('[name="ceiling"]').forEach((r) => (r.onchange = () => save({ ceiling: r.value }, `The most an AI may do: ${level(r.value).label.toLowerCase()}.`)));
  el.querySelectorAll('[data-app]').forEach((b) => (b.onchange = () => {
    const off = team.apps_off.filter((k) => k !== b.dataset.app);
    const label = AI_APPS.find(([k]) => k === b.dataset.app)[1];
    save({ apps_off: b.checked ? off : [...off, b.dataset.app] }, b.checked ? `AIs can use ${label}.` : `${label} is left out.`);
  }));
}

function peopleTable(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return '<div class="empty"><p>Nobody has connected an AI yet.</p></div>';
  return `<p class="muted small">How often each person's AI looked something up or made a change. What they asked isn't shown here. "Turned down" is what it tried in the last 7 days but wasn't allowed to do, or got wrong.</p>
    <div class="table-wrap flat"><table class="table stack-mobile ai-table">
      <thead><tr><th>Person</th><th class="num">AIs connected</th><th class="num">Used today</th><th class="num">Last 7 days</th><th class="num">Turned down</th><th>Last used</th></tr></thead>
      <tbody>${list.map((r) => `<tr><td class="cell-primary" data-label="">${esc(r.name)}</td><td class="num" data-label="AIs connected">${Number(r.connections) || 0}</td>
        <td class="num" data-label="Used today">${Number(r.calls_today) || 0}</td><td class="num" data-label="Last 7 days">${Number(r.calls_week) || 0}</td>
        <td class="num" data-label="Turned down">${Number(r.refused_week) || 0}</td><td data-label="Last used">${r.last_used ? esc(fmtDateTime(r.last_used)) : 'Not yet'}</td></tr>`).join('')}</tbody></table></div>`;
}
