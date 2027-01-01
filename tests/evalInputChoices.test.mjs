/** Who is offered as the subsystem lead (or whoever gives input) on an evaluation: people on the team now. */
import { strict as assert } from 'node:assert';
import fs from 'node:fs';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n${e.stack}`); process.exitCode = 1; }
};
console.log('Who can be picked to give input on an evaluation');

const page = fs.readFileSync(new URL('../evals/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const cut = (re) => page.match(re)?.[0] ?? assert.fail(`not in evals/index.html any more: ${re}`);
// the rules as they stand in the page, with a made-up team
const code = [/^const gone = .*$/m, /^function userPerms\(.*$/m, /^function otherPositions\([\s\S]*?^}/m, /^function ruleMatch\([\s\S]*?^}/m, /^const candidates = .*$/m,
  /^const holders = .*$/m, /^const onTeam = .*$/m, /^function inputChoices\([\s\S]*?^}/m].map(cut).join('\n');
const choices = (input, { feedback_pick = [], except = [] } = {}) => new Function('people', 'roleRows', 'permRows', 'groups', 'chart', 'assignments', 'shareSubsystem', 'chartBoxes', 'typeById', 'setupView',
  `${code}\nreturn inputChoices('member', { input: ${JSON.stringify(input)} }, 'mia', ${JSON.stringify(except)}).map((p) => p.id);`)(
  [['mia', 'mia@ufl.edu'], ['lead', 'lead@ufl.edu'], ['max', 'max@ufl.edu'], ['guest', 'guest@ufl.edu'], ['alum', 'alum@example.com'], ['none', 'none@ufl.edu'], ['deleted', 'deleted:1']].map(([id, email]) => ({ id, email })),
  [['mia', 'member'], ['lead', 'member'], ['lead', 'subsystem_lead'], ['max', 'member'], ['guest', 'guest'], ['alum', 'alumni'], ['deleted', 'member']].map(([user_id, role]) => ({ user_id, role })),
  [], [{ id: 'g', members: ['max', 'alum', 'guest'] }], [], [], (a, b) => b === 'lead', () => [{ feedback_pick }], () => null, null);

test('"anyone" offers the team: no guest, nobody who left, no account without a role or that was deleted', () => {
  assert.deepEqual(choices({ rule: 'anyone' }, { except: ['mia'] }), ['lead', 'max']);   // the same subsystem first
});
test('a group somebody is still in after they left does not offer them either', () => {
  assert.deepEqual(choices({ rule: 'group', value: 'g' }), ['max']);
});
test("the chart's roles still narrow it, and with nobody in them the whole team is offered", () => {
  assert.deepEqual(choices({ rule: 'anyone' }, { feedback_pick: ['subsystem_lead'] }), ['lead']);
  assert.deepEqual(choices({ rule: 'anyone' }, { feedback_pick: ['treasurer'] }), ['lead', 'mia', 'max']);
  assert.deepEqual(choices({ rule: 'anyone' }, { feedback_pick: ['alumni'], except: ['mia'] }), ['lead', 'max']);
});
test('both lists ask it: the one when you start, and "+ Add" on an evaluation', () => {
  cut(/\$\("#sfLead"\)\.innerHTML = opt\(inputChoices\(/);
  cut(/const left = inputChoices\([\s\S]{0,900}id="inAdd"[\s\S]{0,200}opt\(left, ""\)/);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
