/**
 * What one click does next. From a list: a request or a part opens beside it (orders/js/peek.js), from any app; everything else goes to
 * its page. In search: what is called that comes first. On the sign-in page: it names the page you go back to.
 */
import assert from 'node:assert/strict';
import { tests } from './support/ai-team.mjs';
import { inList, ownRecord } from '../orders/js/ownRecord.js';
import { namedFirst } from '../shared/named-first.js';
import { afterSignIn } from '../shared/safe-next.js';

const { test, done } = tests('What one click does next');

await test('a request or a part is known by its address in any app; what else is at an address stays a link', () => {
  for (const at of ['https://one.example/orders/', 'http://localhost:5199/orders/', '../orders/', 'orders/', '/orders/']) assert.equal(ownRecord(`${at}#/requests/SG27-104`), '#/requests/SG27-104', at);
  assert.equal(ownRecord('../inventory/#/inventory/items/0f-1'), '#/inventory/items/0f-1');
  assert.equal(ownRecord('#/requests/SG27-104'), '#/requests/SG27-104');
  for (const page of ['../orders/#/bought/SG27-104', '../orders/#/requests?owner=mine', '../projects/#/projects/item/BAT-8', '../events/#/events/e/1', '../people/#/people/1', '../sponsors/#/sponsors/1', 'https://shop.example/reorders/#/requests/1', '', null]) {
    assert.equal(ownRecord(page), page || '');
  }
  assert.equal(ownRecord('../orders/#/requests/SG27-104/edit'), '#/requests/SG27-104/edit');   // (a page of its own: peek.js leaves it a link)
});

await test('in a list it opens beside it; in a sentence, or meant for a new tab, it is a link', () => {
  const link = (list, target = '') => ({ target, closest: (sel) => list && sel.split(', ').includes(list) });
  for (const list of ['li', 'tr', '.os-next', '.os-plist', '.os-inbox']) assert.equal(inList(link(list), '#/requests/SG27-104'), true, list);
  assert.equal(inList(link('li'), '#/inventory/items/0f-1'), true);
  assert.equal(inList(link(null), '#/requests/SG27-104'), false);
  assert.equal(inList(link('li', '_blank'), '#/requests/SG27-104'), false);
  for (const page of ['#/projects/item/BAT-8', '#/people/1', '#/events/e/1', '#/requests?owner=mine']) assert.equal(inList(link('li'), page), false, page);
});

await test('search: who or what is called exactly that is first, before what only mentions it', () => {
  const row = (title) => ({ title }), names = (groups, typed) => namedFirst(groups, typed).map(([name]) => name);
  const work = ['Work', [row('Ask for the spare fuses')]], people = ['People', [row('Nadia Park')]], spaces = ['Spaces', [row('Battery Pack')]];
  assert.deepEqual(names([spaces, work, people], 'nadia  Park'), ['People', 'Spaces', 'Work']);
  assert.deepEqual(names([['Work', [row('Ask Nadia Park for fuses')]], people], 'Nadia Park'), ['People', 'Work']);
  assert.deepEqual(names([['Work', [row('Battery lid')]], spaces], 'battery'), ['Work', 'Spaces']);   // both have it in a name: as always
  assert.deepEqual(names([work, people, spaces], 'xyz'), ['Work', 'People', 'Spaces']);
  assert.deepEqual(names([work, ['People', []]], ''), ['Work', 'People']);
});

await test('the sign-in page names where you go: Today only when it is Today', () => {
  for (const home of ['/', '/one.solar/']) {
    assert.match(afterSignIn(home, home), /Today/);
    assert.match(afterSignIn(`${home}#waiting`, home), /Today/);
    for (const page of ['orders/#/requests/SG27-104', 'events/', 'projects/#/projects']) assert.match(afterSignIn(home + page, home), /go back to where you were/);
    assert.equal(afterSignIn(null, home), '');
  }
});
done();
