/**
 * Who runs a Space, in words (orders/js/projects/whoRuns.js): the lead first, each with what makes them run it, never a role they
 * don't have.
 *
 *   node tests/whoRuns.test.mjs
 */
import assert from 'node:assert/strict';
import { hereBecause, leadFirst, runsBecause } from '../orders/js/projects/whoRuns.js';

const roles = [{ key: 'member', label: 'Member' }, { key: 'admin', label: 'Admin' }, { key: 'ce', label: 'Chief Engineer' }, { key: 'subsystem_lead_2', label: 'Subsystem Lead' }];
const levels = [{ id: 'm', key: 'manager' }, { id: 'c', key: 'contributor' }];
const at = (...has) => ({ roles, levels, has });
const row = (id, why, level = 'runs', role_id = null) => ({ id, why, level, role_id });

assert.deepEqual(runsBecause(row('a', ['subsystem_lead', 'subsystem']), at('member')), ['Subsystem Lead'], 'being in the subsystem isn\'t why they run it');
assert.deepEqual(runsBecause(row('a', ['ce']), at('ce')), ['Chief Engineer']);
assert.deepEqual(runsBecause(row('a', ['lead', 'subsystem_lead', 'subsystem']), at()), ['Subsystem Lead', 'Space lead']);
// level 3 given by hand: that's what it says, also for somebody whose role is worth more elsewhere
assert.deepEqual(runsBecause(row('a', ['added'], 'runs', 'm'), at('member', 'ce')), ['Added here']);
assert.deepEqual(runsBecause(row('a', ['subsystem', 'added'], 'runs', 'm'), at('member')), ['Added here']);
// an Admin runs every Space: shown when nothing here made them run it
assert.deepEqual(runsBecause(row('a', ['subsystem']), at('member', 'admin')), ['Admin']);
assert.deepEqual(runsBecause(row('a', ['added'], 'runs', 'c'), at('admin')), ['Admin']);
assert.deepEqual(runsBecause(row('a', ['ce']), at('ce', 'admin')), ['Chief Engineer']);
// another role may run every Space (projects.manage): no role is guessed
assert.deepEqual(runsBecause(row('a', ['subsystem']), at('member')), ['In the subsystem']);
// what a role is called on this site
assert.deepEqual(runsBecause(row('a', ['ce']), { roles: [{ key: 'ce', label: 'Division Chief' }] }), ['Division Chief']);
assert.deepEqual(runsBecause(row('a', ['ce'])), ['Chief Engineer']);

// Settings → People: every reason, once
assert.deepEqual(hereBecause(row('a', ['subsystem_lead', 'subsystem', 'added'], 'runs', 'm'), at()), ['Subsystem Lead', 'Added here', 'In the subsystem']);
assert.deepEqual(hereBecause(row('a', ['subsystem'], 'works'), at('admin')), ['In the subsystem']);
assert.deepEqual(hereBecause(row('a', ['subsystem']), at('admin')), ['Admin', 'In the subsystem']);

assert.deepEqual(leadFirst([row('ada', ['subsystem']), row('bo', ['ce']), row('cy', ['added'], 'runs', 'm'), row('di', ['subsystem_lead']), row('ed', ['lead']), row('flo', ['subsystem'], 'works'), row('gus', ['subsystem_lead'])]).map((x) => x.id),
  ['di', 'gus', 'ed', 'bo', 'ada', 'cy', 'flo'], 'Subsystem Leads, the Space\'s lead, Chief Engineers, the rest by name; who works here after them');
console.log('ok who runs a Space');
