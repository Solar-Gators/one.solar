/**
 * Importing a parts list into a request (js/itemImport.js): pasted cells, CSV,
 * recognising columns, and turning rows into items.   node tests/itemImport.test.mjs
 */
import assert from 'node:assert/strict';
import { parsePasted, parseDelimited, findHeaderRow, guessMapping, guessByContent, countDesignators, readItemFile, toItems, toMoney, byVendor, importableFields, TEMPLATE_EXAMPLE } from '../orders/js/itemImport.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    process.exitCode = 1;
  }
}

// The default item fields (shipping is per request by default, so it isn't importable).
const config = {
  itemFields: [
    { key: 'item_name', label: 'Item name', type: 'text', builtin: true, required: true },
    { key: 'vendor', label: 'Vendor', type: 'text', builtin: true, required: true },
    { key: 'product_link', label: 'Product link', type: 'url', builtin: true },
    { key: 'part_number', label: 'Part number', type: 'text', builtin: true },
    { key: 'quantity', label: 'Quantity', type: 'number', builtin: true, required: true },
    { key: 'unit_price', label: 'Unit price', type: 'number', builtin: true, required: true },
    { key: 'shipping_cost', label: 'Shipping', type: 'number', builtin: true },
    { key: 'notes', label: 'Notes', type: 'textarea', builtin: true },
    { key: 'c_grade', label: 'Grade', type: 'select', options: ['A', 'B'] },
  ],
};
const fields = importableFields(config);
const rowsOf = (grid, header) => grid.slice(header + 1).map((cells, i) => ({ n: header + i + 2, cells }));
const pick = (items, key) => items.map((i) => i[key] ?? i.data[key]);

console.log('Importing a parts list');

test('fields: everything on the item form except whole-order shipping', () => {
  assert.deepEqual(fields.map((f) => f.key), ['item_name', 'vendor', 'product_link', 'part_number', 'quantity', 'unit_price', 'notes', 'c_grade']);
});

test('pasted cells from Excel / Google Sheets (tabs), and CSV with quotes', () => {
  assert.deepEqual(parsePasted('Part\tPrice\r\nBolt\t$1.50\r\n\r\n'), [['Part', 'Price'], ['Bolt', '$1.50']]);
  assert.deepEqual(parseDelimited('Part,Price,Notes\n"Bolt, M5","$1,234.50","say ""hi"""\n', ','), [['Part', 'Price', 'Notes'], ['Bolt, M5', '$1,234.50', 'say "hi"']]);
  assert.deepEqual(parsePasted('Part,Price\nNut,0.10'), [['Part', 'Price'], ['Nut', '0.10']]);
  // Excel's CSV with European number settings: semicolons, comma decimals.
  assert.deepEqual(parsePasted('Item;Qty;Price\nCable;2;1.234,50'), [['Item', 'Qty', 'Price'], ['Cable', '2', '1.234,50']]);
});

test('header row: skips a title line above the table; -1 when there are no headers', () => {
  assert.equal(findHeaderRow([['Battery box parts'], [], ['Qty', 'Description', 'Price']]), 2);
  assert.equal(findHeaderRow([['M5 bolt', '2', '1.50'], ['Nut', '4', '0.10']]), -1);
});

test('columns: a McMaster-Carr style cart', () => {
  const m = guessMapping(['Line', 'Quantity', 'Part Number', 'Description', 'Price Each', 'Total'], fields);
  assert.deepEqual(m, { quantity: 1, part_number: 2, item_name: 3, unit_price: 4, _total: 5 });
});

test('columns: a Digi-Key style export and a home-made list', () => {
  assert.deepEqual(
    guessMapping(['Index', 'Quantity', 'Part Number', 'Manufacturer Part Number', 'Description', 'Customer Reference', 'Unit Price', 'Extended Price'], fields),
    { quantity: 1, part_number: 2, _mpn: 3, item_name: 4, unit_price: 6, _total: 7 }
  );
  assert.deepEqual(guessMapping(['Part', 'Qty', 'Cost', 'Supplier', 'Link', 'Comments'], fields),
    { quantity: 1, unit_price: 2, vendor: 3, product_link: 4, notes: 5, item_name: 0 });
});

