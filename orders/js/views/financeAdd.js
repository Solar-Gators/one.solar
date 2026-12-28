/**
 * Finances → "+ Add a purchase": a short form for something bought outside the site. Only what it was and its cost are
 * needed. The receipt is sent after the purchase is saved, so a file that doesn't arrive never loses the purchase.
 */
import { api } from '../api.js';
import { esc, fmtMoney, todayISO } from '../ui.js';
import { pickDialog } from '../pickDialog.js';

const MAX_FILE = 10 * 1024 * 1024;
export const vendorsOf = (lines) => [...new Map(lines.flatMap((l) => l.request?.vendors || [l.vendor]).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) => a.localeCompare(b));
/** The subsystems to pick from, by division ("All of …" is the whole division): values "d:<id>" and "s:<id>". */
export const orgOptions = (org, picked = '') => org.divisions.map((d) => `<optgroup label="${esc(d.name)}">${
  [[`d:${d.id}`, `All of ${d.name}`], ...org.subsystems.filter((x) => x.division_id === d.id).map((x) => [`s:${x.id}`, x.name])]
    .map(([v, name]) => `<option value="${esc(v)}"${picked && v.slice(2) === picked ? ' selected' : ''}>${esc(name)}</option>`).join('')}</optgroup>`).join('');
/** "s:<id>" → what save_purchase takes. */
export const orgFields = (value) => {
  const [kind, id] = String(value || '').split(':');
  return { division_id: kind === 'd' ? id : '', subsystem_id: kind === 's' ? id : '' };
};
export const tooBig = (file) => (file?.size > MAX_FILE ? 'That file is over 10 MB. Pick a smaller one.' : '');

/**
 * Which season it goes into. Asked only while another season is showing, and then this season is the one picked: nothing is
 * added to a season that's over by accident.
 */
const seasonField = (showing, now) => (showing === now ? '' : `<div class="field span-2"><label for="ap-season">Season</label><select id="ap-season" name="season"><option value="${esc(now)}" selected>${esc(now)} (this season)</option><option value="${esc(showing)}">${esc(showing)} (the one you're looking at)</option></select></div>`);

/** Resolves to { id, says } once it's saved, or null when it was closed. */
export function addPurchase({ season, now = season, lines, categories, org, toAmount, category = '' }) {
  const opts = (list) => list.map((x) => `<option value="${esc(x)}">`).join('');
  const maybe = '<span class="muted">(optional)</span>';
  return pickDialog({ title: 'Add a purchase', ok: 'Add it',
    body: `<div class="form-grid fin-add-form">
      ${seasonField(season, now)}
      <div class="field span-2"><label for="ap-what">What was bought</label><input id="ap-what" name="what" required maxlength="200" autocomplete="off"></div>
      <div class="field"><label for="ap-cost">Cost ($)</label><input id="ap-cost" name="cost" inputmode="decimal" required autocomplete="off"></div>
      <div class="field"><label for="ap-date">Date</label><input id="ap-date" name="date" type="date" value="${todayISO()}"></div>
      <div class="field"><label for="ap-cat">Category ${maybe}</label><input id="ap-cat" name="category" maxlength="80" list="ap-cats" autocomplete="off" value="${esc(category)}"><datalist id="ap-cats">${opts(categories)}</datalist></div>
      ${org ? `<div class="field"><label for="ap-vendor">Vendor ${maybe}</label><input id="ap-vendor" name="vendor" maxlength="120" list="ap-vendors" autocomplete="off"><datalist id="ap-vendors">${opts(vendorsOf(lines))}</datalist></div>
      <div class="field span-2"><label for="ap-for">For ${maybe}</label><select id="ap-for" name="org"><option value="">Not said</option>${orgOptions(org)}</select></div>` : ''}
      <div class="field span-2"><label for="ap-file">Receipt <span class="muted">(optional, PDF or photo)</span></label><input id="ap-file" name="receipt" type="file" accept=".pdf,image/*"></div></div>`,
    read: async (form) => {
      const f = form.elements;
      const what = f.what.value.trim();
      if (!what) throw new Error('Say what was bought.');
      const amount = toAmount(f.cost.value);
      if (!amount) throw new Error(`"${f.cost.value}" isn't an amount. Type it like 25 or 25.50.`);
      const file = f.receipt.files[0];
      if (tooBig(file)) throw new Error(tooBig(file));
      const into = f.season?.value || now;
      const id = await api.savePurchase(null, { season: into, description: what, amount, category: f.category.value.trim(), purchased_on: f.date.value,
        ...(org ? { vendor: f.vendor.value.trim(), ...orgFields(f.org.value) } : {}) });
      let lost = '';
      if (file) await api.uploadAttachment('purchase', id, file).catch((err) => { lost = err.message; });   // it's saved already: don't add it twice
      return { id, says: lost ? `Added "${what}"${season === now ? '' : ` to ${into}`}, but not its receipt: ${lost}` : `Added "${what}", ${fmtMoney(Number(amount))}${season === now ? '' : `, to ${into}`}.`, lost: !!lost };
    } });
}
