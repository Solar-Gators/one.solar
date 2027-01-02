/**
 * Database tests: loads every file in supabase/migrations/ (in order) into PGlite (real Postgres running
 * in Node) with a small stand-in for Supabase's `auth` schema, then exercises
 * the workflow and security rules as different users.
 *
 *   npm install
 *   npm run test:db
 */
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { SUPABASE_STUB } from './support/supabase-stub.mjs';
import assert from 'node:assert/strict';

// The Supabase stand-in (auth schema, roles, Supabase's default grants) is shared: tests/support/supabase-stub.mjs.
const db = new PGlite();
await db.exec(SUPABASE_STUB);
const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);
for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
  // Before 004: data as it looks after importing an old sheet with a "Shipping Costs"
  // column (a custom item field). 004 should fold it into the built-in Shipping field.
  if (file.startsWith('004')) await seedImportedShipping();
  await db.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
}

async function seedImportedShipping() {
  await db.exec(`
    update app_settings set value = jsonb_set(value, '{itemFields}', value -> 'itemFields' ||
      '[{"key": "c_shipping_costs", "label": "Shipping Costs", "type": "text", "required": false}]')
    where key = 'form';
    insert into requests (id, request_number, title, status)
      values ('00000000-0000-0000-0000-00000000f01d', 'FOLD-1', 'Imported', 'Received');
    insert into request_items (request_id, position, item_name, quantity, unit_price, notes, data) values
      ('00000000-0000-0000-0000-00000000f01d', 0, 'Paid shipping', 1, 10, '', '{"c_shipping_costs": "$9.15"}'),
      ('00000000-0000-0000-0000-00000000f01d', 1, 'Prime', 1, 10, 'Keep dry', '{"c_shipping_costs": "N/A (Prime)"}'),
      ('00000000-0000-0000-0000-00000000f01d', 2, 'No shipping', 1, 10, '', '{"c_shipping_costs": "n/a"}');
  `);
}

// ---- helpers ------------------------------------------------------------------

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    process.exitCode = 1;
  }
}

/** Run queries as a signed-in user (uid) or as anon (null), like the website would. */
async function as(uid, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid || '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

async function rejects(promise, pattern) {
  try {
    await promise;
  } catch (err) {
    if (pattern) assert.match(`${err.message} ${err.detail || ''}`, pattern);
    return err;
  }
  throw new Error(`expected an error matching ${pattern}`);
}

let n = 0;
/** A new account, accepted into the team as a Member (as everyone was before 040). */
async function signUp(email, name) {
  const id = await signUpGuest(email, name);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'member')`, [id]);
  return id;
}
/** A new account as it is right after signing up (040): a Guest. */
async function signUpGuest(email, name) {
  const id = `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, email, { full_name: name }]);
  return id;
}

/** Give someone exactly one role (test setup, as the database owner). */
const setRole = (uid, role) =>
  db.exec(`delete from profile_roles where user_id = '${uid}'; insert into profile_roles (user_id, role) values ('${uid}', '${role}');`);
/** Someone's roles, comma-separated and sorted, e.g. "admin,treasurer". */
const roleOf = async (uid) =>
  (await db.query(`select string_agg(role, ',' order by role) as r from profile_roles where user_id = $1 and not auto`, [uid])).rows[0].r;
const rpc = (fn, args) => db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as result`, args);
const statusOf = async (number) => (await db.query(`select status from requests where request_number = $1`, [number])).rows[0].status;

const completeRequest = {
  title: 'Steering hardware', requester: 'Austin Stang', subsystem: 'Suspension', priority: 'Urgent',
  needed_by: '2026-10-05', justification: 'Steering cam assembly',
};
const completeItems = [
  { item_name: 'M3 SHCS', vendor: 'McMaster-Carr', quantity: '2', unit_price: '7.11' },
  { item_name: '', vendor: '', quantity: '', unit_price: '' }, // blank row is dropped
  { item_name: 'Control cable', vendor: '  mcmaster-CARR ', quantity: 15, unit_price: '$2.38' }, // same vendor, different spelling
];

// ---- tests ----------------------------------------------------------------------

console.log('Accounts');

await test('sign-up outside @ufl.edu is rejected', async () => {
  await rejects(signUp('someone@gmail.com', 'Nope'), /limited to @ufl.edu/);
});

const member = await signUp('member@ufl.edu', 'Mia Member');
const other = await signUp('other@cise.ufl.edu', 'Otto Other');
const ce = await signUp('ce@ufl.edu', 'Griffin York');
const treasurer = await signUp('treasurer@ufl.edu', 'Tess Treasurer');
// Since 035 only "Edit roles & permissions" (Admin) changes the permission grid. This
// user has a role with just that, so the lockout tests below still count who can manage people.
const grid = await signUp('grid@ufl.edu', 'Gail Grid');
await db.exec(`insert into roles (key, label, sort) values ('grid_editor', 'Grid editor', 99);
  insert into role_permissions values ('grid_editor', 'roles.edit');
  delete from profile_roles where user_id = '${grid}'; insert into profile_roles values ('${grid}', 'grid_editor');`);
await setRole(ce, 'ce');
await setRole(treasurer, 'treasurer');

await test('sign-up creates a Member profile (subdomains allowed)', async () => {
  const { rows } = await db.query(`select email, full_name from profiles where id in ($1, $2) order by email`, [member, other]);
  assert.deepEqual(rows.map((r) => r.full_name), ['Mia Member', 'Otto Other']);
  assert.deepEqual([await roleOf(member), await roleOf(other)], ['member', 'member']);
});

await test('anon can read general and appearance settings but not requests or profiles', async () => {
  await as(null, async () => {
    const { rows } = await db.query(`select key from app_settings order by key`);
    assert.deepEqual(rows.map((r) => r.key).filter((k) => k !== 'onesolar'), ['appearance', 'general']); // sign-in page: team name, logo, colors
    await rejects(db.query(`select * from settings_history`), /permission denied/);
    await rejects(db.query(`select * from requests`), /permission denied/);
    await rejects(db.query(`select * from profiles`), /permission denied/);
  });
});

await test('anon cannot call actions', async () => {
  await as(null, () => rejects(rpc('save_request', [null, completeRequest, completeItems, 'submit']), /permission denied/));
});

await test('users cannot write tables directly', async () => {
  await as(member, async () => {
    await rejects(db.query(`insert into requests (title) values ('x')`), /permission denied/);
    await rejects(db.query(`insert into profile_roles (user_id, role) values ($1, 'treasurer')`, [member]), /permission denied/);
    await rejects(db.query(`update profiles set full_name = 'x' where id = $1`, [member]), /permission denied/);
    await rejects(db.query(`insert into approvals (request_id, approver, decision) values (gen_random_uuid(), 'me', 'approve')`), /permission denied/);
  });
});

await test('users can update their own name', async () => {
  await as(member, () => rpc('update_my_profile', ['Mia M.']));
  const { rows } = await db.query(`select full_name from profiles where id = $1`, [member]);
  assert.equal(rows[0].full_name, 'Mia M.');
});

console.log('Requests');

let draftNumber;
await test('member saves a draft with only a title → SG-001', async () => {
  const { rows } = await as(member, () => rpc('save_request', [null, { title: 'Draft only' }, [], 'draft']));
  draftNumber = rows[0].result;
  assert.equal(draftNumber, 'SG-001');
  assert.equal(await statusOf(draftNumber), 'Draft');
});

await test('submitting an incomplete request lists every problem', async () => {
  const err = await as(member, () =>
    rejects(rpc('save_request', [null, { title: 'x' }, [{ item_name: 'Nut', quantity: '-1' }], 'submit']), /fix the following/)
  );
  assert.match(err.detail, /Subsystem is required/);
  assert.match(err.detail, /Item 1: Quantity must be a positive number/);
  assert.doesNotMatch(err.detail, /Quantity is required/);
  assert.match(err.detail, /Item 1: Vendor is required/);
});

await test('unknown subsystem is rejected', async () => {
  await as(member, () => rejects(rpc('save_request', [null, { ...completeRequest, subsystem: 'Warp Drive' }, completeItems, 'submit']), /Unknown subsystem "Warp Drive"/));
});

let number;
await test('member submits a complete multi-item request', async () => {
  const { rows } = await as(member, () => rpc('save_request', [null, completeRequest, completeItems, 'submit']));
  number = rows[0].result;
  assert.equal(await statusOf(number), 'Submitted');
  const items = await db.query(
    `select item_name, quantity::float, unit_price::float from request_items i join requests r on r.id = i.request_id
     where r.request_number = $1 order by position`, [number]);
  assert.deepEqual(items.rows.map((r) => [r.item_name, r.quantity, r.unit_price]), [['M3 SHCS', 2, 7.11], ['Control cable', 15, 2.38]]);
});

const idOf = async (num) => (await db.query(`select id from requests where request_number = $1`, [num])).rows[0].id;

await test('another user cannot edit your draft', async () => {
  const id = await idOf(draftNumber);   // 099: another member can't even read a draft
  await as(other, async () => rejects(rpc('save_request', [id, { title: 'hijack' }, [], 'draft']), /Only the person/));
});

await test('submitted requests cannot be edited', async () => {
  await as(member, async () => rejects(rpc('save_request', [await idOf(number), completeRequest, completeItems, 'draft']), /can no longer be edited/));
});

console.log('Approvals');

await test('members cannot review', async () => {
  await as(member, async () => rejects(rpc('review_request', [await idOf(number), 'approve', '']), /does not allow/));
});

await test('reject / request changes need a comment', async () => {
  await as(ce, async () => rejects(rpc('review_request', [await idOf(number), 'reject', '  ']), /comment is required/));
});

await test('request changes → owner edits and resubmits', async () => {
  const id = await idOf(number);
  await as(ce, () => rpc('review_request', [id, 'request_changes', 'Add links please']));
  assert.equal(await statusOf(number), 'Changes Requested');
  await as(member, () => rpc('save_request', [id, completeRequest, completeItems, 'submit']));
  assert.equal(await statusOf(number), 'Submitted');
});

await test('CE approves; approver name and id are recorded', async () => {
  await as(ce, async () => rpc('review_request', [await idOf(number), 'approve', '']));
  assert.equal(await statusOf(number), 'Approved');
  const { rows } = await db.query(`select approver, approver_id, decision from approvals order by created_at desc, decision limit 1`);
  assert.equal(rows[0].approver, 'Griffin York');
  assert.equal(rows[0].approver_id, ce);
});

await test('cannot review a request that is not Submitted', async () => {
  await as(ce, async () => rejects(rpc('review_request', [await idOf(number), 'approve', '']), /not Submitted/));
});

console.log('Ordering');

await test('CE cannot mark ordered', async () => {
  await as(ce, async () => rejects(rpc('mark_ordered', [await idOf(number), null, '6048', '']), /does not allow/));
});

await test('cannot mark received before ordered', async () => {
  await as(treasurer, async () => rejects(rpc('mark_received', [await idOf(number), null, '']), /not Ordered/));
});

await test('treasurer marks ordered, then received', async () => {
  const id = await idOf(number);
  await as(treasurer, () => rpc('mark_ordered', [id, '2026-09-30', '6048', 'Expedited']));
  assert.equal(await statusOf(number), 'Ordered');
  await as(treasurer, () => rpc('mark_received', [id, null, 'In office']));
  assert.equal(await statusOf(number), 'Received');
  const { rows } = await db.query(`select department_order_number, received_notes, ordered_by, received_by from order_information where request_id = $1`, [id]);
  assert.deepEqual(rows[0], { department_order_number: '6048', received_notes: 'In office', ordered_by: treasurer, received_by: treasurer });
});

await test('treasurer cannot approve (only Chief Engineers review)', async () => {
  const { rows } = await as(member, () => rpc('save_request', [null, completeRequest, completeItems, 'submit']));
  await as(treasurer, async () => rejects(rpc('review_request', [await idOf(rows[0].result), 'approve', '']), /does not allow/));
  assert.equal(await statusOf(rows[0].result), 'Submitted');
});

console.log('Users & settings');

await test('members cannot change roles', async () => {
  await as(member, () => rejects(rpc('set_user_role', [other, 'ce']), /does not allow/));
});

await test('CE cannot hand out Treasurer (it can manage people: Admin only, 042)', async () => {
  await as(ce, () => rejects(rpc('set_user_role', [other, 'treasurer']), /Only an Admin can give or take "Treasurer"/));
  assert.equal(await roleOf(other), 'member');
  await setRole(other, 'treasurer'); // as an Admin would; the tests below expect it
});

const currentForm = async () => (await db.query(`select value from app_settings where key = 'form'`)).rows[0].value;

await test('members cannot edit settings; CE can', async () => {
  const form = { ...(await currentForm()), subsystems: ['Battery', 'Structures'], priorities: ['Normal', 'Urgent'], defaultPriority: 'Normal' };
  await as(member, () => rejects(rpc('update_settings', ['form', form]), /does not allow/));
  await as(ce, () => rpc('update_settings', ['form', form]));
  const { rows } = await db.query(`select value from app_settings where key = 'form'`);
  assert.deepEqual(rows[0].value.subsystems, ['Battery', 'Structures']);
});

await test('settings require at least one subsystem', async () => {
  await as(ce, () => rejects(rpc('update_settings', ['form', { subsystems: [], priorities: ['Normal'] }]), /subsystem/));
});

await test('new request numbers use the configured prefix', async () => {
  const general = (await db.query(`select value from app_settings where key = 'general'`)).rows[0].value;
  await as(ce, () => rpc('update_settings', ['general', { ...general, requestIdPrefix: 'SG27' }]));
  const { rows } = await as(member, () => rpc('save_request', [null, { title: 'x' }, [], 'draft']));
  assert.match(rows[0].result, /^SG27-\d{3}$/);
});

await test('the website cannot change the schema version', async () => {
  const general = (await db.query(`select value from app_settings where key = 'general'`)).rows[0].value;
  await as(ce, () => rpc('update_settings', ['general', { ...general, schemaVersion: 9999 }]));
  const after = (await db.query(`select value from app_settings where key = 'general'`)).rows[0].value;
  assert.equal(after.schemaVersion, general.schemaVersion);
  assert.notEqual(after.schemaVersion, 9999);
});

console.log('Form fields');

const withFields = async (edit) => {
  const form = await currentForm();
  const next = { ...form, requestFields: structuredClone(form.requestFields), itemFields: structuredClone(form.itemFields) };
  edit(next);
  return next;
};
const field = (list, key) => list.find((f) => f.key === key);

await test('migration 002 adds default fields (and 079 the Budget line, after Subsystem)', async () => {
  const form = await currentForm();
  assert.deepEqual(form.requestFields.map((f) => f.key), ['title', 'requester', 'subsystem', 'budget_line', 'priority', 'needed_by', 'justification']);
  assert.equal(field(form.requestFields, 'budget_line').type, 'budget');
  assert.equal(field(form.itemFields, 'vendor').required, true);
});

await test('field lists that would break the app are rejected', async () => {
  const bad = [
    [(f) => (f.requestFields = f.requestFields.filter((x) => x.key !== 'requester')), /can't be removed/],
    [(f) => (field(f.requestFields, 'title').required = false), /must stay required/],
    [(f) => (field(f.itemFields, 'unit_price').hidden = true), /must stay required/],
    [(f) => f.requestFields.push({ key: 'Bad Key', label: 'x', type: 'text' }), /Invalid field key/],
    [(f) => f.requestFields.push({ key: 'c_x', label: 'x', type: 'text' }, { key: 'c_x', label: 'y', type: 'text' }), /appears twice/],
    [(f) => f.requestFields.push({ key: 'c_pick', label: 'Pick', type: 'select', options: [] }), /needs at least one option/],
    [(f) => f.itemFields.push({ key: 'c_weird', label: 'Weird', type: 'html' }), /unknown type/],
    [(f) => f.requestFields.push({ key: 'c_blank', label: '  ', type: 'text' }), /needs a label/],
  ];
  for (const [edit, pattern] of bad) {
    await as(ce, async () => rejects(rpc('update_settings', ['form', await withFields(edit)]), pattern));
  }
});

await test('custom fields: required, typed, and saved in data', async () => {
  const form = await withFields((f) => {
    f.requestFields.push(
      { key: 'c_from_china', label: 'From China?', type: 'yesno', required: true },
      { key: 'c_shipping', label: 'Shipping cost', type: 'number', required: false }
    );
    f.itemFields.push({ key: 'c_color', label: 'Color', type: 'select', options: ['Red', 'Blue'], required: false });
    field(f.itemFields, 'vendor').required = false; // built-ins can be made optional
  });
  await as(ce, () => rpc('update_settings', ['form', form]));

  const request = { ...completeRequest, subsystem: 'Battery' };
  const items = [{ item_name: 'Cells', quantity: 4, unit_price: 5, data: { c_color: 'Green' } }];
  const err = await as(member, () => rejects(rpc('save_request', [null, { ...request, data: { c_shipping: 'abc' } }, items, 'submit']), /fix/));
  assert.match(err.detail, /From China\? is required/);
  assert.match(err.detail, /Shipping cost must be a number/);
  assert.match(err.detail, /Item 1: Color must be one of the listed options/);
  assert.doesNotMatch(err.detail, /Vendor/);

  items[0].data.c_color = 'Blue';
  const { rows } = await as(member, () =>
    rpc('save_request', [null, { ...request, data: { c_from_china: 'No', c_shipping: '12.50', c_unknown: 'dropped' } }, items, 'submit'])
  );
  const saved = await db.query(`select r.data, i.data as item_data, i.vendor from requests r join request_items i on i.request_id = r.id where r.request_number = $1`, [rows[0].result]);
  assert.deepEqual(saved.rows[0].data, { c_from_china: 'No', c_shipping: '12.50' });
  assert.deepEqual(saved.rows[0].item_data, { c_color: 'Blue' });
});

await test('hidden fields are never required', async () => {
  const form = await withFields((f) => {
    field(f.requestFields, 'justification').hidden = true;
    field(f.requestFields, 'c_from_china').hidden = true;
  });
  await as(ce, () => rpc('update_settings', ['form', form]));
  const request = { ...completeRequest, subsystem: 'Battery', justification: '' };
  const { rows } = await as(member, () => rpc('save_request', [null, request, [{ item_name: 'x', quantity: 1, unit_price: 1 }], 'submit']));
  assert.equal(await statusOf(rows[0].result), 'Submitted');
});

await test('renamed built-in labels appear in error messages', async () => {
  const form = await withFields((f) => (field(f.itemFields, 'quantity').label = 'How many'));
  await as(ce, () => rpc('update_settings', ['form', form]));
  const err = await as(member, () =>
    rejects(rpc('save_request', [null, { title: 'x' }, [{ item_name: 'x', quantity: '-2', unit_price: 1 }], 'draft']), /fix/)
  );
  assert.match(err.detail, /Item 1: How many must be a positive number/);
});

console.log('Archive & import');

const archiveRows = [
  { row_number: 2, fields: { Requestor: 'Ethan Wright', Date: '2024-09-12', 'Gross Cost': '138.03', 'Date Received': '' },
    order_date: '2024-09-12', requester: 'Ethan Wright', subteam: 'Brakes', item: 'Steel sheet', status: 'Received', ticket: '3272', cost: 138.03 },
  { row_number: 3, fields: { Requestor: 'Youssef', Date: 'not yet' }, order_date: 'not yet', requester: 'Youssef', cost: 'n/a' },
];

let importId;
await test('members cannot import; leads can import a past season', async () => {
  await as(member, () => rejects(rpc('import_archive', ['2024-2025', 'budget.xlsx', 'Orders', ['Requestor', 'Date'], archiveRows]), /does not allow/));
  const { rows } = await as(treasurer, () => rpc('import_archive', ['2024-2025', 'budget.xlsx', 'Orders', ['Requestor', 'Date'], archiveRows]));
  importId = rows[0].result;
  const saved = await db.query(`select row_number, order_date::text, cost::float, fields from archive_orders where import_id = $1 order by row_number`, [importId]);
  assert.equal(saved.rows.length, 2);
  assert.deepEqual([saved.rows[0].order_date, saved.rows[0].cost], ['2024-09-12', 138.03]);
  assert.deepEqual([saved.rows[1].order_date, saved.rows[1].cost], [null, null]); // messy values don't break the import
  assert.equal(saved.rows[1].fields.Date, 'not yet'); // …and the original text is kept
});

await test('every signed-in user can read the archive; anon cannot', async () => {
  const { rows } = await as(member, () => db.query(`select count(*)::int as n from archive_orders`));
  assert.equal(rows[0].n, 2);
  await as(null, () => rejects(db.query(`select * from archive_orders`), /permission denied/));
  await as(member, () => rejects(db.query(`delete from archive_orders`), /permission denied/));
});

await test('deleting an import removes its rows', async () => {
  await as(member, () => rejects(rpc('delete_archive_import', [importId]), /does not allow/));
  await as(ce, () => rpc('delete_archive_import', [importId]));
  assert.equal((await db.query(`select count(*)::int as n from archive_orders`)).rows[0].n, 0);
});

await test('import this season\'s sheet as requests with history', async () => {
  const sheet = [
    { title: 'Loctite glue (+3 more)', requester: 'Bella N', subsystem: 'Battery', priority: 'High', justification: 'Plug',
      date: '2026-08-25', status: 'Received', approver: 'Griffin', ticket: '5985', received_notes: 'Received, in office',
      items: [{ item_name: 'Loctite', vendor: 'lowes.com', quantity: '4', unit_price: '7.38', notes: '', data: { c_from_china: 'No' } }] },
    { title: 'Fuse', requester: 'Josh', subsystem: 'Battery', date: '2026-09-08', status: 'Ordered', approver: 'Josh', ticket: '6157',
      items: [{ item_name: 'Fuse', quantity: '1', unit_price: '29.99' }] },
    { title: 'Waiting', requester: 'Zach', subsystem: 'Battery', date: '2026-09-10', status: 'Submitted', items: [{ item_name: 'Cells', quantity: '2', unit_price: '5' }] },
  ];
  await as(member, () => rejects(rpc('import_requests', [sheet]), /does not allow/));
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'admin')`, [ce]);   // 142: only an Admin brings them in as already approved (tests/saferAccounts.test.mjs: the others)
  const { rows } = await as(ce, () => rpc('import_requests', [sheet]));
  await db.query(`delete from profile_roles where user_id = $1 and role = 'admin'`, [ce]);
  assert.equal(rows[0].result, 3);
  const got = await db.query(`
    select r.title, r.status, r.created_at::date::text as day, r.created_by,
           (select approver from approvals a where a.request_id = r.id) as approver,
           o.department_order_number as ticket, o.received_notes
    from requests r left join order_information o on o.request_id = r.id
    where r.requester in ('Bella N', 'Josh', 'Zach') order by r.created_at`);
  assert.deepEqual(got.rows.map((r) => [r.status, r.day, r.approver, r.ticket, r.created_by]), [
    ['Received', '2026-08-25', 'Griffin', '5985', null],
    ['Ordered', '2026-09-08', 'Josh', '6157', null],
    ['Submitted', '2026-09-10', null, null, null],
  ]);
  assert.equal(got.rows[0].received_notes, 'Received, in office');
});

await test('treasurer can mark an imported order as received', async () => {
  const { rows } = await db.query(`select id from requests where requester = 'Josh' and title = 'Fuse'`);
  await as(treasurer, () => rpc('mark_received', [rows[0].id, '2026-09-30', 'In office']));
  assert.equal((await db.query(`select status from requests where id = $1`, [rows[0].id])).rows[0].status, 'Received');
});

console.log('Shipping & cost adjustments');

await test('004 folds an imported "Shipping Costs" column into Shipping', async () => {
  const { rows } = await db.query(`select item_name, shipping_cost::float as ship, notes from request_items
                                   where request_id = '00000000-0000-0000-0000-00000000f01d' order by position`);
  assert.deepEqual(rows.map((r) => [r.item_name, r.ship, r.notes]), [
    ['Paid shipping', 9.15, ''],
    ['Prime', null, 'Keep dry · Shipping: N/A (Prime)'], // text kept in Notes
    ['No shipping', null, ''], //                           plain "n/a" dropped
  ]);
  const keys = (await currentForm()).itemFields.map((f) => f.key);
  assert.ok(!keys.includes('c_shipping_costs'));
  assert.equal(keys[keys.indexOf('unit_price') + 1], 'shipping_cost'); // right after Unit price
});

let costReq;
await test('members can enter shipping on a request', async () => {
  const items = [
    { item_name: 'Cells', vendor: 'Liion', quantity: 4, unit_price: 5, shipping_cost: '$12.00' },
    { item_name: 'Tape', vendor: 'Liion', quantity: 1, unit_price: 3 },
  ];
  const bad = await as(member, () => rejects(rpc('save_request', [null, { ...completeRequest, subsystem: 'Battery', justification: 'x', c_from_china: 'No', data: { c_from_china: 'No' } }, [{ ...items[0], shipping_cost: 'free' }], 'submit']), /fix/));
  assert.match(bad.detail, /Item 1: Shipping must be a number/);
  const { rows } = await as(member, () => rpc('save_request', [null, { ...completeRequest, subsystem: 'Battery', justification: 'x', data: { c_from_china: 'No' } }, items, 'submit']));
  costReq = (await db.query(`select id from requests where request_number = $1`, [rows[0].result])).rows[0].id;
  const saved = await db.query(`select item_name, shipping_cost::float as ship from request_items where request_id = $1 order by position`, [costReq]);
  assert.deepEqual(saved.rows.map((r) => r.ship), [12, null]);
});

const itemsOf = async (id) => (await db.query(`select id, item_name, unit_price::float as price, shipping_cost::float as ship from request_items where request_id = $1 order by position`, [id])).rows;

await test('costs can only be adjusted after approval, and only by the Treasurer', async () => {
  const [cells] = await itemsOf(costReq);
  await as(treasurer, () => rejects(rpc('update_item_costs', [costReq, [{ id: cells.id, unit_price: 6 }], '']), /once a request is approved/));
  await as(ce, () => rpc('review_request', [costReq, 'approve', '']));
  await as(ce, () => rejects(rpc('update_item_costs', [costReq, [{ id: cells.id, unit_price: 6 }], '']), /does not allow/));
  await as(member, () => rejects(rpc('update_item_costs', [costReq, [{ id: cells.id, unit_price: 6 }], '']), /does not allow/));
});

await test('Treasurer adjusts price and shipping; every change is logged', async () => {
  const [cells, tape] = await itemsOf(costReq);
  const { rows } = await as(treasurer, () =>
    rpc('update_item_costs', [costReq, [
      { id: cells.id, unit_price: '5.50', shipping_cost: '14.25' }, // both changed
      { id: tape.id, unit_price: 3, shipping_cost: '' },           // nothing changed
    ], 'Price went up at checkout'])
  );
  assert.equal(rows[0].result, 2);
  assert.deepEqual((await itemsOf(costReq)).map((i) => [i.price, i.ship]), [[5.5, 14.25], [3, null]]);
  const log = await db.query(`select field, old_value::float as old, new_value::float as new, reason, changed_by_name from cost_changes where request_id = $1 order by field`, [costReq]);
  assert.deepEqual(log.rows.map((r) => [r.field, r.old, r.new, r.reason, r.changed_by_name]), [
    ['shipping_cost', 12, 14.25, 'Price went up at checkout', 'Tess Treasurer'],
    ['unit_price', 5, 5.5, 'Price went up at checkout', 'Tess Treasurer'],
  ]);
});

await test('costs can still be changed after Ordered and Received; bad values are refused', async () => {
  const [cells] = await itemsOf(costReq);
  await as(treasurer, () => rpc('mark_ordered', [costReq, null, '7001', '']));
  await as(treasurer, () => rpc('update_item_costs', [costReq, [{ id: cells.id, shipping_cost: '0' }], 'Free shipping applied']));
  await as(treasurer, () => rpc('mark_received', [costReq, null, 'In office']));
  await as(treasurer, () => rpc('update_item_costs', [costReq, [{ id: cells.id, unit_price: '5.25' }], 'Refund']));
  assert.deepEqual((await itemsOf(costReq))[0], { ...cells, price: 5.25, ship: 0 });
  await as(treasurer, () => rejects(rpc('update_item_costs', [costReq, [{ id: cells.id, unit_price: '-1' }], '']), /number of 0 or more/));
  await as(treasurer, () => rejects(rpc('update_item_costs', [costReq, [{ id: '00000000-0000-0000-0000-000000000abc', unit_price: 1 }], '']), /not on/));
  assert.equal((await db.query(`select count(*)::int as n from cost_changes where request_id = $1`, [costReq])).rows[0].n, 4);
});

await test('members can read the cost history but not write it', async () => {
  const { rows } = await as(member, () => db.query(`select count(*)::int as n from cost_changes`));
  assert.ok(rows[0].n >= 4);
  await as(member, () => rejects(db.query(`delete from cost_changes`), /permission denied/));
});

console.log('Editable permissions');

const permsOf = async (role) =>
  (await db.query(`select permission from role_permissions where role = $1 order by 1`, [role])).rows.map((r) => r.permission);

await test('everyone signed in can read the permission list', async () => {
  // Ties in sort (people.accept and request.review are both 1) are ordered by key, so the list is always the same.
  const { rows } = await as(member, () => db.query(`select key from permissions order by sort, key`));
  assert.deepEqual(rows.map((r) => r.key), ['people.accept', 'people.subsystems', 'request.review', 'request.order', 'settings.edit', 'site.customize', 'seasons.manage', 'workflow.edit', 'finances.view', 'finances.edit', 'sponsors.view', 'sponsors.edit', 'evals.templates', 'evals.write', 'evals.view', 'evals.all', 'evals.assign', 'evals.types', 'users.manage', 'roles.edit',
    'inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage',
    'projects.view', 'projects.create', 'projects.manage', 'projects.kinds',
    'events.create', 'events.attendance', 'dates.manage', 'dates.own',
    'sgaa.edit', 'sgaa.messages', 'sgaa.alumni', 'site.admin']);
});

