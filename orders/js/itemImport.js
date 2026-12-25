/**
 * Importing a parts list into a request (New Request → "Import items…"): an Excel
 * or CSV file, or cells pasted from a spreadsheet. Only a part name (or number) is
 * needed; everything else can be filled in by hand afterwards. A row with no price comes
 * in with the price blank, never $0: the form and the database refuse to submit it until
 * it's filled in. Knows parts lists from Altium, SolidWorks / PDM, Digi-Key, Mouser and McMaster-Carr.
 *
 *   readItemFile(file)            → [{ name, grid }]  (one per sheet with something in it)
 *   parsePasted(text)             → grid               (tab- or comma-separated)
 *   findHeaderRow(grid)           → index of the row with the column titles (or -1)
 *   guessMapping(headers, fields, rows) → { fieldKey | '_total' | '_mpn'…: column index }
 *   guessByContent(row, fields)   → the same, for a list with no column titles
 *   toItems(rows, mapping, fields, config, { headers, sets, ticks }) → { items, skipped, found }
 *   downloadItemTemplate(config)  → an .xlsx with the right headers
 *
 * The pure parts are tested in tests/itemImport.test.mjs.
 */
import { loadExcelJS } from './excel.js';
import { cellText } from './sheetImport.js';
import { itemFields, shown, fieldOptions, shippingPerRequest } from './formFields.js';

/** Item fields a parts list can fill (not section headings, and not whole-order shipping). */
export function importableFields(config) {
  return shown(itemFields(config)).filter((f) => f.type !== 'section' && !(f.key === 'shipping_cost' && shippingPerRequest(config)));
}

// ---- Reading -------------------------------------------------------------------------

/** Rows of text, trailing empty cells and rows dropped. */
const tidy = (grid) => {
  const rows = grid.map((r) => {
    const out = r.map((c) => String(c ?? '').trim());
    while (out.length && out.at(-1) === '') out.pop();
    return out;
  });
  while (rows.length && !rows.at(-1).length) rows.pop();
  return rows;
};

/** CSV / TSV text → rows (quotes and "" inside quotes handled). */
export function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell), rows.push(row), (row = []), (cell = '');
    } else cell += ch;
  }
  if (cell !== '' || row.length) row.push(cell), rows.push(row);
  return tidy(rows);
}

/** Cells copied from Excel / Google Sheets arrive tab-separated; a CSV pasted as text has commas. */
export function parsePasted(text) {
  const t = String(text ?? '');
  return parseDelimited(t, guessDelimiter(t));
}

/**
 * Tab (copied cells), semicolon (a CSV from Excel set to European number format,
 * where the comma is the decimal point) or comma: whichever splits the first line most.
 */
export function guessDelimiter(text) {
  const first = String(text ?? '').split(/\r?\n/).find((l) => l.trim()) || '';
  const count = (d) => first.split(d).length - 1;
  if (count('\t')) return '\t';
  return count(';') > count(',') ? ';' : ',';
}

/** A text file's words. Excel and Altium on Windows often save CSVs in the older Windows alphabet (µ, Ω and ± break as UTF-8). */
async function fileText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** An .xlsx or .csv file → the sheets that have something in them. */
export async function readItemFile(file) {
  const name = file.name || 'file';
  if (/\.(csv|tsv|txt)$/i.test(name) || /^text\//.test(file.type)) {
    const text = await fileText(file);
    return [{ name, grid: parseDelimited(text, /\.tsv$/i.test(name) ? '\t' : guessDelimiter(text)) }];
  }
  if (/\.xls$/i.test(name)) throw new Error('That\'s an old .xls file. Open it in Excel and save it as .xlsx (or .csv), then import that.');
  if (!/\.xlsx$/i.test(name)) throw new Error('Choose an Excel (.xlsx) or CSV file.');
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error('Couldn\'t read that file. Is it a real .xlsx? Try saving it again from Excel, or paste the cells instead.');
  }
  return wb.worksheets
    .filter((ws) => ws.state !== 'hidden')
    .map((ws) => {
      const grid = [];
      ws.eachRow({ includeEmpty: true }, (row, n) => {
        const cells = [];
        for (let c = 1; c <= ws.columnCount; c++) cells.push(cellText(row.getCell(c).value));
        grid[n - 1] = cells;
      });
      return { name: ws.name, grid: tidy(Array.from(grid, (r) => r || [])) };
    })
    .filter((s) => s.grid.length);
}

