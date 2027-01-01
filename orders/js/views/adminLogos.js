/**
 * Admin → one.solar → Logos and icons: every company written on an order, a purchase, the Sponsors board or in Funding, with its
 * picture. Press a picture to change it (logoWindow.js), or add many at once from a folder with list.csv. For Admins (the
 * database checks); on the pages themselves whoever looks after vendors, sponsors or funding can change theirs.
 */
import { esc, errorBox, fmtDate } from '../ui.js';
import { viewBar } from '../viewBar.js';
import { auth } from '../auth.js';
import { adminHeader } from './admin.js';
import { pickDialog } from '../pickDialog.js';
import { logoApi } from '../logoPages.js';
import { changeLogo, tileOfLogo } from '../logoWindow.js';
import { vendorTile } from '../../../shared/look.js';
import { logoKey, refreshLogos } from '../../../shared/logos.js';
import { logoPicture, planImport, readRows, PICTURE_TYPES } from '../../../shared/logo-files.js';
import { toast } from '../../../shared/toast.js';
import { loadError } from '../tryAgain.js';

const SHOWN = { vendor: 'vendor', sponsor: 'sponsor', fund: 'funding' };
const ORDER = ['vendor', 'sponsor', 'fund'];
const shownFor = (kinds) => {
  const s = ORDER.filter((k) => kinds.includes(k)).map((k) => SHOWN[k]).join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const has = (l) => l.look !== 'letters' || !!l.color || !!l.letters;

export async function renderAdminLogos(el) {
  const head = adminHeader('logos', 'One picture for each company, wherever its name stands. Press a picture to change it.', '<button type="button" class="btn" data-many>Add many at once</button>');
  el.innerHTML = `${head}<p class="muted">Loading…</p>`;
  if (!auth.hasRole('admin')) {
    el.innerHTML = `${adminHeader('logos')}<p class="muted">Only an Admin can open this list. You can change a picture on the page of its request or sponsor.</p>`;
    return;
  }
  let data;
  const view = { q: '', bare: false };
  const load = async () => { data = await logoApi.admin(); };
  try {
    await load();
  } catch (err) {
    el.innerHTML = `${head}${loadError(err, 'the logos')}`;
    return;
  }

  el.innerHTML = `${head}<section class="card logo-admin">
      ${viewBar({ quickHtml: `<div class="segmented" role="group" aria-label="Which names">${[['', 'All'], ['1', 'No picture yet']].map(([v, l]) => `<button type="button" data-bare="${v}">${l}</button>`).join('')}</div>`,
        leftHtml: '<span class="muted small" role="status" data-count></span>',
        searchHtml: '<input type="search" data-q placeholder="Search names" aria-label="Search names">', parts: [] })}
      <div class="table-wrap flat"><table class="table stack-mobile"><thead><tr><th>Name</th><th>Also written as</th><th>Shown for</th><th>Last changed</th><th><span class="sr-only">Change</span></th></tr></thead><tbody></tbody></table></div>
    </section>`;
  const body = el.querySelector('tbody');
  const draw = () => {
    const all = [...data.logos.filter(has), ...data.logos.filter((l) => !has(l)), ...data.none.map((x) => ({ ...x, also: [], look: 'letters' }))];
    const q = logoKey(view.q), text = view.q.trim().toLowerCase();
    const rows = all.filter((l) => (!view.bare || !has(l)) && (!text || [l.name, ...l.also].some((n) => n.toLowerCase().includes(text) || (q && logoKey(n).includes(q)))));
    el.querySelectorAll('[data-bare]').forEach((b) => b.setAttribute('aria-pressed', String(!!b.dataset.bare === view.bare)));
    el.querySelector('[data-count]').textContent = view.q || view.bare ? plural(rows.length, 'name') : '';
    body.innerHTML = rows.map((l) => `<tr>
        <td class="cell-primary" data-label=""><span class="logo-name"><button type="button" class="os-tile-change" data-change="${esc(l.name)}" aria-label="${esc(`Change the picture for ${l.name}`)}">${vendorTile(l.name, { name: '' })}</button> <strong>${esc(l.name)}</strong></span></td>
        <td class="muted small" data-label="Also written as">${esc(l.also.join(', '))}</td>
        <td data-label="Shown for">${esc(shownFor(l.kinds))}</td>
        <td class="muted small" data-label="Last changed">${!l.at ? '' : l.first ? 'First set' : esc(`${(l.by || 'Someone').split(' ')[0]}, ${fmtDate(l.at).replace(/, \d{4}$/, '')}`)}</td>
        <td data-label=""><button type="button" class="btn btn-sm" data-change="${esc(l.name)}">${has(l) ? 'Change' : 'Add a picture'}</button></td></tr>`).join('')
      || `<tr><td colspan="5" class="muted">${view.bare && !view.q ? 'Every name has a picture.' : 'No name like that.'}</td></tr>`;
  };
  draw();

  const again = async () => {
    if (!body.isConnected) return document.removeEventListener('os-logo-changed', again);
    const name = body.contains(document.activeElement) ? document.activeElement.dataset.change : null;
    await load().then(draw).catch((err) => toast(err.message, 'bad'));
    if (name) body.querySelector(`.btn[data-change="${CSS.escape(name)}"]`)?.focus();
  };
  document.addEventListener('os-logo-changed', again);   // saved, or undone
  el.querySelector('[data-q]').addEventListener('input', (e) => { view.q = e.target.value; draw(); });
  el.querySelector('.logo-admin').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.bare !== undefined) view.bare = !!b.dataset.bare, draw();
    else if (b.dataset.change) changeLogo(b.dataset.change, '', { kinds: data.none.find((x) => x.name === b.dataset.change)?.kinds || [] });
  });
  el.querySelector('[data-many]').addEventListener('click', () => addMany(data));
}

