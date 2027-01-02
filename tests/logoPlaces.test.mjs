/**
 * No forgotten place: wherever the site shows a vendor, a sponsor or a funding source by name, or lets someone type one, it has the
 * company's tile (vendorTile, companyName) or the names while typing (suggestNames). A place without is written down below, with why.
 *
 *   node tests/logoPlaces.test.mjs
 *
 * Failed? In a list, a heading or a table cell write the name with companyName(name) from shared/look.js; after an input call
 * suggestNames(input, { kinds }). Only when a picture can't or shouldn't stand there, add the line to LEFT_OUT.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const files = execFileSync('git', ['ls-files', '*.js'], { cwd: fileURLToPath(ROOT), encoding: 'utf8' }).split('\n')
  .filter((f) => /^(orders|shared|hub|sgaa|account|projects|events|inventory|people|finances|sponsors|admin|inbox)\//.test(f) && !/\/vendor\/|fake/.test(f));

/** A vendor's name in what is drawn, and a box to type one. */
const VENDOR = [/\besc\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*?\b(vendors?|supplier|vendorOf)\b/, /name="(vendor|supplier)"|id="f-vendor"|input\('vendor'/];
/** The pages that have sponsors or funding sources at hand; there every name that is drawn counts. */
const MONEY = ['financeFlow', 'financeMonths', 'financeSeason', 'financeSource', 'financeSources', 'finances', 'newSeason', 'sponsorCard', 'sponsorMoney', 'sponsors'].map((f) => `orders/js/views/${f}.js`);
const NAME = [/\besc\((?:c|card|f|x|latest|fund|source|d|s)\.(?:name|source)\b(?! \?)/, /sourceLink\(/];
const HAS = /vendorTile\(|companyName\(|suggestNames\(|kindTile\('sponsors'/;

/** [file, a piece of the line, why there is no picture] */
const LEFT_OUT = [
  // the tile stands in the same row or heading, drawn by the line beside it
  ['requestRows.js', 'from ${vendor}', 'a row of requests: its tile is in front (row, requestCard)'],
  ['views/home.js', "r.vendors.join(', '), mine(r)", 'the same rows'],
  ['views/home.js', "line: esc(r.vendors.join(', '))", 'the same rows'],
  ['treasurer.js', "const line = [esc(r.vendors.join(', '))", 'the same rows'],
  ['treasurer.js', "x.r.paid_by_name || 'Someone'", 'the same rows'],
  ['treasurer.js', '${tile(vendor, rows)}', 'tile() on the same line is vendorTile'],
  ['requestDetail.js', 'class="here-items"', 'the heading over the items; the tile is at the top of the page'],
  ['requestDetail.js', '<h2 class="os-label">Items (', 'the same'],
  ['sponsors.js', 'class="sp-now-name"', 'Follow up now: the line above'],
  ['sponsors.js', 'sub.length ? `<span class="sp-who-sub">', 'All sponsors and Ask again: the line above'],
  ['sponsorCard.js', 'class="sp-crumb', 'the way back; the tile is in the heading under it'],
  ['sponsorCard.js', '<h1 ', 'the line above'],
  ['sponsorCard.js', 'as "${esc(c.name)}"', 'the same sponsor in another season, under the page with its tile'],
  ['sponsorCard.js', '.map(({ c }) =>', 'the same'],
  // boxes to type in: names while typing are added once the box is on the page
  ['requestForm.js', 'id="f-vendor"', 'suggestNames(vendorInput)'],
  ['financeAdd.js', 'id="ap-vendor"', 'suggestNames in onOpen'],
  ['inventory/item.js', 'id="s-sup"', 'suggestNames in onOpen'],
  ['inventory/itemForm.js', 'id="i-sup"', 'suggestNames(form.supplier)'],
  // the browser's own menus can't show pictures
  ['financeSeason.js', 'id="lm-from"', 'a <select>'],
  ['sponsorMoney.js', 'id="sm-fund"', 'a <select>'],
  // a name in the middle of a sentence
  ['financeFlow.js', 'Never came in:', 'a sentence'],
  ['financeMonths.js', 'const toSource', 'a sentence, in the month that was pressed'],
  ['financeSeason.js', "'in donated parts ' : ''}from", 'a sentence'],
  ['financeSeason.js', '<strong>Still owed</strong>', 'a sentence'],
  ['financeSources.js', '<select id="mi-from"', 'the choices of a plain list have no pictures'],
  ['restock.js', 'esc(m.supplier)', 'a sentence'],
  ['itemImportDialog.js', 'const who = differs', 'a sentence; the table above it has the tiles'],
  ['itemImportDialog.js', 'items are saved as a separate draft', 'the same'],
  ['itemImportDialog.js', '<strong>This list has', 'the same'],
  ['osInbox.js', 'class="os-inbox-what"', 'a sentence'],
  ['requestForm.js', 'These items are from', 'a sentence'],
  ['requestForm.js', '.map((d) => `${esc(d.vendor)}', 'a sentence'],
];
/** Rows of requests that don't write the vendor's name but have its picture: the search above can't find these when it goes. */
const ROWS = [
  ['orders/js/requestRows.js', 'class="oj-main"', "tile = vendorTile(r.vendors[0])"],
  ['orders/js/views/requestList.js', "c.key !== 'title'", 'vendorTile(r.vendors[0]'],
  ['orders/js/views/inventory/shelf.js', 'const orderRow', 'shopTile(o.vendor)'],
  ['orders/js/views/people.js', "esc(r.title || 'Untitled request')", 'vendorTile(r.vendor'],
];
/** Said to a screen reader, or a tip: nothing is drawn there. */
const UNSEEN = /(aria-label|title|data-crumb|placeholder)="[^"]*"/g;

const problems = [], used = new Set();
for (const file of files) {
  if (/shared\/(look|logos|logo-files)\.js$|suggestNames\.js$|logoWindow\.js$|adminLogos\.js$/.test(file)) continue;   // the pieces themselves
  const text = readFileSync(new URL(file, ROOT), 'utf8');
  if (!MONEY.includes(file) && /\.listFunds\(|\.listSponsorCards\(/.test(text)) problems.push(`${file} reads sponsors or funding: add it to MONEY here, and look at its names.`);
  text.split(/\r?\n/).forEach((whole, i) => {
    const line = whole.replace(UNSEEN, '');
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    if (![...VENDOR, ...(MONEY.includes(file) ? NAME : [])].some((re) => re.test(line))) return;
    const out = LEFT_OUT.findIndex(([f, piece]) => file.endsWith(f) && line.includes(piece));
    if (out >= 0) used.add(out);
    else if (!HAS.test(line)) problems.push(`${file}:${i + 1}  ${line.trim().slice(0, 170)}`);
  });
}
LEFT_OUT.forEach(([f, piece], i) => used.has(i) || problems.push(`LEFT_OUT: "${piece}" isn't in ${f} any more. Take it out of the list.`));
for (const [file, row, tile] of ROWS) {
  const text = readFileSync(new URL(file, ROOT), 'utf8');
  if (!text.includes(row) || !text.includes(tile)) problems.push(`${file}: its rows of requests have no vendor's picture (${tile}).`);
}
console.log('Logos in every place');
assert.deepEqual(problems, [], `A company's name without its picture:\n  ${problems.join('\n  ')}`);
console.log(`  ✓ every vendor, sponsor and funding source has its picture, or is one of the ${LEFT_OUT.length} places left out on purpose\n\n1 passed`);