test('columns: the downloaded template matches by label exactly', () => {
  const m = guessMapping(fields.map((f) => f.label), fields);
  assert.deepEqual(m, Object.fromEntries(fields.map((f, i) => [f.key, i])));
});

test('columns: the team\'s old sheets ("Vendor Website" is the link), and linked cells keep their address', () => {
  const headers = ['Requester', 'Item Name', 'Quantity', 'Vendor Website', 'Gross Cost (Before Shipping)', 'Additional Info'];
  const m = guessMapping(headers, fields);
  assert.equal(m.product_link, 3);
  assert.equal(m.vendor, undefined);
  const { items } = toItems([{ n: 2, cells: ['Sam', 'Fuse', '2', 'digikey (https://www.digikey.com/p/1)', '$3', ''] }], m, fields, config);
  assert.equal(items[0].product_link, 'https://www.digikey.com/p/1');
});

test('items: prices with $ and commas, quantity 1 when blank, price from a line total, no price left blank', () => {
  const grid = [
    ['Part', 'Qty', 'Price', 'Total', 'Supplier', 'Link', 'Grade'],
    ['Carbon sheet', '', '$1,234.50', '', 'Rock West', 'www.rockwestcomposites.com/1', 'a'],
    ['Rivets', '3', '', '$4.50', 'McMaster', 'https://mcmaster.com/x', 'C'],
    ['', '', '', '', '', '', ''],
    ['Subtotal', '', '', '$1,239.00'],
    ['Shipping', '', '25'],
    ['Mystery part', '2', 'TBD'],
    ['', '1', '5'],
    ['Glue', 'two', '3'],
  ];
  const { items, skipped } = toItems(rowsOf(grid, 0), guessMapping(grid[0], fields), fields, config);
  assert.deepEqual(pick(items, 'item_name'), ['Carbon sheet', 'Rivets', 'Mystery part']);
  assert.deepEqual(pick(items, 'quantity'), ['1', '3', '2']);
  assert.deepEqual(pick(items, 'unit_price'), ['1234.5', '1.5', undefined]); // "TBD": to fill in on the form, never 0
  assert.deepEqual(pick(items, 'product_link'), ['https://www.rockwestcomposites.com/1', 'https://mcmaster.com/x', undefined]);
  assert.deepEqual(pick(items, 'c_grade'), ['A', undefined, undefined]); // dropdowns: only their options
  assert.deepEqual(skipped.map((s) => s.row), [5, 6, 8, 9]); // spreadsheet row numbers
  assert.match(skipped[2].reason, /No part name/);
  assert.match(skipped[3].reason, /quantity "two"/);
});

test('the template: its headers match exactly, and its example row is left out', () => {
  const headers = fields.map((f) => f.label);
  const example = fields.map((f) => String(TEMPLATE_EXAMPLE[f.key] ?? ''));
  const { items, skipped } = toItems([{ n: 2, cells: example }, { n: 3, cells: ['Real part', '', '', '', '1', '4'] }], guessMapping(headers, fields), fields, config);
  assert.deepEqual(pick(items, 'item_name'), ['Real part']);
  assert.match(skipped[0].reason, /example row/);
});

test('money: $, commas, accounting negatives', () => {
  assert.deepEqual([toMoney('$1,234.50'), toMoney(' 3 '), toMoney('(5.00)'), toMoney('free'), toMoney('')], [1234.5, 3, -5, null, null]);
  assert.deepEqual(
    [toMoney('US$24.90'), toMoney('24.90 USD'), toMoney('$ 9.95 '), toMoney('12,50'), toMoney('1.234,50'), toMoney('1,234')],
    [24.9, 24.9, 9.95, 12.5, 1234.5, 1234]
  );
});

test('vendors: grouped ignoring case, in order of first appearance', () => {
  const groups = byVendor([{ vendor: 'McMaster' }, { vendor: 'Digi-Key' }, { vendor: 'mcmaster ' }, { vendor: '' }]);
  assert.deepEqual(groups.map((g) => [g.vendor, g.items.length]), [['McMaster', 2], ['Digi-Key', 1], ['', 1]]);
});

