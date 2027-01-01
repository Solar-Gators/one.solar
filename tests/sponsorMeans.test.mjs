/**
 * What a sponsor stage means and which types are parts (orders/js/sponsorMeans.js, 192): said in the board's settings, worked out from the
 * words where nobody said it. The pages and the database count the same money, and a new name never changes what counts.
 *
 *   node tests/sponsorMeans.test.mjs
 */
import assert from 'node:assert/strict';
import { aiTeam, tests } from './support/ai-team.mjs';
import { isFundInKind, isInKind, setGiftTypes, stageMeans, withMeans } from '../orders/js/sponsorMeans.js';
import { countedCards, seasonFunding } from '../orders/js/seasonMath.js';

const t = await aiTeam();
const { db, one, all } = t;
const { test, done } = tests('What a sponsor stage and type mean (192)');
const ada = await t.person('Ada Admin', ['admin']);
const board = async () => (await one(`select value from app_settings where key = 'sponsors'`)).value;
const save = async (change) => t.by(ada, 'save_sponsor_settings', { ...(await board()), ...change });
const season = (await one(`select value ->> 'season' as s from app_settings where key = 'general'`)).s;

const STAGES = [
  { key: 'prospect', label: 'Prospect', kind: 'open' }, { key: 'talks', label: 'In talks', kind: 'open' }, { key: 'committed', label: 'Committed', kind: 'open' },
  { key: 'x', label: 'Pledged' }, { key: 'p', label: 'Pledging', kind: 'open' }, { key: 'y', label: 'Said yes', kind: 'open' }, { key: 'z', label: 'Said yes', kind: 'open', means: 'promised' },
  { key: 'committed', label: 'Committed', kind: 'open', means: 'asking' }, { key: 'received', label: 'Received', kind: 'received', means: 'asking' }, { key: 'lost', label: 'Lost', kind: 'lost' }];
const TYPES = ['', 'Sponsorship', 'In-kind (parts or services)', 'Discount', 'donated parts', 'Free machining'];

await test('the page and the database say the same about every stage and type, said or not', async () => {
  assert.deepEqual(STAGES.map(stageMeans), ['asking', 'talks', 'promised', 'promised', 'asking', 'asking', 'promised', 'asking', 'received', 'lost']);
  for (const s of STAGES) assert.equal((await one('select sponsor_means($1) as m', [s])).m, stageMeans(s), s.label);
  for (const gifts of [{}, { 'Free machining': true, Discount: false }]) {
    await save({ gifts });
    setGiftTypes(gifts);
    for (const k of TYPES) assert.equal((await one('select sponsor_gift($1) as g', [k])).g, isInKind(k), `${k} ${JSON.stringify(gifts)}`);
  }
  await save({ gifts: {} });
  setGiftTypes({});
});

await test('pages from before still understand a stage: its kind stays "open" while it is worked on', () => {
  assert.deepEqual(withMeans(STAGES[2], 'promised'), { key: 'committed', label: 'Committed', kind: 'open', means: 'promised' });
  assert.deepEqual(withMeans(withMeans(STAGES[2], 'promised'), 'received'), { key: 'committed', label: 'Committed', kind: 'received' });
});

const pageMoney = async () => {
  const b = await board();
  setGiftTypes(b.gifts);
  const cards = await all('select * from sponsor_cards where season = $1', [season]);
  const f = seasonFunding([], { cards: countedCards(cards, b.stages) });
  setGiftTypes({});
  return { money_in: f.received, promised: f.expected - f.received, parts: f.inKindExpected };
};
const aiMoney = async () => {
  const m = await t.look(ada, 'sponsors_money', {});
  return { money_in: Number(m.money_in), promised: Number(m.promised), parts: Number(m.donated_parts_in) + Number(m.donated_parts_promised) };
};

await test('a renamed stage and a new type: the totals stay, on the page and for an AI', async () => {
  const card = (name, stage, kind, amount) => db.query(`insert into sponsor_cards (name, stage, kind, amount, season) values ($1, $2, $3, $4, $5)`, [name, stage, kind, amount, season]);
  await card('Acme', 'received', 'Sponsorship', 5000);
  await card('Bolt Co', 'committed', 'Sponsorship', 2500);
  await card('Mill Shop', 'received', 'Free machining', 1500);
  const { stages, kinds } = await board();
  await save({ kinds: [...kinds, 'Free machining'], gifts: { 'Free machining': true } });
  const now = { money_in: 5000, promised: 2500, parts: 1500 };
  assert.deepEqual(await pageMoney(), now);
  assert.deepEqual(await aiMoney(), now);
  await save({ stages: stages.map((s) => (s.key === 'committed' ? { ...withMeans(s, stageMeans(s)), key: 'committed', label: 'Said yes' } : s)) });
  assert.deepEqual(await pageMoney(), now);
  assert.deepEqual(await aiMoney(), now);
});

await test('ticking a type as parts is about sponsors: a funding source of that kind stays money', async () => {
  await db.query(`insert into finance_funds (name, kind, season, expected, received) values ('Student government', 'Grant', $1, 9000, 4000)`, [season]);
  const sources = async () => { const m = await t.look(ada, 'finances_funding'); return [m.totals.expected, m.totals.received, m.sources[0].donated_parts ?? false]; };
  const page = async () => {
    setGiftTypes((await board()).gifts);
    const f = seasonFunding(await all('select * from finance_funds where season = $1', [season]), { cards: [] });
    setGiftTypes({});
    return [f.expected, f.received];
  };
  const before = await sources(), then = await page();
  const b = await board();
  await save({ kinds: [...b.kinds, 'Grant'], gifts: { ...b.gifts, Grant: true } });
  assert.deepEqual(await sources(), before);
  assert.deepEqual(await page(), then);
  assert.deepEqual(then, [9000, 4000]);
  assert.deepEqual(['Grant', 'In-kind', 'Discount', ''].map(isFundInKind), [false, true, true, false]);
});
await test("what an AI adds up for last season counts a type as the board's settings say, not by its name (199)", async () => {
  const b = await board();
  const kinds = ['Grant', 'Discount', 'In-kind', 'Sponsorship', ''];
  const cards = b.stages.flatMap((s, i) => kinds.map((kind, j) => ({ id: `${i}-${j}`, stage: s.key, kind, amount: 100 + i * 10 + j, fund_id: null })));
  for (const gifts of [{}, { Grant: true, Discount: false }]) {
    await save({ kinds: [...new Set([...b.kinds, 'Grant', 'Discount'])], gifts });
    setGiftTypes(gifts);
    const page = countedCards(cards, b.stages).map((c) => [c.id, c.paid, c.inKind]);
    const ai = await all('select id, paid, gift from aix_counted_cards($1, $2)', [JSON.stringify(cards), JSON.stringify(b.stages)]);
    assert.ok(page.length);
    assert.deepEqual(ai.map((c) => [c.id, c.paid, c.gift]).sort(), page.sort(), JSON.stringify(gifts));
  }
  setGiftTypes({});
  await save({ kinds: b.kinds, gifts: b.gifts || {} });
});

done();
