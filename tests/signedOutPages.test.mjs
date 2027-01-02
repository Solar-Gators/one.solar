/**
 * Every page of the site is cleared and says "You signed out" when its person signs out, in any tab (shared/person-lock.js).
 * A new page that forgets to say whose it is fails here. The screen itself: tests/e2e/personLock.spec.mjs.
 *
 *   node tests/signedOutPages.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { siteFiles } from '../tools/build-site.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
/** Pages with nothing of a person on them. Add one only if anybody at all may read it. */
const PUBLIC = {
  'connect-ai/index.html': 'sends you on to Account',
  'sgaa/index.html': 'the Alumni page is public: it starts again as anyone sees it (signedOutElsewhere)',
};

/** What a page loads, one file leading to the next. */
function loads(page) {
  const seen = new Set(), todo = [page];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f) || !existsSync(new URL(`../${f}`, import.meta.url))) continue;
    seen.add(f);
    const text = read(f).replace(/^\s*(\*|\/\/).*$/gm, '');
    const found = f.endsWith('.html') ? [...text.matchAll(/<script\b[^>]*\bsrc="([^"?]+)/g), ...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"'?]+)["']/g)]
      : [...text.matchAll(/^\s*(?:import|export)\b[^;]*?["']([^"'?]+\.js)["']/gm)];
    for (const [, to] of found) if (!/^\w+:|^\/\//.test(to)) todo.push(to.startsWith('/') ? to.slice(1) : posix.join(posix.dirname(f), to));
  }
  return [...seen];
}
const saysWhose = (f) => f !== 'shared/person-lock.js' && f !== 'shared/sign-out.js' && /\bpageFor\((?!null)/.test(read(f)) && /person-lock\.js/.test(read(f));

const pages = [...new Set(['index.html', ...siteFiles().filter((f) => /\.html$/.test(f))])].filter((f) => !/^google\w+\.html$/.test(f));
assert.ok(pages.length > 15, 'the pages were found');
const open = pages.filter((p) => !PUBLIC[p] && !loads(p).some(saysWhose));
assert.deepEqual(open, [], 'These pages stay on the screen after signing out. Call pageFor(user?.id) from shared/person-lock.js (tools/new-app.mjs shows how).');
console.log(`  ✓ ${pages.length - Object.keys(PUBLIC).length} pages are cleared when their person signs out`);

assert.deepEqual(Object.keys(PUBLIC).filter((p) => !pages.includes(p)), [], 'gone: take it off the list');
const own = siteFiles().filter((f) => /\.(js|html)$/.test(f) && f !== 'shared/person-lock.js' && /\bsignedOutElsewhere\(/.test(read(f)));
assert.deepEqual(own, ['sgaa/app.js'], 'only the public page does something else than "You signed out"');
assert.match(read('tools/new-app.mjs'), /pageFor\(/);
console.log('  ✓ only the public Alumni page does something else; a new app gets it from the start');
console.log('\n2 passed');
