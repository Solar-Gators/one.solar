/**
 * What one click does next. From a list: a request or a part opens beside it (orders/js/peek.js), from any app; everything else goes to
 * its page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { inList, ownRecord } from '../orders/js/ownRecord.js';

test('a request or a part is known by its address in any app; what else is at an address stays a link', () => {
  for (const at of ['https://one.example/orders/', 'http://localhost:5199/orders/', '../orders/', 'orders/', '/orders/']) assert.equal(ownRecord(`${at}#/requests/SG27-104`), '#/requests/SG27-104', at);
  assert.equal(ownRecord('../inventory/#/inventory/items/0f-1'), '#/inventory/items/0f-1');
  assert.equal(ownRecord('#/requests/SG27-104'), '#/requests/SG27-104');
  for (const page of ['../orders/#/bought/SG27-104', '../orders/#/requests?owner=mine', '../projects/#/projects/item/BAT-8', '../events/#/events/e/1', '../people/#/people/1', '../sponsors/#/sponsors/1', 'https://shop.example/reorders/#/requests/1', '', null]) {
    assert.equal(ownRecord(page), page || '');
  }
  assert.equal(ownRecord('../orders/#/requests/SG27-104/edit'), '#/requests/SG27-104/edit');   // (a page of its own: peek.js leaves it a link)
});

test('in a list it opens beside it; in a sentence, or meant for a new tab, it is a link', () => {
  const link = (list, target = '') => ({ target, closest: (sel) => list && sel.split(', ').includes(list) });
  for (const list of ['li', 'tr', '.os-next', '.os-plist', '.os-inbox']) assert.equal(inList(link(list), '#/requests/SG27-104'), true, list);
  assert.equal(inList(link('li'), '#/inventory/items/0f-1'), true);
  assert.equal(inList(link(null), '#/requests/SG27-104'), false);
  assert.equal(inList(link('li', '_blank'), '#/requests/SG27-104'), false);
  for (const page of ['#/projects/item/BAT-8', '#/people/1', '#/events/e/1', '#/requests?owner=mine']) assert.equal(inList(link('li'), page), false, page);
});
