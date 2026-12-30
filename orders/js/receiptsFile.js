/**
 * "All receipts" of a competition (172): one PDF for the department, with the list of purchases and then every receipt on its own page.
 * Written here, byte by byte, so no library is needed: a PDF takes JPEG pictures as they are, and Helvetica is in every reader.
 *
 *   receiptsFile({ trip, season, purchases, links })   makes it and saves it. → { missed: the receipts it couldn't read }
 *   listPages(…), pdfBytes(pages)                      the parts, tested in Node (tests/tripPages.test.mjs)
 */
import { fmtMoney, fmtDate } from './ui.js';
import { sumOf, owedTo, tripDays } from './trips.js';

const W = 612, H = 792, M = 40;   // a letter page, in points
// Helvetica's own letter widths (thousandths), from the space to the tilde
const WIDTHS = '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584'.split(' ').map(Number);
const LIKE = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '→': '->', '•': '-', '\u00a0': ' ' };
/** Only the letters the font has; the rest as near as it gets. */
export const plainLetters = (s) => [...String(s ?? '').normalize('NFC').replace(/[’‘“”–—…→•\u00a0]/g, (c) => LIKE[c])].map((c) => (c.codePointAt(0) >= 32 && c.codePointAt(0) <= 255 && !(c.codePointAt(0) >= 127 && c.codePointAt(0) < 160) ? c : /\s/.test(c) ? ' ' : '?')).join('');
export const widthOf = (s, size) => [...plainLetters(s)].reduce((w, c) => w + (WIDTHS[c.charCodeAt(0) - 32] ?? 556), 0) * size / 1000;
/** Cut to fit, with dots. */
export function fitted(s, size, width) {
  let t = plainLetters(s);
  if (widthOf(t, size) <= width) return t;
  while (t && widthOf(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

const COLS = [['#', 22], ['Bought on', 62], ['Who', 98], ['What', 138], ['Shop', 82], ['Receipt', 70], ['Amount', 60]];
/** The list as pages of { texts: [{ x, y, size, bold, text }], lines: [[x1, y, x2]] }. rows: { purchase, said }. */
export function listPages({ trip, season, rows }) {
  const pages = [];
  let page, y;
  const put = (x, text, { size = 9, bold = false } = {}) => page.texts.push({ x, y, size, bold, text: plainLetters(text) });
  const right = (x, text, o = {}) => put(x - widthOf(text, o.size || 9) * (o.bold ? 1.06 : 1), text, o);   // (bold letters are a little wider)
  const line = (x1 = M, x2 = W - M) => page.lines.push([x1, y, x2]);
  const next = (head = true) => {
    page = { texts: [], lines: [] };
    pages.push(page);
    y = H - M - 12;
    if (head) header();
  };
  const header = () => {
    let x = M;
    for (const [name, w] of COLS) {
      if (name === 'Amount') right(W - M, name, { bold: true });
      else put(x, name, { bold: true });
      x += w;
    }
    y -= 6; line(); y -= 13;
  };
  next(false);
  put(M, `${trip.name}: what the team bought`, { size: 17, bold: true });
  y -= 18;
  put(M, `Solar Gators, season ${season}. ${tripDays(trip.starts_on, trip.ends_on)}. Budget category: ${trip.category}.`, { size: 10 });
  y -= 28;
  header();
  for (const [n, { purchase: p, said }] of rows.entries()) {
    if (y < M + 20) next();
    let x = M;
    const cells = [String(n + 1), fmtDate(p.paid_on), p.name, p.what, p.shop, said];
    cells.forEach((c, i) => { put(x, fitted(c, 9, COLS[i][1] - 6)); x += COLS[i][1]; });
    right(W - M, fmtMoney(p.amount));
    y -= 15;
  }
  const list = rows.map((r) => r.purchase);
  const sums = [['Total', sumOf(list)], ['Paid with the team card', sumOf(list.filter((p) => p.team_card))], ['Paid by people themselves', sumOf(list.filter((p) => !p.team_card))]];
  const people = owedTo(list);
  if (y < M + 60) next(false);
  y += 6; line(); y -= 14;
  sums.forEach(([name, n], i) => { put(M, name, { bold: !i }); right(W - M, fmtMoney(n), { bold: !i }); y -= 15; });
  if (people.length) {
    if (y < M + 60) next(false);
    y -= 12;
    put(M, 'Still owed to', { size: 11, bold: true });
    y -= 17;
    for (const x of people) {
      if (y < M + 10) next(false);
      put(M, `${x.name}, ${x.ready.length + x.missing.length} purchase${x.ready.length + x.missing.length === 1 ? '' : 's'}`);
      right(W - M, fmtMoney(x.amount + x.missingAmount));
      y -= 15;
    }
  }
  return pages;
}
/** A receipt's page: what it's for on top, the picture as large as fits. */
export function receiptPage({ n, of, purchase: p, image }) {
  const top = H - M - 12, room = { w: W - 2 * M, h: H - 2 * M - 48 };
  const k = Math.min(room.w / image.width, room.h / image.height, 1.5);
  const w = image.width * k, h = image.height * k;
  return { texts: [{ x: M, y: top, size: 12, bold: true, text: fitted(`${n}. ${p.what || 'Purchase'}, ${fmtMoney(p.amount)}`, 11, room.w) },
    { x: M, y: top - 16, size: 9, text: fitted([p.name, p.shop, fmtDate(p.paid_on), p.team_card ? 'team card' : '', of].filter(Boolean).join(', '), 9, room.w) }], lines: [],
  image: { ...image, x: M + (room.w - w) / 2, y: top - 32 - h, w, h } };
}

const latin = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const inText = (s) => s.replace(/[\\()]/g, '\\$&');
const f = (n) => Number(n.toFixed(2));
/** pages: [{ texts, lines, image?: { bytes: a JPEG, width, height, x, y, w, h } }] → the PDF's bytes. */
export function pdfBytes(pages, title = 'Receipts') {
  const parts = [], at = [];
  let size = 0;
  const add = (b) => { const bytes = typeof b === 'string' ? latin(b) : b; parts.push(bytes); size += bytes.length; };
  const object = (n, ...body) => { at[n] = size; add(`${n} 0 obj\n`); body.forEach(add); add('\nendobj\n'); };
  const idOf = (i) => 6 + i * 3;   // a page, its words, its picture
  add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${idOf(i)} 0 R`).join(' ')}] >>`);
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  object(5, `<< /Title (${inText(plainLetters(title))}) >>`);
  pages.forEach((p, i) => {
    const id = idOf(i), im = p.image;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${id + 1} 0 R /Resources << /Font << /R 3 0 R /B 4 0 R >>${im ? ` /XObject << /I ${id + 2} 0 R >>` : ''} >> >>`);
    const says = [...p.lines.map(([x1, y, x2]) => `0.6 w 0.7 G ${f(x1)} ${f(y)} m ${f(x2)} ${f(y)} l S`),
      ...p.texts.map((t) => `BT /${t.bold ? 'B' : 'R'} ${t.size} Tf ${f(t.x)} ${f(t.y)} Td (${inText(t.text)}) Tj ET`),
      ...(im ? [`q ${f(im.w)} 0 0 ${f(im.h)} ${f(im.x)} ${f(im.y)} cm /I Do Q`] : [])].join('\n');
    object(id + 1, `<< /Length ${says.length} >>\nstream\n${says}\nendstream`);
    if (im) object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`, im.bytes, '\nendstream');
    else object(id + 2, 'null');
  });
  const start = size, count = idOf(pages.length);
  add(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let n = 0;
  for (const p of parts) (out.set(p, n), n += p.length);
  return out;
}

/** Any picture the browser can show, as a JPEG with plain colors. */
async function asJpeg(blob) {
  const bitmap = await createImageBitmap(blob);
  const k = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const out = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.82));
  return { bytes: new Uint8Array(await out.arrayBuffer()), width: canvas.width, height: canvas.height };
}
function save(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
const fileName = (s) => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');

export async function receiptsFile({ trip, season, purchases, links }) {
  const rows = [], shots = [], beside = [], missed = [];
  for (const [i, purchase] of purchases.entries()) {
    const said = [];
    for (const [k, r] of purchase.receipts.entries()) {
      const of = purchase.receipts.length > 1 ? `receipt ${k + 1} of ${purchase.receipts.length}` : '';
      try {
        const res = await fetch(links.get(r.path));
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (r.mime === 'application/pdf' || /\.pdf$/i.test(r.file_name)) {
          beside.push([blob, `${fileName(trip.name)}-receipt-${i + 1}${purchase.receipts.length > 1 ? `-${k + 1}` : ''}.pdf`]);
          said.push('own file');
        } else {
          shots.push({ n: i + 1, of, purchase, image: await asJpeg(blob) });
          said.push('yes');
        }
      } catch (err) {
        console.error(err);
        missed.push(r);
        said.push('not read');
      }
    }
    rows.push({ purchase, said: [...new Set(said)].join(', ') || 'none' });
  }
  const pages = [...listPages({ trip, season, rows }), ...shots.map(receiptPage)];
  save(new Blob([pdfBytes(pages, `${trip.name}: receipts`)], { type: 'application/pdf' }), `${fileName(trip.name)}-receipts.pdf`);
  for (const [blob, name] of beside) save(blob, name);
  return { missed };
}
