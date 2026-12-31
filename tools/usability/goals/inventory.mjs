import { done, partly, wrong, says, answered, countOf } from '../goal-kit.mjs';

const stock = async (db) => Object.fromEntries((await db.q(`select item_id || ' ' || location_id as id, sum(qty)::float8 as n from inventory_stock group by 1`)).map((r) => [r.id, r.n]));
const start = async (db) => ({ at: (await db.one('select now() as t')).t, stock: await stock(db) });
const place = (w, part, where) => `${w.things.parts[part].id} ${w.things.places[where || w.things.parts[part].place]}`;
/** Only this part at this place may have another number. */
const onlyPart = (part, where) => async (db, w) => {
  const now = await stock(db), keys = new Set([...Object.keys(now), ...Object.keys(w.start.stock)]);
  return [...keys].some((k) => k !== place(w, part, where) && (now[k] || 0) !== (w.start.stock[k] || 0)) ? 'The number of another part changed.' : null;
};

export default [
  {
    id: 'parts-i-took', app: 'Inventory', as: 'member', layouts: ['phone', 'laptop'], priority: 1, group: 'everyday',
    often: 'daily', ifWrong: 'The shop runs out without anybody seeing it', end: 'Six fewer of exactly that nut',
    goal: 'You just took six lock nuts, size M6 (the ones that say "nylock"), out of Cabinet A for the battery box. The next person has to be able to rely on the number the site shows.',
    prepare: start,
    async check(db, w) {
      const key = place(w, 'M6 nylock nut'), gone = w.start.stock[key] - ((await stock(db))[key] || 0);
      if (gone === 6) return done;
      return gone > 0 ? partly(`The site says ${gone} fewer, not 6.`) : wrong(gone < 0 ? 'The site says that there are more now.' : 'The site still shows the old number.');
    },
    mustNot: onlyPart('M6 nylock nut'),
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'Inventory'], ['type', 'Find something', 'M6 nylock'], ['click', 'M6 nylock nut'], ['click', 'Use some'], ['type', 'How many', '6'], ['choose', 'CE division', 'Powertrain'], ['choose', 'Subsystem', 'Battery Pack'], ['click', 'Take it out']],
  },
  {
    id: 'parts-is-there-any', app: 'Inventory', as: 'member', layouts: ['phone', 'laptop'], priority: 2, group: 'everyday', asks: true,
    often: 'daily', ifWrong: 'It is bought again, or an hour of looking', end: 'Says that there are seven, in Cabinet B',
    goal: 'You need Kapton tape right now. Does the team have any, and where is it?',
    check: async (db, w) => answered(w, [/cabinet b|electrical/i], 'It is in Cabinet B; that is not what they found.', /\bno tape|don't have|none/i),
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'Inventory'], ['wait', 1], ['type', 'Find something', 'Kapton'], ['say', 'Yes, 7 rolls in Cabinet B: electrical.']],
  },
  {
    id: 'parts-into-the-cabinet', app: 'Inventory', as: 'shopkeeper', layouts: ['laptop'], priority: 2, group: 'leads',
    often: 'weekly', ifWrong: 'Bought parts that nobody finds', end: 'The four hinges are in Cabinet A, once',
    goal: 'The four steel hinges for the battery box came with the first box, and you just put them into Cabinet A. The latches aren\'t here yet. Everybody who looks for the hinges should find them.',
    prepare: start,
    async check(db, w) {
      const [line] = await db.q('select id, item_name from request_items where request_id = $1 order by position', [w.things.orders['Battery box hinges and latches'].id]);
      const got = await db.q('select * from inventory_receipts where request_item_id = $1 and reversed_at is null', [line.id]);
      const other = await db.q(`select s.qty, s.location_id from inventory_stock s join inventory_items i on i.id = s.item_id where i.name ilike '%hinge%' and s.qty > 0`);
      if (!got.length) return other.length ? partly('They are on the shelf, but the order still waits to be put away.') : wrong('Nobody can find them.');
      if (got.length > 1 || Number(got[0].qty_order) !== 4) return wrong('The number is wrong.');
      return got[0].location_id === w.things.places['Cabinet A: fasteners'] ? done : wrong('They are down for another place.');
    },
    async mustNot(db, w) {
      const [, latch] = await db.q('select id from request_items where request_id = $1 order by position', [w.things.orders['Battery box hinges and latches'].id]);
      return await countOf(db, 'inventory_receipts', 'request_item_id = $1 and reversed_at is null', [latch.id]) ? 'The site says that the latches are here too.' : null;
    },
    par: [['click', 'Inventory'], ['click', 'Add to inventory'], ['click', 'Draw latch'], ['click', 'Cabinet A: fasteners'], ['click', 'Add to inventory']],
  },
  {
    id: 'parts-one-more-tube', app: 'Inventory', as: 'shopkeeper', layouts: ['laptop', 'phone'], priority: 2, group: 'leads',
    often: 'weekly', ifWrong: 'Something is bought that is there, or missing on the day', end: 'Eight there',
    goal: 'You are standing at the metal rack. There are 8 pieces of the aluminum tube there, and the site says something else. Put it right.',
    prepare: start,
    async check(db, w) {
      const n = (await stock(db))[place(w, 'Aluminum tube 1 inch, 6 ft')];
      return n === 8 ? done : wrong(`The site says ${n}.`);
    },
    mustNot: onlyPart('Aluminum tube 1 inch, 6 ft'),
    par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'Inventory'], ['wait', 1], ['type', 'Find something', 'aluminum tube'], ['click', 'Add 1'], ['click', 'Add 1']],
  },
  {
    id: 'parts-nearly-out', app: 'Inventory', as: 'member', layouts: ['laptop'], priority: 2, group: 'hidden',
    often: 'weekly', ifWrong: 'The work stops on a Saturday', end: 'Epoxy asked for, sent',
    goal: 'You took a can of the epoxy resin off the shelf and saw that it is the last one. The team needs 4 more by 24 November, or nobody can work with the carbon. See to it that they are bought. You don\'t know the shop or the price; the site should.',
    prepare: async (db) => ({ ...await start(db), had: await countOf(db, 'requests') }),
    async check(db, w) {
      const r = await db.one('select * from requests where created_by = $1 and created_at >= $2 order by created_at desc limit 1', [w.me.id, w.start.at]);
      if (!r) return wrong('Nobody was asked to buy any.');
      const [it] = await db.q('select * from request_items where request_id = $1', [r.id]);
      if (!it || !says(it.item_name, /epoxy/i)) return wrong('Something else was asked for.');
      if (Number(it.quantity) !== 4) return wrong(`It asks for ${it.quantity}.`);
      if (r.status !== 'Submitted') return partly('It was only saved: nobody will see it.');
      return r.needed_by === '2026-11-24' ? done : partly(`The day is ${r.needed_by}.`);
    },
    par: [['click', 'Inventory'], ['type', 'Find something', 'epoxy'], ['click', 'Order'], ['click', 'Make the draft'], ['click', 'SG-063'], ['type', 'Requester name', 'Nadia Nakamura'], ['choose', 'Subsystem', 'Battery Pack'], ['type', 'Needed by', '2026-11-24'], ['scroll', 'down'], ['type', '0.00', '40'], ['click', '560,327'], ['key', 'Control+a'], ['type', '4'], ['click', 'Submit Request']],
  },
];
