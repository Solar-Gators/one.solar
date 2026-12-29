/**
 * Import (in Admin → Team → Team & season): bring old Excel order sheets into the app.
 *   • Past season  → Archive (every column kept as-is, searchable)
 *   • This season  → real requests with their approval / order history
 * Nothing is saved until the lead reviews the preview and clicks Import.
 */
import { api } from '../api.js';
import { esc, fmtMoney, fmtDate, fmtDateTime, statusBadge, errorBox, todayISO, setFlash, takeFlash } from '../ui.js';
import { itemFields, requestFields, fieldOptions } from '../formFields.js';
import { readWorkbook, pickSheet, guessSeason, toArchiveRows, toRequests, guessSubsystem, detectColumns, missingColumns, readMoney } from '../sheetImport.js';
import { auth } from '../auth.js';
import { adminTop } from './admin.js';
import { ask } from '../../../shared/ask.js';

// Kept between re-renders of this page.
const state = { file: null, sheets: null, sheetName: '', mode: 'archive', season: '', subsystemMap: {}, target: '', picked: {}, answers: {}, unfinished: null };
// The file being read (a big one takes seconds), and the page to show it on: the page can be drawn again meanwhile, e.g. when
// someone looks at another page and comes back.
let reading = null, shown = null;

const DECIDED = ['Approved', 'Ordered', 'Received'];   // 142: only an Admin brings these in as they are (the database decides)
const nameKey = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
/**
 * Which orders are on the site already. Sure: same person, same day, and the same total or title. Maybe: the same person
 * and items under another day, as when an order came in without its date (it got that day's) and the date was added since.
 * One order on the site stands for one in the sheet, so ordering the same thing again is still new.
 */
function findExisting(requests, existing) {
  const own = (r) => existing.filter((x) => nameKey(x.requester) === nameKey(r.requester));
  const taken = new Set();   // items on the site
  const found = requests.map((r) => {
    const dup = r.date && own(r).find((x) => (x.created_at || '').slice(0, 10) === r.date && (Math.abs(x.total - r.total) < 0.05 || x.title === r.title));
    for (const i of dup?.items || []) taken.add(i);
    return dup ? { dup } : {};
  });
  const same = (a, b) => (a.item_name || '').trim() === (b.item_name || '').trim() && Number(a.quantity) === Number(b.quantity) && Math.abs(Number(a.unit_price) - Number(b.unit_price)) < 0.005;
  requests.forEach((r, n) => {
    if (found[n].dup) return;
    for (const x of own(r)) {
      const items = [];
      for (const i of r.items) items.push((x.items || []).find((o) => !taken.has(o) && !items.includes(o) && same(i, o)));
      if (!items.every(Boolean)) continue;
      items.forEach((i) => taken.add(i));
      found[n] = { dup: x, maybe: true };
      return;
    }
  });
  return found;
}

/**
 * Request fields the sheet's Subteam column can go into: the built-in Subsystem
 * and any dropdown you've added (e.g. Cost center).
 */
function subteamTargets(config) {
  return requestFields(config).filter((f) => f.type !== 'section' && (f.key === 'subsystem' || (!f.builtin && f.type === 'select')));
}
/** Best default: a visible dropdown that looks like a team / cost center, else Subsystem (if shown). */
function defaultTarget(config) {
  const targets = subteamTargets(config);
  const shown = targets.filter((f) => !f.hidden);
  const teamLike = shown.find((f) => !f.builtin && /cost\s*cent|team|group|department/i.test(f.label));
  return (teamLike || shown.find((f) => f.key === 'subsystem') || shown[0] || targets[0])?.key || 'subsystem';
}