await test('members cannot change permissions', async () => {
  await as(member, () => rejects(rpc('set_role_permissions', ['member', ['request.review']]), /does not allow/));
});

await test('only "Edit roles & permissions" changes the grid; a new permission takes effect', async () => {
  const [cells] = await itemsOf(costReq);
  await as(ce, () => rejects(rpc('update_item_costs', [costReq, [{ id: cells.id, unit_price: 5 }], '']), /does not allow/));
  await as(ce, () => rejects(rpc('set_role_permissions', ['ce', ['request.review', 'request.order', 'settings.edit', 'users.manage']]), /roles\.edit/));
  await as(ce, () => rejects(rpc('create_role', ['Shadow Admin']), /roles\.edit/));
  await as(grid, () => rpc('set_role_permissions', ['ce', ['request.review', 'request.order', 'settings.edit', 'users.manage']]));
  assert.deepEqual(await permsOf('ce'), ['request.order', 'request.review', 'settings.edit', 'users.manage']);
  await as(ce, () => rpc('update_item_costs', [costReq, [{ id: cells.id, unit_price: 5 }], 'CE can order now']));
  await as(grid, () => rpc('set_role_permissions', ['ce', ['request.review', 'settings.edit', 'users.manage']])); // back to normal
});

await test('unknown permissions and roles are refused', async () => {
  await as(grid, () => rejects(rpc('set_role_permissions', ['ce', ['request.review', 'launch.rocket']]), /Unknown permission "launch.rocket"/));
  await as(grid, () => rejects(rpc('set_role_permissions', ['no_such_role', []]), /Unknown role/));
  assert.deepEqual(await permsOf('ce'), ['request.review', 'settings.edit', 'users.manage']); // unchanged
});

await test('you cannot change your own roles unless you are an Admin (042)', async () => {
  await as(ce, () => rejects(rpc('set_user_role', [ce, 'treasurer']), /can't change your own roles/));
  await as(ce, () => rejects(rpc('set_user_role', [ce, 'member']), /can't change your own roles/));
  assert.equal(await roleOf(ce), 'ce');
});

await test('nobody can remove the last way to manage people', async () => {
  // Removing it from one role is fine while another role still has it…
  await as(grid, () => rpc('set_role_permissions', ['ce', ['request.review', 'settings.edit']]));
  // …but not from the last role that has it.
  await as(grid, () => rejects(rpc('set_role_permissions', ['treasurer', ['request.order', 'settings.edit']]), /At least one person must keep/));
  assert.ok((await permsOf('treasurer')).includes('users.manage')); // rolled back
  await as(grid, () => rpc('set_role_permissions', ['ce', ['request.review', 'settings.edit', 'users.manage']])); // restore
});

await test('the whole grid saves at once, so "Manage people" can move between roles', async () => {
  // Per role, removing it from treasurer first would be refused; as one save it's fine.
  await as(grid, () => rpc('set_permission_matrix', [{ treasurer: ['request.order', 'settings.edit'], ce: ['request.review', 'settings.edit', 'users.manage'] }]));
  assert.ok(!(await permsOf('treasurer')).includes('users.manage'));
  // And a grid that leaves nobody able to manage people is refused as a whole.
  await as(grid, () => rejects(rpc('set_permission_matrix', [{ ce: ['request.review'], member: ['request.review'] }]), /At least one person must keep/));
  // Nothing from the refused save stuck (043: members don't accept people; 050: members see and use inventory).
  assert.deepEqual(await permsOf('member'), ['inventory.use', 'inventory.view', 'projects.view']);
  await as(grid, () => rpc('set_permission_matrix', [{ treasurer: ['request.order', 'settings.edit', 'users.manage'] }])); // restore
});

await test('the last person who can manage people cannot demote themselves', async () => {
  // Leave exactly one person with users.manage: only the treasurer role has it, and only `treasurer` holds it.
  await as(grid, () => rpc('set_role_permissions', ['ce', ['request.review', 'settings.edit']]));
  await setRole(other, 'member');
  // Since 042 nobody but an Admin changes their own roles, so this can't even start.
  await as(treasurer, () => rejects(rpc('set_user_role', [treasurer, 'member']), /can't change your own roles/));
  assert.equal(await roleOf(treasurer), 'treasurer');
  await as(grid, () => rpc('set_role_permissions', ['ce', ['request.review', 'settings.edit', 'users.manage']])); // restore
});

console.log('Seasons');

// The permission tests above left the CE with a hand-picked list; put the defaults back.
await db.exec(`insert into role_permissions (role, permission) values ('ce', 'seasons.manage') on conflict do nothing`);

const general = async () => (await db.query(`select value from app_settings where key = 'general'`)).rows[0].value;
const newDraft = async (who = member) => (await as(who, () => rpc('save_request', [null, { title: 'Season test' }, [], 'draft']))).rows[0].result;
const seasonOf = async (num) => (await db.query(`select season from requests where request_number = $1`, [num])).rows[0].season;

await test('existing requests belong to the current season', async () => {
  const { rows } = await db.query(`select count(*)::int as n from requests where season is distinct from '2026-2027'`);
  assert.equal(rows[0].n, 0);
});

await test('numbering continues within the current season', async () => {
  const before = (await db.query(`select max(substring(request_number from '\\d+$')::int) as n from requests where request_number like 'SG27-%'`)).rows[0].n;
  const num = await newDraft();
  assert.equal(num, `SG27-${String(before + 1).padStart(3, '0')}`); // prefix from the earlier prefix test
  assert.equal(await seasonOf(num), '2026-2027');
});

await test('the season can only change through "Start new season"', async () => {
  const g = await general();
  await as(ce, () => rpc('update_settings', ['general', { ...g, season: '2030-2031', seasonPrefix: 'X' }]));
  assert.equal((await general()).season, '2026-2027');
});

await test('members cannot start a new season; bad seasons are refused', async () => {
  await as(member, () => rejects(rpc('start_new_season', ['2027-2028']), /does not allow/));
  await as(ce, () => rejects(rpc('start_new_season', ['27-28']), /YYYY-YYYY/));
  await as(ce, () => rejects(rpc('start_new_season', ['2027-2029']), /YYYY-YYYY/));
  await as(ce, () => rejects(rpc('start_new_season', ['2025-2026']), /must come after/));
  await as(ce, () => rejects(rpc('start_new_season', ['2028-2029']), /can't be skipped/));   // 106
});

let oldOrder;
await test('starting 2027-2028 restarts numbering at SG27-001', async () => {
  // Put the prefix back to the normal SG so the new season prefix is SG + 27.
  const g = await general();
  await as(ce, () => rpc('update_settings', ['general', { ...g, requestIdPrefix: 'SG' }]));
  oldOrder = (await db.query(`select request_number from requests where status = 'Ordered' limit 1`)).rows[0]?.request_number;
  const { rows } = await as(ce, () => rpc('start_new_season', ['2027-2028']));
  assert.equal(rows[0].result, 'SG27');
  assert.deepEqual([(await general()).season, (await general()).seasonPrefix], ['2027-2028', 'SG27']);
  const a = await newDraft();
  const b = await newDraft(other);
  assert.deepEqual([a, b], ['SG27-001', 'SG27-002']);
  assert.deepEqual([await seasonOf(a), await seasonOf(b)], ['2027-2028', '2027-2028']);
});

await test('last season\'s requests keep their season and can still be finished', async () => {
  assert.equal(await seasonOf('SG-001'), '2026-2027');
  if (oldOrder) {
    const id = (await db.query(`select id from requests where request_number = $1`, [oldOrder])).rows[0].id;
    await as(treasurer, () => rpc('mark_received', [id, null, 'Arrived after the rollover']));
    assert.equal(await seasonOf(oldOrder), '2026-2027');
  }
});

await test('you can\'t start the same (or an earlier) season twice', async () => {
  await as(ce, () => rejects(rpc('start_new_season', ['2027-2028']), /already started/));   // 106: says who, and when
  await as(ce, () => rejects(rpc('start_new_season', ['2026-2027']), /must come after/));
});

console.log('One vendor per request');

const twoVendors = [
  { item_name: 'Bolts', vendor: 'McMaster-Carr', quantity: 1, unit_price: 5 },
  { item_name: 'Cable', vendor: 'Aircraft Spruce', quantity: 1, unit_price: 9 },
];
const vendorRequest = { ...completeRequest, subsystem: 'Battery', justification: 'x', data: { c_from_china: 'No' } };

await test('a request with items from two vendors is refused (drafts too)', async () => {
  const err = await as(member, () => rejects(rpc('save_request', [null, vendorRequest, twoVendors, 'submit']), /fix/));
  assert.match(err.detail, /same vendor\. This one has: Aircraft Spruce, McMaster-Carr\. Split them/);
  await as(member, () => rejects(rpc('save_request', [null, { title: 'Draft' }, twoVendors, 'draft']), /fix/));
});

await test('the rule can be turned off in settings', async () => {
  const form = await currentForm();
  await as(ce, () => rpc('update_settings', ['form', { ...form, oneVendorPerRequest: false }]));
  const { rows } = await as(member, () => rpc('save_request', [null, vendorRequest, twoVendors, 'submit']));
  assert.match(rows[0].result, /-\d{3}$/);
  await as(ce, () => rpc('update_settings', ['form', { ...form, oneVendorPerRequest: true }]));
});

await test('the rule is skipped when the Vendor field is hidden', async () => {
  const form = await currentForm();
  const hidden = { ...form, itemFields: form.itemFields.map((f) => (f.key === 'vendor' ? { ...f, hidden: true, required: false } : f)) };
  await as(ce, () => rpc('update_settings', ['form', hidden]));
  await as(member, () => rpc('save_request', [null, vendorRequest, twoVendors, 'submit']));
  await as(ce, () => rpc('update_settings', ['form', form]));
});

console.log('Multiple roles & Admin');

// Since 042 only an Admin hands out roles that can manage people (CE, Treasurer).
const firstAdmin = await signUp('first.admin@ufl.edu', 'Fay First');
await setRole(firstAdmin, 'admin');

await test('someone can hold several roles; their permissions combine', async () => {
  await as(firstAdmin, () => rpc('set_user_roles', [other, ['treasurer', 'ce']]));
  assert.equal(await roleOf(other), 'ce,treasurer');
  // They can both review (CE) and order (Treasurer).
  const req = await as(member, () => rpc('save_request', [null, vendorRequest, [twoVendors[0]], 'submit']));
  const id = (await db.query(`select id from requests where request_number = $1`, [req.rows[0].result])).rows[0].id;
  await as(other, () => rpc('review_request', [id, 'approve', '']));
  await as(other, () => rpc('mark_ordered', [id, null, '9001', '']));
  assert.equal((await db.query(`select status from requests where id = $1`, [id])).rows[0].status, 'Ordered');
});

await test('no roles means Member; unknown roles are refused', async () => {
  await as(firstAdmin, () => rpc('set_user_roles', [other, []]));
  assert.equal(await roleOf(other), 'member');
  await as(firstAdmin, () => rejects(rpc('set_user_roles', [other, ['ce', 'wizard']]), /Unknown role "wizard"/));
  assert.equal(await roleOf(other), 'member'); // unchanged
});

await test('Admin has every permission, including the new ones', async () => {
  const perms = (await db.query(`select string_agg(permission, ',' order by permission) as p from role_permissions where role = 'admin'`)).rows[0].p;
  assert.equal(perms, 'dates.manage,dates.own,evals.assign,evals.templates,evals.types,evals.view,evals.write,events.attendance,events.create,finances.edit,finances.view,inventory.count,inventory.manage,inventory.receive,inventory.use,inventory.view,people.accept,people.subsystems,projects.create,projects.kinds,projects.manage,projects.view,request.order,request.review,roles.edit,seasons.manage,settings.edit,sgaa.alumni,sgaa.edit,sgaa.messages,site.admin,site.customize,sponsors.edit,sponsors.view,users.manage,workflow.edit');
});

await test('custom roles: create, rename, grant, and delete', async () => {
  await as(member, () => rejects(rpc('create_role', ['Aero Lead']), /does not allow/));
  const key = (await as(grid, () => rpc('create_role', ['Aero Lead']))).rows[0].result;
  assert.equal(key, 'aero_lead');
  await as(grid, () => rejects(rpc('create_role', ['aero lead']), /already a role/));
  await as(grid, () => rpc('rename_role', [key, 'Team Lead']));
  await as(grid, () => rpc('set_permission_matrix', [{ [key]: ['request.review'] }]));
  await as(ce, () => rpc('set_user_roles', [other, [key]]));
  // Deleting the role leaves them as a Member.
  await as(grid, () => rejects(rpc('delete_role', ['treasurer']), /Built-in roles/));
  await as(grid, () => rpc('delete_role', [key]));
  assert.equal(await roleOf(other), 'member');
  assert.equal((await db.query(`select count(*)::int as n from roles where key = $1`, [key])).rows[0].n, 0);
});

await test('lockout protection still holds with several roles', async () => {
  // treasurer + ce both have users.manage; strip it from everyone except a role nobody holds…
  await as(grid, () => rejects(rpc('set_permission_matrix', [{
    ce: ['request.review'], treasurer: ['request.order'], admin: ['request.review', 'roles.edit'],
  }]), /At least one person must keep/));
});

// The extra Admin was only for the tests above (Admins get notifications, so it would change later lists).
await db.query(`delete from auth.users where id = $1`, [firstAdmin]);

console.log('Finer permissions');

await test('lists & appearance need "Customize lists & appearance"', async () => {
  await as(ce, () => rejects(rpc('update_settings', ['appearance', { statuses: {} }]), /site.customize/));
  await setRole(other, 'admin');
  await as(other, () => rpc('update_settings', ['appearance', { statuses: { Ordered: { label: 'Purchased', color: 'blue' } } }]));
  await as(other, () => rpc('update_settings', ['lists', { requests: { columns: ['requested', 'title', 'c_cost_center'] } }]));
  const { rows } = await db.query(`select key, value from app_settings where key in ('appearance', 'lists') order by key`);
  assert.equal(rows[0].value.statuses.Ordered.label, 'Purchased');
  assert.deepEqual(rows[1].value.requests.columns, ['requested', 'title', 'c_cost_center']);
  await as(ce, () => rejects(rpc('update_settings', ['bogus', {}]), /Unknown settings key/));
});

await test('seasons & imports need "Seasons & imports"', async () => {
  await as(grid, () => rpc('set_permission_matrix', [{ ce: ['request.review', 'settings.edit', 'users.manage'] }]));
  await as(ce, () => rejects(rpc('import_archive', ['2020-2021', 'x.xlsx', 'Sheet1', ['A'], [{ row_number: 2, fields: { A: '1' } }]]), /seasons.manage/));
  await as(ce, () => rejects(rpc('start_new_season', ['2030-2031']), /seasons.manage/));
  await as(grid, () => rpc('set_permission_matrix', [{ ce: ['request.review', 'settings.edit', 'seasons.manage', 'users.manage'] }]));
});

console.log('Settings history');

const history = async (key) =>
  (await db.query(`select id, value, changed_by_name, note from settings_history where key = $1 order by id`, [key])).rows;

await test('every settings change is kept as a version, with who made it', async () => {
  const before = (await history('form')).length;
  const form = await currentForm();
  await as(ce, () => rpc('update_settings', ['form', { ...form, priorities: [...form.priorities, 'Someday'] }]));
  const after = await history('form');
  assert.equal(after.length, before + 1);
  assert.equal(after.at(-1).changed_by_name, 'Griffin York');
  assert.ok(after.at(-1).value.priorities.includes('Someday'));
  // Saving identical settings doesn't add noise.
  await as(ce, () => rpc('update_settings', ['form', after.at(-1).value]));
  assert.equal((await history('form')).length, before + 1);
});

await test('restoring a version puts it back (and is itself a new version)', async () => {
  const versions = await history('form');
  const previous = versions.at(-2);
  await as(ce, () => rpc('restore_settings_version', [previous.id]));
  assert.ok(!(await currentForm()).priorities.includes('Someday'));
  const now = await history('form');
  assert.equal(now.length, versions.length + 1);
  assert.match(now.at(-1).note, /^Restored the version from/);
});

await test('restore uses the same permission checks as saving', async () => {
  const [version] = (await history('appearance')).slice(-1);
  await as(member, () => rejects(rpc('restore_settings_version', [version.id]), /does not allow/));
  await as(ce, () => rejects(rpc('restore_settings_version', [version.id]), /site.customize/));
});

await test('permission grid changes are versioned and can be undone', async () => {
  const before = await history('permissions');
  await as(grid, () => rpc('set_permission_matrix', [{ member: ['request.review'] }]));
  const after = await history('permissions');
  assert.equal(after.length, before.length + 1);
  assert.deepEqual(after.at(-1).value.member, ['request.review']);
  await as(grid, () => rpc('restore_settings_version', [before.at(-1).id]));
  assert.deepEqual(await permsOf('member'), ['inventory.use', 'inventory.view', 'projects.view']); // as before (050's and 051's defaults)
});

await test('even the first Lists/Appearance change can be undone (back to defaults)', async () => {
  const versions = await history('appearance');
  assert.deepEqual(versions[0].value, {}); // starting point = built-in defaults
  await as(other, () => rpc('restore_settings_version', [versions[0].id])); // `other` is Admin
  assert.deepEqual((await db.query(`select value from app_settings where key = 'appearance'`)).rows[0].value, {});
});

await test('the history starts with the settings as they were before 008', async () => {
  const first = (await db.query(`select changed_by_name, note from settings_history order by id limit 1`)).rows[0];
  assert.deepEqual(first, { changed_by_name: 'Before history started', note: 'Starting point' });
});

console.log('Form sections, conditions & limits');

const oneItem = [{ item_name: 'Bolts', vendor: 'McMaster-Carr', quantity: 1, unit_price: 5 }];
const submit = (request, items = oneItem) => as(member, () => rpc('save_request', [null, request, items, 'submit']));
const saveForm = async (edit) => as(ce, async () => rpc('update_settings', ['form', await withFields(edit)]));

await test('section headings are allowed on requests, never required, and not on items', async () => {
  await saveForm((f) => f.requestFields.push({ key: 'c_funding_section', label: 'Funding', type: 'section', required: false }));
  await as(ce, async () => rejects(rpc('update_settings', ['form', await withFields((f) => (field(f.requestFields, 'c_funding_section').required = true))]), /can't be required/));
  await as(ce, async () => rejects(rpc('update_settings', ['form', await withFields((f) => f.itemFields.push({ key: 'c_sec', label: 'Sec', type: 'section' }))]), /unknown type/));
  await submit(vendorRequest); // a section never blocks a submit
});

await test('a field shown only when another matches is only required then — and hidden answers are dropped', async () => {
  await saveForm((f) =>
    f.requestFields.push(
      { key: 'c_scholarship', label: 'Scholarship funding?', type: 'yesno', required: false },
      { key: 'c_scholarship_form', label: 'Scholarship form sent?', type: 'yesno', required: true, showIf: { field: 'c_scholarship', op: 'equals', value: 'Yes' } }
    )
  );
  // Condition not met: not required, and a stray answer isn't saved.
  const { rows } = await submit({ ...vendorRequest, data: { ...vendorRequest.data, c_scholarship: 'No', c_scholarship_form: 'Yes' } });
  const saved = (await db.query(`select data from requests where request_number = $1`, [rows[0].result])).rows[0].data;
  assert.equal(saved.c_scholarship_form, undefined);
  // Condition met: now it's required.
  const err = await rejects(submit({ ...vendorRequest, data: { ...vendorRequest.data, c_scholarship: 'Yes' } }), /fix/);
  assert.match(err.detail, /Scholarship form sent\? is required/);
});

await test('conditions work on built-in fields too (e.g. Needed by only for Urgent)', async () => {
  await saveForm((f) => (field(f.requestFields, 'needed_by').showIf = { field: 'priority', op: 'isOneOf', value: ['Urgent'] }));
  await submit({ ...vendorRequest, priority: 'Normal', needed_by: '' });
  const err = await rejects(submit({ ...vendorRequest, priority: 'Urgent', needed_by: '' }), /fix/);
  assert.match(err.detail, /Needed by is required/);
  await saveForm((f) => delete field(f.requestFields, 'needed_by').showIf);
});

await test('item fields can depend on the same item (e.g. only for McMaster)', async () => {
  await saveForm((f) => f.itemFields.push({ key: 'c_pack', label: 'Pack size', type: 'text', required: true, showIf: { field: 'vendor', op: 'equals', value: 'mcmaster-carr' } }));
  const err = await rejects(submit(vendorRequest), /fix/);
  assert.match(err.detail, /Item 1: Pack size is required/);
  await submit(vendorRequest, [{ ...oneItem[0], vendor: 'Uline' }]); // other vendor: not asked
  await submit(vendorRequest, [{ ...oneItem[0], data: { c_pack: '50' } }]);
  await saveForm((f) => (f.itemFields = f.itemFields.filter((x) => x.key !== 'c_pack')));
});

await test('min, max and maximum length are enforced', async () => {
  await saveForm((f) =>
    f.requestFields.push(
      { key: 'c_budget_line', label: 'Budget line', type: 'number', required: false, min: '1', max: '100' },
      { key: 'c_code', label: 'Account code', type: 'text', required: false, maxLength: '5' }
    )
  );
  const err = await rejects(submit({ ...vendorRequest, data: { ...vendorRequest.data, c_budget_line: '150', c_code: 'ABCDEFG' } }), /fix/);
  assert.match(err.detail, /Budget line must be at most 100/);
  assert.match(err.detail, /Account code must be 5 characters or fewer/);
  const low = await rejects(submit({ ...vendorRequest, data: { ...vendorRequest.data, c_budget_line: '0' } }), /fix/);
  assert.match(low.detail, /Budget line must be at least 1/);
  await submit({ ...vendorRequest, data: { ...vendorRequest.data, c_budget_line: '42', c_code: 'AB12' } });
});

await test('broken rules are refused when saving the form', async () => {
  const bad = [
    [(f) => (field(f.requestFields, 'title').showIf = { field: 'priority', op: 'isFilled' }), /always shown/],
    [(f) => (field(f.requestFields, 'c_code').showIf = { field: 'c_code', op: 'isFilled' }), /depend on itself/],
    [(f) => (field(f.requestFields, 'c_code').showIf = { field: 'priority', op: 'contains', value: 'x' }), /unknown rule/],
    [(f) => (field(f.requestFields, 'c_code').showIf = { field: 'priority', op: 'equals' }), /needs a value/],
    [(f) => (field(f.requestFields, 'c_code').showIf = { field: 'c_nope', op: 'isFilled' }), /doesn't exist/],
    [(f) => Object.assign(field(f.requestFields, 'c_budget_line'), { min: '10', max: '5' }), /more than its maximum/],
    [(f) => (field(f.requestFields, 'c_code').maxLength = '0'), /between 1 and 5000/],
  ];
  for (const [edit, pattern] of bad) await as(ce, async () => rejects(rpc('update_settings', ['form', await withFields(edit)]), pattern));
});

await test('request page layout and export templates need "Customize lists & appearance"', async () => {
  await as(ce, () => rejects(rpc('update_settings', ['layout', { detailFields: ['requester'] }]), /site.customize/));
  await as(other, () => rpc('update_settings', ['exports', { templates: [{ id: 'dept', name: 'Dept form', rowPer: 'item', columns: ['id', 'item_name'] }] }]));
  await as(other, () => rpc('update_settings', ['layout', { detailFields: ['requester', 'c_cost_center'] }]));
  await as(other, () => rejects(rpc('update_settings', ['appearance', { accent: 'orange' }]), /accent color/));
  await as(other, () => rpc('update_settings', ['appearance', { accent: '#0b7a3e' }]));
});

console.log('\nWorkflow rules, budgets, notifications (010)');

const admin = await signUp('admin@ufl.edu', 'Ada Admin');
const ce2 = await signUp('ce2@ufl.edu', 'Cara Second');
await setRole(admin, 'admin');
await setRole(ce2, 'ce');
await setRole(other, 'member'); // earlier tests made Otto an admin
await saveForm((f) => f.subsystems.push('Aero', 'Suspension'));
const numberOf = (res) => res.rows[0].result;
const planOf = async (number) => (await db.query(`select approval_plan from requests where request_number = $1`, [number])).rows[0].approval_plan;
const setWorkflow = (value) => as(admin, () => rpc('update_settings', ['workflow', value]));
const outbox = async () => (await db.query(`select event, email, channel from notification_outbox order by id`)).rows;
const review = (who, number, decision, comment = '') =>
  as(who, async () => {
    const { rows } = await db.query(`select id from requests where request_number = $1`, [number]);
    return rpc('review_request', [rows[0].id, decision, comment]);
  });

await test('workflow settings need "Workflow, budgets & notifications"; notification settings need "Run one.solar" (077)', async () => {
  await as(ce, () => rejects(rpc('update_settings', ['workflow', { rules: [] }]), /workflow.edit/));
  await as(ce, () => rejects(rpc('update_settings', ['notifications', { enabled: true }]), /site.admin/));
  await as(admin, () => rejects(rpc('update_settings', ['workflow', { rules: {} }]), /must be a list/));
  await as(admin, () => rejects(rpc('update_settings', ['notifications', { siteUrl: 'example.com' }]), /https/));
});

await test('077: "Run one.solar" alone opens notifications and diagnostics, not approval rules', async () => {
  const notifications = (await db.query(`select value from app_settings where key = 'notifications'`)).rows[0]?.value || {};
  await db.exec(`insert into role_permissions (role, permission) values ('ce', 'site.admin')`);
  try {
    await as(ce, () => rpc('update_settings', ['notifications', notifications]));
    await as(ce, () => rejects(rpc('update_settings', ['workflow', { rules: [] }]), /workflow.edit/));
    await as(ce, () => rpc('purge_old_diagnostics', []));
    assert.equal((await db.query(`select public.role_is_privileged('ce') as p`)).rows[0].p, true, 'only Admins hand out a position that can run the site');
  } finally {
    await db.exec(`delete from role_permissions where role = 'ce' and permission = 'site.admin'`);
  }
  // Every position that had workflow.edit got site.admin too (nobody lost a page).
  const missing = (await db.query(`select role from role_permissions w where permission = 'workflow.edit'
    and not exists (select 1 from role_permissions s where s.role = w.role and s.permission = 'site.admin')`)).rows;
  assert.deepEqual(missing, []);
});

await test('no rules: any CE approves, as before', async () => {
  const number = numberOf(await submit(vendorRequest));
  assert.equal((await planOf(number)).type, 'any');
  await review(ce2, number, 'approve');
  assert.equal(await statusOf(number), 'Approved');
});

await test('rules: auto-approve small orders, specific CE for a cost center, first match wins', async () => {
  await setWorkflow({
    rules: [
      { name: 'Battery', when: { field: 'subsystem', op: 'equals', value: 'battery' }, then: { type: 'people', people: [ce2] } },
      { name: 'Small', when: { maxTotal: '10' }, then: { type: 'auto' } },
    ],
  });
  // $5 Battery order: Battery matches first, so it waits for Cara.
  const battery = numberOf(await submit(vendorRequest));
  assert.deepEqual(await planOf(battery).then((p) => [p.rule, p.type, p.people]), ['Battery', 'people', [ce2]]);
  await rejects(review(ce, battery, 'approve'), /Only Cara Second can review/);
  await review(admin, battery, 'request_changes', 'Admins can step in'); // workflow.edit can always review
  assert.equal(await statusOf(battery), 'Changes Requested');

  // $5 Suspension order: auto-approved with a note in the history.
  const small = numberOf(await submit({ ...vendorRequest, subsystem: 'Suspension' }));
  assert.equal(await statusOf(small), 'Approved');
  const { rows } = await db.query(`select approver, comment from approvals a join requests r on r.id = a.request_id where request_number = $1`, [small]);
  assert.deepEqual(rows.map((r) => r.approver), ['Automatic']);
  assert.match(rows[0].comment, /"Small"/);

  // $50 Suspension order: no rule matches → any CE.
  const big = numberOf(await submit({ ...vendorRequest, subsystem: 'Suspension' }, [{ ...oneItem[0], unit_price: 50 }]));
  assert.equal((await planOf(big)).type, 'any');
  await rejects(review(member, big, 'approve'), /request.review/);
});

await test('"all of" needs every listed person, counted since the last submit', async () => {
  await setWorkflow({ rules: [{ name: 'Big', when: { minTotal: '100' }, then: { type: 'people', people: [ce, ce2], needAll: true } }] });
  const items = [{ ...oneItem[0], unit_price: 150 }];
  const number = numberOf(await submit(vendorRequest, items));
  await review(ce, number, 'approve');
  assert.equal(await statusOf(number), 'Submitted'); // still waiting on Cara
  await review(ce2, number, 'request_changes', 'Cheaper please');
  // Resubmitted: Griffin's earlier approval no longer counts.
  const { rows } = await db.query(`select id from requests where request_number = $1`, [number]);
  await as(member, () => rpc('save_request', [rows[0].id, vendorRequest, items, 'submit']));
  await review(ce2, number, 'approve');
  assert.equal(await statusOf(number), 'Submitted');
  await review(ce, number, 'approve');
  assert.equal(await statusOf(number), 'Approved');
});

await test('budgets can block the approval that would go over', async () => {
  await setWorkflow({ rules: [], budgets: { field: 'subsystem', amounts: { Aero: '100' }, block: true } });
  const aero = { ...vendorRequest, subsystem: 'Aero' };
  const first = numberOf(await submit(aero, [{ ...oneItem[0], unit_price: 60 }]));
  await review(ce, first, 'approve');
  const second = numberOf(await submit(aero, [{ ...oneItem[0], unit_price: 60 }]));
  await rejects(review(ce, second, 'approve'), /This goes over its budget\. To approve it anyway/); // this CE can't see Finances here (136)
  assert.equal(await statusOf(second), 'Submitted');
  await review(ce, second, 'reject', 'Over budget'); // rejecting is always allowed
  // Without "block" it's only shown on the website.
  await setWorkflow({ rules: [], budgets: { field: 'subsystem', amounts: { Aero: '100' }, block: false } });
  const third = numberOf(await submit(aero, [{ ...oneItem[0], unit_price: 60 }]));
  await review(ce, third, 'approve');
  assert.equal(await statusOf(third), 'Approved');
});

await test('notifications are off until turned on', async () => {
  await submit(vendorRequest);
  assert.equal((await outbox()).length, 0);
});

await test('each step queues email / Teams messages for the right people', async () => {
  await setWorkflow({ rules: [] });
  await db.exec(`delete from profile_roles where role = 'ce' and user_id <> '${ce}'`); // one CE, to keep this readable
  await as(admin, () => rpc('update_settings', ['notifications', {
    enabled: true, undoSeconds: 0, siteUrl: 'https://solar-gators.github.io/Orders-Form/',   // (the wait for an Undo: undoSteps.test.mjs)
    events: { submitted: { email: true, teams: true }, approved: { email: true }, ready_to_order: { teams: true }, ordered: { email: true }, received: { email: true, teams: true } },
  }]));
  await as(member, () => rpc('update_my_notification_prefs', [true, false])); // Mia: email only
  const number = numberOf(await submit(vendorRequest, [{ ...oneItem[0], unit_price: 20 }]));
  await review(ce, number, 'approve', 'Go for it');
  const { rows } = await db.query(`select id from requests where request_number = $1`, [number]);
  await as(treasurer, () => rpc('mark_ordered', [rows[0].id, '2026-09-30', 'PO-77', '']));
  await as(treasurer, () => rpc('mark_received', [rows[0].id, '2026-10-03', 'In office']));
  // Admins have every permission, so they hear about approvals and orders too.
  assert.deepEqual((await outbox()).map((m) => `${m.event} ${m.email} ${m.channel}`).sort(), [
    'submitted admin@ufl.edu email', 'submitted admin@ufl.edu teams',
    'submitted ce@ufl.edu email', 'submitted ce@ufl.edu teams',
    'approved member@ufl.edu email',
    'ready_to_order admin@ufl.edu teams', 'ready_to_order treasurer@ufl.edu teams',
    'ordered member@ufl.edu email',
    'received member@ufl.edu email', // Mia turned Teams off
  ].sort());
  const { rows: [msg] } = await db.query(`select payload from notification_outbox where event = 'ordered'`);
  assert.equal(msg.payload.request_number, number);
  assert.equal(msg.payload.ticket, 'PO-77');
  const { rows: [arrived] } = await db.query(`select payload from notification_outbox where event = 'received'`);
  assert.deepEqual([arrived.payload.where, arrived.payload.received_by], ['In office', 'Tess Treasurer']); // where it is now
  assert.equal(Number(msg.payload.total), 20);
  assert.match(msg.payload.recipient_name, /^Mia/);
  await db.exec(`insert into profile_roles (user_id, role) values ('${ce2}', 'ce')`);
});

await test('the outbox is private to workflow admins; test messages go to yourself', async () => {
  await as(member, async () => assert.equal((await db.query(`select * from notification_outbox`)).rows.length, 0));
  await as(member, () => rejects(db.query(`delete from notification_outbox`), /permission denied/));
  await as(ce, () => rejects(rpc('queue_test_notification', ['email']), /site.admin/));
  await as(admin, () => rpc('queue_test_notification', ['teams']));
  await as(admin, async () => {
    const { rows } = await db.query(`select event, email, channel from notification_outbox order by id desc limit 1`);
    assert.deepEqual(rows[0], { event: 'test', email: 'admin@ufl.edu', channel: 'teams' });
  });
});

await test('the sender claims each message once, retries failures, then gives up', async () => {
  await as(member, () => rejects(rpc('claim_notifications', [5]), /permission denied/));
  await db.exec('grant all on notification_outbox to service_role'); // Supabase grants this by default
  await db.exec('set role service_role');
  try {
    const first = (await db.query(`select * from claim_notifications(3)`)).rows;
    const second = (await db.query(`select * from claim_notifications(100)`)).rows;
    assert.equal(first.length, 3);
    assert.equal(new Set([...first, ...second].map((r) => r.id)).size, first.length + second.length); // no overlap
    const id = first[0].id;
    await db.query(`select finish_notification($1, true, '')`, [first[1].id]);
    await db.query(`update notification_outbox set event = 'items_changed' where id = $1`, [id]); // news that stays true: outdated news isn't tried again (124)
    for (let i = 0; i < 5; i++) {
      await db.query(`select finish_notification($1, false, 'Mailbox unavailable')`, [id]);
      if (i === 4) break;
      const wait = (await db.query(`select status, round(extract(epoch from send_after - now()) / 60)::int m from notification_outbox where id = $1`, [id])).rows[0];
      assert.deepEqual(wait, { status: 'pending', m: [5, 30, 120, 720][i] }); // longer before each new try (124)
      assert.equal((await db.query(`select * from claim_notifications(100)`)).rows.filter((r) => r.id === id).length, 0); // not yet
      await db.query(`update notification_outbox set send_after = now() where id = $1`, [id]);
      await db.query(`select * from claim_notifications(100)`); // time's up → picked up again
    }
    const row = async (x) => (await db.query(`select status, attempts, error from notification_outbox where id = $1`, [x])).rows[0];
    assert.deepEqual(await row(id), { status: 'failed', attempts: 5, error: 'Mailbox unavailable' });
    assert.deepEqual(await row(first[1].id), { status: 'sent', attempts: 1, error: '' });
  } finally {
    await db.exec('reset role');
  }
  await as(admin, async () => {
    const { rows } = await db.query(`select id from notification_outbox where status = 'failed'`);
    await rpc('retry_notification', [rows[0].id]);
    assert.equal((await db.query(`select status from notification_outbox where id = $1`, [rows[0].id])).rows[0].status, 'pending');
  });
});

await test('each person can mute single events per channel (011)', async () => {
  await db.exec(`delete from notification_outbox`);
  await as(member, () => rpc('update_my_notification_prefs', [true, true]));
  // Mia: no "approved" email, no "received" at all; junk keys are dropped.
  await as(member, () => rpc('update_my_notification_events', [{
    approved: { email: false }, received: { email: false, teams: false }, launched: { email: false }, ordered: { email: 'no' },
  }]));
  const { rows: [p] } = await db.query(`select notify_events from profiles where id = $1`, [member]);
  assert.deepEqual(p.notify_events, { approved: { email: false }, received: { email: false, teams: false }, ordered: {} });
  await as(admin, () => rpc('update_settings', ['notifications', {
    enabled: true, undoSeconds: 0, events: Object.fromEntries(['approved', 'ordered', 'received'].map((e) => [e, { email: true, teams: true }])),
  }]));
  const number = numberOf(await submit(vendorRequest, [{ ...oneItem[0], unit_price: 20 }]));
  await review(ce, number, 'approve');
  const { rows } = await db.query(`select id from requests where request_number = $1`, [number]);
  await as(treasurer, () => rpc('mark_ordered', [rows[0].id, '2026-09-30', 'PO-78', '']));
  await as(treasurer, () => rpc('mark_received', [rows[0].id, '2026-10-03', 'In office']));
  const mine = (await outbox()).filter((m) => m.email === 'member@ufl.edu').map((m) => `${m.event} ${m.channel}`).sort();
  assert.deepEqual(mine, ['approved teams', 'ordered email', 'ordered teams']);
  await as(member, () => rejects(rpc('update_my_notification_events', [[]]), /JSON object/));
});

await test('imported requests are linked to accounts by name (012)', async () => {
  const ownerOf = async (requester) =>
    (await db.query(`select p.full_name from requests r left join profiles p on p.id = r.created_by where r.requester = $1 limit 1`, [requester])).rows[0]?.full_name ?? null;
  // Imported earlier as "Bella N", "Josh", "Zach", with no account behind them.
  assert.equal(await ownerOf('Bella N'), null);
  await signUp('bella@ufl.edu', 'Bella Nguyen'); // first name + initial
  await signUp('josh@ufl.edu', 'Josh  Weiss'); // first name only (the only Josh)
  await signUp('zach1@ufl.edu', 'Zach Adams'); // the only Zach so far: gets "Zach"
  await signUp('zach2@ufl.edu', 'Zach Brown');
  assert.deepEqual([await ownerOf('Bella N'), await ownerOf('Josh'), await ownerOf('Zach')], ['Bella Nguyen', 'Josh  Weiss', 'Zach Adams']);
  // A lead fixes it by hand; only leads can.
  const zachReq = (await db.query(`select id from requests where requester = 'Zach'`)).rows[0].id;
  const zach2Id = (await db.query(`select id from profiles where email = 'zach2@ufl.edu'`)).rows[0].id;
  await as(member, () => rejects(rpc('set_request_owner', [zachReq, zach2Id]), /does not allow/));
  await as(ce, () => rpc('set_request_owner', [zachReq, zach2Id]));
  assert.equal(await ownerOf('Zach'), 'Zach Brown');
  await as(ce, () => rpc('set_request_owner', [zachReq, null])); // "no account", on purpose
  await signUp('zach3@ufl.edu', 'Zach Cole');
  assert.equal(await ownerOf('Zach'), null); // a hand-picked choice is never re-matched

  // New imports link straight away; middle names and punctuation don't matter.
  const sheet = [
    { title: 'Tape', requester: 'bella  nguyen', subsystem: 'Battery', date: '2026-09-12', status: 'Received', items: [{ item_name: 'Tape', quantity: '1', unit_price: '3' }] },
    { title: 'Wire', requester: 'Zach A.', subsystem: 'Battery', date: '2026-09-12', status: 'Received', items: [{ item_name: 'Wire', quantity: '1', unit_price: '3' }] },
  ];
  await as(admin, () => rpc('import_requests', [sheet]));
  assert.equal(await ownerOf('bella  nguyen'), 'Bella Nguyen');
  assert.equal(await ownerOf('Zach A.'), 'Zach Adams');

  // Several people share a first name: "Zach" alone isn't guessed.
  await as(admin, () => rpc('import_requests', [[{ title: 'Nuts', requester: 'Zach', subsystem: 'Battery', date: '2026-09-13', status: 'Received', items: [{ item_name: 'Nuts', quantity: '1', unit_price: '1' }] }]]));
  assert.equal((await db.query(`select created_by from requests where title = 'Nuts'`)).rows[0].created_by, null);

  // 048: renaming yourself no longer picks up requests (someone could rename to take them); joining does.
  await as(admin, () => rpc('import_requests', [[{ title: 'Bolts', requester: 'Pat Quinn', subsystem: 'Battery', date: '2026-09-13', status: 'Received', items: [{ item_name: 'Bolts', quantity: '1', unit_price: '1' }] }]]));
  const pat = await signUp('pat@ufl.edu', 'PQ');
  assert.equal(await ownerOf('Pat Quinn'), null);
  await as(pat, () => rpc('update_my_profile', ['Pat Quinn']));
  assert.equal(await ownerOf('Pat Quinn'), null);
  // Requests made on the site keep their real owner.
  assert.equal((await db.query(`select count(*)::int n from requests r join profiles p on p.id = r.created_by where r.requester = 'Austin Stang' and p.email <> 'member@ufl.edu'`)).rows[0].n, 0);
});

console.log('\nHistory, deleting, withdrawing, ticket number (013)');

const events = async (number) =>
  (await db.query(`select kind, actor_name, changes, note from request_events e join requests r on r.id = e.request_id where r.request_number = $1 order by e.id`, [number])).rows;

await test('submitting and resubmitting are logged, with what changed since the last submission', async () => {
  await setWorkflow({ rules: [] });
  const number = numberOf(await submit(vendorRequest, [{ ...oneItem[0], unit_price: 5 }, { ...oneItem[0], item_name: 'Nuts', unit_price: 2 }]));
  await review(ce, number, 'request_changes', 'Cheaper bolts please');
  const id = await idOf(number);
  // Saving a draft in between doesn't log anything; the comparison is with what the CE last saw.
  await as(member, () => rpc('save_request', [id, { ...vendorRequest, needed_by: '2026-10-09' }, [{ ...oneItem[0], unit_price: 4 }, { ...oneItem[0], item_name: 'Nuts', unit_price: 2 }], 'draft']));
  await as(member, () => rpc('save_request', [id, { ...vendorRequest, needed_by: '2026-10-09' }, [{ ...oneItem[0], unit_price: '4.00' }], 'submit']));
  const log = await events(number);
  assert.deepEqual(log.map((e) => e.kind), ['submitted', 'resubmitted']);
  assert.match(log[0].actor_name, /^Mia/);
  assert.deepEqual(log[0].changes, []);
  assert.ok(log[1].changes.includes('Needed by: 2026-10-05 → 2026-10-09'), log[1].changes.join(' | '));
  assert.ok(log[1].changes.includes('Items: 2 → 1'));
  assert.ok(log[1].changes.includes('Item 1 Unit price: 5 → 4'), log[1].changes.join(' | '));
  assert.equal(log[1].changes.length, 3); // 4 vs 4.00 isn't a change; nothing else changed
});

await test('the requester can withdraw a submitted request, and delete drafts / sent-back requests', async () => {
  const number = numberOf(await submit(vendorRequest));
  const id = await idOf(number);
  await as(other, () => rejects(rpc('withdraw_request', [id]), /Only the person who made/));
  await as(member, () => rpc('withdraw_request', [id]));
  assert.equal(await statusOf(number), 'Draft');
  assert.deepEqual((await events(number)).map((e) => e.kind), ['submitted', 'withdrawn']);
  await as(member, () => rejects(rpc('withdraw_request', [id]), /not Submitted/));
  await as(other, () => rejects(rpc('delete_request', [id]), /Only the person who made/));
  await as(member, () => rpc('delete_request', [id]));
  assert.equal((await db.query(`select count(*)::int n from requests where id = $1`, [id])).rows[0].n, 0);
  // Approved requests can't be deleted.
  const kept = numberOf(await submit(vendorRequest));
  await review(ce, kept, 'approve');
  const keptId = await idOf(kept);
  await as(member, () => rejects(rpc('delete_request', [keptId]), /Only drafts and requests sent back/));
});

await test('marking Ordered needs a ticket number unless Settings says otherwise; Ordered / Received record who', async () => {
  const number = numberOf(await submit(vendorRequest));
  await review(ce, number, 'approve');
  const id = await idOf(number);
  await as(treasurer, () => rejects(rpc('mark_ordered', [id, '2026-10-01', '  ', '']), /Enter the ticket/));
  await as(ce, async () => rpc('update_settings', ['form', { ...(await currentForm()), requireOrderNumber: false }]));
  await as(treasurer, () => rpc('mark_ordered', [id, '2026-10-01', '', '']));
  await as(treasurer, () => rpc('mark_received', [id, '2026-10-03', 'In office']));
  const log = await events(number);
  assert.deepEqual(log.map((e) => e.kind), ['submitted', 'ordered', 'received']);
  assert.deepEqual(log.slice(1).map((e) => e.actor_name), ['Tess Treasurer', 'Tess Treasurer']);
  await as(ce, async () => rpc('update_settings', ['form', { ...(await currentForm()), requireOrderNumber: true }]));
});

// 125: changing budgets needs Finances too, which the real Treasurer role has (014)
await db.exec(`insert into role_permissions (role, permission) values ('treasurer', 'finances.view'), ('treasurer', 'finances.edit') on conflict do nothing`);
await test('the Treasurer sets budgets; approving over budget needs a note', async () => {
  const budgets = { field: 'subsystem', amounts: { Aero: '50' }, block: true };
  await as(member, () => rejects(rpc('set_budgets', [budgets]), /Only the Treasurer/));
  await as(treasurer, () => rejects(rpc('set_budgets', [{ ...budgets, amounts: { Aero: 'lots' } }]), /must be a dollar amount/));
  await as(treasurer, () => rpc('set_budgets', [budgets]));
  const wf = (await db.query(`select value from app_settings where key = 'workflow'`)).rows[0].value;
  assert.deepEqual(wf.budgets, { ...budgets, parents: {}, order: [], rev: 1 });   // 095: rev goes up with each change
  assert.ok(Array.isArray(wf.rules)); // the rules are left alone
  const number = numberOf(await submit({ ...vendorRequest, subsystem: 'Aero' }, [{ ...oneItem[0], unit_price: 400 }]));
  await rejects(review(ce, number, 'approve'), /This goes over its budget\..*add a note saying why/);
  await review(ce, number, 'approve', 'Competition is next week');
  assert.equal(await statusOf(number), 'Approved');
  const { rows } = await db.query(`select comment from approvals a join requests r on r.id = a.request_id where r.request_number = $1`, [number]);
  assert.deepEqual(rows.map((r) => r.comment), ['Approved over budget: Competition is next week']);
  await as(treasurer, () => rpc('set_budgets', [{ field: '', amounts: {}, block: false }]));
});

await test('"needs your approval" messages wait, and are cancelled if the request is decided first', async () => {
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: true, undoSeconds: 0, approvalDelayMinutes: 30, events: { submitted: { email: true } } }]));
  await db.exec(`delete from notification_outbox`);
  const own = numberOf(await submit(vendorRequest)); // e.g. a CE's own order…
  const other = numberOf(await submit(vendorRequest));
  await review(ce, own, 'approve'); // …approved a minute later
  const due = await db.query(`select bool_and(send_after > now() + interval '29 minutes') ok from notification_outbox where event = 'submitted'`);
  assert.equal(due.rows[0].ok, true);
  await db.exec('grant select on requests to service_role'); // Supabase grants this by default
  await db.exec('set role service_role');
  try {
    assert.equal((await db.query(`select * from claim_notifications(100)`)).rows.length, 0); // not due yet
    await db.exec(`update notification_outbox set send_after = now() - interval '1 minute'`); // 30 minutes later
    const sent = (await db.query(`select * from claim_notifications(100)`)).rows;
    const numberOfRow = async (rid) => (await db.query(`select request_number from requests where id = $1`, [rid])).rows[0].request_number;
    assert.ok(sent.length > 0);
    for (const m of sent) assert.equal(await numberOfRow(m.request_id), other); // only the one still waiting
    const cancelled = (await db.query(`select distinct o.status from notification_outbox o join requests r on r.id = o.request_id where r.request_number = $1`, [own])).rows;
    assert.deepEqual(cancelled.map((r) => r.status), ['cancelled']);
  } finally {
    await db.exec('reset role');
  }
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: false }]));
});

await test('nobody can write History directly', async () => {
  await as(member, () => rejects(db.query(`insert into request_events (request_id, kind) select id, 'ordered' from requests limit 1`), /permission denied/));
});

console.log('Finances (014)');

// Earlier tests reshape the Treasurer's and CE's permissions; start from what 014 grants.
await db.exec(`insert into role_permissions (role, permission) values
  ('treasurer', 'finances.view'), ('treasurer', 'finances.edit'), ('ce', 'finances.view') on conflict do nothing;
  delete from role_permissions where role = 'ce' and permission = 'finances.edit';
  delete from role_permissions where role = 'member' and permission like 'finances.%';`);

await test('Finances: the Treasurer edits, Chief Engineers can look, Members see nothing', async () => {
  const sheets = (uid) => as(uid, async () => (await db.query(`select name from finance_sheets order by position`)).rows.map((r) => r.name));
  assert.deepEqual(await sheets(treasurer), ['Ledger']); // the starting sheet
  assert.deepEqual(await sheets(ce), ['Ledger']);
  assert.deepEqual(await sheets(member), []);
  await as(ce, () => rejects(rpc('save_finance_sheet', [null, 'Mine', []]), /does not allow/));
  const ledger = (await db.query(`select id from finance_sheets limit 1`)).rows[0].id;
  await as(member, () => rejects(rpc('add_finance_rows', [ledger, [{ data: {} }]]), /does not allow/));
});

await test('Finances: sheets, rows and cells (two people editing one row keep both edits)', async () => {
  const id = (await as(treasurer, () => rpc('save_finance_sheet', [null, 'Reimbursements', [{ key: 'who', label: 'Who', type: 'text' }, { key: 'amt', label: 'Amount', type: 'money' }]]))).rows[0].result;
  await as(treasurer, () => rejects(rpc('save_finance_sheet', [id, 'Reimbursements', [{ key: 'x', label: ' ' }]]), /needs a name/));
  const added = (await as(treasurer, () => rpc('add_finance_rows', [id, [{ data: { who: 'Mia' } }, { data: { who: 'Otto', amt: '12.50' } }]]))).rows[0].result;
  assert.deepEqual(added.map((r) => r.data.who), ['Mia', 'Otto']);
  assert.ok(added[0].position < added[1].position);
  await as(treasurer, () => rpc('set_finance_cell', [added[0].id, 'amt', '40']));
  await as(admin, () => rpc('set_finance_cell', [added[0].id, 'who', 'Mia Member']));
  const row = (await db.query(`select data from finance_rows where id = $1`, [added[0].id])).rows[0].data;
  assert.deepEqual(row, { who: 'Mia Member', amt: '40' });
  await as(treasurer, () => rpc('set_finance_cell', [added[0].id, 'amt', '']));
  assert.deepEqual((await db.query(`select data from finance_rows where id = $1`, [added[0].id])).rows[0].data, { who: 'Mia Member' });
  await as(treasurer, () => rpc('delete_finance_rows', [[added[1].id]]));
  await as(treasurer, () => rejects(rpc('set_finance_cell', [added[1].id, 'who', 'x']), /deleted/));
  await as(treasurer, () => rpc('delete_finance_sheet', [id]));
  assert.equal((await db.query(`select count(*)::int n from finance_rows where sheet_id = $1`, [id])).rows[0].n, 0);
});

await test('Finances: nobody writes the tables directly', async () => {
  await as(treasurer, () => rejects(db.query(`insert into finance_sheets (name) values ('Sneaky')`), /permission denied/));
  await as(treasurer, () => rejects(db.query(`update finance_rows set data = '{}'`), /permission denied/));
});

console.log('Sponsors board (015)');

const coordinator = await signUp('coord@ufl.edu', 'Cora Coordinator');
await setRole(coordinator, 'coordinator');
// Earlier tests reshape the CE's permissions; start from what 015 grants.
await db.exec(`insert into role_permissions (role, permission) values ('ce', 'sponsors.view'), ('treasurer', 'sponsors.view') on conflict do nothing;
  delete from role_permissions where role in ('ce', 'treasurer') and permission = 'sponsors.edit';`);
const thisSeason = (await db.query(`select value ->> 'season' s from app_settings where key = 'general'`)).rows[0].s;
const cardRpc = (uid, fn, args) => as(uid, () => rpc(fn, args)).then((r) => r.rows[0].result);

await test('Sponsors: the Business Coordinator edits, leads can look and watch, Members see nothing', async () => {
  const id = await cardRpc(coordinator, 'save_sponsor_card', [null, { name: 'Acme Aerospace', kind: 'Sponsorship', amount: '2500', tags: ['aerospace', ' local ', 'local'] }]);
  const card = (await db.query(`select * from sponsor_cards where id = $1`, [id])).rows[0];
  assert.deepEqual([card.stage, card.season, card.amount, card.tags.sort()], ['prospect', thisSeason, '2500.00', ['aerospace', 'local']]);
  assert.equal((await as(member, () => db.query(`select * from sponsor_cards`))).rows.length, 0);
  assert.equal((await as(ce, () => db.query(`select * from sponsor_cards`))).rows.length, 1);
  await as(ce, () => rejects(rpc('save_sponsor_card', [id, { name: 'Hacked' }]), /does not allow/));
  await as(ce, () => rpc('set_sponsor_watch', [id, ce, true])); // can watch themselves
  await as(ce, () => rejects(rpc('set_sponsor_watch', [id, treasurer, true]), /does not allow/)); // not others
  await as(coordinator, () => rejects(rpc('set_sponsor_watch', [id, member, true]), /can't see the Sponsors board/));
  const watchers = (await db.query(`select user_id from sponsor_watchers where card_id = $1 order by user_id`, [id])).rows.map((r) => r.user_id);
  assert.deepEqual(watchers.sort(), [ce, coordinator].sort()); // the creator watches by default
  await as(coordinator, () => rejects(rpc('save_sponsor_card', [id, { amount: 'lots' }]), /must be a number/));
  await as(coordinator, () => rejects(rpc('save_sponsor_card', [id, { stage: 'nowhere' }]), /doesn't exist/));
});

await test('Sponsors: moving and commenting are logged and tell watchers; reaching Received adds income once', async () => {
  const id = (await db.query(`select id from sponsor_cards where name = 'Acme Aerospace'`)).rows[0].id;
  const income = (await as(treasurer, () => rpc('save_finance_sheet', [null, 'Income', [
    { key: 'd', label: 'Date', type: 'date' }, { key: 'f', label: 'From', type: 'text' }, { key: 't', label: 'Type', type: 'select' }, { key: 'a', label: 'Amount', type: 'money' },
  ]]))).rows[0].result;
  const settings = (await db.query(`select value from app_settings where key = 'sponsors'`)).rows[0].value;
  await as(coordinator, () => rpc('save_sponsor_settings', [{ ...settings, income: { sheet: income, columns: { date: 'd', from: 'f', type: 't', amount: 'a' } } }]));
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: true, events: { sponsor_update: { email: true } } }]));
  await db.exec(`delete from notification_outbox`);

  await as(coordinator, () => rpc('move_sponsor_card', [id, 'committed', 1]));
  await as(ce, () => rpc('add_sponsor_comment', [id, 'Called Jane, she wants a logo on the nose cone.']));
  await as(coordinator, () => rpc('save_sponsor_card', [id, { stage: 'received' }]));
  await as(coordinator, () => rpc('move_sponsor_card', [id, 'thanked', 1]));
  await as(coordinator, () => rpc('move_sponsor_card', [id, 'received', 1])); // back and forth: still one income row

  const rows = (await db.query(`select data from finance_rows where sheet_id = $1`, [income])).rows;
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].data.f + '|' + rows[0].data.t + '|' + rows[0].data.a, 'Acme Aerospace|Sponsorship|2500.00');
  const kinds = (await db.query(`select kind from sponsor_activity where card_id = $1 order by id`, [id])).rows.map((r) => r.kind);
  assert.deepEqual(kinds, ['created', 'moved', 'comment', 'moved', 'income', 'moved', 'moved']);
  const sent = (await db.query(`select email, payload from notification_outbox where event = 'sponsor_update' order by id`)).rows;
  // The CE watches: told about the coordinator's moves, not their own comment. The coordinator hears about the comment.
  assert.ok(sent.some((m) => m.email === 'ce@ufl.edu' && /moved from Prospect to Committed/.test(m.payload.what)));
  assert.ok(sent.some((m) => m.email === 'coord@ufl.edu' && /nose cone/.test(m.payload.what)));
  assert.ok(!sent.some((m) => m.email === 'ce@ufl.edu' && /nose cone/.test(m.payload.what)));
  assert.equal(sent[0].payload.path, `/sponsors/${id}`);
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: false }]));
});

