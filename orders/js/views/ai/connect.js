/**
 * account/#/account/ai/connect?authorization_id=<id> (130): an AI wants to connect. Supabase's sign-in for other apps (its
 * OAuth server) sends the person to /connect-ai/, which opens this. It says which app, as whom, and where they go back to;
 * the person chooses its level (Read only is chosen at first), then Allow or Don't allow.
 *
 * Allow first writes our own connection with its level (ai_connect), and only then gives the app its sign-in. The database
 * refuses a sign-in without a connection, so whatever goes wrong in between, nothing is open that wasn't chosen here.
 * The app's name is whatever it says itself, so the page says so and never trusts it; the address comes from Supabase.
 */
import { auth } from '../../auth.js';
import { esc, errorBox } from '../../ui.js';
import { ai, appSignIn, framed, mayUseAi, TEAM_ONLY_TEXT, level, levelChoices, offered, aiName } from './core.js';

const card = (title, html) => `<section class="card ai-consent"><h1 tabindex="-1">${title}</h1>${html}</section>`;
const back = '<a class="btn" href="#/account/ai">Go to Your AI</a>';
const actions = (html) => `<div class="form-actions">${html}</div>`;

/** Where the person goes back to, in words. */
function place(address) {
  const url = new URL(address);
  if (/^https?:$/.test(url.protocol)) {
    const here = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return { here, name: here ? `a program on this computer (${url.host})` : url.host };
  }
  return { here: true, name: `an app on this device (its links start with ${url.protocol}//)` };
}

/** The address Supabase gave, if it may be opened: never a script, and the same place as the one shown (when one was). */
function checked(address, shown) {
  const url = new URL(address);
  const same = (a, b) => a.protocol === b.protocol && a.host === b.host && a.pathname === b.pathname;
  if (/^(javascript|data|blob|file|vbscript|about):$/.test(url.protocol) || (shown && !same(url, new URL(shown)))) throw new Error('The address to go back to isn\'t the one shown here, so it wasn\'t opened.');
  return url.href;
}

