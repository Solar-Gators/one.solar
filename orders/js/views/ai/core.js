/**
 * "Your AI" (130): what its three pages share. The levels in plain words, how an AI's own name is shown, and the calls to
 * the database. The database decides everything: these pages only show it.
 */
import { supabase } from '../../supabase.js';
import { auth } from '../../auth.js';
import { SUPABASE_URL } from '../../../../shared/config.js';
import { esc } from '../../ui.js';

/** Everyone on the team may (ai_who_may in the database decides); guests and former members may not. */
export const mayUseAi = () => auth.signedIn && !auth.isGuest;
export const TEAM_ONLY_TEXT = 'Connecting an AI is only for people on the team.';

/** Inside another site's page, someone could be tricked into pressing Allow or Approve: these pages don't open there. */
export const framed = () => window.top !== window.self;

/** What people paste into their AI app (guides.js says where). */
export const AI_ADDRESS = `${SUPABASE_URL}/functions/v1/ai`;

/** The third is back since 168, for who the Admin opens it to: until the team's limit is raised, only Admins see that it exists. */
export const offered = (home) => (home.highest === 'admin' && home.ceiling !== 'admin' && !home.admin ? 'act' : home.highest);
export const LEVELS = [
  { key: 'read', label: 'Read only', short: 'Looks things up. Changes nothing.',
    can: ['Look up what you can see: Workbench, files, events, orders, budget, sponsors, inventory, people, the CE Scope Map, and the evals you can open'],
    cannot: ['Change or add anything', "See anything you can't"] },
  { key: 'act', label: 'Everyday changes', short: 'Also comments, and adds and updates work.',
    can: ['Everything in Read only', 'Comment, and add or update Workbench items, steps and Build requests', 'Answer your event invitations', 'Save an order as a draft. You check it and submit it yourself', 'Other everyday changes you can make yourself, like the wiring in GatorWire if you can edit it'],
    cannot: ["Change anything you couldn't change yourself", 'Touch roles, settings or approvals'] },
  { key: 'admin', label: 'Changes and admin requests', short: 'Also prepares approvals and changes to roles and settings. Each one waits until its person confirms it on one.solar.',
    can: ['Everything in Everyday changes', 'Prepare a decision on an order: approve, send back, reject, mark as ordered', 'Prepare a change to roles or to a simple setting', 'Prepare other things that need your yes, like giving someone access to the wiring'],
    cannot: ['Do any of those by itself: each one waits until you confirm it on this site', "Prepare anything you couldn't do yourself"] },
];
export const level = (key) => LEVELS.find((l) => l.key === key) || LEVELS[0];
export const levelsUpTo = (highest = 'act') => LEVELS.filter((l) => within(l.key, highest));
const rank = (key) => LEVELS.findIndex((l) => l.key === key);
export const within = (key, ceiling) => rank(key) <= rank(ceiling);

/** An AI names itself, so its name is only ever shown as short plain text: no hidden or direction-changing characters. */
export function aiName(name) {
  const clean = String(name ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  const letters = [...clean];
  return letters.length > 60 ? `${letters.slice(0, 59).join('').trim()}…` : clean || 'An AI without a name';
}

/** One choice per level, as a list to pick from. Levels over `ceiling` can't be picked, and say why. */
export const levelChoices = (name, picked, { highest, ceiling = highest, lists = false } = {}) => levelsUpTo(highest).map((l) => {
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

/**
 * Supabase's side: its sign-in for other apps ("OAuth server"). An error with `stale` means the request ran out, was used, or
 * belongs to someone else; code feature_disabled means it's turned off in Supabase.
 */
async function oauth(call) {
  const { data, error } = await call(supabase.auth.oauth);
  if (!error) return data;
  const stale = error.code === 'oauth_authorization_not_found' || (error.code === 'validation_failed' && !/origin/.test(error.message));
  throw Object.assign(new Error(error.message || 'Something went wrong.'), { code: error.code || '', stale });
}
const revoke = (client) => oauth((o) => o.revokeGrant({ clientId: client })).catch((err) => { if (err.code !== 'oauth_consent_not_found') throw err; });
export const appSignIn = {
  details: (id) => oauth((o) => o.getAuthorizationDetails(id)),
  approve: async (id) => (await oauth((o) => o.approveAuthorization(id, { skipBrowserRedirect: true }))).redirect_url,
  deny: async (id) => (await oauth((o) => o.denyAuthorization(id, { skipBrowserRedirect: true }))).redirect_url,
  revoke,
  /** Supabase forgets every app this person allowed that isn't in `connected`. */
  async forgetOthers(connected) {
    for (const grant of (await oauth((o) => o.listGrants())) || []) if (!connected.includes(grant.client.id)) await revoke(grant.client.id);
  },
};

export const ai = {
  home: () => rpc('ai_home'),
  connect: (client, name, lvl) => rpc('ai_connect', { p_client: client, p_name: name, p_level: lvl }),
  setLevel: (client, lvl) => rpc('ai_set_level', { p_client: client, p_level: lvl }),
  disconnect: (client) => rpc('ai_disconnect', { p_client: client }),
  /** Yes, to exactly what the page showed (facts.seen); the database refuses if anything in it changed since. */
  confirm: (id, seen) => rpc('ai_request_confirm', { p_id: id, p_seen: seen }),
  refuse: (id) => rpc('ai_request_decide', { p_id: id, p_yes: false }),
  saveTeam: (team) => rpc('ai_save_team', { p: team }),
  log: () => rpc('ai_log_recent'),
};