await test('Sponsors: renewing copies the card into next season; stages can be renamed but not emptied', async () => {
  const id = (await db.query(`select id from sponsor_cards where name = 'Acme Aerospace'`)).rows[0].id;
  await as(coordinator, () => rpc('save_sponsor_card', [id, { playbook: 'Ask in August, before their budget closes.' }]));
  const next = await cardRpc(coordinator, 'renew_sponsor_card', [id, '2027-2028']);
  const copy = (await db.query(`select * from sponsor_cards where id = $1`, [next])).rows[0];
  assert.deepEqual([copy.season, copy.stage, copy.playbook, copy.renewed_from], ['2027-2028', 'prospect', 'Ask in August, before their budget closes.', id]);
  await as(coordinator, () => rejects(rpc('renew_sponsor_card', [id, '2027-2028']), /already on the 2027-2028 board/));
  await as(coordinator, () => rejects(rpc('save_sponsor_settings', [{ stages: [] }]), /at least one stage/));
  const settings = (await db.query(`select value from app_settings where key = 'sponsors'`)).rows[0].value;
  await as(coordinator, () => rpc('save_sponsor_settings', [{ ...settings, stages: settings.stages.filter((s) => s.key !== 'prospect') }]));
  assert.equal((await db.query(`select stage from sponsor_cards where id = $1`, [next])).rows[0].stage, 'contacted'); // moved to the new first stage
  await as(member, () => rejects(rpc('add_sponsor_comment', [id, 'hi']), /does not allow/));
  await as(treasurer, () => rejects(db.query(`insert into sponsor_activity (card_id, kind) values ('${id}', 'comment')`), /permission denied/));
});

