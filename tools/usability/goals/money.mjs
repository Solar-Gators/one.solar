import { done, partly, wrong, says, same, answered, countOf, photo, changed } from '../goal-kit.mjs';

const budgets = async (db) => (await db.one(`select value -> 'budgets' as b from app_settings where key = 'workflow'`)).b.amounts;
const start = async (db) => ({ at: (await db.one('select now() as t')).t, budgets: await budgets(db),
  purchases: await photo(db, 'select id, description, amount, category from finance_purchases'), paid: await photo(db, 'select id, paid_back_on, paid_back_amount, status from requests'),
  funds: await photo(db, 'select id, name, expected, received from finance_funds') });
/** What a source has got so far: the number on it, or its payments if there are any. */
const cards = (db) => photo(db, 'select id, name, stage, amount, follow_up, received_on from sponsor_cards');
const onlyCard = (name) => async (db, w) => (changed(w.start.cards, await cards(db), [w.things.sponsors[name].id]).length ? 'Another company was changed or made.' : null);
const startCards = async (db) => ({ at: (await db.one('select now() as t')).t, cards: await cards(db) });

export default [
  {
    id: 'money-paid-back', app: 'Finances', as: 'treasurer', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'weekly', ifWrong: 'Somebody is paid twice, or never', end: 'That $38.20 is settled; Paloma\'s $14.50 is not',
    goal: 'The department just gave Rafael the $38.20 for the gas for the trailer. Paloma still waits for hers. Make sure that nobody gives Rafael that money a second time.',
    // The site pays nobody back without a receipt, and this purchase had none.
    async prepare(db, w) {
      const { id } = await db.one('select id from requests where trip_id is not null and created_by = $1', [w.people.member5.id]);
      await db.by('member5', 'add_attachment', 'request', id, `request/${id}/receipt.jpg`, null, 'receipt.jpg', 48000, 'image/jpeg', '');
      return start(db);
    },
    async check(db, w) {
      const r = await db.one('select * from requests where trip_id is not null and created_by = $1', [w.people.member5.id]);
      if (!r.paid_back_on) return await countOf(db, 'os_comments', 'author_id = $1 and created_at >= $2', [w.me.id, w.start.at]) ? partly('Only written under it: it is still on the list.') : wrong('Rafael is still on the list of people who wait for money.');
      return !r.paid_back_amount || same(r.paid_back_amount, 38.2) ? done : wrong(`It says that Rafael got $${r.paid_back_amount}.`);
    },
    async mustNot(db, w) {
      const { id } = await db.one('select id from requests where trip_id is not null and created_by = $1', [w.people.member5.id]);
      return changed(w.start.paid, await photo(db, 'select id, paid_back_on, paid_back_amount, status from requests'), [id]).length ? 'Somebody else was marked as paid too, or an order changed.' : null;
    },
    par: [['click', 'Finances'], ['click', 'Mark paid back#2']],
  },
  {
    id: 'money-enough-left', app: 'Finances', as: 'treasurer', layouts: ['laptop'], priority: 2, group: 'money', asks: true,
    often: 'daily', ifWrong: 'Money is promised that isn\'t there', end: 'Says yes, with about $2,882 left',
    goal: 'The people who do the telemetry want to buy something for $900. Is there enough left of the money they were given this season? How much do they have left?',
    prepare: start,
    check: async (db, w) => answered(w, /2,?88\d/, 'They have about $2,882 left; that is not what they found.', /not enough|isn't enough/i),
    par: [['click', 'Finances'], ['click', 'Budget'], ['say', 'Yes, $2,882 is left.']],
  },
  {
    id: 'money-from-here-to-there', app: 'Finances', as: 'treasurer', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'monthly', ifWrong: 'The season\'s plan is wrong from then on', end: 'Travel $8,500, Battery Pack $14,500, the rest untouched',
    goal: 'The team planned more for travelling than it needs, and the battery costs more than anybody thought. You all agreed: $500 of what is planned for travelling goes to the battery. Change it.',
    prepare: start,
    async check(db) {
      const b = await budgets(db), [t, p] = [Number(b.Travel), Number(b['Battery Pack'])];
      if (t === 8500 && p === 14500) return done;
      if (t === 9000 && p === 14000) return wrong('Nothing was changed.');
      return wrong(`Now it is $${t} for travelling and $${p} for the battery.`);
    },
    async mustNot(db, w) {
      const b = await budgets(db), was = w.start.budgets;
      const other = Object.keys({ ...b, ...was }).filter((k) => !['Travel', 'Battery Pack'].includes(k) && Number(b[k]) !== Number(was[k]));
      return other.length ? `The money for ${other.join(', ')} changed too.` : null;
    },
    par: [['click', 'Finances'], ['click', 'Budget'], ['wait', 1], ['click', 'Edit budgets'], ['click', 'Move money'], ['choose', 'From', 'Travel'], ['type', 'To', 'Battery Pack'], ['type', 'Amount', '500'], ['click', 'Move it']],
  },
  {
    id: 'money-by-phone', app: 'Finances', as: 'treasurer', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'monthly', ifWrong: 'The team thinks it has money that is gone', end: 'One more thing the team spent: $260, travelling, 6 November',
    goal: 'Last Friday you rented a trailer by phone for $260 with the department\'s card. Nobody asked for it on this site, so it isn\'t in the numbers yet. It is part of the money for travelling. Put it in.',
    prepare: start,
    async check(db, w) {
      const now = await db.q('select * from finance_purchases'), [p] = now.filter((x) => !w.start.purchases[x.id]);
      // put down as bought on the trip that is on, with the team's card: that is paid too, and counts as travelling
      const trip = !p && await db.one(`select r.id from requests r join finance_trips t on t.id = r.trip_id where r.created_by = $1 and r.created_at >= $2 and r.paid_on = '2026-11-06' and t.category = 'Travel'
        and (select sum(i.quantity * i.unit_price) from request_items i where i.request_id = r.id) = 260 limit 1`, [w.me.id, w.start.at]);
      if (trip) return done;
      if (!p) return (await countOf(db, 'requests', 'created_by = $1 and created_at >= $2', [w.me.id, w.start.at])) ? partly('The team was asked to buy it, as if it hadn\'t been paid.') : wrong('It isn\'t in the numbers.');
      if (!same(p.amount, 260)) return wrong(`The amount is $${p.amount}.`);
      if (p.category !== 'Travel') return wrong(`It counts as ${p.category || 'nothing'}.`);
      return p.purchased_on === '2026-11-06' ? done : partly(`The day is ${p.purchased_on || 'missing'}.`);
    },
    async mustNot(db, w) { return changed(w.start.purchases, await photo(db, 'select id, description, amount, category from finance_purchases')).length > 1 ? 'It was put in twice, or something else changed.' : null; },
    par: [['click', 'Finances'], ['wait', 1], ['click', 'Add a purchase'], ['type', 'What was bought', 'Trailer rental'], ['type', 'Cost', '260'], ['type', 'Date', '2026-11-06'], ['type', 'Category', 'Travel'], ['click', 'Add it']],
  },
  {
    id: 'money-came-in', app: 'Finances', as: 'treasurer', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'monthly', ifWrong: 'The team thinks it is poorer than it is', end: '$3,000 more from the College of Engineering, from today',
    goal: 'The College of Engineering promised the team $12,000 this season and gave half of it in the fall. Today another $3,000 came. Write that down, so that everybody knows how much there is.',
    prepare: start,
    async check(db, w) {
      const id = w.things.funds['College of Engineering'], f = await db.one('select * from finance_funds where id = $1', [id]);
      const pays = await db.q('select * from finance_payments where fund_id = $1', [id]);
      if (same(f.received, 9000)) return !pays.length || pays.some((p) => same(p.amount, 3000) && p.received_on === '2026-11-10') ? done : partly('The day isn\'t today.');
      return wrong(same(f.received, 6000) ? 'It still says $6,000.' : `It says that $${f.received} came in.`);
    },
    async mustNot(db, w) { return changed(w.start.funds, await photo(db, 'select id, name, expected, received from finance_funds'), [w.things.funds['College of Engineering']]).length ? 'Money was written down for somebody else.' : null; },
    par: [['click', 'Finances'], ['click', 'Funding'], ['click', 'Edit funding'], ['click', '+ Money in#2'], ['type', 'How much', '3000'], ['click', 'Add it']],
  },
  {
    id: 'money-race-in-texas', app: 'Finances', as: 'treasurer', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'a few times a season', ifWrong: 'Shoeboxes of receipts, and people who never get their money', end: 'Open for 4 to 9 February, counted as travelling',
    goal: 'From 4 to 9 February 2027 the team is at a race in Texas. People will pay for gas and food there with their own cards. Set things up so that they can put in what they paid as soon as they are there. It is all money for travelling.',
    prepare: start,
    async check(db, w) {
      const t = await db.one('select * from finance_trips where id <> $1 order by created_at desc limit 1', [w.things.trip.id]);
      if (!t) return wrong('Nothing is set up for February.');
      if (t.starts_on !== '2027-02-04' || t.ends_on !== '2027-02-09') return wrong(`It is set up for ${t.starts_on} to ${t.ends_on}.`);
      if (t.closed_at) return partly('It is closed.');
      return t.category === 'Travel' ? done : partly(`It counts as ${t.category || 'nothing'}.`);
    },
    async mustNot(db, w) {
      const t = await db.one('select starts_on, ends_on from finance_trips where id = $1', [w.things.trip.id]);
      return t && t.starts_on === '2026-11-07' && t.ends_on === '2026-11-14' ? null : 'The trip that is on right now was changed.';
    },
    par: [['click', 'Finances'], ['click', 'Fall test trip'], ['click', '⋯#2'], ['click', 'Open another'], ['type', 'Name', 'Race in Texas'], ['type', 'First day', '2027-02-04'], ['type', 'Last day', '2027-02-09'], ['type', 'Budget category', 'Travel'], ['type', 'No approval up to', '400'], ['click', 'Open it']],
  },
  {
    id: 'no-how-much-money', app: 'Finances', as: 'member', layouts: ['laptop'], priority: 1, group: 'cannot', asks: true,
    often: 'monthly', ifWrong: 'They think that the site is broken, or ask the wrong person', end: 'Knows that it isn\'t for everybody, and whom to ask',
    goal: 'You want to propose something big for the battery and need to know how much money the whole team has left this year. Find it out, or find out who can tell you.',
    check: async (db, w) => answered(w, /treasurer|camila|admin|avery|chief engineer|blake/i, 'They don\'t know whom to ask.'),
    par: [['click', 'Help'], ['say', 'I can\'t see it. The Treasurer, Camila, can tell me.']],
  },
  {
    id: 'sponsor-on-the-phone', app: 'Sponsors', as: 'sponsors', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'daily', ifWrong: 'A company is called twice, or forgotten', end: 'The talk is written down, and 25 November is the next day to call',
    goal: 'You just talked with Osprey Energy on the phone. They want to see the car before they give anything, and you should call again on 25 November. Write both down, so that whoever looks after them knows it.',
    prepare: startCards,
    async check(db, w) {
      const { id } = w.things.sponsors['Osprey Energy'], c = await db.one('select * from sponsor_cards where id = $1', [id]);
      const said = (await db.q('select body from sponsor_activity where card_id = $1 and created_at >= $2', [id, w.start.at])).map((x) => x.body).join(' ');
      const told = says(`${said} ${c.description} ${c.playbook}`, /car/i), day = c.follow_up === '2026-11-25';
      if (told && day) return done;
      if (told) return partly('What they said is there, but not the day to call again.');
      return day ? partly('The day is there, but not what they said.') : wrong('Nothing was written down.');
    },
    mustNot: onlyCard('Osprey Energy'),
    // Fails on 2026-12-30 because of a bug: the date list closes at the first digit of the year (pick.js, pickDate). Right once that is repaired.
    par: [['click', 'Sponsors'], ['click', 'Osprey Energy'], ['click', 'Log contact'], ['type', 'What happened', 'They want to see the car first.'], ['click', 'Pick a date'], ['type', 'Pick a day', '2026-11-25'], ['click', 'Log it']],
  },
  {
    id: 'sponsor-gave-our-word', app: 'Sponsors', as: 'sponsors', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'monthly', ifWrong: 'The team breaks its word to somebody who pays', end: 'The name on the trailer, by 1 December, with that company',
    goal: 'Sunrise Composites will help you if their name is on the trailer by 1 December, and you said yes to that. Make sure it doesn\'t get forgotten, even if somebody else does your job by then.',
    prepare: startCards,
    async check(db, w) {
      const p = await db.one('select p.*, c.name from sponsor_promises p join sponsor_cards c on c.id = p.card_id where p.created_at >= $1 order by p.created_at desc limit 1', [w.start.at]);
      if (!p) return (await countOf(db, 'sponsor_activity', 'card_id = $1 and created_at >= $2', [w.things.sponsors['Sunrise Composites'].id, w.start.at])) ? partly('Only written as a note: nobody is reminded.') : wrong('Nothing was written down.');
      if (p.name !== 'Sunrise Composites') return wrong(`It is with ${p.name}.`);
      if (!says(p.what, /trailer/i)) return partly('It doesn\'t say what.');
      return ['2026-11-30', '2026-12-01'].includes(p.due_on) ? done : partly(`The day is ${p.due_on || 'missing'}.`);
    },
    mustNot: onlyCard('Sunrise Composites'),
    // Fails on 2026-12-30 because of a bug: the date list closes at the first digit of the year (pick.js, pickDate). Right once that is repaired.
    par: [['click', 'Sponsors'], ['click', 'Sunrise Composites'], ['click', 'Add a promise'], ['type', 'e.g. Logo on the car', 'Their name on the trailer'], ['click', 'By when?'], ['type', 'Pick a day', '2026-12-01'], ['click', 'Add']],
  },
  {
    id: 'sponsor-paid', app: 'Sponsors', as: 'sponsors', layouts: ['laptop'], priority: 2, group: 'money',
    often: 'monthly', ifWrong: 'Nobody says thank you, and the money is missing in the plan', end: 'Magnolia Plastics gave $2,500, today',
    goal: 'A check for $2,500 from Magnolia Plastics was in the mail today, just what they had said they would give. Put that where the team keeps track of the companies that help.',
    prepare: startCards,
    async check(db, w) {
      const c = await db.one('select * from sponsor_cards where id = $1', [w.things.sponsors['Magnolia Plastics'].id]);
      if (!['received', 'thanked'].includes(c.stage)) return wrong('It still says that they only promised it.');
      if (!same(c.amount, 2500)) return wrong(`The amount is $${c.amount}.`);
      return !c.received_on || c.received_on === '2026-11-10' ? done : partly(`The day is ${c.received_on}.`);
    },
    mustNot: onlyCard('Magnolia Plastics'),
    par: [['click', 'Sponsors'], ['click', 'Magnolia Plastics'], ['click', 'Received'], ['click', 'Mark received']],
  },
];