export async function renderAiConnect(el, { params }) {
  const id = params.query.get('authorization_id') || '';
  // The router puts this on the page once it is drawn, and only then can something in it have the focus.
  const focusTitle = () => { const h1 = el.querySelector('h1'); if (el.isConnected) h1.focus(); else setTimeout(() => h1.focus()); };
  const say = (title, html) => {
    el.innerHTML = card(title, html);
    focusTitle();
  };
  const again = (err) => {
    say('Connect an AI', `${errorBox(err)}${actions('<button type="button" class="btn" id="ai-again">Try again</button>')}`);
    el.querySelector('#ai-again').onclick = () => renderAiConnect(el, { params });
  };
  const stale = () => say('This link has run out', `<p>It works once, for a few minutes, and only for the account that opened it first. Nothing was connected. Start again from your AI.</p>${actions(back)}`);

  if (framed()) return say('Open this page by itself', '<p>For your safety, connecting an AI doesn\'t work inside another page. Open one.solar in its own tab.</p>');
  if (!mayUseAi()) return say('Only for the team', `<p>${TEAM_ONLY_TEXT} Nothing was connected.</p>`);
  if (!/^[\w-]{8,200}$/.test(id)) return say('This link doesn\'t work', `<p>It doesn't say which AI wants to connect. Start again from your AI, with the address on Your AI.</p>${actions(back)}`);

  let home;
  let asked;
  try {
    home = await ai.home();
    if (home.open === false) return say('Only for the team', `<p>${TEAM_ONLY_TEXT} Nothing was connected.</p>`);
    if (!home.on || !home.ready) return say('Connecting an AI is turned off', `<p>The team hasn't turned it on, so nothing was connected. ${home.admin ? 'You can turn it on in <a href="../admin/#/admin/ai">Admin, under AI access</a>.' : 'If you\'d use it, tell an Admin.'}</p>${actions(back)}`);
    // Supabase lets an app it knows straight through, without asking. So it first forgets every app that isn't connected here.
    await appSignIn.forgetOthers((home.connections || []).map((c) => c.client_id));
    asked = await appSignIn.details(id);
  } catch (err) {
    if (err.code === 'feature_disabled') return say('Connecting an AI isn\'t set up yet', `<p>Signing in for other apps is turned off in Supabase, so nothing was connected. The steps are in docs/ai-access.md, for whoever looks after the site.</p>${actions(back)}`);
    if (err.stale) return stale();
    return again(err);
  }

  // Connected here already, and Supabase remembers it: there's nothing to choose, only the way back.
  if (!asked.authorization_id) {
    try {
      const to = checked(asked.redirect_url);
      return say('Already connected', `<p>This AI is connected and keeps the level you chose. To change it, open Your AI.</p>
        ${actions(`${back}<a class="btn btn-primary" rel="noreferrer" href="${esc(to)}">Go back to ${esc(place(to).name)}</a>`)}`);
    } catch (err) { return again(err); }
  }
  if (asked.user?.id && asked.user.id !== auth.user.id) return stale();   // signed in as someone else in another tab

  const client = asked.client.id;
  const name = aiName(asked.client.name);
  let to;
  try { to = place(checked(asked.redirect_uri)); } catch (err) { return again(err); }
  const already = (home.connections || []).find((c) => c.client_id === client);

  el.innerHTML = card(`Connect <bdi>${esc(name)}</bdi> to one.solar?`, `
    <p>It will sign in as <strong>${esc(auth.displayName)}</strong> (${esc(auth.user.email)}) and never see or do more than you can.</p>
    <p class="ai-back-to">Afterwards you go back to <strong><bdi>${esc(to.name)}</bdi></strong>.</p>
    <p class="muted small">The AI gave its name itself, so check the address. Go on only if you just started this from your own AI${to.here ? ' on this device' : ''}. Not you? Choose Don't allow, sign out, and start again from your AI.</p>
    ${already ? `<p class="alert alert-info">It's connected already, as "${esc(level(already.level).label)}". Allowing it again changes that to what you pick here.</p>` : ''}
    <form novalidate>
      <fieldset class="ai-choices"><legend>What may it do?</legend>${levelChoices('level', 'read', { highest: offered(home), ceiling: home.ceiling, lists: true })}</fieldset>
      <p class="muted small">What it looks up is sent to the company that makes it. You can change this or disconnect it any time, on Your AI.</p>
      <div data-errors></div>
      ${actions('<button type="button" class="btn" data-no>Don\'t allow</button><button type="submit" class="btn btn-primary">Allow</button>')}
    </form>`);
  focusTitle();
  const form = el.querySelector('form');
  const buttons = form.querySelectorAll('button');
  const busy = (on) => buttons.forEach((b) => (b.disabled = on));
  /** Say how it ended, then go back to the app. The link is for when the app doesn't open by itself. */
  const leave = (title, text, address) => {
    say(title, `<p>${text}</p>${actions(`${back}<a class="btn btn-primary" rel="noreferrer" href="${esc(address)}">Go back to ${esc(to.name)}</a>`)}`);
    location.assign(address);
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = form.elements.level.value;
    busy(true);
    form.querySelector('[data-errors]').innerHTML = '';
    let connected = false;
    try {
      await ai.connect(client, name, picked);
      connected = true;
      const address = checked(await appSignIn.approve(id), asked.redirect_uri);
      leave('Connected', `<strong><bdi>${esc(name)}</bdi></strong> can now use one.solar as you: ${esc(level(picked).label.toLowerCase())}. Taking you back…`, address);
    } catch (err) {
      let undone = true;
      if (connected) {
        // As it was before: not connected, or with the level it had.
        try { await (already ? ai.setLevel(client, already.level) : ai.disconnect(client)); } catch { undone = false; }
      }
      if (undone && err.stale) return stale();
      form.querySelector('[data-errors]').innerHTML = errorBox(err)
        + (undone ? '' : '<p class="alert alert-warning">It may still be on your list. Open Your AI and disconnect it there.</p>');
      busy(false);
    }
  });
  form.querySelector('[data-no]').onclick = async () => {
    busy(true);
    const text = `<bdi>${esc(name)}</bdi> ${already ? 'keeps what it had. Nothing changed.' : 'can\'t reach anything on one.solar.'}`;
    try {
      leave('Not connected', text, checked(await appSignIn.deny(id), asked.redirect_uri));
    } catch {   // the app isn't told, but it got nothing either
      say('Not connected', `<p>${text} You can close this page.</p>${actions(back)}`);
    }
  };
}