await test('Sponsors (026): old spreadsheets import as cards with a car, without watchers, once', async () => {
  const sheet = [
    { name: 'Matrix Composites', car: 'Sunrider', stage: 'thanked', kind: 'In-kind (parts or services)', amount: '4662.5', tags: ['gold', 'aerobody'], lead: 'Cora Coordinator', contact_email: 'cindy@matrix.example' },
    { name: 'SKF', car: 'Sunrider', stage: 'thanked', amount: '466', contact_email: 'Customer service email' },
    { name: 'SKF', car: 'Sunrider', stage: 'nowhere', amount: 'lots', lead: 'Nobody Here' }, // a second gift from the same sponsor
    { name: '  ', car: 'Sunrider' },
  ];
  await as(ce, () => rejects(rpc('import_sponsor_cards', [sheet, 'Car 3 Sponsors.xlsx']), /does not allow/));
  const first = await cardRpc(coordinator, 'import_sponsor_cards', [sheet, 'Car 3 Sponsors.xlsx']);
  assert.deepEqual(first, { added: 3, skipped: [] });
  const cards = (await db.query(`select * from sponsor_cards where car = 'Sunrider' order by position`)).rows;
  assert.deepEqual(cards.map((c) => [c.name, c.stage, c.amount, c.season]), [
    ['Matrix Composites', 'thanked', '4662.50', ''], ['SKF', 'thanked', '466.00', ''], ['SKF', 'contacted', null, '']]); // unknown stage: the first one
  assert.equal(cards[0].owner_id, coordinator);
  assert.equal(cards[2].owner_id, null);
  assert.equal(cards[1].contact_email, '');
  assert.match(cards[1].description, /Contact email: Customer service email/);
  assert.match(cards[2].description, /Amount: lots/);
  assert.equal((await db.query(`select count(*)::int n from sponsor_watchers w join sponsor_cards c on c.id = w.card_id where c.car = 'Sunrider'`)).rows[0].n, 0);
  const log = (await db.query(`select kind, body from sponsor_activity where card_id = $1`, [cards[0].id])).rows;
  assert.deepEqual(log, [{ kind: 'created', body: 'Imported from Car 3 Sponsors.xlsx' }]);

  // Importing the same file again adds nothing; the same sponsor for another car or season is new.
  const again = await cardRpc(coordinator, 'import_sponsor_cards', [[...sheet.slice(0, 2), { name: 'matrix composites', car: 'Flare' }], 'again.xlsx']);
  assert.deepEqual(again, { added: 1, skipped: ['Matrix Composites', 'SKF'] });

  // The car can be changed on the card, and renewing keeps it.
  await as(coordinator, () => rpc('save_sponsor_card', [cards[0].id, { car: 'Sunrider (car 3)' }]));
  assert.equal((await db.query(`select body from sponsor_activity where card_id = $1 and kind = 'edited'`, [cards[0].id])).rows[0].body, 'Changed car.');
  const next = await cardRpc(coordinator, 'renew_sponsor_card', [cards[0].id, '2027-2028']);
  assert.equal((await db.query(`select car from sponsor_cards where id = $1`, [next])).rows[0].car, 'Sunrider (car 3)');
});

await test('Sponsors (027): ask past sponsors again, claim and log contact, tracker fields, tags', async () => {
  const past = (await db.query(`select id from sponsor_cards where car like 'Sunrider%' and season = '' order by position`)).rows.map((r) => r.id);
  await as(ce, () => rejects(rpc('ask_sponsors_again', [past, '2026-2027', 'Blaze']), /does not allow/));
  assert.equal(await cardRpc(coordinator, 'ask_sponsors_again', [past, '2026-2027', 'Blaze']), 3);
  assert.equal(await cardRpc(coordinator, 'ask_sponsors_again', [past, '2026-2027', 'Blaze']), 0); // already asked
  const asks = (await db.query(`select * from sponsor_cards where car = 'Blaze' and renewed_from = any($1) order by name`, [past])).rows;
  assert.deepEqual(asks.map((c) => [c.name, c.stage, c.season, c.amount, c.owner_id]), [
    ['Matrix Composites', 'contacted', '2026-2027', null, null], ['SKF', 'contacted', '2026-2027', null, null], ['SKF', 'contacted', '2026-2027', null, null]]);
  const ask = asks[0];
  assert.equal(ask.contact_email, 'cindy@matrix.example');
  assert.match((await db.query(`select body from sponsor_activity where card_id = $1`, [ask.id])).rows[0].body, /they sponsored Sunrider/);

  // (The first stage is Contacted here: an earlier test removed Prospect.)
  await as(ce, () => rpc('claim_sponsor_card', [ask.id, true]));
  await as(treasurer, () => rejects(rpc('claim_sponsor_card', [ask.id, true]), /Cora|Chief|already reaching out/));
  await as(treasurer, () => rejects(rpc('log_sponsor_contact', [ask.id, null, 'Emailed']), /Only whoever/));
  await as(member, () => rejects(rpc('claim_sponsor_card', [ask.id, true]), /does not allow/));
  await as(ce, () => rpc('log_sponsor_contact', [ask.id, null, 'Emailed Cindy about honeycomb']));
  const after = (await db.query(`select owner_id, contacted_on::text d from sponsor_cards where id = $1`, [ask.id])).rows[0];
  assert.equal(after.owner_id, ce);
  assert.equal(after.d, (await db.query(`select os_today()::text d`)).rows[0].d);
  const kinds = (await db.query(`select kind, body from sponsor_activity where card_id = $1 order by id`, [ask.id])).rows;
  assert.deepEqual(kinds.slice(1).map((k) => k.kind), ['claimed', 'contacted']);
  assert.equal(kinds[2].body, 'Contacted them: Emailed Cindy about honeycomb');
  await as(ce, () => rejects(rpc('log_sponsor_contact', [ask.id, '2999-01-01', '']), /future/));
  await as(ce, () => rpc('claim_sponsor_card', [ask.id, false]));
  assert.equal((await db.query(`select owner_id from sponsor_cards where id = $1`, [ask.id])).rows[0].owner_id, null);

  await as(coordinator, () => rpc('save_sponsor_card', [ask.id, { priority: '2', category: 'Core material' }]));
  await as(coordinator, () => rejects(rpc('save_sponsor_card', [ask.id, { priority: '9' }]), /1 \(highest\) to 5/));
  const saved = (await db.query(`select priority, category from sponsor_cards where id = $1`, [ask.id])).rows[0];
  assert.deepEqual([saved.priority, saved.category], [2, 'Core material']);

  // Linking cards as one sponsor, and tags.
  await as(coordinator, () => rpc('set_sponsor_key', [[ask.id, past[0]], 'matrix']));
  assert.equal((await db.query(`select count(*)::int n from sponsor_cards where sponsor_key = 'matrix'`)).rows[0].n, 2);
  await as(coordinator, () => rpc('save_sponsor_card', [ask.id, { tags: ['aero-body', 'gold'] }]));
  await as(coordinator, () => rpc('save_sponsor_card', [past[0], { tags: ['aerobody', 'aero-body'] }]));
  assert.equal(await cardRpc(coordinator, 'rename_sponsor_tag', ['aero-body', 'aerobody']), 2);
  assert.deepEqual((await db.query(`select tags from sponsor_cards where id = $1`, [past[0]])).rows[0].tags, ['aerobody']);
  assert.equal(await cardRpc(coordinator, 'rename_sponsor_tag', ['gold', '']), 2); // this card and the 2027-2028 renewal
  assert.deepEqual((await db.query(`select tags from sponsor_cards where id = $1`, [ask.id])).rows[0].tags, ['aerobody']);

  // Importing fills the tracker fields.
  const res = await cardRpc(coordinator, 'import_sponsor_cards', [[{ name: 'Board House', car: 'Blaze', season: '2026-2027', priority: '1', category: 'PCB Sponsor', contacted_on: '2026-09-24' }], 'tracker.xlsx']);
  assert.equal(res.added, 1);
  const bh = (await db.query(`select priority, category, contacted_on::text d from sponsor_cards where name = 'Board House'`)).rows[0];
  assert.deepEqual([bh.priority, bh.category, bh.d], [1, 'PCB Sponsor', '2026-09-24']);
});

console.log('Request watchers (016)');

await test('Watchers: anyone can watch; only the requester or a lead adds others; watchers hear about status changes', async () => {
  const number = numberOf(await submit(vendorRequest)); // submitted by the member
  const id = (await db.query(`select id from requests where request_number = $1`, [number])).rows[0].id;
  await as(other, () => rpc('set_request_watch', [id, other, true])); // watch it yourself
  await as(other, () => rejects(rpc('set_request_watch', [id, treasurer, true]), /requester or a lead/));
  await as(member, () => rpc('set_request_watch', [id, treasurer, true])); // the requester can add people
  await as(member, () => rpc('set_request_watch', [id, member, true])); // watching your own request: no extra messages
  const watchers = (await db.query(`select user_id from request_watchers where request_id = $1`, [id])).rows.map((r) => r.user_id).sort();
  assert.deepEqual(watchers, [member, other, treasurer].sort());

  await as(admin, () => rpc('update_settings', ['notifications', { enabled: true, events: { request_update: { email: true }, approved: { email: true } } }]));
  await db.exec(`delete from notification_outbox`);
  await review(ce, number, 'approve');
  const sent = (await db.query(`select event, email from notification_outbox order by id`)).rows.map((r) => `${r.event}:${r.email}`);
  assert.ok(sent.includes('request_update:other@cise.ufl.edu'));
  assert.ok(sent.includes('request_update:treasurer@ufl.edu'));
  assert.ok(!sent.includes('request_update:member@ufl.edu')); // the requester gets "approved" instead
  assert.equal(await statusOf(number), 'Approved', sent.join(' '));

  await as(other, () => rpc('set_request_watch', [id, other, false]));
  assert.equal((await db.query(`select count(*)::int n from request_watchers where request_id = $1 and user_id = $2`, [id, other])).rows[0].n, 0);
  await as(other, () => rejects(db.query(`insert into request_watchers (request_id, user_id) values ('${id}', '${other}')`), /permission denied/));
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: false }]));
});

console.log('Files & links (017)');

