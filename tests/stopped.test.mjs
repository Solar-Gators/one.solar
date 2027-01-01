/**
 * An Admin hears when the schedule that sends messages, or the list of SharePoint files, has stopped (199): one line in the Inbox, for who
 * runs the site only, gone by itself, and never about something that is fine or was never set up.
 *
 *   node tests/stopped.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';

const t = await aiTeam();
const { db } = t;
const { test, done } = tests('Something stopped (199)');
const ada = t.admin;
const { id: div } = await t.one(`insert into org_divisions (name) values ('Mechanical') returning id`);
const others = {
  member: await t.person('Mel Member', ['member']), lead: await t.person('Lee Lead', ['member'], { places: [{ div, leads: true }] }),
  'chief engineer': await t.person('Cy Chief', ['member', 'ce']), treasurer: await t.person('Tia Treasurer', ['member', 'treasurer']),
  guest: await t.person('Gus Guest', ['guest']), alum: await t.person('Al Alum', ['alumni']),
};
const line = async (uid) => (await t.by(uid, 'my_inbox')).filter((x) => /stopped/.test(x.title));
const messages = (days) => db.query(`update os_schedule_state set last_run = now() - make_interval(hours => $1)`, [days * 24]);
const files = (seen, scanned) => db.query(`update sharepoint_files set seen_at = now() - make_interval(days => $1), scanned_at = now() - make_interval(days => $2)`, [seen, scanned]);
const key = () => db.exec(`insert into sharepoint_sync_keys (id, key_hash) values (1, repeat('a', 64)) on conflict do nothing`);
const limits = (v) => t.by(ada, 'update_settings', 'limits', v);

await test('nothing about what was never set up', async () => {
  assert.deepEqual(await line(ada), []);
  await db.exec(`insert into sharepoint_files (library, item_id, last_change, name) values ('Documents', '1', 'seen', 'One'), ('Documents', '2', 'seen', 'Two')`);
  await files(90, 90);
  assert.deepEqual(await line(ada), [], 'files without a key: the sync is switched off');
});

await test('one line for each that stopped, one for both, and it is gone when it runs again', async () => {
  await key();
  let [x, ...more] = await line(ada);
  assert.deepEqual([x.title, x.href, x.urgent, x.due, more.length], ['The SharePoint list has stopped', 'admin/#/admin/sharepoint', false, null, 0]);
  await messages(2);
  [x, ...more] = await line(ada);
  assert.deepEqual([x.title, x.href, more.length], ['Scheduled messages and the SharePoint list have stopped', 'admin/#/admin/notifications', 0]);
  assert.match(x.note, /^Last ran [A-Z][a-z]{2} \d+ and [A-Z][a-z]{2} \d+$/);
  await files(90, 6);   // no file changed, but the weekly look found them
  assert.deepEqual((await line(ada)).map((l) => l.title), ['Scheduled messages have stopped']);
  await t.call('os_schedule_ran');
  assert.deepEqual(await line(ada), []);
});

await test('only for who runs the site; nobody else can read it or say that it ran', async () => {
  await messages(5);
  await files(40, 40);
  assert.equal((await line(ada)).length, 1);
  for (const [who, uid] of Object.entries(others)) {
    assert.deepEqual(await line(uid), [], who);
    assert.deepEqual(await t.by(uid, 'os_stopped_inbox'), [], who);
    await assert.rejects(t.by(uid, 'os_schedule_ran'), /permission denied/, who);
    await assert.rejects(t.as(uid, () => db.query('select * from os_schedule_state')), /permission denied/, who);
  }
  await assert.rejects(t.by(null, 'os_stopped_inbox'), /permission denied/);
  await assert.rejects(t.by(ada, 'os_schedule_ran'), /permission denied/);
});

await test('beside the problem reports, not instead of them', async () => {
  await db.exec(`insert into client_errors (kind, message, status) values ('report', 'It broke', 'new')`);
  assert.deepEqual((await t.by(ada, 'my_inbox')).filter((x) => x.kind === 'site').map((x) => x.title), ['1 problem report', 'Scheduled messages and the SharePoint list have stopped']);
  await db.exec('delete from client_errors');
});

await test("an Admin's AI is told too, a member's is not", async () => {
  const waits = async (uid) => JSON.stringify(await t.look(uid, 'inbox_waiting'));
  assert.match(await waits(ada), /SharePoint list have stopped/);
  assert.doesNotMatch(await waits(others.member), /stopped/);
});

await test('after how many days is a setting of who runs the site, and 0 is never', async () => {
  await limits({ messages_stopped: 7 });
  assert.deepEqual((await line(ada)).map((l) => l.title), ['The SharePoint list has stopped']);
  await limits({ messages_stopped: 0, files_stopped: 0 });
  assert.deepEqual(await line(ada), []);
  for (const [who, uid] of Object.entries(others)) await assert.rejects(t.by(uid, 'update_settings', 'limits', { messages_stopped: 0, files_stopped: 90 }), /does not allow/, who);
});
done();