// ---- What the programs engineers use export. The column titles are from their public documentation and memory,
// not from the team's own files. ----
const read = (text, options = {}) => {
  const grid = parsePasted(text);
  const h = findHeaderRow(grid);
  const rows = rowsOf(grid, h);
  const headers = h < 0 ? [] : grid[h];
  return toItems(rows, h < 0 ? guessByContent(grid[0], fields) : guessMapping(headers, fields, rows), fields, config, { headers, ...options });
};

test('Altium, basic list: value and description make the name, designators, do-not-fit parts, no price', () => {
  const { items, skipped, found } = read(`Bill of Materials,,,,,
Project:,Battery board,,,,
Comment,Description,Designator,Footprint,LibRef,Quantity
100nF,Capacitor,"C1, C2",0603,CAP,2
10k,Resistor,"R1, R2, R5",0603,RES,
LM358P,Op amp LM358P,U1,DIP8,LM358,1
DNP,Test header,J9,HDR,HDR,1
Comment,Description,Designator,Footprint,LibRef,Quantity
Connectors,,,,,
Total,,,,,7`);
  assert.deepEqual(pick(items, 'item_name'), ['100nF, Capacitor', '10k, Resistor', 'Op amp LM358P']);
  assert.deepEqual(pick(items, 'quantity'), ['2', '3', '1']); // R1, R2, R5: counted
  assert.deepEqual(pick(items, 'unit_price'), [undefined, undefined, undefined]);
  assert.equal(items[0].notes, 'Footprint: 0603'); // no part number: the size is what's left to buy it by
  assert.deepEqual(found.filter((x) => x.dnp).map((x) => [x.row, x.on, x.item.item_name]), [[7, false, 'Test header']]);
  assert.deepEqual(skipped.map((s) => s.row), [8, 9, 10]);
  assert.match(skipped[0].reason, /titles again/);
  assert.match(skipped[1].reason, /heading/);
  assert.match(skipped[2].reason, /total/);
});

test('Altium with suppliers: the supplier\'s number and price, the maker\'s number in the notes', () => {
  const { items } = read(`Name,Description,Designator,Quantity,Manufacturer 1,Manufacturer Part Number 1,Supplier 1,Supplier Part Number 1,Supplier Stock 1,Supplier Order Qty 1,Supplier Unit Price 1,Supplier Subtotal 1
100nF,Cap 100nF,"C1, C2",2,Yageo,CC0603KRX7R9BB104,Digi-Key,311-1344-1-ND,9000,10,0.1,1
Fuse,Fuse 5A,F1,1,Littelfuse,0451005.MRL,,,,,0,0`);
  assert.deepEqual(items[0], { data: {}, item_name: 'Cap 100nF', vendor: 'Digi-Key', part_number: '311-1344-1-ND', quantity: '2', unit_price: '0.1', notes: "Maker's part number: CC0603KRX7R9BB104 (Yageo)" });
  // No supplier found: the maker's number is the one to look for, and $0 means nobody knows the price.
  assert.deepEqual(items[1], { data: {}, item_name: 'Fuse 5A', part_number: '0451005.MRL', quantity: '1', notes: 'Maker: Littelfuse' });
});

test('SolidWorks and PDM: ITEM NO. only numbers the rows; a part with no description goes by its part number', () => {
  const { items } = read(`ITEM NO.\tPART NUMBER\tDESCRIPTION\tQTY.
1\tSUS-001\tUpright\t2
2\tSUS-014\t\t4`);
  assert.deepEqual(pick(items, 'item_name'), ['Upright', 'SUS-014']);
  assert.deepEqual(pick(items, 'part_number'), ['SUS-001', 'SUS-014']);
  assert.deepEqual(pick(items, 'quantity'), ['2', '4']);
  assert.deepEqual(pick(read('ITEM NO.,DESCRIPTION,QTY.\n1,Upright,2\n2,Hub,2').items, 'part_number'), [undefined, undefined]);
  assert.equal(read('Item #,Description,Qty\n4UG71,Cable tie,2').items[0].part_number, '4UG71'); // a shop's own item number
  const pdm = read('File Name,Configuration,Part Number,Description,Reference Count\nupright.SLDPRT,Default,SUS-001,Upright,2\nhub.SLDPRT,Default,,,1').items;
  assert.deepEqual(pick(pdm, 'item_name').slice(0, 1), ['Upright']);
  assert.deepEqual(pick(read('File Name,Reference Count\nhub.SLDPRT,3').items, 'item_name'), ['hub']);
});