/** "3", "3 and 7", "3, 7 and 9" */
const listed = (list) => [list.slice(0, -1).join(', '), list.at(-1)].filter((x) => x !== undefined && x !== '').join(' and ');
const NO_COLUMN = {
  price: ['price', 'orders come in at $0.00, or with only their shipping'],
  quantity: ['quantity', 'every item comes in as 1'],
  requester: ['requester', 'nobody is shown as having asked for these orders'],
};
/** Said before importing: columns the sheet doesn't have (or that aren't recognized), and rows with no date. */
function warningsHTML(sheet, requests) {
  const missing = missingColumns(detectColumns(sheet.columns));
  const undated = requests.flatMap((r) => r.undated).sort((a, b) => a - b);
  const some = undated.length > 12 ? [...undated.slice(0, 12), `${undated.length - 12} more`] : undated;
  return `${missing.length ? `<div class="alert alert-warning" data-import-missing><strong>No ${esc(missing.map((k) => NO_COLUMN[k][0]).join(missing.length === 2 ? ' or ' : ', ').replace(/, ([^,]*)$/, ' or $1'))} column was found.</strong>
      If you import now: ${missing.map((k) => esc(NO_COLUMN[k][1])).join('; ')}.
      If the sheet has ${missing.length === 1 ? 'that column' : 'those columns'}, name ${missing.length === 1 ? 'it' : 'them'} ${listed(missing.map((k) => `“${{ price: 'Unit price', quantity: 'Quantity', requester: 'Requester' }[k]}”`))} there and choose the file again.</div>` : ''}
    ${undated.length ? `<div class="alert alert-warning" data-import-undated><strong>${undated.length === 1 ? `Row ${undated[0]} has no date we can read.` : `Rows ${listed(some)} have no date we can read.`}</strong>
      ${undated.length === 1 ? 'It gets' : 'They get'} today's date. ${undated.length === 1 ? 'To use the real one, add it' : 'To use the real ones, add them'} to the sheet and choose the file again.</div>` : ''}`;
}

const namedRows = (list) => `${list.length === 1 ? 'row' : 'rows'} ${listed(list.length > 12 ? [...list.slice(0, 12).map((x) => x.n), `${list.length - 12} more`] : list.map((x) => x.n))}`;
/** What the sheet can't tell about its prices, asked before importing. `archive`: a row's own total is kept as it is. */
function questionsOf(money, archive) {
  const { price, total, ask: { price: vague, differs, shipping } } = money;
  const q = (s) => `“${esc(s)}”`;
  const times = (x) => `${x.qty} × ${fmtMoney(x.price)} = ${fmtMoney(x.price * x.qty)}`;
  return [
    vague && { key: 'price', title: `Is ${q(price)} the price of one, or of the whole row?`, text: `The sheet doesn't say, and it matters for ${namedRows(vague)}. For example ${vague[0].name ? q(vague[0].name) : `row ${vague[0].n}`}:`,
      options: [['one', `The price of one: ${times(vague[0])}`], ['all', `The whole row: ${fmtMoney(vague[0].price)} for all ${vague[0].qty}`]] },
    !archive && differs && { key: 'differs', title: `${q(price)} and ${q(total)} don't fit together in ${namedRows(differs)}.`, text: `Which one is right?${differs.length > 1 ? ` Row ${differs[0].n}, for example:` : ''}`,
      options: [['price', `${q(price)}: ${near(differs[0].byPrice, differs[0].price * differs[0].qty) ? times(differs[0]) : fmtMoney(differs[0].byPrice)}`], ['total', `${q(total)}: ${fmtMoney(differs[0].total)}`]] },
    !archive && shipping && { key: 'shipping', title: `Is shipping already in ${q(total)}?`, text: `${shipping.length > 1 ? `It matters for ${namedRows(shipping)}. ` : ''}Row ${shipping[0].n}${shipping.length > 1 ? ', for example,' : ''} has ${fmtMoney(shipping[0].ship)} shipping:`,
      options: [['in', `Yes, the order comes to ${fmtMoney(shipping[0].total)}`], ['out', `No, the order comes to ${fmtMoney(shipping[0].total + shipping[0].ship)}`]] },
  ].filter(Boolean);
}
const near = (a, b) => Math.abs(a - b) < 0.005;
const questionsHTML = (questions) => questions.map(({ key, title, text, options }) => `<fieldset class="alert ${state.answers[key] ? 'alert-info' : 'alert-warning'} import-ask" data-import-ask="${key}">
    <legend class="sr-only">${title}</legend><strong aria-hidden="true">${title}</strong> ${text}
    <div class="radio-row">${options.map(([value, label]) => `<label><input type="radio" name="ask-${key}" value="${value}" ${state.answers[key] === value ? 'checked' : ''}> ${label}</label>`).join('')}</div>
  </fieldset>`).join('');
