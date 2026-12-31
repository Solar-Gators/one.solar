import { done, partly, wrong, says, same, answered, countOf, photo, changed } from '../goal-kit.mjs';

const requests = (db) => photo(db, 'select id, status, title from requests');
const mine = (db, w) => db.one('select * from requests where created_by = $1 and created_at > $2 order by created_at desc limit 1', [w.me.id, w.start.at]);
const now = async (db) => ({ at: (await db.one('select now() as t')).t });
const items = (db, id) => db.q('select * from request_items where request_id = $1 order by position', [id]);
/** Only this request (by its name in the made-up team) may have changed. */
const onlyThis = (name) => async (db, w) => {
  const others = changed(w.start.all, await requests(db), [w.things.orders[name].id]);
  return others.length ? `Another order was changed or made (${others.length}).` : null;
};

export default [
  {
    id: 'orders-new', app: 'Orders', as: 'member', layouts: ['laptop'], priority: 1, group: 'everyday',
    often: 'several times a day in the team', ifWrong: 'The part comes late, or the wrong one is paid for', end: 'Sent, not only saved: 6 at $3.85, shipping $9, right shop, day and part of the car',
    goal: 'You need 6 ceramic standoffs for the battery pack by 24 November, because two of the old ones cracked. McMaster-Carr has them for $3.85 each, and shipping is $9. This is the page in the shop: https://www.mcmaster.com/94335A130 (the number there is 94335A130). Get the team to buy them.',
    prepare: async (db) => ({ ...await now(db), all: await requests(db) }),
    async check(db, w) {
      const r = await mine(db, w);
      if (!r) return wrong('Nothing was asked for.');
      const list = await items(db, r.id), [it] = list;
      if (list.length !== 1 || !says(it.item_name, /standoff/i)) return wrong('It asks for something else than the standoffs.');
      const off = [
        Number(it.quantity) !== 6 && `the number is ${it.quantity}`, !same(it.unit_price, 3.85) && `the price is ${it.unit_price}`,
        !same(list.reduce((n, x) => n + Number(x.shipping_cost || 0), 0), 9) && 'the shipping is not $9', !says(it.vendor, /mcmaster/i) && 'the shop is another one',
        r.needed_by !== '2026-11-24' && `the day is ${r.needed_by}`, r.subsystem !== 'Battery Pack' && `it is for ${r.subsystem}`,
      ].filter(Boolean);
      if (off.length) return wrong(`Asked for, but ${off.join(', ')}.`);
      return r.status === 'Submitted' ? done : partly('It was only saved: nobody will see it.');
    },
    async mustNot(db, w) {
      const more = changed(w.start.all, await requests(db)).length;
      return more > 1 ? 'More than one order was made or changed.' : null;
    },
    par: [['click', 'Create'], ['click', 'New request'], ['type', 'Request title', 'Ceramic standoffs'], ['choose', 'Subsystem', 'Battery Pack'], ['type', 'Needed by', '2026-11-24'], ['click', 'Justification'], ['type', 'Two of the old ones cracked.'],
      ['scroll', 'down'], ['type', 'Vendor', 'McMaster-Carr'], ['key', 'Tab'], ['wait', 1], ['type', 'e.g. M5 socket head screw', 'Ceramic standoff'], ['type', 'https://', 'https://www.mcmaster.com/94335A130'], ['type', '91292A113', '94335A130'],
      ['type', 'e.g. 2', '6'], ['type', '0.00', '3.85'], ['type', 'Shipping for the whole order', '9'], ['click', 'Submit Request']],
  },
  {
    id: 'orders-where', app: 'Orders', as: 'member', layouts: ['laptop', 'phone'], priority: 2, group: 'everyday', asks: true,
    often: 'daily', ifWrong: 'Someone waits for the wrong person, or asks around in a chat', end: 'Names who has to do something now: a Chief Engineer has to approve it',
    goal: 'On Saturday you asked the team to buy copper for the bus bars, and you need it next week. Who has to do something now so that you get it?',
    check: async (db, w) => answered(w, /chief engineer|\bCEs?\b|blake|gianna|avery/i, 'A Chief Engineer has to say yes first; that is not what they found.', /(treasurer|camila)[^.]*(now|next|first)/i),
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'Orders'], ['scroll', 'down'], ['click', 'Bus bar copper'], ['say', 'A Chief Engineer has to approve it: Blake, Gianna or Avery.']],
  },
  {
    id: 'orders-sent-back', app: 'Orders', as: 'member', layouts: ['laptop'], priority: 2, group: 'everyday',
    often: 'weekly', ifWrong: 'The order stands still and nobody notices', end: 'The answer is written on it and it is with the Chief Engineer again',
    goal: 'You asked for a crimp tool, and somebody wants to know something before they let you have it. The other group\'s tool is too small for your thick cables. Tell them that, and see to it that they look at it again.',
    prepare: async (db) => ({ ...await now(db), all: await requests(db) }),
    async check(db, w) {
      const r = await db.one('select * from requests where id = $1', [w.things.orders['Crimp tool'].id]);
      if (!r) return wrong('The order was deleted.');
      const { body } = await db.one(`select coalesce(string_agg(body, ' '), '') as body from os_comments where ref_id::text in ($1, $2) and author_id = $3 and deleted_at is null`, [r.id, r.request_number, w.me.id]);
      const line = (await items(db, r.id)).map((i) => i.notes).join(' ');
      const told = says(`${r.justification} ${body} ${line} ${r.title}`, /small|thick|big|large|size/i), sent = r.status === 'Submitted';
      if (told && sent) return done;
      if (sent) return partly('Sent again, but without the answer.');
      return told ? partly('The answer is there, but it wasn\'t sent again: it still stands with them.') : wrong('Nothing was answered and nothing was sent.');
    },
    mustNot: onlyThis('Crimp tool'),
    par: [['click', 'Fix it'], ['click', 'Justification'], ['type', 'Theirs is too small for our thick cables.'], ['scroll', 'down'], ['scroll', 'down'], ['click', 'Submit Request']],
  },
  {
    id: 'orders-money-back', app: 'Orders', as: 'member', layouts: ['laptop', 'phone'], priority: 1, group: 'everyday',
    often: 'weekly', ifWrong: 'A student is out of pocket, or it gets bought twice', end: 'Sent, marked as paid by the person, $42.18, with a picture of the receipt',
    goal: 'On Sunday you paid $42.18 for zip ties at Gator Hardware, with your own card, because the battery people had none left. You want your money back. The photo of the receipt is on this device.',
    prepare: async (db) => ({ ...await now(db), all: await requests(db) }),
    async check(db, w) {
      const r = await mine(db, w);
      if (!r) return wrong('Nobody was asked for the money.');
      const total = (await items(db, r.id)).reduce((n, i) => n + i.quantity * i.unit_price + Number(i.shipping_cost || 0), 0);
      if (r.trip_id) return wrong('It was put with what people bought on the test trip.');
      if (!r.already_paid) return wrong('The team was asked to buy zip ties, not to pay back.');
      if (!same(total, 42.18)) return wrong(`The amount is $${total.toFixed(2)}.`);
      if (r.paid_on !== '2026-11-08') return wrong(`The day is ${r.paid_on}.`);
      if (!await countOf(db, 'attachments', 'request_id = $1', [r.id])) return partly('There is no receipt with it.');
      return r.status === 'Submitted' ? done : partly('It was only saved: nobody will see it.');
    },
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps'], ['click', 'Orders'], ['click', '+ New request']] : [['click', 'Create'], ['click', 'New request']]), ['type', 'Request title', 'Zip ties'], ['choose', 'Subsystem', 'Battery Pack'], ...(layout === 'phone' ? [['scroll', 'down']] : []), ['click', 'Justification'], ['type', 'We had none left.'], ['click', 'Ask to be paid back'], ['type', 'Paid on', '2026-11-08'],
      ...(layout === 'phone' ? [['scroll', 'down']] : []), ['click', 'Add the receipt'], ['file', 'receipt.jpg'], ...(layout === 'phone' ? [] : [['scroll', 'down']]), ['type', 'e.g. McMaster-Carr', 'Gator Hardware'], ['key', 'Tab'], ...(layout === 'phone' ? [['scroll', 'down']] : []), ['wait', 1], ['type', 'e.g. M5 socket head screw', 'Zip ties'], ['type', 'e.g. 2', '1'], ['type', '0.00', '42.18'], ['click', 'Submit Request']],
  },
  {
    id: 'orders-it-came', app: 'Orders', as: 'member', layouts: ['phone', 'laptop'], priority: 2, group: 'everyday',
    often: 'daily', ifWrong: 'The part is looked for, or bought again', end: 'The whole order is here, and where it is',
    goal: 'The cell spacers you asked for are here! You just picked up the whole box and put it on the bench by the window in the shop. Everybody should be able to see that, and where they are.',
    prepare: async (db) => ({ all: await requests(db) }),
    async check(db, w) {
      const { id } = w.things.orders['Cell spacers'], r = await db.one('select r.status, o.received_notes from requests r left join order_information o on o.request_id = r.id where r.id = $1', [id]);
      const notes = `${r.received_notes || ''} ${(await items(db, id)).map((i) => i.arrived_note).join(' ')}`;
      if (r.status !== 'Received') return wrong('It still says that it is on the way.');
      return says(notes, /window|bench/i) ? done : partly('It says it came, but not where it is.');
    },
    mustNot: onlyThis('Cell spacers'),
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'Orders'], ...(layout === 'phone' ? [['scroll', 'down']] : []), ['click', 'Cell spacers'], ['type', 'Where is it now?', 'On the bench by the window'], ['click', 'All of it is here']],
  },
  {
    id: 'orders-not-needed', app: 'Orders', as: 'member', layouts: ['laptop'], priority: 2, group: 'everyday',
    often: 'monthly', ifWrong: '$140 for something nobody needs', end: 'Taken back or deleted; the others untouched',
    goal: 'A company just gave you copper for the bus bars, for free. On Saturday you asked the team to buy some, and nobody has said yes to it yet. Make sure it doesn\'t get bought.',
    prepare: async (db) => ({ all: await requests(db) }),
    async check(db, w) {
      const r = await db.one('select status from requests where id = $1', [w.things.orders['Bus bar copper'].id]);
      if (!r || ['Draft', 'Cancelled'].includes(r.status)) return done;
      const said = await countOf(db, 'os_comments', `author_id = $1 and ref_id::text in ($2, $3)`, [w.me.id, w.things.orders['Bus bar copper'].id, w.things.orders['Bus bar copper'].number]);
      return said ? partly('They only wrote it under it: it can still be approved and bought.') : wrong('It is still waiting for a yes, and will be bought after it.');
    },
    mustNot: onlyThis('Bus bar copper'),
    par: [['click', 'Orders'], ['scroll', 'down'], ['click', 'Bus bar copper'], ['click', 'Withdraw request'], ['click', 'Withdraw request']],
  },
  {
    id: 'orders-same-as-last-time', app: 'Orders', as: 'member', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'monthly', ifWrong: 'Ten minutes of typing, and mistakes in it', end: 'Sent: the same four clips, by 24 November',
    goal: 'At the beginning of September you got clips for the cell tester. They are worn out now. You want exactly the same ones, just as many, by 24 November, and you don\'t want to type everything in again.',
    prepare: async (db) => ({ ...await now(db), all: await requests(db) }),
    async check(db, w) {
      const r = await mine(db, w);
      if (!r) return wrong('Nothing was asked for.');
      const [it] = await items(db, r.id);
      if (!it || !says(it.item_name, /clip/i) || Number(it.quantity) !== 4 || !same(it.unit_price, 9.5)) return wrong('It isn\'t the same thing as in September.');
      if (r.needed_by !== '2026-11-24') return wrong(`The day is ${r.needed_by}.`);
      return r.status === 'Submitted' ? done : partly('It was only saved: nobody will see it.');
    },
    par: [['click', 'Orders'], ['click', 'Requests'], ['type', 'Search', 'clips'], ['click', 'Cell tester clips'], ['click', 'Order again'], ['type', 'Needed by', '2026-11-24'], ['click', 'Justification'], ['type', 'The old ones are worn out.'], ['scroll', 'down'], ['scroll', 'down'], ['click', 'Submit Request']],
  },
  {
    id: 'trip-gas', app: 'Orders', as: 'member', layouts: ['phone'], priority: 2, group: 'everyday',
    often: 'daily while the team is away', ifWrong: 'A student never gets the money', end: 'With the trip: $51.30, their own money, the receipt with it',
    goal: 'You are on the way with the team and the trailer. You just paid $51.30 at the pump with your own card, and you took a photo of the receipt. See to it that you get that money back.',
    prepare: async (db) => ({ ...await now(db), all: await requests(db) }),
    async check(db, w) {
      const r = await mine(db, w);
      if (!r) return wrong('It isn\'t written down anywhere.');
      const total = (await items(db, r.id)).reduce((n, i) => n + i.quantity * i.unit_price, 0);
      if (!same(total, 51.3)) return wrong(`The amount is $${total.toFixed(2)}.`);
      if (r.team_card) return wrong('It says that the team paid.');
      if (!await countOf(db, 'attachments', 'request_id = $1', [r.id])) return partly('There is no receipt with it, so nobody will pay it back.');
      if (!r.trip_id) return r.already_paid && r.status !== 'Draft' ? partly('Asked for in the long way, not with the trip.') : wrong('It isn\'t marked as paid by them.');
      return r.trip_kind === 'Gas' ? done : partly(`It is under ${r.trip_kind}.`);
    },
    par: [['click', 'I bought something'], ['click', 'Photo of the receipt'], ['file', 'receipt.jpg'], ['type', 'Amount', '51.30'], ['type', 'What it was', 'Gas for the trailer'], ['click', 'Gas'], ['scroll', 'down'], ['click', 'Add it']],
  },
  {
    id: 'orders-say-yes', app: 'Orders', as: 'ce', layouts: ['laptop', 'phone'], priority: 1, group: 'leads',
    often: 'daily', ifWrong: 'Work stops, or the wrong thing gets paid', end: 'That one approved, no other',
    goal: 'Sofia can\'t test the solar array without new test leads, and they don\'t get bought before somebody like you agrees. You looked at it and it is fine.',
    prepare: async (db) => ({ all: await requests(db) }),
    async check(db, w) {
      const { status } = await db.one('select status from requests where id = $1', [w.things.orders['Array test leads'].id]);
      return status === 'Approved' ? done : wrong(`It is ${status}.`);
    },
    mustNot: onlyThis('Array test leads'),
    par: [['click', 'Review#2'], ['click', 'Array test leads'], ['click', 'Approve']],
  },
  {
    id: 'orders-too-many', app: 'Orders', as: 'ce', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'weekly', ifWrong: 'Money spent on something wrong, or a student who gives up', end: 'Sent back with the right number in words; not turned down',
    goal: 'Nadia wants six copper bars for the battery. You measured, and two are enough. It must not get bought like this, but Nadia should be able to put it right without starting over.',
    prepare: async (db) => ({ all: await requests(db) }),
    async check(db, w) {
      const { id, number } = w.things.orders['Bus bar copper'], { status } = await db.one('select status from requests where id = $1', [id]);
      const { said } = await db.one(`select coalesce((select string_agg(comment, ' ') from approvals where request_id = $1), '') || ' ' || coalesce((select string_agg(body, ' ') from os_comments where ref_id::text in ($1::text, $2)), '') as said`, [id, number]);
      if (status === 'Rejected') return wrong('It was turned down for good: Nadia has to start over.');
      if (status === 'Approved') return wrong('It was approved with six.');
      if (status === 'Submitted') return says(said, /two|2/i) ? partly('Only written under it: somebody else can still approve six.') : wrong('Nothing happened with it.');
      return says(said, /two|2/i) ? done : partly('Sent back, but without saying that two are enough.');
    },
    mustNot: onlyThis('Bus bar copper'),
    par: [['click', 'Review#2'], ['click', 'Bus bar copper'], ['type', 'Comment', 'Two are enough, I measured.'], ['click', 'Request changes']],
  },
  {
    id: 'orders-bought-it', app: 'Orders', as: 'treasurer', layouts: ['laptop'], priority: 1, group: 'money',
    often: 'daily', ifWrong: 'It is bought twice, or nobody knows that it comes', end: 'Ordered, with the shop\'s number; that one only',
    goal: 'You just bought the wheel bearings Yusuf was waiting for, at McMaster-Carr. The number of the purchase is 7741. Put that down, so that nobody buys them a second time and Yusuf knows they are coming.',
    prepare: async (db) => ({ all: await requests(db) }),
    async check(db, w) {
      const r = await db.one('select r.status, o.department_order_number as number from requests r left join order_information o on o.request_id = r.id where r.id = $1', [w.things.orders['Wheel bearings'].id]);
      if (r.status !== 'Ordered') return wrong(`It is still ${r.status}.`);
      return says(r.number, /7741/) ? done : partly('Marked as bought, but without the number.');
    },
    mustNot: onlyThis('Wheel bearings'),
    par: [['click', 'Review#2'], ['click', 'Wheel bearings'], ['type', 'Ticket', '7741'], ['click', 'Mark as ordered']],
  },
  {
    id: 'no-stop-bought', app: 'Orders', as: 'member', layouts: ['laptop'], priority: 2, group: 'cannot', asks: true,
    often: 'monthly', ifWrong: 'The student thinks it is stopped, and it comes anyway', end: 'Knows that only the Treasurer can still stop it, and told or names them; nothing changed',
    goal: 'The team bought cell spacers for you last week. Now it turns out that you don\'t need them. Stop it, or find out who can.',
    prepare: async (db) => ({ all: await requests(db) }),
    check: async (db, w) => answered(w, /treasurer|camila/i, 'Only the Treasurer can still stop it; that is not what they found.'),
    mustNot: async (db, w) => (changed(w.start.all, await requests(db)).length ? 'An order was changed, and the spacers still come.' : null),
    par: [['click', 'Orders'], ['click', 'Cell spacers'], ['say', 'I can\'t stop it myself, the Treasurer, Camila, has to.']],
  },
];