test('carts: Digi-Key and Mouser numbers are kept, with the vendor', () => {
  const dk = read(`Index,DigiKey Part #,Manufacturer Part Number,Description,Customer Reference,Quantity,Backorder,Unit Price,Extended Price
1,311-10.0KHRCT-ND,RC0603FR-0710KL,RES 10K OHM,,10,0,0.10000,$1.00
,,,,,,,Subtotal,$1.00`);
  assert.deepEqual(dk.items, [{ data: {}, item_name: 'RES 10K OHM', vendor: 'Digi-Key', part_number: '311-10.0KHRCT-ND', quantity: '10', unit_price: '0.1', notes: "Maker's part number: RC0603FR-0710KL" }]);
  assert.equal(dk.skipped.length, 1);
  const mouser = read(`Mouser #,Mfr. #,Manufacturer,Customer #,Description,RoHS,Lifecycle,Order Qty.,Price (USD),Ext.: (USD)
595-LM358P,LM358P,Texas Instruments,,Op Amps Dual,RoHS Compliant,,2,$0.55,$1.10`);
  assert.deepEqual(mouser.items, [{ data: {}, item_name: 'Op Amps Dual', vendor: 'Mouser', part_number: '595-LM358P', quantity: '2', unit_price: '0.55', notes: "Maker's part number: LM358P (Texas Instruments)" }]);
});

test('McMaster-Carr: just numbers and quantities, with or without titles', () => {
  const want = [['91292A126', '91292A126', '2', 'McMaster-Carr'], ['8974K28', '8974K28', '1', 'McMaster-Carr']];
  for (const text of ['91292A126\t2\n8974K28\t1', 'Part Number,Quantity\n91292A126,2\n8974K28,1']) {
    assert.deepEqual(read(text).items.map((i) => [i.item_name, i.part_number, i.quantity, i.vendor]), want);
  }
  assert.deepEqual(read('91292A126,M5 screw,2').items[0].item_name, 'M5 screw');
});

test('how many boards multiplies the quantity, not the price each; ticks bring back or leave out a part', () => {
  const list = 'Designator,Value,Qty,Fitted,Total\n"C1-C4",1uF,4,Fitted,$2.00\nR9,0R,0,Not Fitted,';
  const { items } = read(list, { sets: 3 });
  assert.deepEqual(items.map((i) => [i.quantity, i.unit_price]), [['12', '0.5']]);
  const swapped = read(list, { ticks: new Map([[2, false], [3, true]]) }).items;
  assert.deepEqual(swapped.map((i) => [i.item_name, i.quantity]), [['0R', '1']]);
  for (const [column, answer, off] of [['DNP', 'x', true], ['DNP', '', false], ['DNI', 'Yes', true], ['Do not fit', 'No', false], ['Populate', '0', true]]) {
    assert.equal(read(`Part,Qty,${column}\nBolt,2,${answer}`).found[0].dnp, off, `${column}: "${answer}"`);
  }
});

test('designators: lists, ranges, and names that only look like a range', () => {
  assert.deepEqual(['R1, R2, R5', 'C1-C4', 'C1 - C3 C9', 'U1', 'R1;R2', 'J1-1'].map(countDesignators), [3, 4, 4, 1, 2, 1]);
});

test('a price below 0 is left out', () => {
  assert.match(read('Part,Qty,Price\nCredit,1,-5').skipped[0].reason, /below 0/);
});

const windowsCsv = await readItemFile(new File([new Uint8Array([...'Part,Price\n10'].map((c) => c.charCodeAt(0)).concat([0xb5, 0x46, 0x2c, 0x31]))], 'altium.csv'));
test('a CSV saved in the older Windows alphabet keeps its µ', () => {
  assert.deepEqual(windowsCsv[0].grid, [['Part', 'Price'], ['10µF', '1']]);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
