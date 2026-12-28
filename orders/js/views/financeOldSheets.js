/**
 * Finances → ⋯ → "Download old custom sheets (.xlsx)". The free-form sheets (migration 014) are no longer shown anywhere;
 * what was saved in them stays in the database, and this gives all of it back as one workbook: a tab per sheet, calculated
 * columns worked out (js/financeCalc.js), and the files that were attached to rows. Offered only when some sheet has rows.
 */
import { api } from '../api.js';
import { todayISO } from '../ui.js';
import { requestFields } from '../formFields.js';
import { workflowSettings } from '../workflow.js';
import { loadExcelJS } from '../excel.js';
import { requestDetails, isNumeric, isMoney, toNumber, computeRows, runningTotals, tabName } from '../financeCalc.js';

export async function downloadOldSheets(config) {
  const sheets = await api.listFinanceSheets();
  const data = new Map();
  for (const sheet of sheets) data.set(sheet.id, { sheet, rows: await api.listFinanceRows(sheet.id) });
  const uses = (types) => sheets.some((s) => (s.columns || []).some((c) => types.includes(c.type)));
  const requests = uses(['request', 'orders', 'reqinfo']) ? await api.listRequests(null) : [];
  const fileCounts = await api.attachmentCounts('finance');
  const ctx = { requests, season: config.season, budgets: workflowSettings(config).budgets, sheets: data, details: requestDetails(requestFields(config)) };

  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const taken = new Set(['attached files']);
  const files = [];
  const head = (ws) => ws.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2545' } };
  });
  for (const { sheet, rows } of data.values()) {
    if (!rows.length) continue;
    const columns = sheet.columns || [];
    const values = computeRows(columns, rows, ctx);
    const running = runningTotals(columns, rows, values);
    const name = tabName(sheet.name, taken);
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    // typed under a column that was deleted since: still in the row, so it comes along
    const known = new Set(columns.map((c) => c.key));
    const extra = [...new Set(rows.flatMap((r) => Object.keys(r.data || {}).filter((k) => !known.has(k) && String(r.data[k] ?? '') !== '')))]
      .map((key, i) => ({ key, label: `Deleted column ${i + 1}`, type: 'text' }));
    const all = [...columns, ...extra];
    ws.columns = all.map((c) => ({ header: c.label, key: c.key, width: c.type === 'text' ? 28 : 16 }));
    for (const [i, row] of rows.entries()) {
      ws.addRow(Object.fromEntries(all.map((c) => {
        const v = (c.type === 'running' ? running : values).get(row.id)?.[c.key] ?? '';
        if (isNumeric(c) && v === '') return [c.key, null];
        if (isNumeric(c) && (typeof v === 'number' || /^\(?-?[$\d.,\s()-]*\d[$\d.,\s()-]*$/.test(v))) return [c.key, toNumber(v)];   // words typed in an amount column stay words
        if (c.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return [c.key, new Date(`${v}T00:00:00Z`)];
        return [c.key, v];
      })));
      if (fileCounts[row.id]) for (const f of (await api.listAttachments('finance', row.id)) || []) files.push([name, i + 2, f.label || f.file_name || f.url, f.href ? { text: 'Open', hyperlink: f.href } : 'Not found', f.path ? 'Link works for one hour after this download' : 'Link']);
    }
    all.forEach((c, i) => {
      if (isMoney(c)) ws.getColumn(i + 1).numFmt = '"$"#,##0.00';
      if (c.type === 'date') ws.getColumn(i + 1).numFmt = 'mm/dd/yyyy';
    });
    head(ws);
  }
  if (files.length) {
    const ws = wb.addWorksheet('Attached files', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [['Sheet', 28], ['Row', 8], ['File', 44], ['Open it', 12], ['', 44]].map(([header, width]) => ({ header, width }));
    for (const f of files) ws.addRow(f);
    head(ws);
  }
  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Old_custom_sheets_${todayISO()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
