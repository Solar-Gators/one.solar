/**
 * Admin → Notifications → Edit message: the preview is the message the sender would make of the same example, for every kind of message.
 *
 *   node tests/messageSamples.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buttonOf, fill, messageText, pushSampleOf, sampleOf } from '../orders/js/messageSamples.js';
import { FALLBACK, render } from '../supabase/functions/send-notifications/index.ts';
import { freshDb } from './support/supabase-stub.mjs';
import { tests } from './support/ai-team.mjs';

const { test, done } = tests('Previews of messages');
const source = readFileSync(new URL('../orders/js/workflow.js', import.meta.url), 'utf8');   // it loads the Supabase library itself
const keys = [...source.split('export const EVENTS = [')[1].split('\n];')[0].matchAll(/\{ key: '(\w+)'/g)].map((m) => m[1]);
const known = [...source.split('export const PLACEHOLDERS = [')[1].split('\n];')[0].matchAll(/^\s*\['(\w+)'/gm)].map((m) => m[1]);
const db = await freshDb();
const templates = (await db.query("select value -> 'templates' as t from app_settings where key = 'notifications'")).rows[0].t;
await db.close();

await test('every kind has words and an example, and none shows an empty {word}', () => {
  assert.ok(keys.length > 15);
  for (const key of keys) {
    const t = messageText(key, templates[key]);
    const subject = fill(t.subject, sampleOf(key), known), body = fill(t.body, sampleOf(key), known);
    assert.ok(subject && body && !/[{}]/.test(subject + body), `${key}: ${subject} / ${body}`);
    assert.ok([...`${t.subject} ${t.body}`.matchAll(/\{(\w+)\}/g)].every(([, w]) => sampleOf(key)[w]), `${key}: a word without an example`);
  }
});
await test('it is what the sender makes of it, with its button', () => {
  for (const key of keys) {
    const s = sampleOf(key), t = messageText(key, templates[key]);
    const sent = render({ event: key, payload: { ...s, recipient_name: s.first_name, total: 123.45 } }, { templates, siteUrl: 'https://one.example.test/orders/' });
    assert.deepEqual([fill(t.subject, s, known).split('\n')[0], fill(t.body, s, known).split('\n').filter(Boolean), buttonOf(key)], [sent.subject, sent.lines, sent.linkLabel], key);
  }
});
await test('a kind without words in the settings shows the ones that go out', () => {
  for (const key of keys.filter((k) => !templates[k])) assert.deepEqual(messageText(key), FALLBACK[key], key);
  assert.deepEqual(messageText('event_invite', { body: 'x' }), { ...FALLBACK.event_invite, body: 'x' });
});
await test('a push preview has an example for every word its kind may use', () => {
  const kinds = [...source.split('export const PUSH_TEXTS = {')[1].split('\n};')[0].matchAll(/^  (\w+): .*words: (.*) \},$/gm)];
  assert.deepEqual(keys.filter((k) => !kinds.some(([, x]) => x === k)), ['sgaa_joined'], 'an alum gets no push');
  for (const [, key, words] of kinds) for (const w of [...words.matchAll(/'(\w+)'/g)].map((m) => m[1]).concat(words.includes('ORDER_WORDS') ? ['title', 'requester'] : [])) assert.ok(pushSampleOf(key)[w], `${key}: {${w}}`);
});
await done();
