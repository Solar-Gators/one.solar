/** Download Excel: pick a season and a template; the .xlsx is made in the browser. Under "⋯" on Requests. */
import { api } from '../api.js';
import { downloadWorkbook, exportTemplates, templateColumns } from '../excel.js';
import { esc, errorBox, introText } from '../ui.js';

// '' = current season, 'all' = every season, otherwise a season like 2026-2027.
let pick = '';
let templateId = 'full'; // Admin → Orders → Lists, layout & Excel

export async function renderExport(el, { config, rerender }) {
  const seasons = [...new Set([config.season, ...(await api.listSeasons())])].filter(Boolean).sort().reverse();
  const season = pick === 'all' ? null : pick || config.season;
  const load = () => api.listRequests(null, season ? { season } : {});
  const templates = exportTemplates(config);
  const template = templates.find((t) => t.id === templateId) || templates[0];
  const cols = templateColumns(template, config);
  el.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Download Excel</h1>
        ${introText('export', '') ? `<p class="subtitle">${introText('export', '')}</p>` : ''}
      </div>
      <div class="field export-season">
        <label for="export-season">Season</label>
        <select id="export-season">
          ${seasons.map((s) => `<option value="${esc(s)}" ${s === season ? 'selected' : ''}>${esc(s)}${s === config.season ? ' (current)' : ''}</option>`).join('')}
          <option value="all" ${season ? '' : 'selected'}>All seasons</option>
        </select>
      </div>
    </div>

    <section class="card export-card">
      <div class="field">
        <label for="export-template">Template</label>
        <select id="export-template">${templates.map((t) => `<option value="${esc(t.id)}" ${t.id === template.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
        <div class="hint">${template.rowPer === 'request' ? 'One row per request' : 'One row per item'} · ${cols.length} columns${template.statuses?.length ? ` · only ${template.statuses.map(esc).join(', ')}` : ''}${template.builtIn ? '' : ' · made in Settings → Lists, layout &amp; Excel'}</div>
      </div>
      <div id="export-errors"></div>
      <button type="button" class="btn btn-primary btn-lg" id="download">Download .xlsx</button>
    </section>`;

  el.querySelector('#export-template').addEventListener('change', (e) => {
    templateId = e.target.value;
    rerender();
  });
  el.querySelector('#export-season').addEventListener('change', (e) => {
    pick = e.target.value === config.season ? '' : e.target.value;
    rerender();
  });

  const button = el.querySelector('#download');
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Preparing…';
    try {
      await downloadWorkbook(await load(), { ...config, season: season || 'All-seasons' }, template); // re-fetch so the file is current
    } catch (err) {
      el.querySelector('#export-errors').innerHTML = errorBox(err);
    } finally {
      button.disabled = false;
      button.textContent = 'Download .xlsx';
    }
  });
}
