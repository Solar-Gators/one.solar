/**
 * "Your AI" (130): what its three pages share. The levels in plain words, how an AI's own name is shown, and the calls to
 * the database. The database decides everything: these pages only show it.
 */
import { supabase } from '../../supabase.js';
import { SUPABASE_URL } from '../../../../shared/config.js';
import { esc } from '../../ui.js';

/** What people paste into Claude or ChatGPT. */
export const AI_ADDRESS = `${SUPABASE_URL}/functions/v1/ai`;

export const LEVELS = [
  { key: 'read', label: 'Read only', short: 'Looks things up. Changes nothing.',
    can: ['Look up what you can see: Workbench, files, events, orders, budget, sponsors, inventory, people, and which evals there are'],
    cannot: ['Change or add anything', "See anything you can't"] },
  { key: 'act', label: 'Everyday changes', short: 'Also comments, and adds and updates work.',
    can: ['Everything in Read only', 'Comment, and add or update Workbench items', 'Add files and folders to the Vault'],
    cannot: ["Change anything you couldn't change yourself", 'Touch roles, settings or approvals'] },
  { key: 'admin', label: 'Everyday changes and admin requests', short: 'Also asks for changes to roles, settings and orders. Each one waits until its person approves it on one.solar.',
    can: ['Everything in Everyday changes', 'Ask to change roles or settings, or to approve an order'],
    cannot: ['Do any of those by itself: each one waits until you approve it on this site', "Ask for anything you couldn't do yourself"] },
];
export const level = (key) => LEVELS.find((l) => l.key === key) || LEVELS[0];
const rank = (key) => LEVELS.findIndex((l) => l.key === key);
export const within = (key, ceiling) => rank(key) <= rank(ceiling);

/** An AI names itself, so its name is only ever shown as short plain text: no hidden or direction-changing characters. */
export function aiName(name) {
  const clean = String(name ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  const letters = [...clean];
  return letters.length > 60 ? `${letters.slice(0, 59).join('').trim()}…` : clean || 'An AI without a name';
}

/** One choice per level, as a list to pick from. Levels over `ceiling` can't be picked, and say why. */
export const levelChoices = (name, picked, { ceiling = 'admin', lists = false } = {}) => LEVELS.map((l) => {
  const ok = within(l.key, ceiling);
  const list = (title, items, cls) => `<div class="${cls}"><span>${title}</span><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
  return `<div class="ai-choice${ok ? '' : ' is-off'}">
    <input type="radio" name="${name}" id="${name}-${l.key}" value="${l.key}" ${l.key === picked ? 'checked' : ''} ${ok ? '' : 'disabled'} aria-describedby="${name}-${l.key}-about">
    <label for="${name}-${l.key}">${esc(l.label)}</label>
    <div class="ai-choice-about" id="${name}-${l.key}-about">${lists ? `<div class="ai-lists">${list('It can', l.can, 'ai-can')}${list("It can't", l.cannot, 'ai-cannot')}</div>` : `<p>${esc(l.short)}</p>`}
      ${ok ? '' : '<p class="ai-over">The team doesn\'t allow this level right now.</p>'}</div></div>`;
}).join('');

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (!error) return data;
  throw Object.assign(new Error(error.message || 'Something went wrong.'), { code: error.code || '' });
}

export const ai = {
  home: () => rpc('ai_home'),
  connect: (client, name, lvl) => rpc('ai_connect', { p_client: client, p_name: name, p_level: lvl }),
  setLevel: (client, lvl) => rpc('ai_set_level', { p_client: client, p_level: lvl }),
  disconnect: (client) => rpc('ai_disconnect', { p_client: client }),
  decide: (id, yes) => rpc('ai_request_decide', { p_id: id, p_yes: yes }),
  saveTeam: (team) => rpc('ai_save_team', { p: team }),
  log: () => rpc('ai_log_recent'),
};