const askFirst = (questions) => { const n = questions.filter((q) => !state.answers[q.key]).length; return n ? `<span class="muted small" data-import-open>Answer the ${n === 1 ? 'question' : `${n} questions`} above first.</span>` : ''; };

/** How the sheet's prices are read. */
function pricesNote({ price, total, kind, shipped, rows, ask }) {
  const all = [...rows.values()], b = (s) => `<strong>${esc(s)}</strong>`;
  const whole = all.filter((x) => x.kind === 'all' && x.qty !== 1);
  const ones = all.some((x) => x.kind === 'one' && x.qty !== 1);
  const out = [];
  if (whole.length && ones) out.push(`${b(price)} is the price of one, except in ${namedRows(whole)}: there it equals ${b(total)}, so it's the price of the whole row.`);
  else if (price && kind === 'all') out.push(`${b(price)} is the price of the whole row, so unit price = ${esc(price)} ÷ quantity.`);
  else if (price && (kind || !ask.price)) out.push(`${b(price)} is the price of one.`);
  else if (!price && total) out.push(`${b(total)} is the line total, so unit price = cost ÷ quantity.`);
  if (total && shipped === 'in' && all.some((x) => x.ship)) out.push(`Shipping is already in ${b(total)}, so it isn't added again.`);
  return out.join(' ');
}

/** Status words we don't know: said, so nobody takes those orders for ordered or approved. */
function unknownHTML(requests) {
  const words = [...new Set(requests.map((r) => r.unknownStatus).filter(Boolean))];
  if (!words.length) return '';
  const n = requests.filter((r) => r.unknownStatus).length, shown = words.slice(0, 6).map((w) => `“${w.length > 40 ? `${w.slice(0, 38)}…` : w}”`);
  return `<div class="alert alert-warning" data-import-unknown><strong>We don't know what ${esc(listed(words.length > 6 ? [...shown, `${words.length - 6} more`] : shown))} ${words.length === 1 ? 'means' : 'mean'} as a status.</strong>
    ${n === 1 ? 'That order waits' : `Those ${n} orders wait`} for approval, with the sheet's words in the notes. If ${n === 1 ? 'it was' : 'they were'} ordered, write “Ordered” or “Received” in the sheet and choose the file again.</div>`;
}