const DOES = { new: ['New', 'green'], change: ['Replaces the one it has', 'blue'], same: ['Has it already', 'gray'], problem: ['Left out', 'amber'] };

/** Choose the pictures and list.csv, see what it will do, then add them all. */
async function addMany(data) {
  let ready = [];   // what is sent
  const body = `<p>Choose the pictures and their list, <strong>list.csv</strong>, all together. Nothing is changed until you press Add.</p>
    <label class="btn btn-sm logo-files">Choose files<input type="file" multiple accept="${PICTURE_TYPES.join(',')},.csv" class="sr-only"></label>
    <details class="hint"><summary>What the list looks like</summary><p>The first line is <code>name,file,icon,also,kind,dark,letters,color</code>. Then a line for each company, for example <code>Volt Hut,volt.png,,volthut.com; The Hut,vendor,,,</code>. Without a file, give an icon (<code>piggy</code>, <code>sun</code>) or letters and a color (<code>#0021a5</code>). Kind is vendor, sponsor or fund. Write yes under dark for a white logo.</p></details>
    <div data-plan></div>`;
  const open = (form) => {
    const plan = form.querySelector('[data-plan]'), ok = form.querySelector('[type="submit"]');
    ok.disabled = true;
    form.querySelector('[type="file"]').addEventListener('change', async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      ready = [];
      ok.disabled = true;
      ok.textContent = 'Add them';
      plan.innerHTML = '<p class="muted">Looking at the files…</p>';
      try {
        const tables = files.filter((f) => /\.csv$/i.test(f.name)), named = tables.filter((f) => /^list\.csv$/i.test(f.name)), lists = named.length ? named : tables, pictures = files.filter((f) => !/\.csv$/i.test(f.name));
        if (lists.length !== 1) throw new Error(lists.length ? 'Choose one list only.' : 'Choose list.csv too, together with the pictures.');
        const { rows, spare } = planImport(readRows(await lists[0].text()), pictures.map((f) => f.name), data);
        for (const r of rows) {
          if (r.does === 'problem' || r.look !== 'picture') continue;
          const got = await logoPicture(pictures.find((f) => f.name === r.file));
          if (got.src) r.src = got.src;
          else Object.assign(r, { does: 'problem', why: got.problem });
        }
        ready = rows.filter((r) => r.does === 'new' || r.does === 'change');
        const out = rows.filter((r) => r.does === 'problem').length;
        plan.innerHTML = `<p><strong>${plural(ready.length, 'picture')} to add.</strong>${out ? ` ${plural(out, 'line')} left out: the list says why.` : ''}${spare.length ? ` No line for ${esc(spare.join(', '))}.` : ''}</p>
          <ul class="logo-plan">${rows.map((r) => `<li>${tileOfLogo(r, 'md', 18)}<span><strong>${esc(r.name || 'A line without a name')}</strong>${r.why ? `<small>${esc(r.why)}</small>` : r.also.length ? `<small>${esc(r.also.join(', '))}</small>` : ''}</span><span class="chip-tone tone-${DOES[r.does][1]}">${DOES[r.does][0]}</span></li>`).join('')}</ul>`;
        ok.disabled = !ready.length;
        ok.textContent = `Add ${plural(ready.length, 'picture')}`;
      } catch (err) {
        plan.innerHTML = errorBox(err);
      }
    });
  };
  const n = await pickDialog({ title: 'Add many at once', ok: 'Add them', body, onOpen: open, read: () => {
    if (!ready.length) throw new Error('Choose the files first.');
    return logoApi.addMany(ready.map((r) => ({ ...(r.was ? { id: r.was.id, seen: r.was.at } : {}), name: r.name, also: r.also, kinds: r.kinds, look: r.look, icon: r.icon, dark: r.dark, letters: r.letters, color: r.color, ...(r.src ? { picture: r.src } : {}) })));
  } });
  if (!n) return;
  await refreshLogos().catch(() => {});
  document.dispatchEvent(new CustomEvent('os-logo-changed'));
  toast(`Added ${plural(n, 'picture')}.`);
}