await test('Files: who can add and see them on sponsor cards, requests and Finances rows', async () => {
  const card = (await db.query(`select id from sponsor_cards order by created_at limit 1`)).rows[0].id;
  const req = (await db.query(`select id, created_by from requests where created_by = $1 limit 1`, [member])).rows[0].id;
  const sheet = (await db.query(`select id from finance_sheets limit 1`)).rows[0].id;
  const row = (await as(treasurer, () => rpc('add_finance_rows', [sheet, [{ data: {} }]]))).rows[0].result[0].id;
  const add = (uid, kind, owner, path, url, label = '') =>
    as(uid, () => rpc('add_attachment', [kind, owner, path, url, path ? 'file.pdf' : '', path ? 1000 : null, path ? 'application/pdf' : '', label]));

  await add(coordinator, 'sponsor', card, `sponsor/${card}/a-logo.png`, null, 'Logo');
  await add(coordinator, 'sponsor', card, null, 'https://drive.google.com/folder', 'Shared folder');
  await as(ce, () => rejects(add(ce, 'sponsor', card, null, 'https://x.com'), /can't add files/)); // CEs can only look
  await add(member, 'request', req, `request/${req}/b-quote.pdf`, null, 'Quote'); // the requester
  await as(other, () => rejects(add(other, 'request', req, null, 'https://x.com'), /can't add files/)); // someone else's request
  await add(treasurer, 'finance', row, `finance/${row}/c-receipt.pdf`, null);
  await as(member, () => rejects(add(member, 'finance', row, null, 'https://x.com'), /can't add files/));
  await as(coordinator, () => rejects(add(coordinator, 'sponsor', card, `request/${req}/sneaky.pdf`, null), /wrong place/));
  await as(coordinator, () => rejects(add(coordinator, 'sponsor', card, null, 'javascript:alert(1)'), /https/));

  const sees = async (uid) => (await as(uid, () => db.query(`select label from attachments order by label`))).rows.map((r) => r.label);
  assert.deepEqual(await sees(member), ['Quote']); // members see request files only
  assert.deepEqual((await sees(ce)).sort(), ['', 'Logo', 'Quote', 'Shared folder'].sort()); // CE: sponsors + finances (view) + requests
  const counts = (await as(coordinator, () => rpc('attachment_counts', ['sponsor']))).rows[0].result;
  assert.equal(counts[card], 2);
  const log = (await db.query(`select body from sponsor_activity where card_id = $1 and kind = 'file' order by id`, [card])).rows.map((r) => r.body);
  assert.deepEqual(log, ['Added the file "Logo".', 'Added the link "Shared folder".']);
});

await test('Files: renewing a card keeps its files; storage is freed only when the last link to a file goes', async () => {
  const card = (await db.query(`select id from sponsor_cards order by created_at limit 1`)).rows[0].id;
  const next = (await as(coordinator, () => rpc('renew_sponsor_card', [card, '2099-2100']))).rows[0].result;
  const logo = (await db.query(`select id, path from attachments where sponsor_card_id = $1 and label = 'Logo'`, [card])).rows[0];
  assert.equal((await db.query(`select count(*)::int n from attachments where sponsor_card_id = $1`, [next])).rows[0].n, 2);
  const first = (await as(coordinator, () => rpc('delete_attachment', [logo.id]))).rows[0].result;
  assert.equal(first, null); // the renewed card still uses it
  const copy = (await db.query(`select id from attachments where sponsor_card_id = $1 and label = 'Logo'`, [next])).rows[0].id;
  const last = (await as(coordinator, () => rpc('delete_attachment', [copy]))).rows[0].result;
  assert.equal(last, logo.path); // now the website deletes the file itself
  const quote = (await db.query(`select id from attachments where label = 'Quote'`)).rows[0].id;
  await as(other, () => rejects(rpc('delete_attachment', [quote]), /can't remove/));
  await as(member, () => rejects(db.query(`delete from attachments`), /permission denied/));
});

console.log("Treasurer's ledger (018)");

await test('Ledger: purchases on their own and the department steps of a request; only the Treasurer edits', async () => {
  const own = (await as(treasurer, () => rpc('save_purchase', [null, { description: 'CNC machining', amount: '3440', category: 'Extraneous', dept: 'M', dept_status: 'sent', order_number: '6369', notes: 'PayPal link' }]))).rows[0].result;
  const row = (await db.query(`select * from finance_purchases where id = $1`, [own])).rows[0];
  assert.deepEqual([row.amount, row.category, row.dept_status, row.season], ['3440.00', 'Extraneous', 'sent', thisSeason]);
  await as(treasurer, () => rejects(rpc('save_purchase', [own, { amount: 'a lot' }]), /must be a number/));
  await as(ce, () => rejects(rpc('save_purchase', [own, { notes: 'x' }]), /does not allow/));
  assert.equal((await as(ce, () => db.query(`select * from finance_purchases`))).rows.length, 1); // CEs can look
  assert.equal((await as(member, () => db.query(`select * from finance_purchases`))).rows.length, 0);

  const number = numberOf(await submit(vendorRequest));
  const req = (await db.query(`select id from requests where request_number = $1`, [number])).rows[0].id;
  const linked = (await as(treasurer, () => rpc('save_purchase', [null, { request_id: req, dept: 'E', dept_status: 'sent', description: 'ignored', amount: '1' }]))).rows[0].result;
  const again = (await as(treasurer, () => rpc('save_purchase', [null, { request_id: req, notes: 'PO# 2701564675' }]))).rows[0].result;
  assert.equal(again, linked); // one row per request
  const l = (await db.query(`select * from finance_purchases where id = $1`, [linked])).rows[0];
  assert.deepEqual([l.dept, l.dept_status, l.notes, l.description, l.amount], ['E', 'sent', 'PO# 2701564675', '', null]);
  await as(treasurer, () => rejects(rpc('save_purchase', [linked, { dept_status: 'ordered' }]), /from its own page/));
  await as(treasurer, () => rejects(rpc('delete_purchase', [linked]), /comes from a request/));
  await as(treasurer, () => rpc('delete_purchase', [own]));
});

await test('Ledger: purchases on their own count toward a budget when approving', async () => {
  // What earlier tests already approved for Aero this season; the budget leaves room for 100 more.
  const used = Number((await db.query(`select coalesce(sum(request_total(id)), 0) n from requests where subsystem = 'Aero' and season = $1 and status in ('Approved', 'Ordered', 'Received')`, [thisSeason])).rows[0].n);
  await as(treasurer, () => rpc('set_budgets', [{ field: 'subsystem', amounts: { Aero: String(used + 100) }, block: true }]));
  await as(treasurer, () => rpc('save_purchase', [null, { description: 'Primer', amount: '80', category: 'aero ', dept_status: 'ordered' }]));
  const number = numberOf(await submit({ ...vendorRequest, subsystem: 'Aero' }, [{ ...oneItem[0], quantity: 1, unit_price: 30 }]));
  await rejects(review(ce, number, 'approve'), /would put Aero \$10\.00 over budget\./);
  const cancelled = (await db.query(`select id from finance_purchases where description = 'Primer'`)).rows[0].id;
  await as(treasurer, () => rpc('save_purchase', [cancelled, { dept_status: 'cancelled' }]));
  await review(ce, number, 'approve'); // cancelled purchases don't count
  assert.equal(await statusOf(number), 'Approved');
  await as(treasurer, () => rpc('set_budgets', [{ field: '', amounts: {}, block: false }]));
});

await test('Ledger: the Treasurer can move a request to another budget category (020)', async () => {
  const used = Number((await db.query(`select coalesce(sum(request_total(id)), 0) n from requests where subsystem = 'Suspension' and season = $1 and status in ('Approved', 'Ordered', 'Received')`, [thisSeason])).rows[0].n);
  await as(treasurer, () => rpc('set_budgets', [{ field: 'subsystem', amounts: { Suspension: String(used + 40) }, block: true }]));
  const first = numberOf(await submit({ ...vendorRequest, subsystem: 'Aero' }, [{ ...oneItem[0], quantity: 1, unit_price: 30 }]));
  await review(ce, first, 'approve'); // Aero has no budget
  const firstId = await idOf(first);
  const line = (await as(treasurer, () => rpc('save_purchase', [null, { request_id: firstId, category: ' suspension ' }]))).rows[0].result;
  assert.equal((await db.query(`select category from finance_purchases where id = $1`, [line])).rows[0].category, 'suspension');
  const second = numberOf(await submit({ ...vendorRequest, subsystem: 'Suspension' }, [{ ...oneItem[0], quantity: 1, unit_price: 20 }]));
  await rejects(review(ce, second, 'approve'), /would put Suspension \$10\.00 over budget\./); // the moved one counts there now
  await as(treasurer, () => rpc('save_purchase', [line, { category: '' }])); // back to what the request says
  await review(ce, second, 'approve');
  assert.equal(await statusOf(second), 'Approved');
  await as(treasurer, () => rpc('set_budgets', [{ field: '', amounts: {}, block: false }]));
});

await test('Budget categories: rename, combine (budgets add up), delete, and keep an order (021)', async () => {
  const budgetsNow = async () => (await db.query(`select value -> 'budgets' b from app_settings where key = 'workflow'`)).rows[0].b;
  const cat = async (description) => (await db.query(`select category from finance_purchases where description = $1`, [description])).rows[0].category;
  await as(treasurer, () => rpc('set_budgets', [{ field: 'subsystem', amounts: { 'Old A': '100', 'Old B': '50', Suspension: '10' }, block: false, order: ['Suspension', 'Old A', 'Old B', ' '] }]));
  assert.deepEqual((await budgetsNow()).order, ['Suspension', 'Old A', 'Old B']);
  for (const [description, category, season] of [['Seat foam', 'old a', thisSeason], ['Visor', 'Old B', thisSeason]]) {
    await as(treasurer, () => rpc('save_purchase', [null, { description, amount: '5', category, season }]));
  }
  await as(treasurer, () => rejects(rpc('save_purchase', [null, { description: 'Old harness', amount: '5', category: 'Old A', season: '2020-2021' }]), /2020-2021 has ended/));   // 138
  await db.query(`select set_config('onesolar.season_fix', 'on', false)`);   // one from back then
  await db.query(`insert into finance_purchases (season, description, amount, category) values ('2020-2021', 'Old harness', 5, 'Old A')`);
  await db.query(`select set_config('onesolar.season_fix', '', false)`);
  // A request answering Suspension, moved to Old A by the Treasurer.
  const number = numberOf(await submit({ ...vendorRequest, subsystem: 'Suspension' }));
  await review(ce, number, 'approve');
  const reqId = await idOf(number);
  await as(treasurer, () => rpc('save_purchase', [null, { request_id: reqId, category: 'Old A' }]));
  const linked = async () => (await db.query(`select category from finance_purchases where request_id = $1`, [reqId])).rows[0].category;

  await as(member, () => rejects(rpc('rename_category', ['Old A', 'X', false]), /Only the Treasurer/));
  await as(treasurer, () => rejects(rpc('rename_category', ['Old A', '  ', false]), /Give the category a name/));
  // Rename: this season's, the request's line too; the budget and its place go along. A season that ended keeps its names (138).
  assert.equal((await as(treasurer, () => rpc('rename_category', ['Old A', 'Cost center 1', false]))).rows[0].result, 2);
  assert.deepEqual([await cat('Seat foam'), await cat('Old harness'), await linked()], ['Cost center 1', 'Old A', 'Cost center 1']);
  let b = await budgetsNow();
  assert.deepEqual([b.amounts, b.order], [{ Suspension: '10', 'Old B': '50', 'Cost center 1': '100.00' }, ['Suspension', 'Cost center 1', 'Old B']]);
  // Combine: budgets add up.
  await as(treasurer, () => rpc('rename_category', ['Old B', 'cost center 1', false]));
  b = await budgetsNow();
  assert.equal(await cat('Visor'), 'cost center 1');
  assert.deepEqual([b.amounts, b.order], [{ Suspension: '10', 'cost center 1': '150.00' }, ['Suspension', 'cost center 1']]);
  // Delete into Suspension: its budget goes; the request follows its own answer again.
  await as(treasurer, () => rpc('rename_category', ['Cost center 1', 'Suspension', true]));
  b = await budgetsNow();
  assert.deepEqual([await linked(), await cat('Seat foam'), b.amounts], ['', 'Suspension', { Suspension: '10.00' }]);
  // Case-only rename doesn't double the budget.
  await as(treasurer, () => rpc('rename_category', ['Suspension', 'SUSPENSION', false]));
  assert.deepEqual((await budgetsNow()).amounts, { SUSPENSION: '10.00' });
  await as(treasurer, () => rpc('set_budgets', [{ field: '', amounts: {}, block: false }]));
});

await test('Budget categories inside categories; approving checks every budget above; moving money is kept (058)', async () => {
  const budgetsNow = async () => (await db.query(`select value -> 'budgets' b from app_settings where key = 'workflow'`)).rows[0].b;
  const base = { field: 'subsystem', block: false };
  await as(treasurer, () => rpc('set_budgets', [{ ...base, amounts: { Mechanical: '1000', Aero: '300' }, parents: { Aero: 'Mechanical', Wings: 'Aero', ' ': 'x' } }]));
  assert.deepEqual((await budgetsNow()).parents, { Aero: 'Mechanical', Wings: 'Aero' });
  await as(treasurer, () => rejects(rpc('set_budgets', [{ ...base, amounts: {}, parents: { Mechanical: 'Wings', Wings: 'Aero', Aero: 'Mechanical' } }]), /under itself/));
  await as(treasurer, () => rejects(rpc('set_budgets', [{ ...base, amounts: {}, parents: { Aero: 'aero' } }]), /can't be under itself/));
  // With the switch on, sub-budgets have to fit their parent's.
  await as(treasurer, () => rejects(rpc('set_budgets', [{ ...base, block: true, amounts: { Mechanical: '100', Aero: '80', Wings: '40' }, parents: { Aero: 'Mechanical', Wings: 'Mechanical' } }]),
    /under "Mechanical" add up to \$120\.00, more than its own \$100\.00/));
  // Approving checks the budget above the request's own category (Aero has none; Mechanical does).
  const used = Number((await db.query(`select coalesce(sum(request_total(id)), 0) n from requests where subsystem = 'Aero' and season = $1 and status in ('Approved', 'Ordered', 'Received')`, [thisSeason])).rows[0].n);
  await as(treasurer, () => rpc('set_budgets', [{ ...base, block: true, amounts: { Mechanical: String(used + 50) }, parents: { Aero: 'Mechanical' } }]));
  const number = numberOf(await submit({ ...vendorRequest, subsystem: 'Aero' }, [{ ...oneItem[0], quantity: 1, unit_price: 80 }]));
  await rejects(review(ce, number, 'approve'), /would put Mechanical \(which Aero is under\) \$30\.00 over budget\./);
  await review(ce, number, 'approve', 'Wings first');
  assert.equal(await statusOf(number), 'Approved');
  // Moving money: both budgets change, and the move is kept.
  await as(treasurer, () => rpc('set_budgets', [{ ...base, amounts: { Mechanical: '500', Aero: '100' }, parents: { Aero: 'Mechanical' } }]));
  await as(member, () => rejects(rpc('move_budget', ['Mechanical', 'Aero', 150, '']), /Only the Treasurer/));
  await as(treasurer, () => rejects(rpc('move_budget', ['Mechanical', 'Aero', 900, '']), /only has \$500\.00/));
  await as(treasurer, () => rejects(rpc('move_budget', ['Nothing', 'Aero', 5, '']), /no budget to move from/));
  await as(treasurer, () => rpc('move_budget', ['mechanical', 'Aero', 150, 'Wing molds cost more']));
  await as(treasurer, () => rpc('move_budget', ['Aero', 'Spares', 25.5, '']));   // a new category gets the money
  const b = await budgetsNow();
  assert.deepEqual(b.amounts, { Mechanical: '474.50', Aero: '224.50', Spares: '25.50' });   // 095: Aero is part of Mechanical, so the total is still 500
  assert.deepEqual(b.parents, { Aero: 'Mechanical' });   // moving money doesn't move categories
  const moves = (await as(treasurer, () => db.query(`select from_name, to_name, amount::float a, note, moved_by_name from budget_moves order by moved_at, amount desc`))).rows;
  assert.deepEqual(moves, [
    { from_name: 'Mechanical', to_name: 'Aero', a: 150, note: 'Wing molds cost more', moved_by_name: 'Tess Treasurer' },
    { from_name: 'Aero', to_name: 'Spares', a: 25.5, note: '', moved_by_name: 'Tess Treasurer' }]);
  await as(member, () => rejects(db.query(`insert into budget_moves (from_name, to_name, amount) values ('a', 'b', 1)`), /permission denied/));
  // Renaming carries what's under it along; deleting puts what was under it one level up.
  await as(treasurer, () => rpc('set_budgets', [{ ...base, amounts: {}, parents: { Aero: 'Mechanical', Wings: 'Aero', Mechanical: 'Car' } }]));
  await as(member, () => rejects(rpc('budget_rename_parents', ['Aero', 'Aerodynamics', false]), /Only the Treasurer/));
  await as(treasurer, () => rpc('budget_rename_parents', ['aero', 'Aerodynamics', false]));
  assert.deepEqual((await budgetsNow()).parents, { Aerodynamics: 'Mechanical', Wings: 'Aerodynamics', Mechanical: 'Car' });
  await as(treasurer, () => rpc('budget_rename_parents', ['Mechanical', '', true]));
  assert.deepEqual((await budgetsNow()).parents, { Aerodynamics: 'Car', Wings: 'Aerodynamics' });
  await as(treasurer, () => rpc('set_budgets', [{ field: '', amounts: {}, block: false }]));
});

await test('Ledger: purchases added on Finances can be Paid; requests cannot (022)', async () => {
  const debt = (await as(treasurer, () => rpc('save_purchase', [null, { description: 'Debt to the machine shop', amount: '200', dept_status: 'dept_approved' }]))).rows[0].result;
  await as(treasurer, () => rpc('save_purchase', [debt, { dept_status: 'paid' }]));
  assert.equal((await db.query(`select dept_status from finance_purchases where id = $1`, [debt])).rows[0].dept_status, 'paid');
  const number = numberOf(await submit(vendorRequest));
  await review(ce, number, 'approve');
  const reqId = await idOf(number);
  await as(treasurer, () => rejects(rpc('save_purchase', [null, { request_id: reqId, dept_status: 'paid' }]), /Paid is for purchases added on Finances/));
  await as(treasurer, () => rpc('delete_purchase', [debt]));
});

await test('Budget categories: renaming moves requests put there by hand, before budgets follow a dropdown (023)', async () => {
  await as(treasurer, () => rpc('set_budgets', [{ field: '', amounts: {}, block: false }]));
  const number = numberOf(await submit(vendorRequest));
  await review(ce, number, 'approve');
  const reqId = await idOf(number);
  await as(treasurer, () => rpc('save_purchase', [null, { request_id: reqId, category: 'Wiring' }]));
  assert.equal((await as(treasurer, () => rpc('rename_category', ['Wiring', 'Electrical', false]))).rows[0].result, 1);
  assert.equal((await db.query(`select category from finance_purchases where request_id = $1`, [reqId])).rows[0].category, 'Electrical');
});

await test('Ledger: receipts can be attached to purchases logged on their own', async () => {
  const own = (await as(treasurer, () => rpc('save_purchase', [null, { description: 'Gloves', amount: '55.99' }]))).rows[0].result;
  await as(treasurer, () => rpc('add_attachment', ['purchase', own, `purchase/${own}/r-receipt.pdf`, null, 'receipt.pdf', 2000, 'application/pdf', 'Receipt']));
  await as(member, () => rejects(rpc('add_attachment', ['purchase', own, null, 'https://x.com', '', null, '', '']), /can't add files/));
  assert.equal((await as(ce, () => db.query(`select * from attachments where finance_purchase_id = $1`, [own]))).rows.length, 1); // CEs can look
  assert.equal((await as(member, () => db.query(`select * from attachments where finance_purchase_id = $1`, [own]))).rows.length, 0);
  assert.equal((await as(treasurer, () => rpc('attachment_counts', ['purchase']))).rows[0].result[own], 1);
  await as(treasurer, () => rpc('delete_purchase', [own]));
  assert.equal((await db.query(`select count(*)::int n from attachments where finance_purchase_id = $1`, [own])).rows[0].n, 0);
});

await test('Ledger: funding sources and the season notes', async () => {
  const fund = (await as(treasurer, () => rpc('save_fund', [null, { name: 'Donations', kind: 'Donation', expected: '24000', received: '18500' }]))).rows[0].result;
  await as(treasurer, () => rejects(rpc('save_fund', [fund, { expected: 'twenty' }]), /must be numbers/));
  await as(treasurer, () => rpc('save_finance_season', [thisSeason, { rainy_day: '2128.75', notes: '$13,970 minimum for competition' }]));
  await as(treasurer, () => rpc('save_finance_season', [thisSeason, { notes: 'Updated' }])); // the balance is kept
  const s = (await db.query(`select rainy_day, notes from finance_seasons where season = $1`, [thisSeason])).rows[0];
  assert.deepEqual([s.rainy_day, s.notes], ['2128.75', 'Updated']);
  await as(ce, () => rejects(rpc('delete_fund', [fund]), /does not allow/));
  await as(treasurer, () => rejects(db.query(`update finance_funds set received = 0`), /permission denied/));
});

console.log('Fixing wording; picking up deliveries (019)');

await test('Wording: typos can be fixed after submitting; nothing about the order changes', async () => {
  const number = numberOf(await submit({ ...vendorRequest, title: 'Stearing hardware', justification: 'Steering cam assembyl' }));
  const id = await idOf(number);
  const before = (await db.query(`select status, subsystem from requests where id = $1`, [id])).rows[0];
  const item = (await db.query(`select id, unit_price, quantity from request_items where request_id = $1`, [id])).rows[0];
  const n = (await as(member, () => rpc('fix_request_wording', [id,
    { title: 'Steering hardware', justification: 'Steering cam assembly', subsystem: 'Aero' }, // not wording: ignored
    [{ id: item.id, item_name: 'M5 bolts', notes: 'Black oxide', unit_price: '0', quantity: '99' }]]))).rows[0].result;
  assert.equal(n, 3); // title, item name, notes (Justification is hidden on this form, so it stays)
  const r = (await db.query(`select title, justification, subsystem, status from requests where id = $1`, [id])).rows[0];
  assert.deepEqual([r.title, r.subsystem, r.status], ['Steering hardware', before.subsystem, before.status]);
  const it = (await db.query(`select item_name, notes, unit_price, quantity from request_items where id = $1`, [item.id])).rows[0];
  assert.deepEqual([it.item_name, it.notes, it.unit_price, it.quantity], ['M5 bolts', 'Black oxide', item.unit_price, item.quantity]);
  const log = (await events(number)).filter((e) => e.kind === 'edited');
  assert.equal(log.length, 1);
  assert.match(log[0].changes[0], /Stearing hardware" → "Steering hardware/);
  assert.equal((await as(member, () => rpc('fix_request_wording', [id, { title: 'Steering hardware' }, []]))).rows[0].result, 0); // nothing new
  await as(other, () => rejects(rpc('fix_request_wording', [id, { title: 'Mine now' }, []]), /Only the person who made/));
  await as(member, () => rejects(rpc('fix_request_wording', [id, { title: '  ' }, []]), /can't be empty/));
  await as(ce, () => rpc('fix_request_wording', [id, { title: 'Steering hardware (front)' }, []])); // leads can fix it too
  const draft = (await as(member, () => rpc('save_request', [null, vendorRequest, oneItem, 'draft']))).rows[0].result;
  const draftId = await idOf(draft);
  await as(member, () => rejects(rpc('fix_request_wording', [draftId, { title: 'x' }, []]), /use Edit request/));
});

await test('Wording: fields an approval rule or budget looks at stay locked', async () => {
  const form = await currentForm();
  await as(ce, () => rpc('update_settings', ['form', { ...form, requestFields: [...form.requestFields, { key: 'c_project', label: 'Project', type: 'text' }] }]));
  const keys = async () => (await rpc('wording_field_keys', [])).rows[0].result;
  assert.ok((await keys()).includes('c_project'));
  assert.ok(!(await keys()).includes('requester'));
  await setWorkflow({ rules: [{ name: 'Projects', when: { field: 'c_project', op: 'equals', value: 'Aero' }, then: { type: 'auto' } }] });
  assert.ok(!(await keys()).includes('c_project'));
  await setWorkflow({ rules: [] });
  await as(ce, () => rpc('update_settings', ['form', form]));
});

await test('Received: the requester can mark their own pickup; everyone has to say where', async () => {
  const number = numberOf(await submit(vendorRequest));
  await review(ce, number, 'approve');
  const id = await idOf(number);
  await as(treasurer, () => rpc('mark_ordered', [id, '2026-10-01', 'PO-9', '']));
  await as(other, () => rejects(rpc('mark_received', [id, null, 'Front desk']), /Only the Treasurer or the person who requested/));
  await as(member, () => rejects(rpc('mark_received', [id, null, '   ']), /Say where it is/));
  await as(member, () => rejects(rpc('mark_received', [id, '2099-01-01', 'Front desk']), /future/));
  await as(member, () => rpc('mark_received', [id, null, 'Picked up from the MAE receiving room']));
  const o = (await db.query(`select received_notes, received_by from order_information where request_id = $1`, [id])).rows[0];
  assert.deepEqual([await statusOf(number), o.received_notes, o.received_by], ['Received', 'Picked up from the MAE receiving room', member]);
  const second = numberOf(await submit(vendorRequest));
  await review(ce, second, 'approve');
  const id2 = await idOf(second);
  await as(treasurer, () => rpc('mark_ordered', [id2, '2026-10-01', 'PO-10', '']));
  await as(treasurer, () => rejects(rpc('mark_received', [id2, null, '']), /Say where it is/)); // the Treasurer too
  await as(treasurer, () => rpc('mark_received', [id2, null, 'In our office']));
  assert.equal(await statusOf(second), 'Received');
});

await test('Cancelled: the Treasurer can cancel an approved request (with a reason) and put it back (024)', async () => {
  await db.exec(`delete from notification_outbox`);
  await as(admin, () => rpc('update_settings', ['notifications', {
    enabled: true, events: { approved: { email: true }, ready_to_order: { email: true }, cancelled: { email: true } },
  }]));
  const number = numberOf(await submit(vendorRequest));
  const id = await idOf(number);
  await as(treasurer, () => rejects(rpc('cancel_request', [id, 'Not needed']), /not Approved/)); // still Submitted
  await review(ce, number, 'approve');
  await db.exec(`delete from notification_outbox`);
  await as(ce, () => rejects(rpc('cancel_request', [id, 'Changed my mind']), /does not allow/)); // not theirs (whoever asked for it may, 179: firstTimeOrders.test.mjs)
  await as(treasurer, () => rejects(rpc('cancel_request', [id, '  ']), /Say why/));
  await as(treasurer, () => rpc('cancel_request', [id, 'Found spares in the shop']));
  assert.equal(await statusOf(number), 'Cancelled');
  const { rows: [ev] } = await db.query(`select kind, note, actor_name from request_events where request_id = $1 order by id desc limit 1`, [id]);
  assert.deepEqual([ev.kind, ev.note, ev.actor_name], ['cancelled', 'Found spares in the shop', 'Tess Treasurer']);
  // The requester is told why; it can't be ordered now.
  const { rows: msgs } = await db.query(`select event, email, payload from notification_outbox`);
  assert.deepEqual(msgs.map((m) => `${m.event} ${m.email}`), ['cancelled member@ufl.edu']);
  assert.deepEqual([msgs[0].payload.comment, msgs[0].payload.approver], ['Found spares in the shop', 'Tess Treasurer']);
  await as(treasurer, () => rejects(rpc('mark_ordered', [id, null, 'PO-1', '']), /not Approved/));
  // Put back: Approved again, without "approved" / "ready to order" messages; an unsent "cancelled" one is dropped.
  const waiting = await idOf(numberOf(await submit(vendorRequest)));
  await as(treasurer, () => rejects(rpc('restore_request', [waiting]), /not Cancelled/));
  await as(treasurer, () => rpc('restore_request', [id]));
  assert.equal(await statusOf(number), 'Approved');
  const { rows: after } = await db.query(`select event, status from notification_outbox where request_id = $1 order by id`, [id]);
  assert.deepEqual(after.map((m) => `${m.event} ${m.status}`), ['cancelled cancelled']);
  await as(treasurer, () => rpc('mark_ordered', [id, null, 'PO-2', '']));
  assert.equal(await statusOf(number), 'Ordered');
});

const approved = async () => {
  const number = numberOf(await submit(vendorRequest));
  await review(ce, number, 'approve');
  return { number, id: await idOf(number) };
};

await test('Purchasing steps: renamed and added in settings; the Treasurer sets a request\'s step (025)', async () => {
  const steps = [
    { key: 'to_submit', label: 'To submit' }, { key: 'sent', label: 'Request sent' }, { key: 'quote', label: 'Waiting on quote', counts: 'pipeline' },
    { key: 'dept_approved', label: 'Approved' }, { key: 'ordered', label: 'MAE ordered' }, { key: 'received', label: 'Received' },
    { key: 'paid', label: 'Paid' }, { key: 'cancelled', label: 'Cancelled' }, { key: 'refunded', label: 'Refunded', counts: 'spent' },
  ];
  await as(member, () => rejects(rpc('update_settings', ['ledger', { steps }]), /does not allow/));
  await as(treasurer, () => rejects(rpc('update_settings', ['ledger', { steps: steps.filter((s) => s.key !== 'paid') }]), /not removed/));
  await as(treasurer, () => rejects(rpc('update_settings', ['ledger', { steps: [...steps, { key: 'sent', label: 'Again' }] }]), /Two steps/));
  await as(treasurer, () => rpc('update_settings', ['ledger', { steps, categoryNotes: { Electrical: 'Ask about the ECE grant' } }]));
  const { id } = await approved();
  await as(treasurer, () => rpc('save_purchase', [null, { request_id: id, dept_status: 'quote', notes: 'Emailed vendor 10/2' }]));
  const p = (await db.query(`select dept_status, notes from finance_purchases where request_id = $1`, [id])).rows[0];
  assert.deepEqual([p.dept_status, p.notes], ['quote', 'Emailed vendor 10/2']);
  await as(treasurer, () => rejects(rpc('save_purchase', [null, { request_id: id, dept_status: 'refunded' }]), /from its own page/)); // a "spent" step
  await as(treasurer, () => rejects(rpc('save_purchase', [null, { request_id: id, dept_status: 'cancelled' }]), /Cancel the request itself/));
  await as(treasurer, () => rejects(rpc('save_purchase', [null, { request_id: id, dept_status: 'nope' }]), /Unknown status/));
  // A step in use can't disappear.
  await as(treasurer, () => rejects(rpc('update_settings', ['ledger', { steps: steps.filter((s) => s.key !== 'quote') }]), /Move them to another step/));
  await as(treasurer, () => rejects(rpc('update_settings', ['ledger', { steps: steps.map((s) => (s.key === 'quote' ? { ...s, counts: 'spent' } : s)) }]), /in the pipeline/));
  await as(treasurer, () => rpc('save_purchase', [null, { request_id: id, dept_status: 'sent' }]));
  await as(treasurer, () => rpc('update_settings', ['ledger', { steps: steps.filter((s) => s.key !== 'quote') }]));
  await as(treasurer, () => rpc('update_settings', ['ledger', {}]));
});

await test('Cancelled: an Ordered request can be cancelled too, and goes back to Ordered (025)', async () => {
  const { number, id } = await approved();
  await as(treasurer, () => rpc('mark_ordered', [id, '2026-10-01', 'PO-31', '']));
  await as(treasurer, () => rpc('cancel_request', [id, 'Vendor cancelled the order']));
  assert.equal(await statusOf(number), 'Cancelled');
  assert.equal((await as(treasurer, () => rpc('restore_request', [id]))).rows[0].result, 'Ordered');
  assert.equal(await statusOf(number), 'Ordered');
  const kinds = (await db.query(`select kind, note from request_events where request_id = $1 order by id`, [id])).rows.map((e) => `${e.kind}:${e.note}`);
  assert.deepEqual(kinds.slice(-2), ['cancelled:Vendor cancelled the order', 'restored:Ordered']);
  const fresh = await approved();
  await as(treasurer, () => rpc('cancel_request', [fresh.id, 'Not needed']));
  assert.equal((await as(treasurer, () => rpc('restore_request', [fresh.id]))).rows[0].result, 'Approved');
});

await test('Deleting a request: the Treasurer, with a reason; a copy is kept (025)', async () => {
  const { number, id } = await approved();
  await as(treasurer, () => rpc('save_purchase', [null, { request_id: id, notes: 'dup' }]));
  await as(member, () => rejects(rpc('purge_request', [id, 'Duplicate']), /does not allow/));
  await as(treasurer, () => rejects(rpc('purge_request', [id, ' ']), /Say why/));
  const paths = (await as(treasurer, () => rpc('purge_request', [id, 'Duplicate of SG-001']))).rows[0].result;
  assert.deepEqual(paths, []);
  assert.equal((await db.query(`select count(*)::int n from requests where id = $1`, [id])).rows[0].n, 0);
  assert.equal((await db.query(`select count(*)::int n from finance_purchases where request_id = $1`, [id])).rows[0].n, 0);
  const kept = (await db.query(`select request_number, reason, deleted_by_name, snapshot from deleted_requests where request_number = $1`, [number])).rows[0];
  assert.deepEqual([kept.reason, kept.deleted_by_name, kept.snapshot.items.length, kept.snapshot.ledger.notes], ['Duplicate of SG-001', 'Tess Treasurer', 1, 'dup']);
  await as(member, async () => assert.equal((await db.query(`select * from deleted_requests`)).rows.length, 0)); // leads only
});

await test('Items arriving one by one; Received marks the rest (025)', async () => {
  const number = numberOf(await submit(vendorRequest, [{ ...oneItem[0], item_name: 'Bolts' }, { ...oneItem[0], item_name: 'Nuts' }, { ...oneItem[0], item_name: 'Washers' }]));
  await review(ce, number, 'approve');
  const id = await idOf(number);
  const items = (await db.query(`select id from request_items where request_id = $1 order by position`, [id])).rows.map((r) => r.id);
  await as(treasurer, () => rejects(rpc('set_items_arrived', [id, [items[0]], true, null, '']), /not Ordered/));
  await as(treasurer, () => rpc('mark_ordered', [id, null, 'PO-40', '']));
  await as(other, () => rejects(rpc('set_items_arrived', [id, [items[0]], true, null, '']), /Only the Treasurer or the person/));
  await as(member, () => rejects(rpc('set_items_arrived', [id, [], true, null, '']), /Tick the items/));
  const left = (await as(member, () => rpc('set_items_arrived', [id, [items[0], items[1]], true, '2026-10-05', '1 bag short']))).rows[0].result;
  assert.equal(left, 1);
  assert.equal((await as(treasurer, () => rpc('set_items_arrived', [id, [items[1]], false, null, '']))).rows[0].result, 2);
  const ev = (await db.query(`select note from request_events where request_id = $1 and kind = 'arrived' order by id`, [id])).rows.map((e) => e.note);
  assert.deepEqual(ev, ['Bolts, Nuts — 1 bag short', 'Not arrived after all: Nuts']);
  await as(treasurer, () => rpc('mark_received', [id, '2026-10-07', 'In our office']));
  const arrived = (await db.query(`select arrived_on::text d, arrived_note from request_items where request_id = $1 order by position`, [id])).rows;
  assert.deepEqual(arrived.map((r) => `${r.d} ${r.arrived_note}`), ['2026-10-05 1 bag short', '2026-10-07 ', '2026-10-07 ']);

  // 033: undo it. Only the item ticked on its own stays arrived; nobody is emailed.
  await as(other, () => rejects(rpc('undo_received', [id]), /Only the Treasurer or the person/));
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: true, events: { ordered: { email: true }, request_update: { email: true } } }]));
  const before = (await db.query(`select count(*)::int n from notification_outbox where request_id = $1`, [id])).rows[0].n;
  assert.equal((await as(treasurer, () => rpc('undo_received', [id]))).rows[0].result, 2);
  assert.equal(await statusOf(number), 'Ordered');
  const back = (await db.query(`select arrived_on::text d, arrived_note from request_items where request_id = $1 order by position`, [id])).rows;
  assert.deepEqual(back.map((r) => `${r.d} ${r.arrived_note}`), ['2026-10-05 1 bag short', 'null ', 'null ']);
  const oi = (await db.query(`select received_date, received_notes from order_information where request_id = $1`, [id])).rows[0];
  assert.deepEqual(oi, { received_date: null, received_notes: '' });
  assert.equal((await db.query(`select count(*)::int n from notification_outbox where request_id = $1`, [id])).rows[0].n, before);
  assert.equal((await db.query(`select note from request_events where request_id = $1 and kind = 'unreceived'`, [id])).rows[0].note, '2 items back to not arrived');
  await as(treasurer, () => rejects(rpc('undo_received', [id]), /not Received/));
  // Ticking keeps working, and Received again marks only the rest.
  await as(treasurer, () => rpc('set_items_arrived', [id, [items[1]], true, '2026-10-06', '']));
  await as(member, () => rpc('mark_received', [id, '2026-10-08', 'Picked up']));
  await as(member, () => rpc('undo_received', [id]));
  const again = (await db.query(`select arrived_on::text d from request_items where request_id = $1 order by position`, [id])).rows.map((r) => r.d);
  assert.deepEqual(again, ['2026-10-05', '2026-10-06', null]);
});

await test('The Treasurer edits the items on an approved / ordered request (034)', async () => {
  await setWorkflow({ rules: [{ name: 'Small', when: { maxTotal: '50' }, then: { type: 'auto' } }] });
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: true, events: { items_changed: { email: true }, submitted: { email: true } } }]));
  const number = numberOf(await submit(vendorRequest, [
    { ...oneItem[0], item_name: 'Bolts', quantity: 4, unit_price: 2 },
    { ...oneItem[0], item_name: 'Nuts', quantity: 4, unit_price: 1 },
  ]));
  assert.equal(await statusOf(number), 'Approved'); // $12, auto-approved by "Small"
  const id = await idOf(number);
  const [bolts, nuts] = (await db.query(`select id from request_items where request_id = $1 order by position`, [id])).rows.map((r) => r.id);
  const item = (o) => ({ part_number: '', product_link: '', shipping_cost: '', notes: '', ...o });

  await as(member, () => rejects(rpc('edit_request_items', [id, [item({ id: bolts, item_name: 'Bolts', quantity: 4, unit_price: 2 })], 'x']), /does not allow/));
  await as(treasurer, () => rejects(rpc('edit_request_items', [id, [item({ id: bolts, item_name: 'Bolts', quantity: 4, unit_price: 2 })], ' ']), /Say why/));
  await as(treasurer, () => rejects(rpc('edit_request_items', [id, [], 'x']), /at least one item/));
  await as(treasurer, () => rejects(rpc('edit_request_items', [id, [item({ id: bolts, item_name: 'Bolts', quantity: 0, unit_price: 2 })], 'x']), /more than 0/));

  // Nuts out of stock: swap for lock nuts, fewer bolts. Total down, stays Approved.
  const r1 = (await as(treasurer, () => rpc('edit_request_items', [id, [
    item({ id: bolts, item_name: 'Bolts', quantity: 3, unit_price: 2 }),
    item({ item_name: 'Lock nuts', part_number: '91831A005', quantity: 4, unit_price: 1.25 }),
  ], 'Nuts out of stock; McMaster suggested lock nuts']))).rows[0].result;
  assert.deepEqual(r1, { changes: 3, reapproval: false, total: 11 });
  assert.equal(await statusOf(number), 'Approved');
  const items = (await db.query(`select item_name, quantity::int q, vendor, part_number from request_items where request_id = $1 order by position`, [id])).rows;
  assert.deepEqual(items, [{ item_name: 'Bolts', q: 3, vendor: 'McMaster-Carr', part_number: '' }, { item_name: 'Lock nuts', q: 4, vendor: 'McMaster-Carr', part_number: '91831A005' }]);
  const ev = (await db.query(`select changes, note, actor_name from request_events where request_id = $1 and kind = 'items_edited'`, [id])).rows[0];
  assert.deepEqual(ev.changes, ['Bolts: quantity 4 → 3', 'Added 4 × Lock nuts at $1.25', 'Removed 4 × Nuts', 'Total $12.00 → $11.00']);
  assert.equal(ev.note, 'Nuts out of stock; McMaster suggested lock nuts');
  const msg = (await db.query(`select email, payload from notification_outbox where request_id = $1 and event = 'items_changed'`, [id])).rows;
  assert.equal(msg.length, 1);
  assert.equal(msg[0].email, 'member@ufl.edu');
  assert.equal(msg[0].payload.comment, 'Nuts out of stock; McMaster suggested lock nuts');
  assert.match(msg[0].payload.changes, /Removed 4 × Nuts/);

  // Up but within the same rule ($11 → $20, still "Small"): stays Approved.
  const lock = (await db.query(`select id from request_items where request_id = $1 and item_name = 'Lock nuts'`, [id])).rows[0].id;
  const r2 = (await as(treasurer, () => rpc('edit_request_items', [id, [item({ id: bolts, item_name: 'Bolts', quantity: 3, unit_price: 2 }), item({ id: lock, item_name: 'Lock nuts', quantity: 4, unit_price: 3.5 })], 'Price went up']))).rows[0].result;
  assert.deepEqual([r2.reapproval, await statusOf(number)], [false, 'Approved']);
  // Nothing changed: nothing logged.
  assert.equal((await as(treasurer, () => rpc('edit_request_items', [id, [item({ id: bolts, item_name: 'Bolts', quantity: 3, unit_price: 2 }), item({ id: lock, item_name: 'Lock nuts', quantity: 4, unit_price: 3.5 })], 'Again']))).rows[0].result.changes, 0);

  // Over $50 leaves "Small": once ordered that's refused; while Approved it goes back to Submitted for a CE.
  await as(treasurer, () => rpc('mark_ordered', [id, null, 'PO-77', '']));
  await as(treasurer, () => rejects(rpc('edit_request_items', [id, [item({ id: bolts, item_name: 'Bolts', quantity: 30, unit_price: 2 }), item({ id: lock, item_name: 'Lock nuts', quantity: 4, unit_price: 3.5 })], 'More']), /already ordered, so put the extra on a new request/));
  await as(treasurer, () => rpc('set_items_arrived', [id, [lock], true, null, '']));
  await as(treasurer, () => rejects(rpc('edit_request_items', [id, [item({ id: bolts, item_name: 'Bolts', quantity: 3, unit_price: 2 })], 'Drop lock nuts']), /Lock nuts has already arrived/));

  const number2 = numberOf(await submit(vendorRequest, [{ ...oneItem[0], item_name: 'Rivets', quantity: 2, unit_price: 5 }]));
  const id2 = await idOf(number2);
  const rivets = (await db.query(`select id from request_items where request_id = $1`, [id2])).rows[0].id;
  const r3 = (await as(treasurer, () => rpc('edit_request_items', [id2, [item({ id: rivets, item_name: 'Rivets', quantity: 20, unit_price: 5 })], 'They need 20']))).rows[0].result;
  assert.deepEqual([r3.reapproval, await statusOf(number2), (await planOf(number2)).type], [true, 'Submitted', 'any']);
  const asked = (await db.query(`select count(*)::int n from notification_outbox where request_id = $1 and event = 'submitted'`, [id2])).rows[0].n;
  assert.ok(asked > 0); // the CEs are asked again
  await review(ce, number2, 'approve');
  assert.equal(await statusOf(number2), 'Approved');
  await setWorkflow({ rules: [] });
});

console.log('Solar Evals (028)');
{
  const evalCe = await signUp('evalce@ufl.edu', 'Elle CE');
  const evalCe2 = await signUp('evalce2@ufl.edu', 'Otto CE');
  const eboard = await signUp('eboard@ufl.edu', 'Eve Board');
  const lead = await signUp('lead@ufl.edu', 'Lee Lead');
  const kid = await signUp('kid@ufl.edu', 'Kit Member');
  const stranger = await signUp('stranger@ufl.edu', 'Sam Stranger');
  await setRole(evalCe, 'ce'); await setRole(evalCe2, 'ce'); await setRole(eboard, 'eboard');
  // Earlier tests reset the CE role's permissions; put back what 028 gives it.
  await db.exec(`insert into role_permissions (role, permission) values ('ce', 'evals.templates'), ('ce', 'evals.write'), ('ce', 'evals.view') on conflict do nothing`);
  assert.deepEqual((await db.query(`select permission from role_permissions where role = 'eboard' order by 1`)).rows.map((r) => r.permission), ['dates.manage', 'dates.own', 'evals.templates', 'evals.types', 'evals.view', 'events.attendance', 'events.create', 'inventory.use', 'inventory.view', 'people.accept', 'projects.create', 'projects.kinds', 'projects.view', 'sgaa.alumni', 'sgaa.edit', 'sgaa.messages']);
  const MASTER = '00000000-0000-4000-8000-0000000000a1';
  const sel = (uid, sql, args = []) => as(uid, async () => (await db.query(sql, args)).rows);
  const visible = (uid) => sel(uid, `select id from evals`).then((r) => r.map((x) => x.id));
  let evalId, versionId;

  await test('the master rubric v1.0 and four CE divisions are there for everyone signed in', async () => {
    const t = await sel(stranger, `select label, rubric -> 'pages' -> 0 ->> 'name' as p from eval_templates where track_id not like 'lead%' order by created_at`);
    assert.deepEqual(t, [{ label: 'v1.0', p: 'Universal rubric' }, { label: 'v1.1', p: 'Universal rubric' }]);
    // 038: every form's Communication row also rates how easy they are to work with (a new version; v1.0 is kept)
    const comm = await sel(stranger, `select distinct on (track_id) track_id, label, (select c from jsonb_array_elements(rubric -> 'pages') p, jsonb_array_elements(p -> 'criteria') c where c ->> 'id' = 'communication') c
      from eval_templates where track_id in (select id from eval_tracks) order by track_id, created_at desc`);   // forms still listed
    assert.equal(comm.length, 10);
    for (const x of comm) { assert.equal(x.label, 'v1.1', x.track_id); assert.match(x.c.sub, /approachability/); assert.match(x.c.levels[2], /easy to work with/); assert.equal(x.c.levels.length, 5); }
    assert.equal((await sel(stranger, `select count(*)::int n from eval_tracks where id not like 'lead%'`))[0].n, 5);
    // 036: the Leadership eval form, with a variant per position, each with its two pages
    const lead = await sel(stranger, `select t.name, jsonb_array_length(v.rubric -> 'pages') pages from eval_tracks t join eval_templates v on v.track_id = t.id where t.parent_id = 'leadership' and v.label = 'v1.0' order by t.sort`);
    // 037: one Chief Engineer and one Integration Project Manager form for both divisions
    assert.deepEqual(lead.map((x) => x.name), ['President', 'Vice President', 'Treasurer', 'Secretary', 'Business Coordinator', 'Chief Engineer', 'Integration Project Manager', 'Subsystem Lead']);
    assert.deepEqual(lead[0], { name: 'President', pages: 2 });
    const ceForm = (await sel(stranger, `select rubric from eval_templates where track_id = 'lead-ce'`))[0].rubric;
    assert.doesNotMatch(JSON.stringify(ceForm), /[Mm]echanical|[Ee]lectrical/);
    assert.ok(ceForm.pages.every((p) => p.fields.some((f) => f.label === 'Division' && f.bind === 'subsystem')));
    // 037: the member-eval forms say they're for members
    const member = await sel(stranger, `select name from eval_tracks where id = 'master' or parent_id = 'master' order by sort`);
    assert.equal(member[0].name, 'Member eval');
    assert.ok(member.slice(1).every((x) => / members$/.test(x.name)), JSON.stringify(member));
    assert.equal((await sel(null, `select count(*)::int n from eval_templates`).catch(() => [{ n: 0 }]))[0].n, 0);
  });

  await test('members cannot save rubrics; CEs and the E-board can, and names must be unique per division', async () => {
    const rubric = (await db.query(`select rubric from eval_templates where id = $1`, [MASTER])).rows[0].rubric;
    await as(kid, () => rejects(rpc('eval_template_save', ['electrical', 'Fall 2026', '', MASTER, rubric]), /does not allow/));
    versionId = (await as(evalCe, () => rpc('eval_template_save', ['electrical', 'Fall 2026', 'Our criteria', MASTER, rubric]))).rows[0].result;
    await as(eboard, () => rejects(rpc('eval_template_save', ['electrical', ' fall 2026 ', '', MASTER, rubric]), /already has a version/));
    await as(evalCe, () => rejects(rpc('eval_template_save', ['electrical', 'Bad', '', MASTER, { pages: [] }]), /missing its pages/));
    const t = (await sel(kid, `select author_name, based_on from eval_templates where id = $1`, [versionId]))[0];
    assert.deepEqual(t, { author_name: 'Elle CE', based_on: MASTER });
  });

  await test('removing a version hides it; the last master version cannot go', async () => {
    const v11 = (await sel(kid, `select id from eval_templates where track_id = 'master' and label = 'v1.1'`))[0].id;
    await as(evalCe, () => rpc('eval_template_remove', [v11])); // the main form can lose a version while it has another
    await as(evalCe, () => rejects(rpc('eval_template_remove', [MASTER]), /at least one version/));
    const rubric = (await db.query(`select rubric from eval_templates where id = $1`, [MASTER])).rows[0].rubric;
    const oops = (await as(evalCe, () => rpc('eval_template_save', ['electrical', 'Oops', '', MASTER, rubric]))).rows[0].result;
    await as(evalCe, () => rpc('eval_template_remove', [oops]));
    assert.equal((await sel(kid, `select count(*)::int n from eval_templates where id = $1`, [oops]))[0].n, 0);
    const id = (await as(eboard, () => rpc('eval_track_save', [null, 'Strategy CE', '#123456']))).rows[0].result;
    assert.match(id, /^strategy-ce-[0-9a-f]{4}$/);
    await as(eboard, () => rpc('eval_track_save', ['master', 'Member eval form', null])); // any form can be renamed now (036)
    assert.equal((await sel(kid, `select name from eval_tracks where id = 'master'`))[0].name, 'Member eval form');
    await as(eboard, () => rpc('eval_track_save', ['master', 'Member eval', null]));
  });

  await test('only CEs start evals, and the rubric is copied from the template', async () => {
    await as(eboard, () => rejects(rpc('eval_save', [null, { template_id: versionId }]), /does not allow/));
    evalId = (await as(evalCe, () => rpc('eval_save', [null, {
      template_id: versionId, member_name: 'Kit Member', member_email: ' KID@ufl.edu ', semester: 'Fall 2026',
      division: 'Electrical', subsystem: 'BMS', lead_id: lead, ratings: { communication: 4, learning: 'NO' },
      answers: { evidence: 'Led the BMS bring-up.' }, rubric: { tampered: true },
    }]))).rows[0].result;
    const e = (await db.query(`select member_email, template_label, rubric ? 'pages' as ok, status, evaluator_id from evals where id = $1`, [evalId])).rows[0];
    assert.deepEqual(e, { member_email: 'kid@ufl.edu', template_label: 'Electrical members · Fall 2026', ok: true, status: 'draft', evaluator_id: evalCe });
    await as(evalCe, () => rejects(rpc('eval_save', [evalId, { ratings: { communication: 7 } }]), /1 to 5 or N\/O/));
    await as(evalCe2, () => rejects(rpc('eval_save', [evalId, { member_name: 'x' }]), /Only the CE who wrote/));
    await as(member, () => rejects(db.query(`update evals set status = 'shared'`), /permission denied/));
  });

  await test('a draft is visible only to the CE writing it', async () => {
    assert.deepEqual(await visible(evalCe), [evalId]);
    for (const u of [evalCe2, eboard, lead, kid]) assert.deepEqual(await visible(u), []);
  });

  await test('a finished eval: other CEs, the E-board and the chosen lead can read it; the member and others cannot', async () => {
    await as(evalCe, () => rpc('eval_set_status', [evalId, 'final']));
    for (const u of [evalCe, evalCe2, eboard, lead]) assert.deepEqual(await visible(u), [evalId]);
    for (const u of [kid, stranger]) assert.deepEqual(await visible(u), []);
    await as(kid, () => rejects(rpc('eval_member_comment', [evalId, 'hi']), /shared with you/));
  });

  await test('sharing needs an account with the member\'s email; then only that account sees it and can comment', async () => {
    await as(evalCe, () => rpc('eval_save', [evalId, { member_email: 'nobody@ufl.edu' }]));
    await as(evalCe, () => rejects(rpc('eval_set_status', [evalId, 'shared']), /Nobody has a one.solar account/));
    await as(evalCe, () => rpc('eval_save', [evalId, { member_email: 'kid@ufl.edu' }]));
    await as(evalCe, () => rpc('eval_set_status', [evalId, 'shared']));
    assert.deepEqual(await visible(kid), [evalId]);
    assert.deepEqual(await visible(stranger), []);
    await as(kid, () => rpc('eval_member_comment', [evalId, 'Thanks, agreed on goals.']));
    await as(evalCe, () => rejects(rpc('eval_save', [evalId, { member_name: 'Changed' }]), /Stop sharing/));
    await as(evalCe, () => rpc('eval_set_status', [evalId, 'final']));
    assert.deepEqual(await visible(kid), []);
    assert.equal((await db.query(`select member_comments from evals where id = $1`, [evalId])).rows[0].member_comments, 'Thanks, agreed on goals.');
  });

  await test('only the writer deletes, and only drafts (even CEs who manage people)', async () => {
    await as(evalCe, () => rejects(rpc('eval_delete', [evalId]), /Only drafts/));
    await as(admin, () => rejects(rpc('eval_delete', [evalId]), /Only the CE who wrote/));
    const d = (await as(evalCe, () => rpc('eval_save', [null, { template_id: MASTER, member_name: 'Temp' }]))).rows[0].result;
    await as(evalCe2, () => rejects(rpc('eval_delete', [d]), /Only the CE who wrote/));
    await as(evalCe, () => rpc('eval_delete', [d]));
    assert.equal((await db.query(`select count(*)::int n from evals where id = $1`, [d])).rows[0].n, 0);
    assert.equal((await db.query(`select count(*)::int n from evals where id = $1`, [evalId])).rows[0].n, 1);
  });

  await test('moving back to draft hides it from everyone but its CE again', async () => {
    await as(evalCe, () => rpc('eval_set_status', [evalId, 'draft']));
    for (const u of [evalCe2, eboard, lead, kid]) assert.deepEqual(await visible(u), []);
    assert.equal((await db.query(`select finalized_at from evals where id = $1`, [evalId])).rows[0].finalized_at, null);
  });

  console.log('Solar Evals self-evaluations, questions and meetings (031, 032)');
  let selfId, ceEvalId;
  await as(admin, () => rpc('update_settings', ['notifications', { enabled: true, events: { eval_update: { email: true } } }]));
  const outbox = async () => (await db.query(`select email, payload from notification_outbox where event = 'eval_update' order by id`)).rows;

  await test('CEs set their own questions (members cannot); anyone signed in can read them to copy', async () => {
    await as(kid, () => rejects(rpc('eval_questions_save', [[{ id: 'a', text: 'Hi?' }]]), /does not allow/));
    await as(evalCe, () => rejects(rpc('eval_questions_save', [[]]), /between 1 and 20/));
    await as(evalCe, () => rejects(rpc('eval_questions_save', [[{ id: 'a', text: '  ' }]]), /needs some text/));
    await as(evalCe, () => rejects(rpc('eval_questions_save', [[{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }]]), /same id/));
    await as(evalCe, () => rpc('eval_questions_save', [[{ id: 'bms-win', text: ' What was your biggest BMS win? ' }, { id: 'next', text: 'What next?', hint: 'Be specific' }]]));
    const q = (await sel(stranger, `select questions from eval_questions where owner_id = $1`, [evalCe]))[0].questions;
    assert.deepEqual(q, [{ id: 'bms-win', text: 'What was your biggest BMS win?', hint: '' }, { id: 'next', text: 'What next?', hint: 'Be specific' }]);
  });

  await test('a member starts a self-eval; its questions follow the CE they pick; it is theirs alone', async () => {
    await as(kid, () => rejects(rpc('eval_self_save', [null, { template_id: null }]), /Pick your division/));
    selfId = (await as(kid, () => rpc('eval_self_save', [null, {
      template_id: versionId, semester: 'Spring 2027', division: 'Electrical', subsystem: 'BMS', lead_id: lead,
      answers: { 'worked-on': 'Wrote the cell balancing code.' },
    }]))).rows[0].result;
    const qs = async () => (await db.query(`select rubric -> 'questions' q from evals where id = $1`, [selfId])).rows[0].q.map((x) => x.id);
    assert.deepEqual(await qs(), ['worked-on', 'blockers', 'team', 'next', 'else']); // no CE yet: the defaults
    await as(kid, () => rpc('eval_self_save', [selfId, { ce_id: evalCe2 }]));
    assert.deepEqual(await qs(), ['worked-on', 'blockers', 'team', 'next', 'else']); // Otto has none of his own
    await as(kid, () => rpc('eval_self_save', [selfId, { ce_id: evalCe, answers: { 'bms-win': 'Balancing works.', next: 'Thermal model.' } }]));
    assert.deepEqual(await qs(), ['bms-win', 'next']);
    await as(kid, () => rejects(rpc('eval_self_save', [selfId, { answers: { next: 5 } }]), /up to 4000/));
    await as(kid, () => rpc('eval_self_save', [selfId, { ce_id: null }]));
    const e = (await db.query(`select kind, member_name, member_email, member_id, evaluator_id, status from evals where id = $1`, [selfId])).rows[0];
    assert.deepEqual(e, { kind: 'self', member_name: 'Kit Member', member_email: 'kid@ufl.edu', member_id: kid, evaluator_id: kid, status: 'draft' });
    await as(kid, () => rejects(rpc('eval_self_save', [selfId, { ce_id: lead }]), /doesn't fill out evals/));
    await as(stranger, () => rejects(rpc('eval_self_save', [selfId, { semester: 'x' }]), /Only the member who wrote/));
    await as(evalCe, () => rejects(rpc('eval_save', [selfId, { member_name: 'x' }]), /Only the CE who wrote/));
    await as(kid, () => rejects(rpc('eval_self_submit', [selfId, true]), /Pick your CE/));
    await as(kid, () => rpc('eval_self_save', [selfId, { ce_id: evalCe }]));
    assert.deepEqual(await visible(kid), [selfId]);
    for (const u of [evalCe, evalCe2, eboard, lead]) assert.ok(!(await visible(u)).includes(selfId));
  });

  await test('submitting emails the CE and freezes the questions; the CE sees who is waiting but not the answers', async () => {
    await as(kid, () => rpc('eval_self_submit', [selfId, true]));
    await as(evalCe, () => rpc('eval_questions_save', [[{ id: 'other', text: 'Changed my mind' }]]));
    assert.deepEqual((await db.query(`select rubric -> 'questions' -> 0 ->> 'id' q from evals where id = $1`, [selfId])).rows[0].q, 'bms-win');
    const sent = await outbox();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].email, 'evalce@ufl.edu');
    assert.equal(sent[0].payload.what, "Kit Member's self-eval is in");
    assert.equal(sent[0].payload.app_path, 'evals/#/evals');
    await as(kid, () => rejects(rpc('eval_self_save', [selfId, { semester: 'x' }]), /Take it back/));
    const inboxOf = (u) => sel(u, `select * from eval_inbox()`);
    const inbox = await inboxOf(evalCe);
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].self_id, selfId);
    assert.equal(inbox[0].ce_eval_id, null);
    assert.equal((await inboxOf(evalCe2)).length, 0);
    for (const u of [evalCe, evalCe2, eboard, lead]) assert.ok(!(await visible(u)).includes(selfId));
  });

  await test('the member can take it back until the CE starts; only their CE can start from it', async () => {
    await as(kid, () => rpc('eval_self_submit', [selfId, false]));
    assert.equal((await sel(evalCe, `select * from eval_inbox()`)).length, 0);
    await as(kid, () => rpc('eval_self_submit', [selfId, true]));
    await as(evalCe2, () => rejects(rpc('eval_start_review', [selfId]), /isn't waiting for you/));
    ceEvalId = (await as(evalCe, () => rpc('eval_start_review', [selfId]))).rows[0].result;
    assert.equal((await as(evalCe, () => rpc('eval_start_review', [selfId]))).rows[0].result, ceEvalId); // once only
    const c = (await db.query(`select kind, self_eval_id, member_name, semester, lead_id, template_label, ratings, rubric ? 'pages' as rubric from evals where id = $1`, [ceEvalId])).rows[0];
    assert.deepEqual(c, { kind: 'ce', self_eval_id: selfId, member_name: 'Kit Member', semester: 'Spring 2027', lead_id: lead, template_label: 'Electrical members · Fall 2026', ratings: {}, rubric: true });
    await as(kid, () => rejects(rpc('eval_self_submit', [selfId, false]), /already started/));
    await as(kid, () => rejects(rpc('eval_set_status', [selfId, 'shared']), /submitted by its member/));
    await as(evalCe, () => rejects(rpc('eval_set_status', [selfId, 'final']), /submitted by its member/));
  });

  await test('the CE sees the self-eval only once their own eval is finished (so do the lead and e-board)', async () => {
    await as(evalCe, () => rpc('eval_save', [ceEvalId, { ratings: { communication: 3 } }]));
    for (const u of [evalCe, lead, eboard]) assert.ok(!(await visible(u)).includes(selfId));
    await as(evalCe, () => rejects(rpc('eval_schedule_meeting', [ceEvalId, '2027-04-20T21:00:00Z', 'Lab']), /finished first/));
    await as(evalCe, () => rpc('eval_set_status', [ceEvalId, 'final']));
    for (const u of [evalCe, lead, eboard, evalCe2]) assert.ok((await visible(u)).includes(selfId));
    assert.ok(!(await visible(stranger)).includes(selfId));
    assert.ok(!(await visible(kid)).includes(ceEvalId)); // not the member yet
  });

  await test('scheduling the meeting emails the member; after the meeting sharing shows them the CE\'s eval', async () => {
    await as(evalCe2, () => rejects(rpc('eval_schedule_meeting', [ceEvalId, '2027-04-20T21:00:00Z', 'Lab']), /Only the CE who wrote/));
    await as(evalCe, () => rpc('eval_schedule_meeting', [ceEvalId, '2027-04-20T21:00:00Z', 'MAE-B lab']));
    const self = (await sel(kid, `select meeting_place, meeting_at is not null as set from evals where id = $1`, [selfId]))[0];
    assert.deepEqual(self, { meeting_place: 'MAE-B lab', set: true });
    let sent = await outbox();
    assert.equal(sent.at(-1).email, 'kid@ufl.edu');
    assert.equal(sent.at(-1).payload.what, 'Eval meeting: Tuesday, April 20 at 5:00 PM');
    assert.match(sent.at(-1).payload.details, /^Elle CE scheduled your eval meeting for Tuesday, April 20 at 5:00 PM \(MAE-B lab\)\.$/);
    assert.equal(sent.at(-1).payload.app_path, `evals/#/evals/${selfId}`);
    await as(evalCe, () => rpc('eval_set_status', [ceEvalId, 'shared']));
    assert.deepEqual((await visible(kid)).sort(), [ceEvalId, selfId].sort());
    sent = await outbox();
    assert.equal(sent.at(-1).email, 'kid@ufl.edu');
    assert.equal(sent.at(-1).payload.what, 'Your evaluation is ready');
    assert.equal(sent.length, 4); // submitted, (taken back and) submitted again, meeting, shared
    await as(kid, () => rpc('eval_member_comment', [ceEvalId, 'Fair.']));
  });

  await test('CE-only evals (no self-eval) can have a meeting too; the member is emailed (036)', async () => {
    await as(evalCe, () => rejects(rpc('eval_schedule_meeting', [evalId, '2027-04-20T21:00:00Z', '']), /finished first/));
    await as(evalCe, () => rpc('eval_set_status', [evalId, 'final']));
    await as(evalCe, () => rpc('eval_schedule_meeting', [evalId, '2027-04-21T21:00:00Z', '']));
    const sent = await outbox();
    assert.equal(sent.at(-1).email, 'kid@ufl.edu');
    assert.equal(sent.at(-1).payload.app_path, 'evals/#/evals'); // they can't read it until it's shared
    assert.ok(!(await visible(kid)).includes(evalId));
  });

  console.log('Solar Evals eval types, set up on the page (036)');
  const prez = await signUp('prez@ufl.edu', 'Pres Ident');
  const lead2 = await signUp('lead2@ufl.edu', 'Lou Lead');
  const base = (await db.query(`select eval_default_settings() s`)).rows[0].s;
  const settings = (patch) => {
    const s = structuredClone(base);
    for (const [path, v] of Object.entries(patch)) {
      const ks = path.split('.'); const last = ks.pop();
      ks.reduce((o, k) => o[k], s)[last] = v;
    }
    return s;
  };
  let formId, formV, leadsGroup, ceType, ceEval;
  const masterRubric = (await db.query(`select rubric from eval_templates where id = $1`, [MASTER])).rows[0].rubric;
  const threeLevels = structuredClone(masterRubric);
  threeLevels.scale = ['Below', 'Meets', 'Above']; threeLevels.noOption = false;
  threeLevels.pages = [{ ...threeLevels.pages[0], criteria: threeLevels.pages[0].criteria.slice(0, 2).map((c) => ({ ...c, levels: c.levels.slice(0, 3) })), boxes: [] }];

  await test('new forms: their own 3-level scale without N/O; rows must describe every level', async () => {
    await as(kid, () => rejects(rpc('eval_form_save', [null, 'CE eval form', '#123456', null]), /does not allow/));
    formId = (await as(eboard, () => rpc('eval_form_save', [null, 'CE eval form', '#123456', null]))).rows[0].result;
    const bad = structuredClone(threeLevels); bad.pages[0].criteria[0].levels.push('Extra');
    await as(eboard, () => rejects(rpc('eval_template_save', [formId, 'v1', '', null, bad]), /each of the 3 levels/));
    formV = (await as(eboard, () => rpc('eval_template_save', [formId, 'v1', 'First CE eval', null, threeLevels]))).rows[0].result;
    const t = (await sel(kid, `select kind, parent_id from eval_tracks where id = $1`, [formId]))[0];
    assert.deepEqual(t, { kind: 'master', parent_id: null });
  });

  const ceSettings = () => settings({
    'labels.subject': 'CE', 'labels.evaluator': 'President', 'labels.input': 'Lead',
    subjects: { rule: 'role', value: 'ce' }, evaluators: { rule: 'person', value: prez },
    input: { on: true, rule: 'group', value: leadsGroup, max: 3, pickedBy: 'evaluator', notes: true },
    form: { track: formId, variants: false },
    'questionnaire.on': false, comments: false,
    'visibility.answers': { evaluator: 'never', input: 'never', viewers: 'never', extra: 'never' },
    'visibility.eval': { subject: 'final', input: 'draft', viewers: 'never', extra: 'final' },
    'visibility.extraWho': { rule: 'role', value: 'eboard' },
    notify: { submitted: false, finished: true, meeting: true, shared: false, input: true },
  });

  await test('only "Set up Solar Evals" makes eval types and groups; incomplete settings are refused', async () => {
    await as(evalCe, () => rejects(rpc('eval_group_save', [null, 'Leads', [lead, lead2]]), /does not allow/));
    leadsGroup = (await as(eboard, () => rpc('eval_group_save', [null, 'Leads', [lead, lead2, lead]]))).rows[0].result;
    assert.deepEqual((await sel(kid, `select members from eval_groups where id = $1`, [leadsGroup]))[0].members.sort(), [lead, lead2].sort());
    await as(evalCe, () => rejects(rpc('eval_type_save', [null, 'CE eval', '', true, ceSettings(), '']), /does not allow/));
    const noPerson = ceSettings(); noPerson.evaluators = { rule: 'person' };
    await as(eboard, () => rejects(rpc('eval_type_save', [null, 'CE eval', '', true, noPerson, '']), /pick the person/));
    const noWho = ceSettings(); noWho.visibility.extraWho = { rule: 'none' };
    await as(eboard, () => rejects(rpc('eval_type_save', [null, 'CE eval', '', true, noWho, '']), /choose who that is/));
    const missing = ceSettings(); delete missing.notify.input;
    await as(eboard, () => rejects(rpc('eval_type_save', [null, 'CE eval', '', true, missing, '']), /Emails/));
    await as(eboard, () => rejects(rpc('eval_type_save', [null, 'member eval', '', true, ceSettings(), '']), /already an eval type/));
    ceType = (await as(eboard, () => rpc('eval_type_save', [null, 'CE eval', 'The President reviews each CE.', true, ceSettings(), 'First version']))).rows[0].result;
    assert.match(ceType, /^ce-eval-[0-9a-f]{4}$/);
    assert.equal((await sel(eboard, `select count(*)::int n from eval_type_history where type_id = $1`, [ceType]))[0].n, 1);
    assert.equal((await sel(kid, `select count(*)::int n from eval_type_history`))[0].n, 0); // history is for setup only
    await as(eboard, () => rejects(rpc('eval_group_delete', [leadsGroup]), /used by CE eval/));
    await as(eboard, () => rejects(rpc('eval_form_remove', [formId]), /used by CE eval/));
  });

  await test('the President evaluates a CE (no "Fill out evals" needed); leads from the group are asked for input', async () => {
    await as(evalCe, () => rejects(rpc('eval_save', [null, { type_id: ceType, template_id: formV }]), /don't write CE eval evals/));
    const start = (p) => as(prez, () => rpc('eval_save', [null, { type_id: ceType, template_id: formV, semester: 'Spring 2027', ...p }]));
    await rejects(start({ template_id: MASTER }), /isn't one CE eval evals use/);
    await rejects(start({ subject_id: kid }), /isn't someone who gets this kind of eval/);
    await rejects(start({ subject_id: evalCe2, input_ids: [stranger] }), /can't be picked as lead/);
    const before = (await outbox()).length;
    ceEval = (await start({ subject_id: evalCe2, input_ids: [lead, lead2] })).rows[0].result;
    const e = (await db.query(`select member_name, member_email, subject_id, type_id from evals where id = $1`, [ceEval])).rows[0];
    assert.deepEqual(e, { member_name: 'Otto CE', member_email: 'evalce2@ufl.edu', subject_id: evalCe2, type_id: ceType });
    const asked = (await outbox()).slice(before);
    assert.deepEqual(asked.map((x) => x.email).sort(), ['lead2@ufl.edu', 'lead@ufl.edu']);
    assert.match(asked[0].payload.details, /^Pres Ident is writing Otto CE's CE eval for Spring 2027 and would like your input as lead\. You can read it in Solar Evals as they write it, and leave them notes\.$/);
    await as(prez, () => rejects(rpc('eval_save', [ceEval, { ratings: { communication: 4 } }]), /must be 1 to 3\.\s*$/));
    await as(prez, () => rejects(rpc('eval_save', [ceEval, { ratings: { communication: 'NO' } }]), /1 to 3\./));
    await as(prez, () => rpc('eval_save', [ceEval, { ratings: { communication: 3 } }]));
  });

  await test('leads read the draft and leave notes only the President sees; others see only what the type allows', async () => {
    for (const u of [lead, lead2, prez]) assert.ok((await visible(u)).includes(ceEval));
    for (const u of [evalCe2, evalCe, eboard, kid]) assert.ok(!(await visible(u)).includes(ceEval));
    await as(lead, () => rpc('eval_input_note_save', [ceEval, 'Great at design reviews.']));
    await as(lead2, () => rpc('eval_input_note_save', [ceEval, 'Late on two parts orders.']));
    await as(kid, () => rejects(rpc('eval_input_note_save', [ceEval, 'Hi']), /Only someone asked for input/));
    const notes = (u) => sel(u, `select author_name from eval_input_notes where eval_id = $1 order by 1`, [ceEval]).then((r) => r.map((x) => x.author_name));
    assert.deepEqual(await notes(prez), ['Lee Lead', 'Lou Lead']);
    assert.deepEqual(await notes(lead2), ['Lou Lead']);
    assert.deepEqual(await notes(evalCe2), []);
    await as(prez, () => rejects(rpc('eval_save', [ceEval, { input_ids: [lead, lead2, stranger] }]), /can't be picked/));
  });

  await test('finishing: the CE can read it right away and is told; the e-board can too; other CEs cannot', async () => {
    await as(prez, () => rpc('eval_set_status', [ceEval, 'final']));
    for (const u of [evalCe2, eboard, lead, prez]) assert.ok((await visible(u)).includes(ceEval));
    for (const u of [evalCe, stranger, kid]) assert.ok(!(await visible(u)).includes(ceEval));
    const sent = await outbox();
    assert.equal(sent.at(-1).email, 'evalce2@ufl.edu');
    assert.equal(sent.at(-1).payload.what, 'Your evaluation is ready');
    assert.equal(sent.at(-1).payload.details, 'Pres Ident finished your CE eval for Spring 2027. You can read it now.');
    await as(prez, () => rejects(rpc('eval_set_status', [ceEval, 'shared']), /can already read it/));
    await as(lead, () => rejects(rpc('eval_input_note_save', [ceEval, 'More']), /finished/));
    await as(evalCe2, () => rejects(rpc('eval_member_comment', [ceEval, 'Thanks']), /shared with you/)); // comments are off
    await as(prez, () => rpc('eval_schedule_meeting', [ceEval, '2027-04-22T21:00:00Z', 'Office']));
    assert.equal((await outbox()).at(-1).payload.app_path, `evals/#/evals/${ceEval}`);
  });

  await test('changing a type changes new evals; "Apply to evals in progress" updates the open ones', async () => {
    const open = (await as(prez, () => rpc('eval_save', [null, { type_id: ceType, template_id: formV, subject_id: evalCe }]))).rows[0].result;
    const wider = ceSettings(); wider.visibility.eval.viewers = 'final';
    await as(evalCe, () => rejects(rpc('eval_type_apply', [ceType]), /does not allow/));
    await as(eboard, () => rpc('eval_type_save', [ceType, 'CE eval', 'The President reviews each CE.', true, wider, 'Let CEs read finished CE evals']));
    assert.ok(!(await visible(evalCe)).includes(ceEval)); // still the settings it started with
    assert.equal((await as(eboard, () => rpc('eval_type_apply', [ceType]))).rows[0].result, 2);
    assert.ok((await visible(evalCe)).includes(ceEval));
    assert.ok(!(await visible(evalCe2)).includes(open)); // a draft stays the President's
    assert.equal((await sel(eboard, `select count(*)::int n from eval_type_history where type_id = $1`, [ceType]))[0].n, 2);
    await as(eboard, () => rejects(rpc('eval_type_delete', [ceType]), /Turn it off instead/));
  });

  await test('a self-eval from a shared questionnaire: the evaluator reads the answers as soon as it is sent', async () => {
    await as(kid, () => rejects(rpc('eval_questionnaire_save', [null, 'Lead self-eval', [{ id: 'q1', text: 'How did leading go?' }]]), /does not allow/));
    const q = (await as(evalCe, () => rpc('eval_questionnaire_save', [null, 'Lead self-eval', [{ id: 'lead-q', text: ' How did leading go? ' }, { id: 'help', text: 'What help do you need?' }]]))).rows[0].result;
    const leadType = (await as(eboard, () => rpc('eval_type_save', [null, 'Lead eval', '', true, settings({
      'labels.subject': 'Lead', subjects: { rule: 'group', value: leadsGroup },
      'input.on': false, 'questionnaire.source': 'questionnaire', 'questionnaire.id': q,
      'visibility.answers': { evaluator: 'submitted', input: 'never', viewers: 'never', extra: 'never' },
    }), '']))).rows[0].result;
    await as(kid, () => rejects(rpc('eval_self_save', [null, { type_id: leadType, template_id: versionId }]), /aren't someone who gets Lead eval evals/));
    await as(lead, () => rejects(rpc('eval_self_save', [null, { type_id: leadType, template_id: versionId, input_ids: [kid] }]), /doesn't ask anyone for input/));
    const self = (await as(lead, () => rpc('eval_self_save', [null, { type_id: leadType, template_id: versionId, ce_id: evalCe, answers: { 'lead-q': 'Well.' } }]))).rows[0].result;
    assert.deepEqual((await db.query(`select rubric -> 'questions' q from evals where id = $1`, [self])).rows[0].q.map((x) => x.id), ['lead-q', 'help']);
    await as(lead, () => rpc('eval_self_submit', [self, true]));
    assert.ok((await visible(evalCe)).includes(self));
    for (const u of [evalCe2, eboard, kid]) assert.ok(!(await visible(u)).includes(self));
    assert.equal((await sel(evalCe, `select type_name from eval_inbox() where self_id = $1`, [self]))[0].type_name, 'Lead eval');
    await as(evalCe, () => rejects(rpc('eval_questionnaire_remove', [q]), /used by Lead eval/));
  });

  await test('unused types can be deleted; at least one type stays on', async () => {
    const spare = (await as(eboard, () => rpc('eval_type_save', [null, 'Spare', '', true, base, '']))).rows[0].result;
    await as(eboard, () => rpc('eval_type_delete', [spare]));
    assert.equal((await sel(kid, `select count(*)::int n from eval_types where id = $1`, [spare]))[0].n, 0);
    await db.exec(`update eval_types set active = false where id <> 'member'`);
    await as(eboard, () => rejects(rpc('eval_type_save', ['member', 'Member eval', '', false, base, '']), /at least one eval type/));
    await db.exec(`update eval_types set active = true`);
  });

  await test('039: the E-board eval lets the evaluator pick the form: a position, or another listed form', async () => {
    const ty = (await sel(kid, `select name, settings -> 'form' f, settings -> 'subjects' s from eval_types where id = 'eboard'`))[0];
    assert.equal(ty.name, 'E-board eval');
    assert.deepEqual(ty.s, { rule: 'role', value: 'eboard' });
    assert.equal(ty.f.track, 'leadership');
    assert.ok(ty.f.also.includes('master') && !ty.f.also.includes('leadership'), JSON.stringify(ty.f));
    await db.query(`insert into profile_roles (user_id, role) values ($1, 'eboard') on conflict do nothing`, [prez]);
    const latestOf = async (t) => (await sel(kid, `select id from eval_templates where track_id = $1 and removed_at is null order by created_at desc limit 1`, [t]))[0].id;
    const start = (tid) => as(eboard, () => rpc('eval_save', [null, { type_id: 'eboard', template_id: tid, subject_id: prez, semester: 'Spring 2027' }]));
    await as(kid, () => rejects(rpc('eval_save', [null, { type_id: 'eboard', template_id: MASTER, subject_id: prez }]), /don't write E-board eval evals/));
    for (const t of ['lead-treasurer', 'leadership', 'master', 'electrical']) assert.ok((await start(await latestOf(t))).rows[0].result, t);
    await rejects(start(formV), /isn't one E-board eval evals use/);   // not on the list
    await as(eboard, () => rejects(rpc('eval_save', [null, { type_id: 'eboard', template_id: MASTER, subject_id: kid }]), /isn't someone who gets/));
    // Adding a form to the list lets it be picked; a form on the list can't be removed; unknown forms are refused.
    const s = (await sel(eboard, `select settings from eval_types where id = 'eboard'`))[0].settings;
    await as(eboard, () => rejects(rpc('eval_type_save', ['eboard', 'E-board eval', '', true, { ...s, form: { ...s.form, also: ['nope'] } }, '']), /has been removed/));
    await as(eboard, () => rejects(rpc('eval_type_save', ['eboard', 'E-board eval', '', true, { ...s, form: { ...s.form, also: 'master' } }, '']), /incomplete/));
    await as(eboard, () => rpc('eval_type_save', ['eboard', 'E-board eval', '', true, { ...s, form: { ...s.form, also: [...s.form.also, formId] } }, 'Add the CE eval form']));
    assert.ok((await start(formV)).rows[0].result);
    const spare = (await as(eboard, () => rpc('eval_form_save', [null, 'Spare form', '#123456', null]))).rows[0].result;
    await as(eboard, () => rpc('eval_type_save', ['eboard', 'E-board eval', '', true, { ...s, form: { ...s.form, also: [spare] } }, '']));
    await as(eboard, () => rejects(rpc('eval_form_remove', [spare]), /used by E-board eval/));
    // Types saved without the list (older pages) still work.
    const old = structuredClone(s); delete old.form.also;
    await as(eboard, () => rpc('eval_type_save', ['eboard', 'E-board eval', '', true, old, '']));
    await rejects(start(MASTER), /isn't one E-board eval evals use/);
    assert.ok((await start(await latestOf('lead-president'))).rows[0].result);
  });
}

console.log('one.solar home screen (029)');

await test('one.solar: admins choose who sees each card; anyone can read it; bad choices are refused', async () => {
  const cards = { finances: { show: 'roles', roles: ['treasurer', 'admin'] }, scope: { show: 'hidden' }, orders: { show: 'default' } };
  await as(member, () => rejects(rpc('update_settings', ['onesolar', { cards }]), /does not allow/));
  await as(admin, () => rpc('update_settings', ['onesolar', { cards }]));
  await as(null, async () => {
    const { rows } = await db.query(`select value from app_settings where key = 'onesolar'`);
    assert.deepEqual(rows[0].value.cards.scope, { show: 'hidden' }); // the signed-out home screen follows it too
  });
  await as(admin, () => rejects(rpc('update_settings', ['onesolar', { cards: { evals: { show: 'roles', roles: [] } } }]), /at least one position/));
  await as(admin, () => rejects(rpc('update_settings', ['onesolar', { cards: { evals: { show: 'sometimes' } } }]), /Choose who sees/));
  await as(admin, () => rejects(rpc('update_settings', ['onesolar', { cards: { 'Bad Id!': { show: 'hidden' } } }]), /Bad app id/));
});

console.log('People: roles except Admin, removing someone (035)');

{
  const boss = await signUp('boss@ufl.edu', 'Bo Boss');
  const chief = await signUp('chief@ufl.edu', 'Chris Chief');
  const leaver = await signUp('leaver@ufl.edu', 'Lee Leaver');
  const plain = await signUp('plain@ufl.edu', 'Pat Plain');
  await setRole(boss, 'admin');
  await setRole(chief, 'ce');
  await db.exec(`insert into role_permissions values ('ce', 'users.manage') on conflict do nothing`);

  await test('people managers give roles but not Admin; only Admins change an Admin', async () => {
    await as(chief, () => rejects(rpc('set_user_roles', [leaver, ['treasurer']]), /Only an Admin can give or take "Treasurer"/));
    await as(boss, () => rpc('set_user_roles', [leaver, ['treasurer']]));
    assert.equal(await roleOf(leaver), 'treasurer');
    await as(chief, () => rejects(rpc('set_user_roles', [leaver, ['treasurer', 'admin']]), /Only an Admin can give or take the Admin role/));
    await as(chief, () => rejects(rpc('set_user_roles', [boss, ['admin', 'ce']]), /Only an Admin can change an Admin/));
    await as(chief, () => rejects(rpc('set_user_roles', [chief, ['admin']]), /can't change your own roles/));
    await as(boss, () => rpc('set_user_roles', [plain, ['admin']]));
    await as(boss, () => rpc('set_user_roles', [plain, ['member']]));
    assert.equal(await roleOf(plain), 'member');
  });

  await test('the Admin role keeps "Edit roles & permissions"; the last Admin stays', async () => {
    const adminPerms = await permsOf('admin');
    await as(boss, () => rejects(rpc('set_role_permissions', ['admin', adminPerms.filter((x) => x !== 'roles.edit')]), /Admin always keeps/));
    await as(boss, () => rejects(rpc('set_permission_matrix', [{ admin: ['users.manage'] }]), /Admin always keeps/));
    // Leave boss as the only Admin; then they can't drop it.
    const others = (await db.query(`select user_id from profile_roles where role = 'admin' and user_id <> $1`, [boss])).rows.map((r) => r.user_id);
    for (const id of others) await db.query(`delete from profile_roles where user_id = $1 and role = 'admin'`, [id]);
    await as(boss, () => rejects(rpc('set_user_roles', [boss, ['ce']]), /last Admin/));
    for (const id of others) await db.query(`insert into profile_roles values ($1, 'admin')`, [id]);
  });

  await test('deleting someone (an Admin, after deactivating them, 044) deletes their login and keeps their name on what they did', async () => {
    const { rows } = await as(leaver, () => rpc('save_request', [null, { title: 'Leaver draft', requester: 'Lee Leaver' }, [], 'draft']));
    const num = rows[0].result;
    await as(plain, () => rejects(rpc('remove_person', [leaver, 'Graduated']), /does not allow/));
    await as(chief, () => rejects(rpc('remove_person', [leaver, '']), /Only an Admin can delete an account/));
    await as(boss, () => rejects(rpc('remove_person', [leaver, '']), /Deactivate them first/));
    await as(boss, () => rpc('deactivate_person', [leaver, 'Graduated']));
    await as(boss, () => rpc('remove_person', [leaver, 'Graduated in May']));
    assert.equal((await db.query(`select count(*)::int n from auth.users where id = $1`, [leaver])).rows[0].n, 0);
    assert.deepEqual((await db.query(`select full_name, email, deleted_at is not null as gone from profiles where id = $1`, [leaver])).rows, [{ full_name: 'Lee Leaver', email: `deleted:${leaver}`, gone: true }]);   // 142
    const req = (await db.query(`select requester, created_by from requests where request_number = $1`, [num])).rows[0];
    assert.deepEqual(req, { requester: 'Lee Leaver', created_by: leaver });
    const rec = (await db.query(`select email, full_name, roles, note, removed_by_name, cleared_at from removed_people where email = 'leaver@ufl.edu'`)).rows[0];
    assert.deepEqual(rec, { email: 'leaver@ufl.edu', full_name: 'Lee Leaver', roles: ['treasurer'], note: 'Graduated in May', removed_by_name: 'Bo Boss', cleared_at: null }); // the roles they had before
  });

  await test('if they sign up again, people managers see the removal (members do not) until it is cleared', async () => {
    await signUp('leaver@ufl.edu', 'Lee Leaver');
    const seen = async (who) => (await as(who, () => db.query(`select email from removed_people where cleared_at is null`))).rows.map((r) => r.email);
    assert.deepEqual(await seen(chief), ['leaver@ufl.edu']);
    assert.deepEqual(await seen(plain), []);
    await as(plain, () => rejects(rpc('clear_removed_flag', ['leaver@ufl.edu']), /does not allow/));
    await as(boss, () => rpc('clear_removed_flag', ['LEAVER@ufl.edu']));
    assert.deepEqual(await seen(chief), []);
    assert.equal((await db.query(`select cleared_by_name from removed_people where email = 'leaver@ufl.edu'`)).rows[0].cleared_by_name, 'Bo Boss');
  });
}

console.log('Guests: new accounts wait to be accepted (040)');

{
  const lead = await signUp('subsys.lead@ufl.edu', 'Lia Lead'); // a plain Member (leads are members)
  const guest = await signUpGuest('newbie@ufl.edu', 'Nell Newbie');
  const guest2 = await signUpGuest('newbie2@ufl.edu', 'Ned Newbie');

  await test('a new account is a Guest: it sees only itself, the role names and the public settings', async () => {
    assert.equal(await roleOf(guest), 'guest');
    await as(guest, async () => {
      assert.deepEqual((await db.query(`select id from profiles`)).rows.map((r) => r.id), [guest]);
      assert.deepEqual((await db.query(`select role from profile_roles`)).rows.map((r) => r.role), ['guest']);
      assert.ok((await db.query(`select key from roles`)).rows.length > 3);
      assert.deepEqual((await db.query(`select key from app_settings order by key`)).rows.map((r) => r.key), ['appearance', 'general', 'onesolar']);
      for (const t of ['requests', 'request_items', 'approvals', 'archive_orders', 'order_information', 'eval_types', 'eval_tracks', 'eval_templates', 'settings_history', 'attachments', 'evals']) {
        assert.equal((await db.query(`select count(*)::int n from ${t}`)).rows[0].n, 0, t);
      }
    });
    assert.ok((await as(lead, () => db.query(`select count(*)::int n from requests`))).rows[0].n > 0); // members still do
  });

  await test("a Guest can't make orders or evals, or change anything of the team's", async () => {
    await as(guest, () => rejects(rpc('save_request', [null, completeRequest, completeItems, 'submit']), /hasn't been accepted into the team/));
    await as(guest, () => rejects(rpc('save_request', [null, { title: 'Draft' }, [], 'draft']), /hasn't been accepted/));
    await as(guest, () => rejects(rpc('eval_self_save', [null, { type_id: 'member' }]), /aren't someone who gets/));
    await as(guest, () => rejects(rpc('waiting_guests', []), /does not allow/));
    await as(guest, () => rejects(rpc('accept_member', [guest2]), /does not allow/));
    await as(guest, () => rpc('update_my_profile', ['Nell N.'])); // their own account is fine
    assert.equal((await db.query(`select eval_rule_match('{"rule":"anyone"}', $1) m`, [guest])).rows[0].m, false);
  });

  await test('Admin, CE and E-board see who is waiting and accept them; a plain member no longer can (043)', async () => {
    await as(lead, () => rejects(rpc('accept_member', [guest]), /does not allow/));
    await as(lead, () => rejects(db.query(`select * from waiting_guests()`), /does not allow/));
    await setRole(lead, 'eboard');
    const waiting = (await as(lead, () => db.query(`select * from waiting_guests()`))).rows.map((r) => r.email).sort(); // same-instant sign-ups can come back in either order
    assert.deepEqual(waiting, ['newbie2@ufl.edu', 'newbie@ufl.edu']);
    await as(lead, () => rpc('accept_member', [guest]));
    assert.equal(await roleOf(guest), 'member');
    assert.equal((await db.query(`select accepted_by_name from profiles where id = $1`, [guest])).rows[0].accepted_by_name, 'Lia Lead');
    await as(lead, () => rpc('accept_member', [guest])); // twice is harmless
    assert.equal(await roleOf(guest), 'member');
    const { rows } = await as(guest, () => rpc('save_request', [null, { title: 'My first draft' }, [], 'draft']));
    assert.ok(rows[0].result);
    assert.deepEqual((await as(lead, () => db.query(`select email from waiting_guests()`))).rows.map((r) => r.email), ['newbie2@ufl.edu']);
  });

  await test('giving a guest any role accepts them; Guest stays alone and has no permissions', async () => {
    await db.query(`insert into profile_roles values ($1, 'treasurer')`, [guest2]);
    assert.equal(await roleOf(guest2), 'treasurer');
    await db.query(`insert into profile_roles values ($1, 'guest')`, [guest2]); // ignored: already on the team
    assert.equal(await roleOf(guest2), 'treasurer');
    await rejects(db.query(`insert into role_permissions values ('guest', 'request.review')`), /Guests can't have permissions/);
    await rejects(db.query(`delete from roles where key = 'guest'`), /Guest is built in/);
    const key = (await as(grid, () => rpc('create_role', ['Faculty Advisor']))).rows[0].result;
    assert.ok(!(await permsOf(key)).includes('people.accept')); // 043: new roles don't accept people unless an Admin says so
  });
}


console.log('Role guard: nobody gives themselves more power; every change is recorded (042)');

{
  await db.exec(`insert into roles (key, label, sort) values ('rg_mgr', 'RG Manager', 90), ('rg_reviewer', 'RG Reviewer', 91),
      ('rg_buyer', 'RG Buyer', 92), ('rg_boss', 'RG Boss', 93);
    insert into role_permissions values ('rg_mgr', 'users.manage'), ('rg_mgr', 'request.review'),
      ('rg_reviewer', 'request.review'), ('rg_buyer', 'request.order'), ('rg_boss', 'workflow.edit');`);
  const mgr = await signUp('rg.mgr@ufl.edu', 'Rae Manager');
  const p1 = await signUp('rg.one@ufl.edu', 'Uma One');
  const p2 = await signUp('rg.two@ufl.edu', 'Tom Two');
  await setRole(mgr, 'rg_mgr');
  await setRole(p2, 'treasurer');
  const changes = async (who) => (await db.query(
    `select actor_name, old_roles, new_roles, via, note from role_changes where target_id = $1 order by id`, [who])).rows;

  await test('a people manager gives and takes roles whose permissions they hold, and it is recorded', async () => {
    await as(mgr, () => rpc('set_user_roles', [p1, ['rg_reviewer']]));
    assert.equal(await roleOf(p1), 'rg_reviewer');
    await as(mgr, () => rpc('set_user_roles', [p1, []])); // back to Member
    assert.equal(await roleOf(p1), 'member');
    const rows = (await changes(p1)).filter((r) => r.via === 'set_user_roles');
    assert.deepEqual(rows, [
      { actor_name: 'Rae Manager', old_roles: ['member'], new_roles: ['rg_reviewer'], via: 'set_user_roles', note: '' },
      { actor_name: 'Rae Manager', old_roles: ['rg_reviewer'], new_roles: ['member'], via: 'set_user_roles', note: '' },
    ]); // one row per change, not one per role row
  });

  await test("a people manager can't give a role with permissions they don't have", async () => {
    await as(mgr, () => rejects(rpc('set_user_roles', [p1, ['rg_buyer']]), /can't give or take "RG Buyer": it includes things you can't do yourself/));
    await as(mgr, () => rejects(rpc('set_user_roles', [p1, ['rg_reviewer', 'rg_buyer']]), /RG Buyer/)); // all or nothing
    assert.equal(await roleOf(p1), 'member');
  });

  await test("a people manager can't give or take privileged roles (Admin, CE, Treasurer, custom ones that manage people or the workflow)", async () => {
    for (const role of ['admin', 'ce', 'treasurer', 'rg_boss', 'rg_mgr']) {
      await as(mgr, () => rejects(rpc('set_user_roles', [p1, [role]]), /Only an Admin can give or take/));
    }
    await as(mgr, () => rejects(rpc('set_user_roles', [p2, ['member']]), /Only an Admin can give or take "Treasurer"/));
    assert.deepEqual([await roleOf(p1), await roleOf(p2)], ['member', 'treasurer']);
  });

  await test("nobody but an Admin changes their own roles; a member can't change anyone's", async () => {
    await as(mgr, () => rejects(rpc('set_user_roles', [mgr, ['rg_mgr', 'rg_reviewer']]), /can't change your own roles/));
    await as(p2, () => rejects(rpc('set_user_role', [p2, 'ce']), /can't change your own roles/)); // the old one-role function too
    await as(p1, () => rejects(rpc('set_user_roles', [p1, ['rg_reviewer']]), /does not allow/));
    await as(mgr, () => rejects(rpc('set_user_roles', [p1, ['guest']]), /Guest isn't a role you can give/));
  });

  await test('an Admin can give any role, change their own, and the last-Admin guard still holds', async () => {
    await as(admin, () => rpc('set_user_roles', [p1, ['rg_boss', 'rg_buyer']]));
    assert.equal(await roleOf(p1), 'rg_boss,rg_buyer');
    await as(admin, () => rpc('set_user_roles', [p1, ['member']]));
    await as(admin, () => rpc('set_user_roles', [admin, ['admin', 'rg_reviewer']]));
    assert.equal(await roleOf(admin), 'admin,rg_reviewer');
    await as(admin, () => rpc('set_user_roles', [admin, ['admin']]));
    const admins = (await db.query(`select user_id from profile_roles where role = 'admin' and user_id <> $1`, [admin])).rows.map((r) => r.user_id);
    for (const id of admins) await db.query(`delete from profile_roles where user_id = $1 and role = 'admin'`, [id]);
    await as(admin, () => rejects(rpc('set_user_roles', [admin, ['ce']]), /last Admin/));
    for (const id of admins) await db.query(`insert into profile_roles values ($1, 'admin')`, [id]);
    assert.equal(await roleOf(admin), 'admin');
  });

  await test('the website asks which roles a person may change (the boxes it greys out)', async () => {
    const problem = async (role) => (await as(mgr, () => rpc('role_change_problem', [role]))).rows[0].result;
    assert.equal(await problem('rg_reviewer'), '');
    assert.equal(await problem('member'), '');
    assert.match(await problem('rg_buyer'), /can't do yourself/);
    assert.match(await problem('treasurer'), /Only an Admin/);
    assert.equal((await as(admin, () => rpc('role_change_problem', ['treasurer']))).rows[0].result, '');
    await as(null, () => rejects(rpc('role_change_problem', ['admin']), /permission denied/));
  });

  await test('sign-up, accepting, changes made in the database, and removals are recorded too', async () => {
    const newbie = await signUpGuest('rg.new@ufl.edu', 'Ned New');
    await as(admin, () => rpc('accept_member', [newbie]));
    await db.query(`insert into profile_roles values ($1, 'rg_buyer')`, [newbie]); // e.g. the SQL editor
    await as(admin, () => rpc('deactivate_person', [newbie, ''])); // 044: deleting needs deactivating first
    await as(admin, () => rpc('remove_person', [newbie, 'Test account']));
    assert.deepEqual((await changes(newbie)).map((r) => [r.via, r.old_roles, r.new_roles, r.note]), [
      ['sign-up', [], ['guest'], 'added guest'],
      ['accept_member', ['guest'], ['member'], ''], // Guest goes in the same change, not as a row of its own
      ['database', ['member'], ['member', 'rg_buyer'], 'added rg_buyer'],
      ['deactivate_person', ['member', 'rg_buyer'], ['alumni'], ''],
      ['remove_person', ['alumni'], [], 'Test account'],
    ]); // the removal is one row, not one per role the cascade deletes
  });

  await test('only people managers read the record; nobody writes it from the website', async () => {
    assert.equal((await as(member, () => db.query(`select count(*)::int n from role_changes`))).rows[0].n, 0);
    assert.ok((await as(mgr, () => db.query(`select count(*)::int n from role_changes`))).rows[0].n > 0);
    await as(mgr, () => rejects(db.query(`insert into role_changes (via) values ('forged')`), /permission denied/));
    await as(mgr, () => rejects(db.query(`delete from role_changes`), /permission denied/));
    await as(mgr, () => rejects(rpc('log_role_change', [p1, [], ['admin'], 'forged', '']), /permission denied/));
  });
}


console.log('Accepting people: who, and only confirmed accounts (043)');

{
  // Right after the migrations (the tests above rewrote CE's permissions by hand, so look at a fresh copy).
  const { freshDb } = await import('./support/supabase-stub.mjs');
  const clean = await freshDb();
  const holders = (await clean.query(`select string_agg(role, ',' order by role) r from role_permissions where permission = 'people.accept'`)).rows[0].r;
  await clean.close();
  await db.exec(`insert into role_permissions values ('ce', 'people.accept') on conflict do nothing`);
  const ceA = await signUp('acc.ce@ufl.edu', 'Ari Accept');
  await setRole(ceA, 'ce');
  const tres = await signUp('acc.tres@ufl.edu', 'Tara Tres');
  await setRole(tres, 'inventory_manager');   // the Treasurer is on the E-board since 200, and may accept
  const fresh = await signUpGuest('acc.unconfirmed@ufl.edu', 'Una Unconfirmed');
  await db.query(`update auth.users set email_confirmed_at = null where id = $1`, [fresh]);
  const ok = await signUpGuest('acc.confirmed@ufl.edu', 'Cole Confirmed');
  const spam = await signUpGuest('acc.stranger@ufl.edu', 'Stan Stranger');

  await test('only Admin, CE and E-board can accept people (unless an Admin ticks it for another role)', async () => {
    assert.equal(holders, 'admin,ce,eboard');
    await as(tres, () => rejects(rpc('accept_member', [ok]), /does not allow/));
    await as(tres, () => rejects(db.query(`select * from waiting_people()`), /does not allow/));
    assert.equal((await db.query(`select count(*)::int n from pg_trigger where tgname = 'new_role_can_accept'`)).rows[0].n, 0);
  });

  await test('waiting_people says who confirmed their email; an unconfirmed account cannot be accepted', async () => {
    const rows = (await as(ceA, () => db.query(`select email, email_confirmed from waiting_people() where email like 'acc.%' order by email`))).rows;
    assert.deepEqual(rows.map((r) => [r.email, r.email_confirmed]),
      [['acc.confirmed@ufl.edu', true], ['acc.stranger@ufl.edu', true], ['acc.unconfirmed@ufl.edu', false]]);
    await as(ceA, () => rejects(rpc('accept_member', [fresh]), /haven't confirmed their email/));
    assert.equal(await roleOf(fresh), 'guest');
    await as(ceA, () => rpc('accept_member', [ok]));
    assert.equal(await roleOf(ok), 'member');
    // waiting_guests (pages from before 043) still works
    assert.ok((await as(ceA, () => db.query(`select email from waiting_guests()`))).rows.some((r) => r.email === 'acc.stranger@ufl.edu'));
  });

  await test('declining someone deletes the account, lists them under Removed people, and records it', async () => {
    await as(tres, () => rejects(rpc('decline_guest', [spam, '']), /does not allow/));
    await as(ceA, () => rejects(rpc('decline_guest', [ok, '']), /already on the team/));
    await as(ceA, () => rpc('decline_guest', [spam, 'Not on the team']));
    assert.equal((await db.query(`select count(*)::int n from auth.users where id = $1`, [spam])).rows[0].n, 0);
    const rec = (await db.query(`select full_name, note, removed_by_name from removed_people where email = 'acc.stranger@ufl.edu'`)).rows[0];
    assert.deepEqual(rec, { full_name: 'Stan Stranger', note: 'Not accepted. Not on the team', removed_by_name: 'Ari Accept' });
    const log = (await db.query(`select via, old_roles, new_roles from role_changes where target_id = $1 order by id desc limit 1`, [spam])).rows[0];
    assert.deepEqual(log, { via: 'decline_guest', old_roles: ['guest'], new_roles: [] });
    await as(ceA, () => rpc('decline_guest', [spam, ''])); // twice is harmless
  });

  await test('only an Admin changes which email addresses can sign up', async () => {
    const general = (await db.query(`select value from app_settings where key = 'general'`)).rows[0].value;
    await as(ce, () => rejects(rpc('update_settings', ['general', { ...general, allowedEmailDomains: ['gmail.com'] }]), /Only an Admin can change which email/));
    await as(ce, () => rpc('update_settings', ['general', { ...general, requestIdPrefix: general.requestIdPrefix }])); // other settings are fine
    await as(admin, () => rpc('update_settings', ['general', { ...general, allowedEmailDomains: ['ufl.edu', 'sfcollege.edu'] }]));
    assert.deepEqual((await db.query(`select value->'allowedEmailDomains' d from app_settings where key = 'general'`)).rows[0].d, ['ufl.edu', 'sfcollege.edu']);
    // …and undoing it through the history is guarded too
    const hist = (await db.query(`select id from settings_history where key = 'general' order by id desc limit 1 offset 1`)).rows[0];
    if (hist) await as(ce, () => rejects(rpc('restore_settings_version', [hist.id]), /Only an Admin can change which email/));
    await as(admin, () => rpc('update_settings', ['general', general]));
  });
}


console.log('Former members: deactivate instead of delete (044)');

{
  // Owner-side setup must not run as whoever the last as(...) call signed in.
  const asOwner = () => db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  const mgr = await signUp('d.mgr@ufl.edu', 'Dee Manager');
  await setRole(mgr, 'ce'); // CE: manages people (the tests above may have changed CE's list, so make sure)
  await db.exec(`insert into role_permissions values ('ce', 'users.manage') on conflict do nothing`);
  const leaving = await signUp('d.leaving@ufl.edu', 'Lou Leaving');
  const tres = await signUp('d.tres@ufl.edu', 'Tia Tres');
  await setRole(tres, 'treasurer');
  const subject = await signUp('d.subject@ufl.edu', 'Sid Subject');

  // Lou wrote a request, an eval (as evaluator) and an input note; Sid has a shared eval of their own.
  const num = (await as(leaving, () => rpc('save_request', [null, { title: 'Lou request', requester: 'Lou Leaving' }, [], 'draft']))).rows[0].result;
  await asOwner();
  const evalId = (await db.query(`insert into evals (rubric, evaluator_id, subject_id, member_id, status, kind)
    values ('{}', $1, $2, $2, 'shared', 'ce') returning id`, [leaving, subject])).rows[0].id;
  const otherEval = (await db.query(`insert into evals (rubric, evaluator_id, subject_id, status, kind)
    values ('{}', $1, $2, 'draft', 'ce') returning id`, [mgr, subject])).rows[0].id;
  await db.query(`insert into eval_input_notes (eval_id, author_id, author_name, body) values ($1, $2, 'Lou Leaving', 'Solid work.')`, [otherEval, leaving]);
  await db.query(`insert into eval_questions (owner_id, questions) values ($1, '[{"id":"q1","text":"What went well?"}]')`, [leaving]);
  await db.query(`insert into request_watchers (request_id, user_id) select id, $1 from requests where request_number = $2 on conflict do nothing`, [leaving, num]);
  await db.query(`insert into notification_outbox (event, recipient_id, email, channel) values ('test', $1, 'd.leaving@ufl.edu', 'email')`, [leaving]);
  const count = async (who, table) => (await as(who, () => db.query(`select count(*)::int n from ${table}`))).rows[0].n;

  await test('before: Lou is on the team and can read the eval they wrote', async () => {
    assert.equal(await count(leaving, 'evals'), 1);
    assert.ok(await count(leaving, 'requests') > 0);
  });

  await test("who can deactivate: people managers, not themselves, the role rules apply, Admins only for Admins", async () => {
    await as(member, () => rejects(rpc('deactivate_person', [leaving, '']), /does not allow/));
    await as(mgr, () => rejects(rpc('deactivate_person', [mgr, '']), /can't deactivate yourself/));
    await as(mgr, () => rejects(rpc('deactivate_person', [tres, '']), /Only an Admin can give or take "Treasurer"/)); // 042's rule
    await as(mgr, () => rejects(rpc('deactivate_person', [admin, '']), /Only an Admin can deactivate an Admin/));
    const guestX = await signUpGuest('d.guest@ufl.edu', 'Gus Guest');
    await as(mgr, () => rejects(rpc('deactivate_person', [guestX, '']), /haven't been accepted/));
  });

  await test('deactivating: roles become Former member, recorded; watchers and queued messages go; sign-in is blocked', async () => {
    await as(mgr, () => rpc('deactivate_person', [leaving, 'Graduated']));
    assert.equal(await roleOf(leaving), 'alumni');
    const log = (await db.query(`select via, old_roles, new_roles, note from role_changes where target_id = $1 order by id desc limit 1`, [leaving])).rows[0];
    assert.deepEqual(log, { via: 'deactivate_person', old_roles: ['member'], new_roles: ['alumni'], note: 'Graduated' });
    assert.equal((await db.query(`select count(*)::int n from request_watchers where user_id = $1`, [leaving])).rows[0].n, 0);
    assert.deepEqual((await db.query(`select status from notification_outbox where recipient_id = $1`, [leaving])).rows.map((r) => r.status), ['failed']);
    await asOwner();
    await db.query(`insert into notification_outbox (event, recipient_id, email, channel) values ('test', $1, 'd.leaving@ufl.edu', 'email')`, [leaving]);
    assert.equal((await db.query(`select count(*)::int n from notification_outbox where recipient_id = $1`, [leaving])).rows[0].n, 1); // the new one was dropped
    assert.equal((await db.query(`select banned_until = 'infinity' b from auth.users where id = $1`, [leaving])).rows[0].b, true);
    await as(mgr, () => rpc('deactivate_person', [leaving, ''])); // twice is harmless
  });

  await test("a former member reads none of the team's data (evals they wrote and their own included) and can change nothing", async () => {
    for (const t of ['requests', 'request_items', 'approvals', 'evals', 'eval_input_notes', 'eval_questions', 'eval_types', 'finance_rows',
      'sponsor_cards', 'settings_history', 'attachments', 'role_changes']) {
      assert.equal(await count(leaving, t), 0, t);
    }
    assert.deepEqual((await as(leaving, () => db.query(`select id from profiles`))).rows.map((r) => r.id), [leaving]); // only themselves
    await as(leaving, () => rejects(rpc('save_request', [null, { title: 'x' }, [], 'draft']), /access has ended/));
    await as(leaving, () => rejects(rpc('eval_input_note_save', [otherEval, 'More']), /access has ended|Only someone asked/));
    // The subject of a shared eval who is deactivated can't read it either (D-6).
    await as(admin, () => rpc('deactivate_person', [subject, '']));
    assert.equal(await count(subject, 'evals'), 0);
  });

  await test('what they did stays, with their name', async () => {
    const req = (await db.query(`select created_by, requester from requests where request_number = $1`, [num])).rows[0];
    assert.deepEqual(req, { created_by: leaving, requester: 'Lou Leaving' });
    assert.ok(await count(mgr, `(select 1 from profiles where id = '${leaving}') x`) === 1); // still listed for people managers
  });

  await test("former members aren't waiting guests: they can't be accepted, turned away, or given roles by ticking boxes", async () => {
    const waiting = (await as(admin, () => db.query(`select id from waiting_guests() union all select id from waiting_people()`))).rows.map((r) => r.id);
    assert.ok(!waiting.includes(leaving));
    await as(admin, () => rejects(rpc('accept_member', [leaving]), /former member/));
    await as(admin, () => rejects(rpc('decline_guest', [leaving, '']), /former member/));
    await as(admin, () => rejects(rpc('set_user_roles', [leaving, ['member']]), /Use Reactivate/));
    await as(admin, () => rejects(rpc('set_user_roles', [member, ['alumni']]), /use Deactivate/));
    await rejects(db.query(`insert into role_permissions values ('alumni', 'request.review')`), /Former members can't have permissions/);
    await rejects(db.query(`delete from roles where key = 'alumni'`), /Former member is built in/);
  });

  await test('reactivating gives roles back (under the role rules), restores access, and lifts the sign-in block', async () => {
    await as(mgr, () => rejects(rpc('reactivate_person', [leaving, ['treasurer']]), /Only an Admin can give or take "Treasurer"/));
    await as(mgr, () => rejects(rpc('reactivate_person', [member, []]), /aren't deactivated/));
    await as(mgr, () => rpc('reactivate_person', [leaving, []]));
    assert.equal(await roleOf(leaving), 'member');
    assert.equal(await count(leaving, 'evals'), 1);
    assert.equal((await db.query(`select banned_until from auth.users where id = $1`, [leaving])).rows[0].banned_until, null);
    assert.equal((await db.query(`select via from role_changes where target_id = $1 order by id desc limit 1`, [leaving])).rows[0].via, 'reactivate_person');
  });

  await test('"Former members can sign in" (Admins only) skips the sign-in block', async () => {
    const general = (await db.query(`select value from app_settings where key = 'general'`)).rows[0].value;
    await as(ce, () => rejects(rpc('update_settings', ['general', { ...general, formerMembersCanSignIn: true }]), /Only an Admin can change whether former members/));
    await as(admin, () => rpc('update_settings', ['general', { ...general, formerMembersCanSignIn: true }]));
    await as(mgr, () => rpc('deactivate_person', [leaving, '']));
    assert.equal((await db.query(`select banned_until from auth.users where id = $1`, [leaving])).rows[0].banned_until, null);
    await as(admin, () => rpc('update_settings', ['general', general]));
  });

  await test('deleting a former member (Admins only) keeps their eval notes and questions', async () => {
    await as(mgr, () => rejects(rpc('remove_person', [leaving, '']), /Only an Admin can delete/));
    await as(admin, () => rejects(rpc('remove_person', [member, '']), /Deactivate them first/));
    await as(admin, () => rpc('remove_person', [leaving, 'Left in 2026']));
    const note = (await db.query(`select author_id, author_name, body from eval_input_notes where eval_id = $1`, [otherEval])).rows;
    assert.deepEqual(note, [{ author_id: leaving, author_name: 'Lou Leaving', body: 'Solid work.' }]);
    const own = (await db.query(`select questions from eval_questions where owner_id = $1`, [leaving])).rows;   // 142: the name stays, so they stay where they are
    assert.deepEqual(own, [{ questions: [{ id: 'q1', text: 'What went well?' }] }]);
    const rec = (await db.query(`select roles from removed_people where email = 'd.leaving@ufl.edu' order by removed_at desc limit 1`)).rows[0];
    assert.deepEqual(rec.roles, ['member']); // what they had before they were deactivated
    // The evaluator keeps reading the note (it's on their eval).
    assert.equal(await count(mgr, 'eval_input_notes where eval_id = \'' + otherEval + '\''), 1);
  });
}


console.log('Two people editing the same thing; double submits (045)');

{
  const conflict = async (promise, pattern) => {
    const err = await rejects(promise, pattern);
    assert.equal(err.code, 'OS409', 'error code');
  };
  const stampOf = async (table, id) => (await db.query(`select updated_at, updated_by from ${table} where id = $1`, [id])).rows[0];

  await test('Finances cells: a change by someone else since you looked is refused; your own, or the same value, is not', async () => {
    const sheet = (await as(treasurer, () => rpc('save_finance_sheet', [null, 'Conflicts', [{ key: 'amt', label: 'Amount', type: 'money' }]]))).rows[0].result;
    const [row] = (await as(treasurer, () => rpc('add_finance_rows', [sheet, [{ data: {} }]]))).rows[0].result;
    await as(admin, () => rpc('set_finance_cell_checked', [row.id, 'amt', '10', '']));        // admin saw it empty: fine
    await conflict(as(treasurer, () => rpc('set_finance_cell_checked', [row.id, 'amt', '12', ''])), /Ada Admin changed this cell to “10”/);
    await as(treasurer, () => rpc('set_finance_cell_checked', [row.id, 'amt', '10', '']));     // typed the same value: nothing lost
    await as(treasurer, () => rpc('set_finance_cell_checked', [row.id, 'amt', '12', '10']));   // saw 10: fine
    await as(treasurer, () => rpc('set_finance_cell_checked', [row.id, 'amt', '14', '10']));   // stale, but the last change was their own
    await as(treasurer, () => rpc('set_finance_cell_checked', [row.id, 'amt', '15', null]));   // null: no check (like the old function)
    assert.equal((await db.query(`select data->>'amt' a from finance_rows where id = $1`, [row.id])).rows[0].a, '15');
    await as(member, () => rejects(rpc('set_finance_cell_checked', [row.id, 'amt', '1', '15']), /does not allow/));
    await as(treasurer, () => rpc('delete_finance_sheet', [sheet]));
  });

  await test('settings: refused if someone else saved after you loaded them; the new stamp lets you save again', async () => {
    const before = (await db.query(`select value, updated_at from app_settings where key = 'general'`)).rows[0];
    await as(ce, () => rpc('update_settings', ['general', { ...before.value, teamName: 'Solar Gators (CE)' }]));
    await conflict(as(admin, () => rpc('update_settings_checked', ['general', { ...before.value, teamName: 'Mine' }, before.updated_at])),
      /changed these settings at \d{1,2}:\d\d [AP]M, after you opened it/);
    const fresh = (await db.query(`select updated_at from app_settings where key = 'general'`)).rows[0].updated_at;
    const next = (await as(admin, () => rpc('update_settings_checked', ['general', { ...before.value, teamName: 'Mine' }, fresh]))).rows[0].result;
    await as(admin, () => rpc('update_settings_checked', ['general', before.value, next])); // and again, with what came back
    assert.equal((await db.query(`select value->>'teamName' t from app_settings where key = 'general'`)).rows[0].t, before.value.teamName);
  });

  await test('sponsor cards: an edit by someone else is a conflict, moving a card is not', async () => {
    const id = await cardRpc(coordinator, 'save_sponsor_card', [null, { name: 'Conflict Co', kind: 'Sponsorship' }]);
    const seen = (await stampOf('sponsor_cards', id)).updated_at;
    const stage = (await db.query(`select stage from sponsor_cards where id = $1`, [id])).rows[0].stage;
    await as(admin, () => rpc('move_sponsor_card', [id, stage, 9999]));
    assert.equal(String((await stampOf('sponsor_cards', id)).updated_at), String(seen)); // a move isn't an edit
    const res = (await as(coordinator, () => rpc('save_sponsor_card_checked', [id, { description: 'Called them' }, seen]))).rows[0].result;
    assert.equal(res.id, id);
    await as(admin, () => rpc('save_sponsor_card', [id, { description: 'Emailed them' }]));
    assert.equal((await stampOf('sponsor_cards', id)).updated_by, admin);
    await conflict(as(coordinator, () => rpc('save_sponsor_card_checked', [id, { description: 'Mine' }, res.updated_at])), /Ada Admin changed this sponsor card/);
    assert.equal((await db.query(`select description from sponsor_cards where id = $1`, [id])).rows[0].description, 'Emailed them');
  });

  await test("the Treasurer's ledger: an edit by someone else is a conflict", async () => {
    const created = (await as(treasurer, () => rpc('save_purchase_checked', [null, { description: 'Conflict bolts', amount: '5', category: 'Misc' }, null]))).rows[0].result;
    await as(admin, () => rpc('save_purchase', [created.id, { notes: 'Admin note' }]));
    await conflict(as(treasurer, () => rpc('save_purchase_checked', [created.id, { notes: 'Mine' }, created.updated_at])), /changed this purchase/);
    const now = (await stampOf('finance_purchases', created.id)).updated_at;
    await as(treasurer, () => rpc('save_purchase_checked', [created.id, { notes: 'Mine' }, now]));
    await as(treasurer, () => rpc('delete_purchase', [created.id]));
  });

  await test('request items: checked against the request as the page read it', async () => {
    const num = (await as(member, () => rpc('save_request', [null, { title: 'Conflict draft' }, [], 'draft']))).rows[0].result;
    const r = (await db.query(`select id, updated_at, updated_by from requests where request_number = $1`, [num])).rows[0];
    assert.equal(r.updated_by, null); // made, not edited
    await as(member, () => rpc('save_request', [r.id, { title: 'Conflict draft 2' }, [], 'draft']));
    assert.equal((await stampOf('requests', r.id)).updated_by, member);
    await conflict(as(treasurer, () => rpc('edit_request_items_checked', [r.id, [], 'x', r.updated_at])), /Mia M[^ ]* changed this request/);
  });

  await test('a double-clicked Submit makes one request; another person reusing the token gets nothing', async () => {
    const token = '0000aaaa-0000-4000-8000-00000000c0de';
    const count = async () => (await db.query(`select count(*)::int n from requests where client_token = $1`, [token])).rows[0].n;
    const first = (await as(member, () => rpc('save_request_once', [token, completeRequest, completeItems, 'submit']))).rows[0].result;
    const second = (await as(member, () => rpc('save_request_once', [token, completeRequest, completeItems, 'submit']))).rows[0].result;
    assert.equal(second, first);
    assert.equal(await count(), 1);
    await as(other, () => rejects(rpc('save_request_once', [token, completeRequest, completeItems, 'submit']), /duplicate key|unique/));
    assert.equal(await count(), 1);
    const plain = (await as(member, () => rpc('save_request_once', [null, { title: 'No token' }, [], 'draft']))).rows[0].result;
    assert.notEqual(plain, first);
  });
}


console.log('Diagnostics: errors and problem reports (046)');

{
  const log = (who, p) => as(who, () => rpc('log_client_error', [p]));
  const rows = async (where = 'true') => (await db.query(`select * from client_errors where ${where} order by id`)).rows;
  await db.exec(`delete from client_errors`);

  await test('signed out or in, a page can log an error; tokens, emails and the query string are blanked', async () => {
    await log(null, { kind: 'error', app: 'orders', version: 'abc123', message: 'Boom for someone@ufl.edu',
      detail: 'at x (orders/js/api.js:12) token eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl', path: '/orders/?code=SECRET123#/requests/SG27-001?x=1', ua: 'Test' });
    const [r] = await rows();
    assert.equal(r.user_id, null);
    assert.equal(r.message, 'Boom for [email]');
    assert.equal(r.detail, 'at x (orders/js/api.js:12) token [token]');
    assert.equal(r.path, '/orders/#/requests/SG27-001');
    assert.ok(!JSON.stringify(r).includes('SECRET123'));
  });

  await test('long fields are cut; unknown kinds become "error"', async () => {
    await log(member, { kind: 'weird', message: 'x'.repeat(900), detail: 'y'.repeat(5000), app: 'a-very-long-app-name-indeed', ua: 'u'.repeat(400) });
    const [r] = await rows(`user_id = '${member}'`);
    assert.deepEqual([r.kind, r.message.length, r.detail.length, r.app.length, r.ua.length], ['error', 500, 2000, 20, 200]);
  });

  await test('the same error from the same person within 10 minutes adds to a count; reports never collapse', async () => {
    for (let i = 0; i < 3; i++) await log(other, { kind: 'error', message: 'Same thing', version: 'v1' });
    const same = await rows(`user_id = '${other}' and message = 'Same thing'`);
    assert.deepEqual(same.map((r) => r.count), [3]);
    await log(other, { kind: 'report', message: 'The page froze' });
    await log(other, { kind: 'report', message: 'The page froze' });
    assert.equal((await rows(`user_id = '${other}' and kind = 'report'`)).length, 2);
  });

  await test('caps: 10 a minute per person, 30 a minute from signed-out pages', async () => {
    for (let i = 0; i < 15; i++) await log(ce, { kind: 'error', message: `CE error ${i}` });
    assert.equal((await rows(`user_id = '${ce}'`)).length, 10);
    for (let i = 0; i < 40; i++) await log(null, { kind: 'error', message: `Anon error ${i}` });
    // 142: 30, and one line that counts the ones left out (11: an earlier test logged one too)
    assert.equal((await rows(`user_id is null`)).length, 31);
    assert.deepEqual((await rows(`user_id is null and message like 'More signed-out%'`)).map((r) => r.count), [11]);
  });

  await test('only people who can change the workflow (Admins) read diagnostics or resolve reports', async () => {
    assert.equal((await as(member, () => db.query(`select count(*)::int n from client_errors`))).rows[0].n, 0);
    assert.equal((await as(null, () => rejects(db.query(`select count(*) from client_errors`), /permission denied/))) !== undefined, true);
    assert.ok((await as(admin, () => db.query(`select count(*)::int n from client_errors`))).rows[0].n > 40);
    const [report] = await rows(`kind = 'report'`);
    await as(member, () => rejects(rpc('set_client_error_status', [report.id, 'resolved']), /does not allow/));
    await as(admin, () => rpc('set_client_error_status', [report.id, 'resolved']));
    assert.equal((await rows(`id = ${report.id}`))[0].status, 'resolved');
    await as(member, () => rejects(db.query(`insert into client_errors (kind) values ('error')`), /permission denied/));
  });

  await test('diagnostics older than 90 days are purged', async () => {
    await db.exec(`update client_errors set last_at = now() - interval '91 days' where user_id is null`);
    const gone = (await as(admin, () => rpc('purge_old_diagnostics', []))).rows[0].result;
    assert.equal(gone, 31); // every signed-out row (the cap kept 30, and the line that counts the rest)
    await as(member, () => rejects(rpc('purge_old_diagnostics', []), /does not allow/));
  });
}

console.log('Recently deleted: restoring sponsor cards and Finances records (047)');

{
  const deleted = async (kind) => (await db.query(`select * from deleted_records where kind = $1 order by id desc`, [kind])).rows;
  const restore = (who, id) => as(who, () => rpc('restore_deleted_record', [id]));
  const season = (await db.query(`select value ->> 'season' s from app_settings where key = 'general'`)).rows[0].s;

  await test('a deleted sponsor card comes back with its activity, watchers, files and Finances links', async () => {
    const leaver = await signUp('leaver047@ufl.edu', 'Lee Leaver');
    const card = (await as(coordinator, () => rpc('save_sponsor_card', [null, { name: 'Restore Me Inc', kind: 'Sponsorship' }]))).rows[0].result;
    await as(coordinator, () => rpc('add_sponsor_comment', [card, 'Called them twice.']));
    await db.query(`insert into sponsor_watchers (card_id, user_id) values ($1, $2), ($1, $3) on conflict do nothing`, [card, coordinator, leaver]);
    await db.query(`insert into attachments (sponsor_card_id, path, file_name) values ($1, 'sponsors/x/logo.png', 'logo.png')`, [card]);
    const sheet = (await as(treasurer, () => rpc('save_finance_sheet', [null, 'Sponsor income 047', []]))).rows[0].result;
    const [row] = (await as(treasurer, () => rpc('add_finance_rows', [sheet, [{ data: {} }]]))).rows[0].result;
    await db.query(`update finance_rows set sponsor_card_id = $1 where id = $2`, [card, row.id]);
    const before = (await db.query(`select to_jsonb(c) - 'updated_at' j from sponsor_cards c where id = $1`, [card])).rows[0].j;

    await as(coordinator, () => rpc('delete_sponsor_card', [card]));
    assert.equal((await db.query(`select count(*)::int n from sponsor_cards where id = $1`, [card])).rows[0].n, 0);
    assert.equal((await db.query(`select sponsor_card_id from finance_rows where id = $1`, [row.id])).rows[0].sponsor_card_id, null);
    const [d] = await deleted('sponsor_card');
    assert.deepEqual([d.label, d.deleted_by_name, d.children.sponsor_watchers.length, d.children.attachments.length], ['Restore Me Inc', 'Cora Coordinator', 2, 1]);

    // Lee leaves before it's restored: they're dropped from the watchers, nothing fails.
    await db.query(`delete from auth.users where id = $1`, [leaver]);
    const out = (await restore(coordinator, d.id)).rows[0].result;
    assert.equal(out.record_id, card);
    const after = (await db.query(`select to_jsonb(c) - 'updated_at' j from sponsor_cards c where id = $1`, [card])).rows[0].j;
    assert.deepEqual(after, before);
    assert.deepEqual((await db.query(`select user_id from sponsor_watchers where card_id = $1`, [card])).rows.map((r) => r.user_id), [coordinator]);
    const activity = (await db.query(`select kind, body from sponsor_activity where card_id = $1 order by id`, [card])).rows;
    assert.ok(activity.some((a) => a.body === 'Called them twice.'));
    assert.match(activity.at(-1).body, /^Restored \(deleted by Cora Coordinator on /);
    assert.equal((await db.query(`select count(*)::int n from attachments where sponsor_card_id = $1`, [card])).rows[0].n, 1);
    assert.equal((await db.query(`select sponsor_card_id from finance_rows where id = $1`, [row.id])).rows[0].sponsor_card_id, card);
    assert.ok((await db.query(`select restored_at from deleted_records where id = $1`, [d.id])).rows[0].restored_at);
    await as(coordinator, () => rejects(rpc('restore_deleted_record', [d.id]), /already restored by Cora Coordinator/));
  });

  await test('a deleted custom sheet comes back with all its rows; a row on its own comes back too', async () => {
    const sheet = (await as(treasurer, () => rpc('save_finance_sheet', [null, 'Delete me 047', [{ key: 'who', label: 'Who', type: 'text' }]]))).rows[0].result;
    const rows = (await as(treasurer, () => rpc('add_finance_rows', [sheet, [{ data: { who: 'A' } }, { data: { who: 'B' } }]]))).rows[0].result;
    await as(treasurer, () => rpc('delete_finance_rows', [[rows[0].id]]));
    await as(treasurer, () => rpc('delete_finance_sheet', [sheet]));
    const [rowCopy] = await deleted('finance_row');
    await as(treasurer, () => rejects(rpc('restore_deleted_record', [rowCopy.id]), /Its sheet was deleted too/));
    const [sheetCopy] = await deleted('finance_sheet');
    await restore(treasurer, sheetCopy.id);
    assert.deepEqual((await db.query(`select data ->> 'who' w from finance_rows where sheet_id = $1`, [sheet])).rows.map((r) => r.w), ['B']);
    await restore(treasurer, rowCopy.id);
    assert.deepEqual((await db.query(`select data ->> 'who' w from finance_rows where sheet_id = $1 order by position`, [sheet])).rows.map((r) => r.w).sort(), ['A', 'B']);
  });

  await test('purchases and funding sources come back; empty purchase lines aren\'t kept', async () => {
    const p = (await as(treasurer, () => rpc('save_purchase', [null, { description: 'Restore this purchase', amount: '42' }]))).rows[0].result;
    const empty = (await as(treasurer, () => rpc('save_purchase', [null, {}]))).rows[0].result;
    const f = (await as(treasurer, () => rpc('save_fund', [null, { season, name: 'Restore this fund', expected: '500' }]))).rows[0].result;
    const n = (await deleted('purchase')).length;
    await as(treasurer, () => rpc('delete_purchase', [empty]));
    assert.equal((await deleted('purchase')).length, n);
    await as(treasurer, () => rpc('delete_purchase', [p]));
    await as(treasurer, () => rpc('delete_fund', [f]));
    await restore(treasurer, (await deleted('purchase'))[0].id);
    await restore(treasurer, (await deleted('fund'))[0].id);
    assert.equal((await db.query(`select amount::float a from finance_purchases where id = $1`, [p])).rows[0].a, 42);
    assert.equal((await db.query(`select expected::float e from finance_funds where id = $1`, [f])).rows[0].e, 500);
  });

  await test('only people who can edit that area see or restore what was deleted there', async () => {
    const card = (await as(coordinator, () => rpc('save_sponsor_card', [null, { name: 'Gone Again LLC', kind: 'Sponsorship' }]))).rows[0].result;
    await as(coordinator, () => rpc('delete_sponsor_card', [card]));
    const [d] = await deleted('sponsor_card');
    assert.equal((await as(member, () => db.query(`select count(*)::int n from deleted_records`))).rows[0].n, 0);
    assert.equal((await as(treasurer, () => db.query(`select count(*)::int n from deleted_records where kind = 'sponsor_card'`))).rows[0].n, 0);
    assert.ok((await as(treasurer, () => db.query(`select count(*)::int n from deleted_records where kind = 'purchase'`))).rows[0].n > 0);
    await as(member, () => rejects(rpc('restore_deleted_record', [d.id]), /does not allow/));
    await as(treasurer, () => rejects(rpc('restore_deleted_record', [d.id]), /does not allow/));
    await as(member, () => rejects(db.query(`insert into deleted_records (kind, record_id, snapshot) values ('fund', gen_random_uuid(), '{}')`), /permission denied/));
    await as(member, () => rejects(rpc('keep_deleted', ['fund', card, 'x', '', {}, {}]), /permission denied/));
  });
}

console.log('Imports can\'t repeat by accident; names link when someone joins (048)');

{
  const ownerOf = async (title) =>
    (await db.query(`select p.full_name from requests r left join profiles p on p.id = r.created_by where r.title = $1`, [title])).rows[0]?.full_name ?? null;
  const row = (title, requester) => ({ title, requester, subsystem: 'Battery', date: '2026-09-20', status: 'Received', items: [{ item_name: title, quantity: '1', unit_price: '2' }] });

  await test('importing the same requests twice is refused (OS410) unless asked to; who did it first is named', async () => {
    const sheet = [row('Washers 048', 'Quinn Zed')];
    assert.equal((await as(admin, () => rpc('import_requests_once', [sheet, 'Orders 2026.xlsx', false]))).rows[0].result, 1);
    const err = await as(admin, () => rejects(rpc('import_requests_once', [sheet, 'Orders 2026.xlsx', false]), /already imported on .* by Ada Admin\. Import again anyway\?/));
    assert.equal(err.code, 'OS410');
    assert.equal((await db.query(`select count(*)::int n from requests where title = 'Washers 048'`)).rows[0].n, 1);
    await as(admin, () => rpc('import_requests_once', [sheet, 'Orders 2026.xlsx', true]));
    assert.equal((await db.query(`select count(*)::int n from requests where title = 'Washers 048'`)).rows[0].n, 2);
    const batches = (await as(admin, () => db.query(`select source_file, row_count, imported_by_name from import_batches where kind = 'requests'`))).rows;
    assert.deepEqual(batches.map((b) => [b.source_file, b.row_count, b.imported_by_name]), [['Orders 2026.xlsx', 1, 'Ada Admin'], ['Orders 2026.xlsx', 1, 'Ada Admin']]);
    // A different sheet is fine; people who can't import can't, or see the log.
    await as(admin, () => rpc('import_requests_once', [[row('Spacers 048', 'Quinn Zed')], 'Other.xlsx', false]));
    await as(member, () => rejects(rpc('import_requests_once', [[row('Sneaky 048', 'X')], '', true]), /does not allow/));
    assert.equal((await as(member, () => db.query(`select count(*)::int n from import_batches`))).rows[0].n, 0);
  });

  await test('archived sheets: the same rows twice are refused too', async () => {
    const rows = [{ Item: 'Old bolt', Cost: '1' }];
    await as(admin, () => rpc('import_archive_once', ['2019-2020', 'Old.xlsx', 'Sheet1', ['Item', 'Cost'], rows, false]));
    await as(admin, () => rejects(rpc('import_archive_once', ['2019-2020', 'Old.xlsx', 'Sheet1', ['Item', 'Cost'], rows, false]), /already imported/));
    await as(admin, () => rpc('import_archive_once', ['2019-2020', 'Old.xlsx', 'Sheet1', ['Item', 'Cost'], rows, true]));
  });

  await test('a Guest named like a requester gets nothing; once accepted, the requests are linked and their History says so', async () => {
    // "Quinn Zed" signs up: still a Guest. Imports and renames don't hand them anyone's requests.
    const quinn = await signUpGuest('quinn048@ufl.edu', 'Quinn Zed');
    await as(admin, () => rpc('import_requests_once', [[row('Rivets 048', 'Quinn Zed')], 'More.xlsx', false]));
    assert.deepEqual([await ownerOf('Washers 048'), await ownerOf('Rivets 048')], [null, null]);
    await as(quinn, () => rpc('update_my_profile', ['Quinn Zed']));
    assert.equal(await ownerOf('Rivets 048'), null);

    await as(admin, () => rpc('accept_member', [quinn]));
    assert.deepEqual([await ownerOf('Washers 048'), await ownerOf('Spacers 048'), await ownerOf('Rivets 048')], ['Quinn Zed', 'Quinn Zed', 'Quinn Zed']);
    const ev = (await db.query(`select e.actor_name, e.note from request_events e join requests r on r.id = e.request_id where r.title = 'Rivets 048' and e.kind = 'linked'`)).rows;
    assert.deepEqual(ev.map((e) => e.actor_name), ['Ada Admin']);
    assert.match(ev[0].note, /^Linked to Quinn Zed's account/);
  });

  await test('a new account can\'t take a member\'s requests by using their name', async () => {
    await signUp('rory048@ufl.edu', 'Rory Real'); // on the team
    await signUpGuest('fake-rory048@ufl.edu', 'Rory Real'); // a new sign-up using the same name
    await as(admin, () => rpc('import_requests_once', [[row('Grommets 048', 'Rory Real')], 'Rory.xlsx', false]));
    const owner = (await db.query(`select p.email from requests r join profiles p on p.id = r.created_by where r.title = 'Grommets 048'`)).rows[0]?.email;
    assert.equal(owner, 'rory048@ufl.edu'); // only the member counts, so it isn't ambiguous either
  });
}


console.log('Purchasing steps in Orders (049)');

{
  const other = await signUp('other049@ufl.edu', 'Otto Other');
  const watcher = await signUp('watcher049@ufl.edu', 'Wren Watcher');
  const { id } = await approved(); // Mia's request
  await as(treasurer, () => rpc('save_purchase', [null, { request_id: id, dept_status: 'sent' }]));
  await db.query(`insert into request_watchers (request_id, user_id) values ($1, $2)`, [id, watcher]);
  const ledger = async () => (await db.query(`select value from app_settings where key = 'ledger'`)).rows[0]?.value || {};
  const shownTo = async (who) => (await as(treasurer, async () => rpc('update_settings', ['ledger', { ...(await ledger()), showStepsInOrders: who }])));
  const stepsFor = async (uid) => (await as(uid, () => rpc('request_steps', [null]))).rows[0].result;

  await test('by default only Finances people (and whoever orders) see a request\'s step', async () => {
    assert.equal((await stepsFor(treasurer)).steps[id], 'sent');
    assert.equal((await stepsFor(ce)).steps[id], 'sent'); // CEs can see Finances
    const mine = await stepsFor(member);
    assert.deepEqual([mine.shownTo, mine.all, mine.steps], ['finances', false, {}]);
    const fresh = await approved(); // no Finances line yet: "To submit"
    assert.equal((await stepsFor(treasurer)).steps[fresh.id], 'to_submit');
  });

  await test('"requester": the requester and watchers see it, nobody else; "team": everyone on the team', async () => {
    await shownTo('requester');
    assert.equal((await stepsFor(member)).steps[id], 'sent');
    assert.equal((await stepsFor(watcher)).steps[id], 'sent');
    assert.equal((await stepsFor(other)).steps[id], undefined);
    assert.equal((await stepsFor(other)).all, false);
    await shownTo('team');
    const all = await stepsFor(other);
    assert.deepEqual([all.steps[id], all.all], ['sent', true]);
    const guest = await signUpGuest('guest049@ufl.edu', 'Gus Guest');
    assert.deepEqual((await stepsFor(guest)).steps, {}); // Guests aren't on the team yet
    await as(null, () => rejects(rpc('request_steps', [null]), /permission denied/));
  });

  await test('only "Edit Finances" changes who sees steps, and only to one of the three choices', async () => {
    await as(member, async () => rejects(rpc('update_settings', ['ledger', { ...(await ledger()), showStepsInOrders: 'finances' }]), /does not allow|finances\.edit/));
    await as(treasurer, async () => rejects(rpc('update_settings', ['ledger', { ...(await ledger()), showStepsInOrders: 'everyone' }]), /must be finances, requester or team/));
  });

  await test('"Purchasing step changed" goes to the requester and watchers, with the step\'s name, only when they can see steps', async () => {
    await as(admin, async () => {
      const n = (await db.query(`select value from app_settings where key = 'notifications'`)).rows[0].value;
      await rpc('update_settings', ['notifications', { ...n, enabled: true, events: { ...n.events, purchase_step: { email: true } } }]);
    });
    await db.exec(`delete from notification_outbox`);
    await as(treasurer, async () => rpc('update_settings', ['ledger', { ...(await ledger()), steps: [
      { key: 'to_submit', label: 'To submit' }, { key: 'sent', label: 'Request sent' }, { key: 'dept_approved', label: 'MAE signed off' },
      { key: 'ordered', label: 'Ordered' }, { key: 'received', label: 'Received' }, { key: 'paid', label: 'Paid' }, { key: 'cancelled', label: 'Cancelled' },
    ] }]));
    await shownTo('requester');
    const line = (await db.query(`select id from finance_purchases where request_id = $1`, [id])).rows[0].id;
    await as(treasurer, () => rpc('save_purchase', [line, { dept_status: 'dept_approved' }]));
    const msgs = (await db.query(`select event, email, payload ->> 'step' step from notification_outbox where event = 'purchase_step' order by email`)).rows;
    assert.deepEqual(msgs.map((m) => [m.email, m.step]), [['member@ufl.edu', 'MAE signed off'], ['watcher049@ufl.edu', 'MAE signed off']]);
    // Saving the same step again, or other fields, sends nothing new; with "finances" nothing is sent.
    await as(treasurer, () => rpc('save_purchase', [line, { dept_status: 'dept_approved', notes: 'x' }]));
    await shownTo('finances');
    await as(treasurer, () => rpc('save_purchase', [line, { dept_status: 'sent' }]));
    assert.equal((await db.query(`select count(*)::int n from notification_outbox where event = 'purchase_step'`)).rows[0].n, 2);
  });
}

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