export async function renderImport(el, { config, rerender, reloadConfig, embedded }) {
  const imports = await api.listArchiveImports();

  el.innerHTML = `
    ${takeFlash()}
    ${embedded ? '<h2 class="section-title">Import old spreadsheets</h2>' : ''}${adminTop('import', "Bring old Excel order sheets into the app. Nothing is saved until you click Import.", embedded)}
    <div id="import-errors">${state.unfinished ? `<div class="alert alert-warning" data-import-unfinished><strong>The orders are in, but the request form wasn't changed.</strong>
      ${esc(state.unfinished.what)} still ${state.unfinished.many ? 'have' : 'has'} to be added to it. Don't import the sheet again.
      <button type="button" class="btn btn-sm" id="finish-form">Try again</button></div>` : ''}</div>
    <section class="card">
      <h2>1. Choose a spreadsheet</h2>
      <input type="file" id="file" accept=".xlsx" aria-label="Excel file">
      <p class="muted small" data-loaded>${state.file ? `Loaded <strong>${esc(state.file.name)}</strong>.` : '.xlsx files only. The file is read in your browser.'}</p>
      <div id="setup"></div>
    </section>
    <div id="preview"></div>
    <section class="card">
      <h2>Archived seasons</h2>
      ${
        imports.length
          ? `<div class="table-wrap flat"><table class="table">
              <thead><tr><th>Season</th><th>File</th><th>Sheet</th><th class="num">Rows</th><th>Imported</th><th></th></tr></thead>
              <tbody>${imports
                .map(
                  (i) => `<tr><td><strong>${esc(i.season)}</strong></td><td>${esc(i.source_file)}</td><td>${esc(i.sheet)}</td>
                    <td class="num">${i.row_count}</td><td>${fmtDateTime(i.imported_at)}</td>
                    <td><button type="button" class="btn btn-sm btn-danger" data-delete="${esc(i.id)}" data-label="${esc(`${i.season} (${i.source_file})`)}">Delete</button></td></tr>`
                )
                .join('')}</tbody></table></div>`
          : '<p class="muted">None yet.</p>'
      }
    </section>`;

  const errors = el.querySelector('#import-errors');
  const showError = (err) => {
    errors.innerHTML = errorBox(err);
    errors.scrollIntoView({ behavior: 'smooth' });
  };

  el.querySelector('#finish-form')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await state.unfinished.finish();
      state.unfinished = null;
      await reloadConfig();
      setFlash('Added to the request form.');
      await rerender();
    } catch (err) {
      e.target.disabled = false;
      e.target.closest('.alert').insertAdjacentHTML('afterend', errorBox(err));
    }
  });

  el.querySelector('#file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    errors.innerHTML = '';
    reading = file;
    showReading();
    try {
      const sheets = await readWorkbook(file);
      if (reading !== file) return;   // another one was chosen since
      reading = null;
      state.file = file;
      state.sheets = sheets;
      state.sheetName = pickSheet(state.sheets)?.name || '';
      state.season = guessSeason(file.name);
      state.mode = state.season && state.season === config.season ? 'requests' : 'archive';
      state.subsystemMap = {};
      state.picked = {};
      state.answers = {};
      state.existing = null;
      shown.ready();
    } catch (err) {
      if (reading && reading !== file) return;
      reading = null;
      shown.failed(new Error(`Couldn't read that file: ${err.message}`));
    }
  });

  el.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-delete]');
    if (!del) return;
    if (!(await ask({ title: `Delete the archived season ${del.dataset.label}?`, text: 'Its rows will be removed from the Archive.', ok: 'Delete archived season', danger: true }))) return;
    try {
      await api.deleteArchiveImport(del.dataset.delete);
      setFlash('Archived season deleted.');
      await rerender();
    } catch (err) {
      showError(err);
    }
  });

  // ---- step 2: sheet, destination, season -----------------------------------------

  function drawSetup() {
    const setup = el.querySelector('#setup');
    if (!state.sheets) return;
    const sheet = state.sheets.find((s) => s.name === state.sheetName);
    setup.innerHTML = `
      <div class="form-grid import-setup">
        <div class="field">
          <label for="sheet">Sheet (tab)</label>
          <select id="sheet">${state.sheets
            .map((s) => `<option value="${esc(s.name)}" ${s.name === state.sheetName ? 'selected' : ''}>${esc(s.name)} — ${s.rows.length} rows</option>`)
            .join('')}</select>
        </div>
        <div class="field span-2">
          <label>Import into</label>
          <div class="radio-row">
            <label><input type="radio" name="mode" value="archive" ${state.mode === 'archive' ? 'checked' : ''}> Archive (past season)</label>
            <label><input type="radio" name="mode" value="requests" ${state.mode === 'requests' ? 'checked' : ''}> This season's requests (${esc(config.season)})</label>
          </div>
        </div>
        <div class="field" ${state.mode === 'archive' ? '' : 'hidden'}>
          <label for="season">Season</label>
          <input id="season" type="text" value="${esc(state.season)}" placeholder="2024-2025">
        </div>
      </div>
      ${sheet && sheet.rows.length === 0 ? '<div class="alert alert-info">This sheet has no order rows.</div>' : ''}`;

    setup.querySelector('#sheet').addEventListener('change', (e) => {
      state.sheetName = e.target.value;
      state.subsystemMap = {};
      state.picked = {};
      state.answers = {};
      state.existing = null;
      drawSetup();
    });
    setup.querySelectorAll('input[name="mode"]').forEach((r) =>
      r.addEventListener('change', (e) => {
        state.mode = e.target.value;
        drawSetup();
      })
    );
    setup.querySelector('#season').addEventListener('input', (e) => {
      state.season = e.target.value.trim();
      drawPreview();
    });
    drawPreview();
  }

  // ---- step 3: preview + import ------------------------------------------------------

  function drawPreview() {
    const box = el.querySelector('#preview');
    const sheet = state.sheets?.find((s) => s.name === state.sheetName);
    if (!sheet || !sheet.rows.length) {
      box.innerHTML = '';
      return;
    }
    if (state.mode === 'archive') drawArchivePreview(box, sheet);
    else return drawRequestsPreview(box, sheet).catch((err) => (box.innerHTML = errorBox(err)));
  }

  function onAnswers(box) {
    box.querySelectorAll('[data-import-ask] input').forEach((i) => i.addEventListener('change', async () => {
      const key = i.closest('[data-import-ask]').dataset.importAsk;
      state.answers[key] = i.value;
      await drawPreview();
      box.querySelector(`[data-import-ask="${key}"] input:checked`)?.focus();
    }));
  }

  function drawArchivePreview(box, sheet) {
    const rows = toArchiveRows(sheet, state.answers);
    const questions = questionsOf(readMoney(sheet, detectColumns(sheet.columns), state.answers), true);
    const open = askFirst(questions);
    const detected = detectColumns(sheet.columns);
    const dup = imports.find((i) => i.season === state.season && i.source_file === state.file.name);
    const total = rows.reduce((s, r) => s + (r.cost || 0), 0);
    box.innerHTML = `
      <section class="card">
        <h2>2. Preview — ${rows.length} rows into the Archive</h2>
        <p>All <strong>${sheet.columns.length} columns</strong> are kept exactly as in the sheet:
          ${sheet.columns.map((c) => `<span class="chip">${esc(c)}</span>`).join(' ')}</p>
        <p class="muted small">Recognised for search and filters: ${Object.entries(detected)
          .filter(([, c]) => c)
          .map(([k]) => esc(k === 'subteam' ? 'subsystem' : k.replace('_', ' ')))
          .join(', ')}.${open ? '' : ` In total: ${fmtMoney(total)}.`}</p>
        ${questionsHTML(questions)}
        ${dup ? `<div class="alert alert-warning">${esc(state.file.name)} was already imported for ${esc(state.season)}. Importing again will add duplicate rows — delete the old import below first.</div>` : ''}
        <div class="table-wrap flat preview-table"><table class="table">
          <thead><tr><th>Row</th>${sheet.columns.map((c) => `<th title="${esc(c)}">${esc(c.length > 28 ? c.slice(0, 26) + '…' : c)}</th>`).join('')}</tr></thead>
          <tbody>${sheet.rows
            .slice(0, 8)
            .map((r) => `<tr><td class="muted">${r.row_number}</td>${sheet.columns.map((c) => `<td>${esc((r.values[c] || '').slice(0, 60))}</td>`).join('')}</tr>`)
            .join('')}</tbody></table></div>
        ${rows.length > 8 ? `<p class="muted small">Showing the first 8 of ${rows.length} rows.</p>` : ''}
        <div class="form-actions">
          <button type="button" class="btn btn-primary" id="do-import" ${state.season && !open ? '' : 'disabled'}>
            Import ${rows.length} rows into ${esc(state.season || '…')}
          </button>${open}
        </div>
      </section>`;
    onAnswers(box);

    box.querySelector('#do-import').addEventListener('click', async (e) => {
      if (!/^\S.*$/.test(state.season)) return showError(new Error('Enter the season, e.g. 2024-2025.'));
      e.target.disabled = true;
      e.target.textContent = 'Importing…';
      try {
        const archive = { season: state.season, sourceFile: state.file.name, sheet: sheet.name, columns: sheet.columns, rows };
        await api.importArchive(archive).catch(async (err) => {
          if (err.repeat && (await ask({ title: 'Import again anyway?', text: err.message.replace(/\s*Import (it )?again( anyway)?\?$/i, ''), ok: 'Import again' }))) return api.importArchive({ ...archive, allowRepeat: true });
          throw err;
        });
        setFlash(`Imported ${rows.length} rows into the ${state.season} archive.`);
        Object.assign(state, { file: null, sheets: null });
        await rerender();
      } catch (err) {
        showError(err);
        e.target.disabled = false;
        e.target.textContent = `Import ${rows.length} rows into ${state.season}`;
      }
    });
  }

  async function drawRequestsPreview(box, sheet) {
    // Requests already on the site this season, to spot rows imported before.
    // If this fails the preview does too: without it, rows imported before would be imported again.
    state.existing ||= await api.listRequests(null, { season: config.season });
    const fields = itemFields(config);
    const targets = subteamTargets(config);
    if (!targets.some((t) => t.key === state.target)) state.target = defaultTarget(config);
    const target = targets.find((t) => t.key === state.target) || { key: 'subsystem', label: 'Subsystem', builtin: true };
    const choices = target.key === 'subsystem' ? config.subsystems : fieldOptions(target, config);
    const answers = state.answers;
    const first = toRequests(sheet, { config, itemFields: fields, answers });
    // Default mapping for old subteam names: best guess, otherwise keep the name.
    for (const s of first.subteams) {
      if (!(s in state.subsystemMap)) state.subsystemMap[s] = guessSubsystem(s, choices) || s;
    }
    const built = toRequests(sheet, { config, itemFields: fields, subsystemMap: state.subsystemMap, answers });
    const questions = questionsOf(built.money);
    const open = askFirst(questions);
    const { newItemFields } = built;
    // Subteam → the chosen field (custom fields live in the request's data).
    const requests = built.requests.map((r) =>
      target.key === 'subsystem' ? r : { ...r, subsystem: '', data: { ...(r.data || {}), ...(r.subsystem ? { [target.key]: r.subsystem } : {}) }, mapped: r.subsystem }
    );
    const valueOf = (r) => (target.key === 'subsystem' ? r.subsystem : r.mapped);
    const unknown = first.subteams.filter((s) => !choices.includes(s));
    const added = [...new Set(Object.values(state.subsystemMap).filter((v) => v && !choices.includes(v)))];
    const total = requests.reduce((s, r) => s + r.total, 0);
    const counts = requests.reduce((c, r) => (r.unknownStatus ? c : ((c[r.status] = (c[r.status] || 0) + 1), c)), {});
    const strange = requests.filter((r) => r.unknownStatus).length;
    const UNKNOWN = '<span class="badge tone-gray" data-status="unknown">Unknown</span>';
    // Which rows to import: everything new is ticked; anything already on the site isn't. state.picked: what the person changed.
    const there = findExisting(requests, state.existing);
    const rows = requests.map((r, i) => ({ r, id: String(r.row), ...there[i] }));
    const isPicked = (row) => state.picked[row.id] ?? !row.dup;
    const chosen = () => rows.filter(isPicked).map((row) => row.r);
    const maybes = rows.filter((row) => row.maybe).length;
    const dupCount = rows.filter((row) => row.dup && !row.maybe).length;
    const asIs = auth.hasRole('admin');
    const waits = (r) => !asIs && DECIDED.includes(r.status);
    const waiting = requests.filter(waits).length;
    const buttonText = () => {
      const n = chosen().length;
      return `Import ${n} request${n === 1 ? '' : 's'} into ${config.season}`;
    };

    box.innerHTML = `
      <section class="card">
        <h2>2. Preview — ${sheet.rows.length} rows → ${requests.length} requests</h2>
        <p>Rows with the same requester, date, subsystem, ticket #, and status become one request.
          ${Object.entries(counts).map(([s, n]) => `${n} ${statusBadge(s)}`).join(' ')}${strange ? ` ${strange} ${UNKNOWN}` : ''}${open ? '' : ` · ${fmtMoney(total)} total`}.</p>
        ${waiting ? `<div class="alert alert-warning" data-import-waits><strong>${waiting === 1 ? '1 order' : `${waiting} orders`} marked Approved, Ordered or Received will wait for approval.</strong>
          Only an Admin can import orders as already approved. What the sheet says about them (status, approver, ticket, where it is) stays on each request.
          If they were really ordered already, ask an Admin to import this sheet.</div>` : ''}
        ${questionsHTML(questions)}
        ${unknownHTML(requests)}
        ${warningsHTML(sheet, requests)}
        <ul class="small import-notes">
          <li>Each request will say that you imported it${asIs ? '. As an Admin, you bring them in with the status in the sheet' : ''}.</li>
          ${asIs ? '<li><strong>CE Approval</strong> becomes the approval, <strong>Order Status</strong> and <strong>Ticket Number</strong> become the order history. The Treasurer can keep marking deliveries.</li>' : ''}
          <li>${pricesNote(built.money)} Quantities like "1 (Pack of 50)" keep their original text in Notes.</li>
          ${newItemFields.length ? `<li>These columns will be added as item fields (edit them later in Settings → Request form): ${newItemFields.map((f) => `<span class="chip">${esc(f.label)}</span>`).join(' ')}</li>` : ''}
          <li>Imported requests are linked to people's accounts by the Requester name when it matches someone (leads can fix it on the request's page).</li>
        </ul>
        <div class="field import-target">
          <label for="import-target">Put the sheet's Subteam column into</label>
          <select id="import-target">${targets
            .map((t) => `<option value="${esc(t.key)}" ${t.key === target.key ? 'selected' : ''}>${esc(t.label)}${t.hidden ? ' (hidden on the form)' : ''}</option>`)
            .join('')}</select>
          <div class="hint">Pick the dropdown your team uses now, e.g. Cost center.</div>
        </div>
        ${
          unknown.length
            ? `<h3 class="section-title">Subsystem names</h3>
               <p class="muted small">These names aren't in your ${esc(target.label)} list. Match each one to an option, or keep it as a new option.</p>
               <div class="map-grid">${unknown
                 .map(
                   (s) => `<label>${esc(s)}</label>
                     <select data-map="${esc(s)}">
                       <option value="${esc(s)}" ${state.subsystemMap[s] === s ? 'selected' : ''}>Keep “${esc(s)}” (add to list)</option>
                       ${choices.map((c) => `<option value="${esc(c)}" ${state.subsystemMap[s] === c ? 'selected' : ''}>→ ${esc(c)}</option>`).join('')}
                     </select>`
                 )
                 .join('')}</div>
               ${added.length ? `<p class="muted small">Will be added to the ${esc(target.label)} list: ${added.map(esc).join(', ')}.</p>` : ''}`
            : ''
        }
        <h3 class="section-title">Requests to import</h3>
        <p class="muted small">${
          dupCount
            ? `<strong>${dupCount} of ${rows.length}</strong> look like they're already on the site (same person, day and total) and are unticked, so importing an updated copy of the sheet only adds the new orders.`
            : maybes ? '' : 'Untick any you don\'t want.'
        }${maybes ? ` <strong>${maybes === 1 ? '1 is' : `${maybes} are`} probably on the site already</strong>, under another day (same person, items and prices), and ${maybes === 1 ? 'is' : 'are'} unticked. Tick ${maybes === 1 ? 'it if it is a new order' : 'any that are new orders'}.` : ''}</p>
        <div class="table-wrap flat preview-table"><table class="table">
          <thead><tr><th><input type="checkbox" id="pick-all" aria-label="Select all" ${rows.every(isPicked) ? 'checked' : ''}></th>
            <th>Date</th><th>Requester</th><th>${esc(target.label)}</th><th>Title</th><th class="num">Items</th><th class="num">Total</th><th>Status</th><th>Approver</th><th>Ticket</th></tr></thead>
          <tbody>${rows
            .map(
              ({ r, id, dup, maybe }) => `<tr class="${(state.picked[id] ?? !dup) ? '' : 'is-off'}"><td><input type="checkbox" data-pick="${esc(id)}" aria-label="Import ${esc(r.title)}" ${(state.picked[id] ?? !dup) ? 'checked' : ''}></td>
                <td class="nowrap">${r.date ? fmtDate(r.date) : `Today<div class="muted small">No date, row ${listed(r.undated)}</div>`}${dup ? ` ${maybe ? '<div class="muted small">Maybe the same as</div>' : ''}<a class="field-tag" href="#/requests/${esc(dup.request_number)}" target="_blank" title="${maybe ? 'Probably already on the site, under another day' : 'Already on the site'}">${esc(dup.request_number)}</a>` : ''}</td><td>${esc(r.requester)}</td><td>${esc(valueOf(r))}</td>
                <td>${esc(r.title)}</td><td class="num">${r.items.length}</td><td class="num">${r.unsure ? '<span class="muted">Not known yet</span>' : fmtMoney(r.total)}</td>
                <td>${r.unknownStatus ? `${UNKNOWN}<div class="muted small">Sheet: ${esc(r.unknownStatus)}</div>` : waits(r) ? `${statusBadge('Submitted')}<div class="muted small">Sheet: ${esc(r.status)}</div>` : statusBadge(r.status)}</td><td>${esc(r.approver || '—')}</td><td>${esc(r.ticket || '—')}</td></tr>`
            )
            .join('')}</tbody></table></div>
        <div class="form-actions">
          <button type="button" class="btn btn-primary" id="do-import" ${chosen().length && !open ? '' : 'disabled'}>${esc(buttonText())}</button>${open}
        </div>
      </section>`;

    onAnswers(box);
    box.querySelector('#import-target').addEventListener('change', (e) => {
      state.target = e.target.value;
      state.subsystemMap = {}; // different list: guess the matches again
      drawPreview();
    });

    box.querySelectorAll('select[data-map]').forEach((sel) =>
      sel.addEventListener('change', () => {
        state.subsystemMap[sel.dataset.map] = sel.value;
        drawPreview();
      })
    );

    const button = box.querySelector('#do-import');
    box.querySelector('#pick-all').addEventListener('change', (e) => {
      for (const row of rows) state.picked[row.id] = e.target.checked;
      box.querySelectorAll('[data-pick]').forEach((c) => {
        c.checked = e.target.checked;
        c.closest('tr').classList.toggle('is-off', !c.checked);
      });
      button.textContent = buttonText();
      button.disabled = !chosen().length || !!open;
    });
    box.querySelectorAll('[data-pick]').forEach((c) =>
      c.addEventListener('change', () => {
        state.picked[c.dataset.pick] = c.checked;
        c.closest('tr').classList.toggle('is-off', !c.checked);
        box.querySelector('#pick-all').checked = rows.every(isPicked);
        button.textContent = buttonText();
        button.disabled = !chosen().length || !!open;
      })
    );

    button.addEventListener('click', async (e) => {
      const picked = chosen();
      if (!(await ask({ title: `Create ${picked.length} request${picked.length === 1 ? '' : 's'} from ${state.file.name}?`, ok: `Create ${picked.length} request${picked.length === 1 ? '' : 's'}` }))) return;
      e.target.disabled = true;
      e.target.textContent = 'Importing…';
      try {
        // The new dropdown options and item fields these orders use. Added once the orders are in, so an import that fails
        // changes nothing.
        const finishForm = async () => {
          const form = (await api.getSettings()).form || {};
          const merge = (list) => [...(list || []), ...added.filter((a) => !(list || []).includes(a))];
          const there = new Set(itemFields(form).map((f) => f.key));
          await api.updateSettings('form', {
            ...form,
            ...(target.key === 'subsystem'
              ? { subsystems: merge(form.subsystems) }
              : { requestFields: requestFields(form).map((f) => (f.key === target.key ? { ...f, options: merge(f.options) } : f)) }),
            itemFields: [...itemFields(form), ...newItemFields.filter((f) => !there.has(f.key))],
          });
        };
        // One call, so the database imports all of them or none (no half-imported sheets).
        const sheetRows = picked.map(({ total, subteam, mapped, undated, row, unsure, unknownStatus, ...r }) => ({ ...r, date: r.date || todayISO() }));
        const created = await api.importRequests(sheetRows, { sourceFile: state.file.name }).catch(async (err) => {
          if (err.repeat && (await ask({ title: 'Import again anyway?', text: err.message.replace(/\s*Import (it )?again( anyway)?\?$/i, ''), ok: 'Import again' }))) return api.importRequests(sheetRows, { sourceFile: state.file.name, allowRepeat: true });
          throw err;
        });
        const fileName = state.file.name;
        Object.assign(state, { file: null, sheets: null, subsystemMap: {}, target: '', picked: {}, answers: {}, existing: null });
        const adding = [...newItemFields.map((f) => f.label), ...added];
        if (adding.length) {
          try {
            await finishForm();
          } catch {
            state.unfinished = { what: listed(adding.map((a) => `“${a}”`)), many: adding.length > 1, finish: finishForm };
            setFlash(`Imported ${created} requests from ${fileName}.`);
            await rerender();
            return;
          }
        }
        await reloadConfig().catch(() => {});   // the orders are in either way
        setFlash(`Imported ${created} requests from ${fileName}.`);
        location.hash = '#/requests';
      } catch (err) {
        showError(err);
        e.target.disabled = false;
        e.target.textContent = buttonText();
      }
    });
  }

  function showReading() {
    el.querySelector('#setup').innerHTML = `<p class="muted">Reading ${esc(reading.name)}…</p>`;
  }
  shown = {
    ready() {
      el.querySelector('[data-loaded]').innerHTML = `Loaded <strong>${esc(state.file.name)}</strong>.`;
      drawSetup();
    },
    failed(err) {
      el.querySelector('#setup').innerHTML = '';
      showError(err);
    },
  };
  if (state.sheets) drawSetup();
  if (reading) showReading();
}
