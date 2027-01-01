/**
 * When a warning shows (shared/limits.js, 192): the page and the database use the same list, empty is the standard, each one is changed
 * only by who runs that app, and every place that warns follows it. Also the standard self-eval questions.
 *
 *   node tests/limits.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { LIMITS, limit, useLimits } from '../shared/limits.js';
import { dateWords } from '../shared/look.js';
import { level } from '../orders/js/inventory/simple.js';

const t = await aiTeam();
const { db, one } = t;
const { test, done } = tests('When a warning shows (192)');
const ada = await t.person('Ada Admin', ['admin']);
const tia = await t.person('Tia Treasurer', ['treasurer']);
const mel = await t.person('Mel Member', ['member']);
const set = (uid, v) => t.by(uid, 'update_settings', 'limits', v);
const saved = async () => (await one(`select value from app_settings where key = 'limits'`)).value;

await test('the page and the database have the same list', async () => {
  const rules = (await one('select limit_rules() as r')).r;
  assert.deepEqual(rules, Object.fromEntries(Object.entries(LIMITS).map(([k, l]) => [k, [l.standard, l.min, l.max]])));
});

await test('empty is the standard; what was changed counts; back to the standard by leaving it out', () => {
  useLimits({});
  assert.deepEqual(Object.keys(LIMITS).map(limit), [3, 14, 7, 21, 80, 14, 14, 1, 14]);
  assert.equal(dateWords('2027-01-10', { today: '2027-01-05' }).tone, '');
  assert.equal(level({ available: 5 }, { days: 25 }).label, 'Good');
  useLimits({ needed_soon: 5, stock_low: 30, budget_near: 4000, other: 3 });
  assert.equal(dateWords('2027-01-10', { today: '2027-01-05' }).tone, 'soon');
  assert.equal(level({ available: 5 }, { days: 25 }).label, 'Low soon');
  useLimits({ needed_soon: 20 });
  assert.deepEqual(dateWords('2027-01-20', { today: '2027-01-05' }), { text: 'In 15 days', tone: 'soon' }, 'also further off than a week');
  useLimits({ needed_soon: 5, stock_low: 30, budget_near: 4000, other: 3 });
  assert.equal(limit('budget_near'), 80, 'a number that makes no sense is not used');
  useLimits({});
});

await test('each limit is changed by who runs that app, in range; nobody changes one in passing', async () => {
  await assert.rejects(set(mel, { needed_soon: 5 }), /does not allow/);
  await set(ada, { needed_soon: 5, update_missing: 30 });
  await assert.rejects(set(ada, { needed_soon: 500 }), /whole number from 0 to 30/);
  await assert.rejects(set(ada, { needed_soon: 2.5 }), /whole number/);
  await assert.rejects(set(ada, { nonsense: 5 }), /no warning/);
  await db.query(`delete from role_permissions where role = 'treasurer' and permission = 'projects.manage'`);
  await assert.rejects(set(tia, { needed_soon: 5 }), /does not allow/, 'leaving out somebody else\'s limit is changing it');
  await set(tia, { needed_soon: 5, update_missing: 30, budget_near: 90 });
  assert.deepEqual(await saved(), { needed_soon: 5, update_missing: 30, budget_near: 90 });
  assert.equal(await t.by(mel, 'team_limit', 'budget_near'), 90);
  await set(ada, {});
  assert.equal(await t.by(mel, 'team_limit', 'budget_near'), 80);
});

await test('an earlier version is put back like any other settings', async () => {
  await set(ada, { stock_low: 40 });
  const { id } = await one(`select id from settings_history where key = 'limits' order by id desc limit 1`);
  await set(ada, {});
  await t.by(ada, 'restore_settings_version', id);
  assert.deepEqual(await saved(), { stock_low: 40 });
  // what that version doesn't set stays as it is now; the empty one is the standard for all
  await set(ada, { stock_low: 50, needed_soon: 7 });
  const now = await t.by(ada, 'settings_version_change', id);
  await t.by(ada, 'restore_settings_version', id);
  assert.deepEqual([await saved(), now.then], [{ stock_low: 40, needed_soon: 7 }, { stock_low: 40, needed_soon: 7 }]);
  const empty = (await one(`select id from settings_history where key = 'limits' and value = '{}' order by id desc limit 1`)).id;
  await assert.rejects(t.by(mel, 'restore_settings_version', empty), /does not allow/);
  await t.by(ada, 'restore_settings_version', empty);
  assert.deepEqual(await saved(), {});
});

await test('the standard questions: changed by who edits questionnaires, used by who has none of their own, and back', async () => {
  const builtIn = await t.by(ada, 'eval_default_questions');
  assert.equal(builtIn.length, 5);
  const mine = [{ id: 'a', text: 'What went well?', hint: '' }, { id: 'b', text: 'What next?', hint: 'Optional' }];
  await assert.rejects(t.by(mel, 'update_settings', 'evals', { standardQuestions: mine }), /does not allow/);
  await assert.rejects(t.by(ada, 'update_settings', 'evals', { standardQuestions: [] }), /between 1 and 20/);
  await t.by(ada, 'update_settings', 'evals', { standardQuestions: mine });
  assert.deepEqual(await t.by(ada, 'eval_questions_for', ada), mine);
  const { id } = await one(`select id from settings_history where key = 'evals' order by id desc limit 1`);
  await t.by(ada, 'update_settings', 'evals', {});
  assert.deepEqual(await t.by(ada, 'eval_questions_for', ada), builtIn);
  await assert.rejects(t.by(mel, 'restore_settings_version', id), /does not allow/);
  await t.by(ada, 'restore_settings_version', id);
  assert.deepEqual(await t.by(ada, 'eval_questions_for', ada), mine);
  await t.by(ada, 'update_settings', 'evals', {});
});
done();
