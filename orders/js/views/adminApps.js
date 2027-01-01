/**
 * #/admin/home — one.solar → Home screen: what's customized there, and a button to edit it on the home
 * screen itself (✎ Edit home screen, hub/home.js; settings "onesolar", migration 029)
 */
import { api } from '../api.js';
import { esc } from '../ui.js';
import { appUrl } from '../../../shared/onesolar.js';
import { APPS as CARDS, SECTIONS } from '../../../hub/apps.js';
import { adminHeader } from './admin.js';

const SHOW_WORDS = { everyone: 'everyone', signedIn: 'anyone signed in', roles: 'some roles', hidden: 'nobody (hidden)' };

export async function renderHomeScreen(el) {
  const settings = await api.getSettings();
  const s = settings.onesolar || {};
  const cards = s.cards || {};
  const nameOf = (id) => cards[id]?.name || CARDS.find((c) => c.id === id)?.name || (s.links || []).find((l) => l.id === id)?.name || id;
  const links = (s.links || []).filter((l) => l?.id);
  const changed = Object.entries(cards).filter(([id, c]) => c.show && !links.some((l) => l.id === id));
  const renamed = Object.entries(cards).filter(([id, c]) => c.name && CARDS.some((x) => x.id === id));
  const sections = s.sections?.length ? s.sections : SECTIONS;
  const list = (items) => (items.length ? `<ul class="plain-list">${items.join('')}</ul>` : '<p class="muted small">None.</p>');

  el.innerHTML = `
    ${adminHeader('home', 'The one.solar home screen: the app cards everyone sees, in which order, and links to other sites.')}
    <div class="two-col">
      <section class="card">
        <h2>Edit it on the home screen</h2>
        <p>The home screen is edited right where people see it: open it and click <strong>✎ Edit home screen</strong>.</p>
        <ul class="plain-list bullets">
          <li><strong>+ Add a link</strong> to any other site, a shared drive folder, or a new app.</li>
          <li>Drag cards to reorder them, or move them between sections.</li>
          <li>Add, rename and reorder sections.</li>
          <li>✎ Edit a card: its name, description, icon, and who sees it.</li>
        </ul>
        <a class="btn btn-primary" href="${esc(appUrl('?edit'))}">Open the home screen editor</a>
        <p class="muted small">Who sees a card only tidies the home screen; each app's own permissions decide what people can do in it.
          Everyone can also ☆ favorite cards; that's kept in their own browser.</p>
      </section>
      <section class="card">
        <h2>What's customized now</h2>
        <h3 class="sub-heading">Sections, in order</h3>
        <p>${sections.map((x) => esc(x.name)).join(' · ')}</p>
        <h3 class="sub-heading">Links added (${links.length})</h3>
        ${list(links.map((l) => `<li>${esc(l.icon || '🔗')} ${esc(l.name)} <span class="muted small">${esc(l.href)}</span></li>`))}
        <h3 class="sub-heading">Who sees what (${changed.length} changed)</h3>
        ${list(changed.map(([id, c]) => `<li>${esc(nameOf(id))}: <span class="muted">${esc(SHOW_WORDS[c.show] || c.show)}</span></li>`))}
        ${renamed.length ? `<h3 class="sub-heading">Renamed</h3>${list(renamed.map(([id, c]) => `<li>${esc(CARDS.find((x) => x.id === id).name)} → ${esc(c.name)}</li>`))}` : ''}
      </section>
    </div>`;
}
