/**
 * SharePoint links (orders/js/sharepointLinks.js): which files an item key picks up, the file's SharePoint id and
 * site from its link, and the embeddable preview and channel-folder addresses built from them.
 *
 *   node tests/sharepointLinks.test.mjs
 */
import assert from 'node:assert/strict';
import { nameHasKey, uidOf, siteOf, previewUrl, channelFolderUrl, whereIn } from '../orders/js/sharepointLinks.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}

const SITE = 'https://uflorida.sharepoint.com/teams/SolarGators';
const LINK = `${SITE}/Shared%20Documents/1E%20-%20Battery%20Pack/BOM.xlsx?d=wbbce13fa21264aa9b011f0ac1bc5bfbd`;
const UID = 'bbce13fa-2126-4aa9-b011-f0ac1bc5bfbd';

test('an item key matches only as a whole word', () => {
  assert.equal(nameHasKey('BP-42 cell holder BOM.xlsx', 'BP-42'), true);
  assert.equal(nameHasKey('holder_bp-42_revB.SLDPRT', 'BP-42'), true);
  assert.equal(nameHasKey('Holder (BP-42).pdf', 'BP-42'), true);
  assert.equal(nameHasKey('BP-420 other.xlsx', 'BP-42'), false);
  assert.equal(nameHasKey('XBP-42.xlsx', 'BP-42'), false);
  assert.equal(nameHasKey('', 'BP-42'), false);
});

test('the SharePoint id comes from ?d=w… or sourcedoc={…}', () => {
  assert.equal(uidOf(LINK), UID);
  assert.equal(uidOf(`${SITE}/_layouts/15/Doc.aspx?sourcedoc=%7B9D907D2A-7BD8-4B55-9BCD-EE0E26B2CC9A%7D&file=a.docx`), '9d907d2a-7bd8-4b55-9bcd-ee0e26b2cc9a');
  assert.equal(uidOf('https://uflorida.sharepoint.com/:x:/r/teams/SolarGators/x.xlsx?d=wabc'), null);
  assert.equal(uidOf(''), null);
});

test('the site comes from a file link or a sharing link, and only from UF SharePoint', () => {
  assert.equal(siteOf(LINK), SITE);
  assert.equal(siteOf('https://uflorida.sharepoint.com/:x:/r/sites/SolarGators/Shared%20Documents/a.xlsx'), 'https://uflorida.sharepoint.com/sites/SolarGators');
  assert.equal(siteOf('https://evil.example/teams/SolarGators/a.xlsx'), null);
  assert.equal(siteOf('https://uflorida.sharepoint.com.evil.example/teams/x'), null);
});

test('Office files and PDFs get SharePoint\'s embeddable view; other files none', () => {
  assert.equal(previewUrl({ link: LINK, uid: UID, ext: 'xlsx' }), `${SITE}/_layouts/15/Doc.aspx?sourcedoc=%7B${UID}%7D&action=embedview`);
  assert.equal(previewUrl({ link: LINK, ext: 'docx' }), `${SITE}/_layouts/15/Doc.aspx?sourcedoc=%7B${UID}%7D&action=embedview`, 'uid read from the link');
  assert.equal(previewUrl({ link: LINK, uid: UID, ext: 'PDF' }), `${SITE}/_layouts/15/embed.aspx?UniqueId=${UID}`);
  assert.equal(previewUrl({ link: LINK, uid: UID, ext: 'sldprt' }), null);
  assert.equal(previewUrl({ link: 'https://uflorida.sharepoint.com/:x:/r/teams/S/x.xlsx', ext: 'xlsx' }), null, 'no id, no preview');
});

test('a channel folder address, and where a file sits inside its channel', () => {
  assert.equal(channelFolderUrl('1E - Battery Pack', LINK), `${SITE}/Shared%20Documents/1E%20-%20Battery%20Pack`);
  assert.equal(channelFolderUrl('1E - Battery Pack', null), null);
  assert.equal(whereIn({ channel: '1E - Battery Pack', folder_path: 'Shared Documents/1E - Battery Pack/CAD/Old/' }), 'CAD / Old');
  assert.equal(whereIn({ channel: '1E - Battery Pack', folder_path: 'Shared Documents/1E - Battery Pack/' }), '');
});

console.log(`${passed} passed`);
