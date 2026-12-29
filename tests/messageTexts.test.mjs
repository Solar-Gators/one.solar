/**
 * The texts of messages about a request (167): one an Admin changed stays; one that was never touched gets the shorter words, because
 * the message shows the request and its steps by itself. And a message knows when somebody paid for it themself.
 *
 *   node tests/messageTexts.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './support/supabase-stub.mjs';

const db = await freshDb();
const templates = async () => (await db.query(`select value -> 'templates' as t from app_settings where key = 'notifications'`)).rows[0].t;
const now = await templates();
assert.deepEqual(now.ordered, { subject: 'Ordered: {title}', body: "**It's on the way.** We tell you when it arrives.\nTicket number {ticket}" });
for (const k of ['submitted', 'approved', 'ready_to_order', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'items_changed', 'request_update']) assert.match(now[k].subject, /: \{title\}$/, k);
assert.match(now.sponsor_update.subject, /\{sponsor\}/);
console.log('  ✓ texts nobody changed are the new ones; other apps\' texts are as they were');

const sql = readFileSync(new URL('../supabase/migrations/167_more_in_one_look.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const block = sql.slice(sql.indexOf('do $$\ndeclare\n  v_all'), sql.indexOf('end $$;', sql.indexOf('do $$\ndeclare\n  v_all')) + 7);
const mine = { subject: 'Yay, {request_number}!', body: 'Your parts are coming.' };
const half = { subject: '{request_number} was approved', body: 'Our own words.' };
await db.query(`update app_settings set value = jsonb_set(jsonb_set(value, '{templates,ordered}', $1), '{templates,approved}', $2) where key = 'notifications'`, [mine, half]);
await db.exec(block);
const after = await templates();
assert.deepEqual([after.ordered, after.approved, after.received], [mine, half, now.received]);
console.log('  ✓ a text an Admin changed, even half of it, stays word for word');

const id = '00000000-0000-0000-0000-000000000001';
await db.query(`insert into auth.users (id, email) values ($1, 'mel@ufl.edu')`, [id]);
const [a, b] = (await db.query(`insert into requests (title, status, already_paid) values ('Tape', 'Submitted', true), ('Glue', 'Submitted', false) returning id`)).rows;
const queue = async (request) => (await db.query(`insert into notification_outbox (event, request_id, recipient_id, email, channel, payload) values ('submitted', $1, $2, 'mel@ufl.edu', 'email', '{"title": "x"}') returning payload`, [request, id])).rows[0].payload;
assert.deepEqual([await queue(a.id), await queue(b.id), await queue(null)], [{ title: 'x', already_paid: true }, { title: 'x' }, { title: 'x' }]);
console.log('  ✓ a message about something already paid for says so; nothing else about a message changes');
console.log('\n3 passed');