// ---- Recognising columns -------------------------------------------------------------

const isNumberish = (t) => /^[-$€£\s]*[\d,]*\.?\d+\s*$/.test(t || '');

/**
 * The row with the column titles: of the top 25 rows with 2+ cells that are mostly words,
 * the one with the most titles we know (the first, when equal). Exported lists often start
 * with a block about the project ("Project: | Battery board").
 */
export function findHeaderRow(grid) {
  let best = -1;
  let most = 0;
  for (let r = 0; r < Math.min(25, grid.length); r++) {
    const cells = grid[r].filter(Boolean);
    if (cells.length < 2 || cells.filter((c) => !isNumberish(c) && !/^https?:/i.test(c)).length < Math.ceil(cells.length * 0.7)) continue;
    const known = cells.filter((c) => c.length <= 40 && PATTERNS.some(([, ...ps]) => ps.some((p) => p.test(c)))).length;
    if (known > most) (best = r), (most = known);
  }
  return best;
}

// Distributors, by the name in a column title or by the style of their part numbers.
const DISTRIBUTORS = [
  { name: 'Digi-Key', title: /digi-?\s*key/i, number: /-ND$/i },
  { name: 'Mouser', title: /mouser/i },
  { name: 'McMaster-Carr', title: /mcmaster/i, number: /^\d{4,5}[A-Z]\d{1,4}$/ },
  { name: 'Newark', title: /newark/i },
  { name: 'LCSC', title: /lcsc/i },
];
const byNumber = (n) => DISTRIBUTORS.find((d) => d.number?.test(n))?.name || '';

