/**
 * Formatted text (shared/rich-text.js): what each mark becomes, and that nothing unsafe gets through.
 * The writing box itself is tested in a browser (tests/e2e/richText.spec.mjs).
 *
 *   node tests/richText.test.mjs
 */
import assert from 'node:assert/strict';
import { formatText, plainText, editorHtml, pictureMark } from '../shared/rich-text.js';

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
};
console.log('Formatted text');

test('bold, italic, both, and links', () => {
  assert.equal(formatText('**What they offered:** core'), '<p><strong>What they offered:</strong> core</p>');
  assert.equal(formatText('an *odd* one, ***both***'), '<p>an <em>odd</em> one, <strong><em>both</em></strong></p>');
  assert.equal(formatText('**a *b***'), '<p><strong>a <em>b</em></strong></p>');
  assert.equal(formatText('[UF](https://ufl.edu)'), '<p><a href="https://ufl.edu" target="_blank" rel="noopener noreferrer">UF</a></p>');
});
test('a web address becomes a link by itself, without the full stop after it', () => {
  assert.match(formatText('see https://a.co/x_*y*?a=1&b=2.'), /<a href="https:\/\/a\.co\/x_\*y\*\?a=1&amp;b=2"[^>]*>https:\/\/a\.co\/x_\*y\*\?a=1&amp;b=2<\/a>\.<\/p>$/);
  assert.equal((formatText('[https://a.co](https://a.co)').match(/<a /g) || []).length, 1);
});
test('ordinary stars and sums stay as typed', () => {
  for (const s of ['2 * 3 * 4', '5*3*2', '* ', 'a ** b ** c', '4*6 sheets', '1/2" PF20', '3.5 mm bolts', '2026. A good year'])
    assert.doesNotMatch(formatText(s), /<(em|strong|ol|ul)/, s);
});
test('lists, headings, line breaks and paragraphs', () => {
  assert.equal(formatText('Bring:\n- gloves\n- mask\n\nThen\n1. sand\n2. wipe'), '<p>Bring:</p><ul><li>gloves</li><li>mask</li></ul><p>Then</p><ol><li>sand</li><li>wipe</li></ol>');
  assert.equal(formatText('3. third'), '<ol start="3"><li>third</li></ol>');
  assert.equal(formatText('# Big\n## Small\na\nb'), '<h2>Big</h2><h3>Small</h3><p>a<br>b</p>');
  assert.equal(formatText(''), '');
  assert.equal(formatText(null), '');
});
test('no HTML and no unsafe address gets through', () => {
  for (const s of ['<img src=x onerror=alert(1)>', '**<script>x</script>**', '[x](javascript:alert(1))', '[x](data:text/html,1)', '[a](https://x.co/"onmouseover="y)', 'https://x.co/"><b>'])
    for (const html of [formatText(s), editorHtml(s)]) {
      assert.doesNotMatch(html, /<(img|script|b)\b/, s);
      assert.doesNotMatch(html, /href="(?!https?:|mailto:)/, s);
      assert.doesNotMatch(html, /<a [^>]*"\s*onmouse/, s);
    }
});
test('plainText: the words only, for previews and exports', () => {
  assert.equal(plainText('## Plan\n**Ask** in *August*, see [the form](https://a.co)\n* one\n2 * 3'), 'Plan\nAsk in August, see the form\n- one\n2 * 3');
});
test('pictures: only our own, by id, where the page asks for them; words everywhere else', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const mark = pictureMark({ id, alt: ' Left "front"\n[bracket] @Sam ', width: 320, height: 213 });
  assert.equal(mark, `![Left 'front' bracket @Sam](picture:${id} 320x213)`);
  const html = formatText(`See ${mark}`, { pictures: 'item:7' });
  assert.match(html, /<button type="button" class="rt-pic"[^>]*><img data-picture="11111111-[^"]+" data-of="item:7" alt="Left &#39;front&#39; bracket &#64;Sam" width="320" height="213"><\/button>/);
  assert.doesNotMatch(html, /src=/, 'never an address');
  assert.equal(formatText(mark), '<p>[picture: Left &#39;front&#39; bracket &#64;Sam]</p>');
  assert.equal(plainText(`a ${mark} ${pictureMark({ id })}`), "a [picture: Left 'front' bracket @Sam] [picture]");
  assert.equal(editorHtml(mark), `<div>${mark.replace(/'/g, '&#39;')}</div>`, 'a box without pictures keeps the mark as typed');
  for (const s of ['![x](https://evil.example/a.png)', '![x](picture:https://evil.example)', '![x](picture:1" onerror="alert(1))', `![x](picture:${id} 1x1" onload="y)`, '![x](data:image/svg+xml,1)'])
    for (const out of [formatText(s, { pictures: 'item:7' }), editorHtml(s, 'item:7')]) assert.doesNotMatch(out, /<img/, s);
  assert.doesNotMatch(formatText(`![" onerror="x](picture:${id})`, { pictures: 'item:7' }), /alt="" /);
});
test('the writing box has one block per line', () => {
  assert.equal(editorHtml('a\n\n**b**'), '<div>a</div><div><br></div><div><strong>b</strong></div>');
  assert.equal(editorHtml('- x\n- y\nz'), '<ul><li>x</li><li>y</li></ul><div>z</div>');
});

console.log(`\n${passed} formatted text tests passed`);
