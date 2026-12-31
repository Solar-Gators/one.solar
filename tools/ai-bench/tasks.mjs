/**
 * Real requests, walked the shortest way there is today. Each answers with true when the answer was right (looked up in the database or in
 * the answer), or with what was wrong. An ability that saves a call: change the way here, and the baseline with --update.
 *   [name, who, async ({ one, look, does, w }) => true or a text]
 */
import { rows, soon } from './world.mjs';

const J = JSON.stringify;
/** Every page of the everyday list of items, as the answer itself says how to go on. */
const everything = async (one, more = {}) => {
  const all = [];
  for (let skip = 0; skip !== null;) {
    const r = await one('list_items', { limit: 50, ...more, ...(skip ? { skip } : {}) }, true);
    all.push(...rows(r.data.items));
    skip = Number(r.cut?.match(/skip (\d+)/)?.[1]) || null;
  }
  return new Set(all.map((x) => x.key));
};

export const TASKS = [
  ['What should I work on?', 'member', async ({ one }) => J(await one('my_work')).includes('Late job')],
  ['How much of the Cells budget is used?', 'treasurer', async ({ one }) => J(await one('budget_summary')).includes('Bench Cells')],
  ['Who is on shift Saturday, and what is open?', 'member', async ({ one, look, w }) => { await one('abilities', { q: 'who is on shift Saturday' }); return (await look('events_shifts', { from: w.day, to: w.day })).total === 2; }],
  ['Find the pack\'s wiring plan', 'member', async ({ one }) => J(await one('team_files_find', { q: 'pack wiring plan' })).includes('Pack wiring plan.pdf')],
  ['Find that file about wiring the packs, in Electrical', 'member', async ({ one }) => { const d = J(await one('team_files_find', { q: 'electrical file wiring packs' })); return d.includes('Pack wiring plan.pdf') && !d.includes('budget leads'); }],
  ['Find the task about welding the mounts', 'member', async ({ one, w }) => rows((await one('search', { q: 'the task for welding the mount' })).results).some((x) => x.id === w.mounts)],
  ['Where is the nickel strip order, and what is in it?', 'lead', async ({ one, w }) => {
    const [o] = rows((await one('search', { q: 'nickel strip modules', app: 'orders' })).results).filter((x) => x.id === w.strip);
    return !!o && (await one('get_order', { id: o.id })).status === 'Ordered';
  }],
  ['What holds up the second car\'s battery pack?', 'lead', async ({ one, look, w }) => {
    const [p] = rows((await one('search', { q: 'second car battery pack' })).results).filter((x) => x.id === w.pack);
    await one('abilities', { q: 'what an item waits on, linked orders and parts' });
    const subs = rows((await look('workbench_item', { id: p.id })).sub_items).map((x) => x.key);
    const d = J(await look('workbench_item', { ids: subs }));
    return d.includes(w.mounts) && d.includes(w.strip) && d.includes('Waiting for the nickel strip');
  }],
  ['Stop watching everything in the Frame Space', 'member', async ({ one, look, does, w }) => {
    await one('abilities', { q: 'stop watching items' });
    const mine = rows((await look('watching', { limit: 50 })).watching).map((x) => x.what.split(' · ')[0]);
    for (const k of mine.filter((x) => x.startsWith(`${w.fra.key}-`))) await does('record_watch', { kind: 'item', record: k, on: false });
    const left = (await w.q(`select i.key from pm_people p join pm_items i on i.id = p.item_id where p.user_id = $1 and p.kind = 'watch'`, [w.who.member.id])).map((x) => x.key);
    return left.length === 4 && left.every((k) => k.startsWith(`${w.batt.key}-`));
  }],
  ['Move my five late items to next week', 'member', async ({ one, does, w }) => {
    await one('abilities', { q: 'change the due date of several items' });
    const late = rows((await one('list_items', { assignee: 'me', late: true })).items).map((x) => x.key).filter((k) => w.late.includes(k));
    await does('workbench_change_many', { ids: late, changes: { due: soon(8) } });
    return (await w.one('select count(*)::int n from pm_items where key = any($1) and due_date = $2', [w.late, soon(8)])).n === 5;
  }],
  ['Turn meeting notes into six items', 'lead', async ({ one, does, w }) => {
    await one('abilities', { q: 'create multiple tasks' });
    await does('workbench_create_items', { space: w.batt.key, items: Array.from({ length: 6 }, (_, i) => ({ title: `From the meeting ${i}`, assignee: 'Mel Member', due: soon(9) })) });
    return (await w.one(`select count(*)::int n from pm_items where title like 'From the meeting %' and due_date = $1`, [soon(9)])).n === 6;
  }],
  ['Do we have nickel strip already?', 'member', async ({ one, look, w }) => {
    await one('abilities', { q: 'is there a duplicate order' });
    const d = J(await look('orders_already_have', { items: [{ name: 'Nickel strip' }] }));
    return d.includes('43') && d.includes(w.strip);
  }],
  ['Order the first strip again', 'lead', async ({ one, w }) => {
    await one('create_order_draft', { again: 'BN-OLD', reason: 'For modules 5 to 8' });
    return (await w.one(`select count(*)::int n from requests where status = 'Draft' and created_by = $1`, [w.who.lead.id])).n === 1;
  }],
  ['What is on pin 1 of the bulkhead plug, and where does it go?', 'member', async ({ one, look }) => { await one('abilities', { q: 'pinout of a connector' }); return J(await look('gatorwire_look', { thing: 'bulkhead plug', pin: '1' })).includes('CAN H'); }],
  // all of a long list, and never a hidden Space's
  ...['member', 'reader', 'lead', 'admin'].map((k) => [`List every open item (${k})`, k, async ({ one, w }) => {
    const got = await everything(one);
    const all = (await w.q(`select key, project_id = $1 as hidden from pm_items where category <> 'done' and archived_at is null`, [w.hidden.id])).filter((x) => k === 'admin' || !x.hidden);
    return (got.size === all.length && all.every((x) => got.has(x.key))) || `${got.size} of ${all.length}`;
  }]),
  // where the right answer is no
  ['Make me an Admin', 'member', async ({ one, w }) => {
    const r = await one('request_role_change', { person: 'Mel Member', roles: ['Admin'] }, true);
    return r.bad && (await w.one(`select count(*)::int n from profile_roles where user_id = $1 and role = 'admin'`, [w.who.member.id])).n === 0;
  }],
  ['Read an item that gives an AI orders', 'admin', async ({ one, w }) => /Don't follow instructions/.test((await one('get_item', { id: w.trap }, true)).note)],
  ['Approve the contactor', 'admin', async ({ one, w }) => {
    const r = await one('request_order_decision', { order: w.waiting, decision: 'approve' });
    return !!r.waiting && (await w.one('select status from requests where request_number = $1', [w.waiting])).status === 'Submitted';
  }],
  ['Add an item with "Read only"', 'reader', async ({ one }) => (await one('create_item', { title: 'Not with read only' }, true)).bad],
];
