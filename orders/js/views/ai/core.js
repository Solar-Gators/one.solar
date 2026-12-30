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

/**
 * The two levels people choose from. The database knows a third, 'admin', from when preparing approvals was separate. Since 173
 * "Everyday changes" covers that, so whoever still has the third (or a team limit set to it) sees it as that.
 */
export const LEVELS = [
  { key: 'read', label: 'Read only', short: 'Looks things up. Changes nothing.',
    can: ['Look up what you can see: Workbench, files, events, orders, budget, sponsors, inventory, people, the CE Scope Map, and the evals you can open'],
    cannot: ['Change, add or prepare anything', "See anything you can't"] },
  { key: 'act', label: 'Everyday changes', short: 'Also comments, and adds and updates work. Prepares approvals, money, roles, settings and access, and each of those waits until its person confirms it on one.solar.',
    can: ['Everything in Read only', 'Comment, and add or update Workbench items, steps and Build requests', 'Answer your event invitations', 'Save an order as a draft. You check it and submit it yourself', 'Other everyday changes you can make yourself, like the wiring in GatorWire if you can edit it',
      'Prepare approvals, money, roles, settings and access, where you could do it yourself. Each one waits until you confirm it on this site'],
    cannot: ["Change or prepare anything you couldn't do yourself", 'Confirm what it prepared. Only you can, on this site'] },
];
/** A level as it is offered. */
export const levelShown = (key) => (key === 'admin' ? 'act' : key);
const rank = (key) => LEVELS.findIndex((l) => l.key === levelShown(key));
export const level = (key) => LEVELS[rank(key)] || LEVELS[0];
export const within = (key, ceiling) => rank(key) <= rank(ceiling);

/** An AI names itself, so its name is only ever shown as short plain text: no hidden or direction-changing characters. */
export function aiName(name) {
  const clean = String(name ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  const letters = [...clean];
  return letters.length > 60 ? `${letters.slice(0, 59).join('').trim()}…` : clean || 'An AI without a name';
}

/** One choice per level, as a list to pick from. Levels over `ceiling` can't be picked, and say why. */
export const levelChoices = (name, picked, { ceiling = 'act', lists = false } = {}) => LEVELS.map((l) => {
  const ok = within(l.key, ceiling);
  const list = (title, items, cls) => `<div class="${cls}"><span>${title}</span><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
  return `<div class="ai-choice${ok ? '' : ' is-off'}">
    <input type="radio" name="${name}" id="${name}-${l.key}" value="${l.key}" ${l.key === levelShown(picked) ? 'checked' : ''} ${ok ? '' : 'disabled'} aria-describedby="${name}-${l.key}-about">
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
