/**
 * account/#/account/ai/connect?client=<id>&name=<name> (130): an AI wants to connect. Says which one and as whom, and the
 * person chooses its level (Read only is chosen at first), then Allow or Don't allow.
 * The try-out has no sign-in on the AI's side yet; with the real one, this page gets the client from Supabase and sends
 * the person back to the AI afterwards.
 * The name in the address is whatever the AI (or whoever made the link) wrote, so the page says so and never trusts it.
 */
import { auth } from '../../auth.js';
import { esc, errorBox } from '../../ui.js';
import { ai, level, levelChoices, aiName } from './core.js';

const card = (title, html) => `<section class="card ai-consent"><h1 tabindex="-1">${title}</h1>${html}</section>`;
const back = '<a class="btn" href="#/account/ai">Go to Your AI</a>';

export async function renderAiConnect(el, { params }) {
  const client = (params.query.get('client') || '').trim();
  const name = aiName(params.query.get('name'));
  const say = (title, html) => {
    el.innerHTML = card(title, html);
    el.querySelector('h1').focus();
  };
  // Inside another site's page, someone could be tricked into pressing Allow.
  if (window.top !== window.self) return say('Open this page by itself', '<p>For your safety, connecting an AI doesn\'t work inside another page. Open one.solar in its own tab.</p>');
  if (!client || client.length > 200) return say('This link doesn\'t work', `<p>It doesn't say which AI wants to connect. Start again from Claude or ChatGPT, with the address on Your AI.</p><div class="form-actions">${back}</div>`);
  let home;
  try {
    home = await ai.home();
  } catch (err) {
    say('Connect an AI', `${errorBox(err)}<div class="form-actions"><button type="button" class="btn" id="ai-again">Try again</button></div>`);
    el.querySelector('#ai-again').onclick = () => renderAiConnect(el, { params });
    return;
  }
  if (!home.on || !home.ready) return say('Connecting an AI is turned off', `<p>The team hasn't turned it on, so nothing was connected. ${home.admin ? 'You can turn it on in <a href="../admin/#/admin/ai">Admin, under AI access</a>.' : 'If you\'d use it, tell an Admin.'}</p><div class="form-actions">${back}</div>`);

  const already = (home.connections || []).find((c) => c.client_id === client);
  el.innerHTML = card(`Connect <bdi>${esc(name)}</bdi> to one.solar?`, `
    <p>It will sign in as <strong>${esc(auth.displayName)}</strong> (${esc(auth.user.email)}) and never see or do more than you can.</p>
    <p class="muted small">The AI gave this name itself. Go on only if you just started this from your own AI.</p>
    ${already ? `<p class="alert alert-info">It's connected already, as "${esc(level(already.level).label)}". Allowing it again changes that to what you pick here.</p>` : ''}
    <form novalidate>
      <fieldset class="ai-choices"><legend>What may it do?</legend>${levelChoices('level', 'read', { ceiling: home.ceiling, lists: true })}</fieldset>
      <p class="muted small">What it looks up is sent to the company that makes it. You can change this or disconnect it any time, on Your AI.</p>
      <div data-errors></div>
      <div class="form-actions"><button type="button" class="btn" data-no>Don't allow</button><button type="submit" class="btn btn-primary">Allow</button></div>
    </form>`);
  const form = el.querySelector('form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = form.elements.level.value;
    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => (b.disabled = true));
    try {
      await ai.connect(client, name, picked);
      say('Connected', `<p><strong><bdi>${esc(name)}</bdi></strong> can now use one.solar as you: ${esc(level(picked).label.toLowerCase())}. You can go back to it and close this page.</p><div class="form-actions">${back}</div>`);
    } catch (err) {
      form.querySelector('[data-errors]').innerHTML = errorBox(err);
      buttons.forEach((b) => (b.disabled = false));
    }
  });
  form.querySelector('[data-no]').onclick = () => say('Not connected', `<p><bdi>${esc(name)}</bdi> ${already ? 'keeps what it had. Nothing changed.' : "can't reach anything on one.solar."} You can close this page.</p><div class="form-actions">${back}</div>`);
}
