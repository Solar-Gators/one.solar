/**
 * The kind of work "Epic" is called "Project" (migration 178): on a team that has Epic items, views, rules and templates,
 * on one that renamed it already, and on one that has another kind called Project. Plus the pages' words around it.
 *
 *   node tests/kindProject.test.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { freshDb, MIGRATIONS_DIR } from './support/supabase-stub.mjs';
import { spaceWords, saidOf } from '../orders/js/projects/core.js';
import { kindTiles } from '../orders/js/views/projects/kindTiles.js';
import { workKind } from '../shared/look.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.stack).split('\n').slice(0, 6).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const FILE = readFileSync(new URL('178_kind_project.sql', MIGRATIONS_DIR), 'utf8');
const before = await freshDb({ upTo: 177 });
const kept = new Blob([await (await before.dumpDataDir('none')).arrayBuffer()]);
await before.close();

/** A team as it was before 178, with an Admin and helpers. */
async function team() {
  const db = new PGlite({ loadDataDir: kept });
  const t = {
    db,
    one: async (sql, p = []) => (await db.query(sql, p)).rows[0],
    all: async (sql, p = []) => (await db.query(sql, p)).rows,
    admin: '00000000-0000-0000-0000-000000000001',
    async by(fn, ...args) {
      await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [t.admin]);
      await db.exec('set role authenticated');
      try {
        return (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
      } finally {
        await db.exec('reset role');
      }
    },
    names: async (space) => (await t.all(`select name from pm_types where project_id = $1 and archived_at is null order by sort`, [space])).map((x) => x.name),
    subsystem: async (name) => {
      const div = (await t.one(`select id from org_divisions limit 1`)) || (await t.one(`insert into org_divisions (name) values ('Electrical') returning id`));
      const s = await t.one(`insert into org_subsystems (division_id, name) values ($1, $2) returning id`, [div.id, name]);
      return t.one(`select * from pm_projects where subsystem_id = $1`, [s.id]);
    },
    update: () => db.exec(FILE),
    again: () => db.exec(FILE.replace(/^select public\.migration_(begin|done).*$/gm, '')),
  };
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'kp-admin@ufl.edu', '{"full_name": "Ada Admin"}')`, [t.admin]);
  await db.query(`insert into profile_roles (user_id, role) values ($1, 'admin') on conflict do nothing`, [t.admin]);
  return t;
}
const typeOf = (t, space, name) => t.one(`select * from pm_types where project_id = $1 and name = $2`, [space, name]);
/** The kinds the team list has: the first one is Epic, as on the live site. */
async function epicOnTheList(t) {
  const k = await t.one(`select * from pm_kinds where lower(name) = 'epic'`);
  return k || t.by('pm_save_kind', null, { name: 'Epic', icon: '◆', color: 'purple', level: 0 });
}
const said = (o) => JSON.stringify(o);

console.log('Epic is called Project');

const t = await team();
await test('a team with Epic everywhere: the kind, conditions, templates and earlier versions say Project; ids, keys and history stay', async () => {
  const kind = await epicOnTheList(t);
  const bat = await t.subsystem('Battery');
  const epic = await typeOf(t, bat.id, 'Epic');
  assert.equal(epic.kind_id, kind.id, 'the Space has the team\'s Epic');
  const task = await typeOf(t, bat.id, 'Task');
  const top = await t.by('pm_create_item', randomUUID(), { project_id: bat.id, type_id: epic.id, title: 'Epic battery box' });
  const itemOf = async (title) => t.one(`select * from pm_items where title = $1`, [title]);
  const item = await itemOf('Epic battery box');
  assert.ok(item, said(top));
  const wf = epic.workflow_id;
  const cond = { all: [{ f: 'type_name', op: 'in', v: ['Epic', 'Bug'] }, { any: [{ f: 'type_name', op: 'eq', v: 'Epic' }, { f: 'status_name', op: 'eq', v: 'Epic' }] }] };
  const view = await t.one(`insert into pm_views (owner_id, project_id, kind, name, sharing, config) values ($1, $2, 'list', 'Epic list', 'project', $3) returning *`,
    [t.admin, bat.id, { sort: 'due', filter_state: { q: 'Epic', owner: '', category: '', priority: '', type: 'Epic', more: cond } }]);
  const rule = await t.one(`insert into pm_automations (project_id, name, enabled, trigger, trigger_config, conditions, actions) values ($1, 'Epic rule', true, 'created', '{}', $2, $3) returning *`,
    [bat.id, cond, said([{ type: 'comment', text: 'Epic' }])]);
  await t.db.query(`update pm_transitions set conditions = $2 where workflow_id = $1`, [wf, cond]);
  await t.db.query(`insert into pm_workflow_versions (workflow_id, project_id, version, snapshot) values ($1, $2, 900, $3)`, [wf, bat.id, { transitions: [{ name: 'Epic', conditions: cond }] }]);
  const wasFile = (await t.one(`select pmx_export($1, false) c`, [bat.id])).c;
  const events = await t.all(`select id, summary, data from pm_events order by id`);

  await t.update();

  assert.equal((await t.one(`select name from pm_kinds where id = $1`, [kind.id])).name, 'Project');
  assert.deepEqual({ ...(await typeOf(t, bat.id, 'Project')) }, { ...epic, name: 'Project' }, 'only its name changed');
  assert.equal((await t.all(`select 1 from pm_types where name = 'Epic'`)).length, 0);
  const after = await itemOf('Epic battery box');
  assert.deepEqual([after.id, after.key, after.type_id, after.version], [item.id, item.key, epic.id, item.version], 'the item is untouched');
  const want = { all: [{ f: 'type_name', op: 'in', v: ['Project', 'Bug'] }, { any: [{ f: 'type_name', op: 'eq', v: 'Project' }, { f: 'status_name', op: 'eq', v: 'Epic' }] }] };
  const v = await t.one(`select * from pm_views where id = $1`, [view.id]);
  assert.deepEqual(v.config, { sort: 'due', filter_state: { q: 'Epic', owner: '', category: '', priority: '', type: 'Project', more: want } });
  assert.equal(v.name, 'Epic list', 'what somebody called it stays');
  const r = await t.one(`select * from pm_automations where id = $1`, [rule.id]);
  assert.deepEqual([r.name, r.conditions, r.actions], ['Epic rule', want, [{ type: 'comment', text: 'Epic' }]]);
  assert.deepEqual((await t.one(`select conditions from pm_transitions where workflow_id = $1 limit 1`, [wf])).conditions, want);
  assert.deepEqual((await t.one(`select snapshot from pm_workflow_versions where version = 900`)).snapshot, { transitions: [{ name: 'Epic', conditions: want }] });
  assert.deepEqual(await t.all(`select id, summary, data from pm_events order by id`), events, 'history stays');
  for (const x of await t.all(`select name, description, config -> 'types' as types from pm_templates`)) {
    assert.ok(!x.types.some((y) => y.name === 'Epic') && !/epic/i.test(x.description), x.name);
  }
  assert.match((await t.one(`select description from pm_projects where id = $1`, [bat.id])).description, /Its projects hold the work/);

  assert.ok(wasFile.types.some((x) => x.name === 'Epic'), 'the file from before says Epic');
  await t.by('pm_apply_config', bat.id, { config: wasFile, parts: ['workflows', 'types'] });
  assert.equal((await t.names(bat.id)).filter((x) => /epic|project/i.test(x)).join(), 'Project', 'a file from before puts nothing beside it');
  assert.equal((await typeOf(t, bat.id, 'Project')).id, epic.id);

  const found = await t.by('pm_search', { project: bat.id, filter: { f: 'type_name', op: 'eq', v: 'Project' } });
  assert.deepEqual(found.items.map((x) => x.key), [item.key]);
  assert.ok(task.id);
});

await test('new Spaces come with one Project, and running it again changes nothing', async () => {
  const mot = await t.subsystem('Motor');
  assert.equal((await t.names(mot.id)).filter((x) => /epic|project/i.test(x)).join(), 'Project');
  assert.match(mot.description, /Its projects hold the work/);
  const look = async () => said([await t.all(`select * from pm_types order by id`), await t.all(`select * from pm_templates order by id`), await t.all(`select * from pm_views order by id`), await t.all(`select * from pm_automations order by id`)]);
  const was = await look();
  await t.again();
  assert.equal(await look(), was);
});

await test('an AI that says "epic" finds Project; a name that isn\'t there still lists what is', async () => {
  const bat = await t.one(`select id from pm_projects where name = 'Battery'`);
  const id = (await typeOf(t, bat.id, 'Project')).id;
  assert.equal((await t.one(`select ai_work_type($1, 'epic') id`, [bat.id])).id, id);
  assert.equal((await t.one(`select ai_work_type($1, 'Project') id`, [bat.id])).id, id);
  await assert.rejects(t.one(`select ai_work_type($1, 'Saga') id`, [bat.id]), /has no "Saga". It has: .*Project/);
  assert.match((await t.one(`select words from ai_abilities where name = 'workbench_save_kind'`)).words, /type project task/);
});
await t.db.close();

const renamed = await team();
await test('a team that renamed it already keeps its own name', async () => {
  const kind = await epicOnTheList(renamed);
  const bat = await renamed.subsystem('Battery');
  await renamed.by('pm_save_kind', kind.id, { name: 'Big job' });
  const mot = await renamed.subsystem('Motor');   // made after that: the starting set-up brought an Epic of its own
  assert.ok((await renamed.names(mot.id)).includes('Epic'));
  await renamed.update();
  assert.equal((await renamed.one(`select name from pm_kinds where id = $1`, [kind.id])).name, 'Big job');
  assert.ok((await renamed.names(bat.id)).includes('Big job'));
  assert.ok(!(await renamed.names(bat.id)).some((x) => /^(epic|project)$/i.test(x)));
  assert.deepEqual((await renamed.names(mot.id)).filter((x) => /^(epic|project|big job)$/i.test(x)).sort(), ['Big job', 'Project'], 'a Space\'s own Epic is called Project');
});
await renamed.db.close();

const both = await team();
await test('a team with another kind called Project: nothing is renamed, and a new Space gets no third one', async () => {
  const kind = await epicOnTheList(both);
  await both.by('pm_save_kind', null, { name: 'project', level: 1 });
  const bat = await both.subsystem('Battery');
  const templates = said(await both.all(`select config from pm_templates order by id`));
  await both.update();
  assert.equal((await both.one(`select name from pm_kinds where id = $1`, [kind.id])).name, 'Epic');
  assert.deepEqual((await both.names(bat.id)).filter((x) => /^(epic|project)$/i.test(x)).sort(), ['Epic', 'project']);
  assert.equal(said(await both.all(`select config from pm_templates order by id`)), templates);
  const mot = await both.subsystem('Motor');
  assert.deepEqual((await both.names(mot.id)).filter((x) => /^(epic|project)$/i.test(x)).sort(), ['Epic', 'project']);
});

await test('messages: a kind called Project keeps its name, and a Space is still a Space', async () => {
  for (const same of ['A Project can\'t go under a Task.', 'A Side project can\'t go under a Project (it has to be under something higher up).',
    'New Project items start in "To Do": nothing moves them straight to that status.', 'Project items use another workflow. Pick the status it should have there.',
    'The Space has a kind called "Project".']) assert.equal(spaceWords(same), same);
  assert.equal(spaceWords('A project can have up to 20 phases.'), 'A Space can have up to 20 phases.');
  assert.equal(spaceWords('The parent has to be an item in the same project.'), 'The parent has to be an item in the same Space.');
  assert.equal(spaceWords('Projects BAT already have a kind called "Project". Rename or hide theirs first (project Settings → Kinds of work).'),
    'Spaces BAT already have a kind called "Project". Rename or hide theirs first (Space Settings → Kinds of work).');
  assert.equal(saidOf('Created the project'), 'Created the Space');
  assert.equal(saidOf('Changed the kind to Project'), 'Changed the kind to Project');
  // every message of the database: one that puts a kind's name in it without quotes keeps the name
  let named = 0;
  for (const { def } of await both.all(`select pg_get_functiondef(oid) def from pg_proc where pronamespace = 'public'::regnamespace and proname like 'pm%' and prokind = 'f'`)) {
    for (const [, text, args] of def.matchAll(/raise exception '((?:[^']|'')*)',([^;]*);/g)) {
      const values = args.split(',').map((x) => x.trim());
      let n = 0;
      const shown = text.replace(/''/g, "'").replace(/%/g, () => (/type\.name/.test(values[n++]) ? 'Project' : 'X'));
      const bare = shown.replace(/"[^"]*"/g, '');
      if (!values.slice(0, n).some((x) => /type\.name/.test(x)) || !/\bProject\b/.test(bare)) continue;
      named++;
      assert.equal(spaceWords(shown), shown);
    }
  }
  assert.ok(named >= 4, `${named} messages name a kind`);
});
await both.db.close();

await test('the pages know it by both names: the same picture and words', () => {
  const kinds = (name) => [{ id: 'a', name, level: 0 }, { id: 'b', name: 'Task', level: 1 }];
  assert.equal(kindTiles(kinds('Project'), 'a').replaceAll('Project', 'Epic'), kindTiles(kinds('Epic'), 'a'));
  assert.match(kindTiles(kinds('Project'), 'a'), /Big work with items under it/);
  assert.equal(workKind({ name: 'Project', level: 0 }), workKind({ name: 'Epic', level: 0 }));
});

console.log(`\n${passed} passed`);