// Header patterns per field, most specific first. Keys starting with "_" aren't fields on the
// form: '_total' is a line-total column, the others help work out the name, quantity and notes.
const NOT_TOTAL = /total|extended|subtotal|sum|amount|ext\b/i;
const MAKERS_NUMBER = /\b(mfr|mfg|manufacturer|maker)('?s)?\.?\s*(#|no\b|num|part|product|p\/?n\b)|\bmpn\b/i;
const DESIGNATOR = /designator|\bref\.?\s*des/i;
const FILE_NAME = /file\s*name/i; // PDM: only when nothing better names the part
const PATTERNS = [
  ['part_number',
    /(digi-?\s*key|mouser|mcmaster(-carr)?|newark|lcsc)\s*(#|no\b|num|part|p\/?n\b|sku)/i,
    /(supplier|vendor|distributor|seller)\s*(#|no\b|num|part|p\/?n\b|sku)/i,
    /part\s*(#|no\.?\b|num(ber)?)/i,
    /\bsku\b|catalog|cat\.?\s*#|product\s*(#|code|id)/i,
    /item\s*(#|no\.?\b|num)/i,
    MAKERS_NUMBER],
  ['_mpn', MAKERS_NUMBER],
  ['_maker', /^\s*(mfr|mfg|manufacturer|maker|brand)\.?(\s*name)?\s*\d*\s*$/i],
  ['_refs', DESIGNATOR, /^\s*references?\s*$/i],
  ['_footprint', /footprint/i],
  ['_dnp', /\bdn[pifm]\b|(do\s*not|not)\s*(fit|populate|place|install|mount)/i, /^\s*(fitted|populated?|mounted)\s*$/i],
  ['_value', /^\s*(comment|value)\s*$/i, /^\s*(name|design\s*item\s*id|lib\s*ref)\s*$/i],
  ['quantity', /^\s*(qty|quan|quantity|count|#\s*needed|how many|amount needed)\b/i, /\bqty\b|quantity/i, /ref(erence)?\.?\s*count/i],
  ['_total', /^(line\s*)?total|extended|^\s*ext\b|subtotal|line\s*(cost|price|amount)|total\s*(cost|price)/i],
  ['unit_price', /unit\s*(price|cost)|price\s*(each|per|\/)|cost\s*(each|per|\/)|\beach\b|^\s*(price|cost)\s*$/i, /price|cost/i],
  ['vendor', /vendor|supplier|seller|\bstore\b|distributor|where to buy|company/i],
  ['product_link', /link|url|website|web\s*page/i],
  ['notes', /note|comment|remark|spec|detail/i],
  ['item_name', /^\s*(part|item|product|component)\s*(name)?\s*$/i, /name|title/i, /desc(ription)?/i, /part|item|product|component|what/i, FILE_NAME],
];
// Titles that look right for a field but hold something else.
const NOT_FOR = {
  part_number: /customer/i,
  quantity: /avail|stock|back\s*order|on\s*hand|minimum/i,
  unit_price: NOT_TOTAL,
  vendor: /link|url|site|stock|currency|part|#/i, // "Vendor Website" holds links
};

/** A column that only numbers the rows (1, 2, 3 or 1.1, 1.2): SolidWorks' "ITEM NO.". */
const isRowCounter = (rows, i) => {
  const values = rows.map((r) => r.cells[i]).filter(Boolean);
  return values.length > 0 && /^1(\.0)?$/.test(values[0]) && values.every((v) => /^\d{1,3}(\.\d{1,3})*$/.test(v));
};

/**
 * Which column holds each field. A distributor's own part number first (it's what the part is
 * bought with), then exact label matches (a downloaded template), then the patterns above.
 * Each column is used once. `rows` (optional) tells a part number from a row counter.
 */
export function guessMapping(headers, fields, rows = []) {
  const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s*\*$/, '');
  const used = new Set();
  const map = {};
  const take = (key, i) => {
    if (i < 0 || used.has(i) || key in map) return;
    map[key] = i;
    used.add(i);
  };
  const has = new Set(fields.map((f) => f.key));
  const labels = new Set(fields.map((f) => norm(f.label)));
  if (has.has('part_number')) {
    const [, ...ps] = PATTERNS[0];
    for (const p of ps.slice(0, 2)) take('part_number', headers.findIndex((h) => p.test(h || '') && !labels.has(norm(h))));
  }
  for (const f of fields) take(f.key, headers.findIndex((h, i) => !used.has(i) && norm(h) === norm(f.label)));
  // A circuit board's list: "Comment" is the part's value (100nF), not a note.
  const board = headers.some((h) => DESIGNATOR.test(h || '')) ||
    (headers.some((h) => /^\s*references?\s*$/i.test(h || '')) && headers.some((h) => /footprint|^\s*value\s*$/i.test(h || '')));
  for (const [key, ...patterns] of PATTERNS) {
    if (!key.startsWith('_') && !has.has(key)) continue;
    if (['_refs', '_footprint', '_value'].includes(key) && !board) continue;
    for (const p of patterns) {
      const i = headers.findIndex(
        (h, n) =>
          !used.has(n) && p.test(h || '') &&
          !NOT_FOR[key]?.test(h) &&
          !(key === 'part_number' && ((p !== MAKERS_NUMBER && MAKERS_NUMBER.test(h)) || isRowCounter(rows, n))) &&
          !(key === 'item_name' && (/#|\bno\b|num/i.test(h) || (/file\s*name/i.test(h) && p !== FILE_NAME)))
      );
      if (i >= 0) {
        take(key, i);
        break;
      }
    }
  }
  return map;
}

/** No column titles: guess from the first row's values (text = name, money = price, small whole number = quantity). */
export function guessByContent(row = [], fields) {
  const has = new Set(fields.map((f) => f.key));
  const map = {};
  row.forEach((v, i) => {
    if (!('part_number' in map) && has.has('part_number') && byNumber(v)) map.part_number = i;
    else if (!('item_name' in map) && v && toMoney(v) === null && !/^https?:/i.test(v)) map.item_name = i;
    else if (!('quantity' in map) && /^\d{1,4}$/.test(v)) map.quantity = i;
    else if (!('unit_price' in map) && toMoney(v) !== null) map.unit_price = i;
    else if (!('product_link' in map) && /^https?:/i.test(v) && has.has('product_link')) map.product_link = i;
  });
  return map;
}

// ---- Rows → items ----------------------------------------------------------------------

/** "$1,234.50" → 1234.5; "" or words → null. */
export function toMoney(text) {
  let t = String(text ?? '')
    .replace(/\b(usd|us|cad|eur|gbp)\b/gi, '') // "US$24.90", "24.90 USD"
    .replace(/[$€£\s]/g, '')
    .replace(/^\((.*)\)$/, '-$1');
  // "12,50" or "1.234,50": a comma decimal point. "1,234" stays one thousand two hundred and thirty-four.
  if (/^-?\d+,\d{1,2}$/.test(t) || /^-?\d{1,3}(\.\d{3})+,\d{1,4}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  t = t.replace(/,/g, '');
  return /^-?\d*\.?\d+$/.test(t) ? Number(t) : null;
}
const toQty = (text) => {
  const m = String(text ?? '').replace(/,/g, '').match(/-?\d*\.?\d+/);
  return m ? Number(m[0]) : null;
};
const round = (n, places) => Number(n.toFixed(places));
/** "R1, R2, R5" → 3, "C1-C4" → 4. */
export function countDesignators(text) {
  const parts = String(text ?? '').replace(/\s*[-–]\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
  return parts.reduce((n, p) => {
    const range = p.match(/^([A-Z]+)(\d+)-\1(\d+)$/i);
    return n + (range && Number(range[3]) > Number(range[2]) ? Number(range[3]) - Number(range[2]) + 1 : 1);
  }, 0);
}

// "Do not populate / install / fit / mount": the board has a place for the part, but it stays empty.
const DNP_WORDS = /(^|[\s,;(/_])DN[PIFM]($|[\s,;)/_])/;
const DNP_PHRASE = /\bdo not (fit|populate|place|install|mount)\b|\bnot (fitted|populated|mounted)\b/i;
/** Is this row a part to leave off? `title` is the title of the "do not fit" column, if there is one. */
function leftOff(row, flag, title) {
  if (row.cells.some((c) => DNP_WORDS.test(c || '') || DNP_PHRASE.test(c || ''))) return true;
  if (/^\s*(fitted|populated?|mounted)\s*$/i.test(title || '')) return /^(n|no|false|0)$/i.test(flag);
  return /^(y|yes|true|1|x)$/i.test(flag);
}

const TOTAL_ROW = /^\s*(sub\s*-?\s*|grand\s*)?total(\s+(parts?|items?|components?|qty|quantity|cost|price))?\s*:?\s*$/i;
const SUMMARY_ROW = /^\s*(sub\s*-?\s*total|grand\s*total|total|shipping|tax|sales tax|discount|handling)\b/i;

/**
 * Rows → items for the form: { data, item_name, unit_price, … } with text values,
 * plus the rows skipped and why. A row needs a name or a part number. One with no price
 * (or $0, which exports write for "not known") has no unit_price: it's filled in on the form.
 *
 * Options: `headers` (the column titles), `sets` (how many boards or assemblies: quantities are
 * multiplied by it), `ticks` (Map of row number → true / false, chosen by hand).
 * `found` is every part with its row number, { row, item, dnp, on }; `items` are those that are on.
 * Parts marked "do not fit" start off.
 */
export function toItems(rows, mapping, fields, config = {}, { headers = [], sets = 1, ticks = new Map() } = {}) {
  const found = [];
  const skipped = [];
  const col = (key) => (mapping[key] === undefined || mapping[key] < 0 ? -1 : mapping[key]);
  const cell = (row, key) => (col(key) < 0 ? '' : String(row.cells[col(key)] ?? '').trim());
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const titled = DISTRIBUTORS.find((d) => d.title.test(headers[col('part_number')] || ''))?.name || '';
  const titles = headers.map((h) => String(h ?? '').trim()).filter(Boolean).join('\t');
  for (const row of rows) {
    const filled = row.cells.map((c) => String(c ?? '').trim()).filter(Boolean);
    if (!filled.length) continue; // blank
    if (filled.length > 1 && filled.join('\t') === titles) {
      skipped.push({ row: row.n, reason: 'The column titles again' });
      continue;
    }
    let number = cell(row, 'part_number');
    const mpn = cell(row, '_mpn');
    const value = cell(row, '_value').replace(/^DN[PIFM]$/, ''); // a mark, not a value
    const written = cell(row, 'item_name').replace(/\.sld(prt|asm)$/i, '');
    // "100nF, Capacitor": a board's list keeps the value apart from the description.
    const named = value && !written.toLowerCase().includes(value.toLowerCase()) ? [value, written].filter(Boolean).join(', ') : written;
    const name = named || number || mpn;
    const vendor = cell(row, 'vendor') || (number && titled) || byNumber(number || named);
    if (!number) number = mpn || (byNumber(named) ? named : '');
    const qtyText = cell(row, 'quantity');
    const refs = cell(row, '_refs');
    const dnp = leftOff(row, cell(row, '_dnp'), headers[col('_dnp')]);
    let qty = qtyText !== '' ? (countDesignators(qtyText) > 1 && /^[A-Z]+\d/.test(qtyText) ? countDesignators(qtyText) : toQty(qtyText)) : refs ? countDesignators(refs) : 1;
    if (dnp && !(qty > 0)) qty = countDesignators(refs) || 1; // often listed with a quantity of 0
    let price = toMoney(cell(row, 'unit_price'));
    const total = toMoney(cell(row, '_total'));
    if (!written && SUMMARY_ROW.test(filled.join(' '))) {
      skipped.push({ row: row.n, reason: 'Looks like a total or shipping line' });
      continue;
    }
    if (TOTAL_ROW.test(name) || (SUMMARY_ROW.test(name) && !qtyText)) {
      skipped.push({ row: row.n, reason: `"${name}" looks like a total or shipping line` });
      continue;
    }
    if (!name) {
      skipped.push({ row: row.n, reason: 'No part name' });
      continue;
    }
    if (name === TEMPLATE_EXAMPLE.item_name) {
      skipped.push({ row: row.n, reason: 'The template\'s example row' });
      continue;
    }
    if (filled.length === 1 && Object.keys(mapping).length >= 3) {
      skipped.push({ row: row.n, reason: `"${name}" looks like a heading: nothing else is in its row` });
      continue;
    }
    if (qty === null || qty <= 0) {
      skipped.push({ row: row.n, reason: `${name}: the quantity "${qtyText}" isn't a number above 0` });
      continue;
    }
    if (!price && total) price = total / qty;
    if (price < 0) {
      skipped.push({ row: row.n, reason: `${name}: the price is below 0` });
      continue;
    }
    qty *= sets;
    // What the buyer needs and the form has no box for goes in the notes.
    const maker = cell(row, '_maker');
    const notes = [
      cell(row, 'notes'),
      mpn && !same(mpn, number) ? `Maker's part number: ${mpn}${maker ? ` (${maker})` : ''}` : maker ? `Maker: ${maker}` : '',
      !number && cell(row, '_footprint') ? `Footprint: ${cell(row, '_footprint')}` : '',
    ].filter(Boolean).join('; ');
    const worked = { item_name: name, vendor, part_number: number, notes, quantity: String(round(qty, 4)), unit_price: price ? String(round(price, 4)) : '' };
    const item = { data: {} };
    for (const f of fields) {
      let v = f.key in worked ? worked[f.key] : cell(row, f.key);
      if (v && f.type === 'select') {
        // Dropdown answers must be one of its options (matched ignoring case).
        v = fieldOptions(f, config).find((o) => o.toLowerCase() === v.toLowerCase()) || '';
      } else if (v && f.type === 'yesno') {
        v = /^(y|yes|true|1|x)$/i.test(v) ? 'Yes' : /^(n|no|false|0)$/i.test(v) ? 'No' : '';
      } else if (v && f.type === 'number' && !['quantity', 'unit_price'].includes(f.key)) {
        const n = toMoney(v);
        v = n === null ? '' : String(n);
      } else if (f.type === 'url' && v) {
        // A linked cell reads "digikey (https://…)": keep the address.
        const url = v.match(/https?:\/\/[^\s)]+/i)?.[0];
        v = url || (/^www\.|^[\w-]+(\.[\w-]+)+\//i.test(v) ? `https://${v}` : '');
      }
      if (f.maxLength && v.length > Number(f.maxLength)) v = v.slice(0, Number(f.maxLength));
      if (v === '') continue;
      if (f.builtin) item[f.key] = v;
      else item.data[f.key] = v;
    }
    found.push({ row: row.n, item, dnp, on: ticks.get(row.n) ?? !dnp });
  }
  return { items: found.filter((x) => x.on).map((x) => x.item), skipped, found };
}

/** Items grouped by vendor (case-insensitive), in the order they first appear. '' = no vendor. */
export function byVendor(items) {
  const groups = new Map();
  for (const item of items) {
    const v = String(item.vendor || '').trim();
    const k = v.toLowerCase();
    if (!groups.has(k)) groups.set(k, { vendor: v, items: [] });
    groups.get(k).items.push(item);
  }
  return [...groups.values()];
}

// ---- Template --------------------------------------------------------------------------

/** The template's example row (left out if someone forgets to delete it). */
export const TEMPLATE_EXAMPLE = {
  item_name: 'M5 x 12 socket head screw (pack of 50)', vendor: 'McMaster-Carr', part_number: '91292A126',
  quantity: 2, unit_price: 9.87, product_link: 'https://www.mcmaster.com/91292A126', notes: 'Stainless',
};

/** An .xlsx whose headers match this team's item fields, with one example row. */
export async function downloadItemTemplate(config) {
  const fields = importableFields(config);
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Parts', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = fields.map((f) => ({
    header: f.label,
    key: f.key,
    width: f.key === 'item_name' ? 34 : f.type === 'url' ? 40 : f.key === 'notes' ? 30 : Math.max(12, f.label.length + 4),
  }));
  ws.addRow(Object.fromEntries(fields.map((f) => [f.key, TEMPLATE_EXAMPLE[f.key] ?? null])));
  const price = fields.findIndex((f) => f.key === 'unit_price');
  if (price >= 0) ws.getColumn(price + 1).numFmt = '"$"#,##0.00';
  ws.getRow(1).eachCell((c, n) => {
    const f = fields[n - 1];
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: f && ['item_name', 'unit_price'].includes(f.key) ? 'FFF26B1D' : 'FF0B2545' } };
  });
  ws.getRow(2).font = { italic: true, color: { argb: 'FF5D6D7E' } };
  const notes = wb.addWorksheet('How to use');
  notes.getColumn(1).width = 100;
  [
    'One row per part. The orange columns matter most: the part name and its price (each). Leave a price blank if you don\'t know it yet: you fill it in on the form before submitting.',
    'Quantity is 1 when left blank. A "Total" column works too: the price each is worked out from it.',
    "Replace the grey example row with your parts (it's left out if you forget). Extra columns are fine; you pick which is which when importing.",
    'Then: New Request → Import items… → choose this file. Fill in anything else on the form afterwards.',
  ].forEach((t) => notes.addRow([t]));
  const buffer = await wb.xlsx.writeBuffer();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = `${String(config.teamName || 'Solar Gators').replace(/[^A-Za-z0-9]+/g, '_')}_parts_list_template.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
