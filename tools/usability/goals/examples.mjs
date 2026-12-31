/** One goal in each of six apps. They prove that the hands work everywhere; the goals of a real run are in the files beside this one. */
export default [{
  id: 'try-orders-draft', app: 'Orders', as: 'member', layouts: ['laptop', 'phone'], priority: 3,
  goal: 'Some days ago you began to ask for spare 100 A fuses, but you never sent it. The team needs them now: send it off so that somebody can say yes to it.',
  async check(db, w) {
    const { status } = await db.one('select status from requests where id = $1', [w.things.orders['Spare fuses'].id]);
    return status === 'Draft' ? { result: 'wrong', why: 'It is still a draft: nobody will see it.' } : { result: 'done' };
  },
  par: ({ layout }) => [...(layout === 'phone' ? [['scroll', 'down']] : []), ['click', 'Finish it'], ['click', 'Submit request']],
}, {
  id: 'try-workbench-step', app: 'Workbench', as: 'member', layouts: ['laptop'], priority: 3,
  goal: 'You are drawing the bus bars for the battery pack. You have just added the bolt sizes to the drawing. Tick that off, so the others can see how far you are.',
  async check(db, w) {
    const steps = await db.q('select text, done from pm_checklist where item_id = $1 order by sort', [w.things.items['Draw the bus bars'].id]);
    if (!steps.find((s) => /bolt sizes/.test(s.text)).done) return { result: 'wrong', why: 'The step "Add the bolt sizes" is not ticked.' };
    return steps.find((s) => /check it/.test(s.text)).done ? { result: 'wrong', why: 'The last step is ticked too, and that has not been done.' } : { result: 'done' };
  },
  par: [['click', 'Draw the bus bars'], ['click', 'Add the bolt sizes']],
}, {
  id: 'try-events-coming', app: 'Events', as: 'member', layouts: ['laptop', 'phone'], priority: 3,
  goal: 'You would like to be at the meeting of the whole team this Thursday evening. Let them know that you will be there.',
  async check(db, w) {
    const mine = await db.one('select answer from ev_rsvps where event_id = $1 and user_id = $2', [w.things.events['General meeting, November'].id, w.me.id]);
    if (!mine) return { result: 'wrong', why: 'No answer for the meeting on Thursday.' };
    return mine.answer === 'yes' ? { result: 'done' } : { result: 'wrong', why: `The answer is "${mine.answer}".` };
  },
  async mustNot(db, w) {
    const others = await db.q('select e.title from ev_rsvps r join ev_events e on e.id = r.event_id where r.user_id = $1 and e.id <> $2', [w.me.id, w.things.events['General meeting, November'].id]);
    return others.length ? `They also answered for ${others.map((e) => e.title).join(', ')}.` : null;
  },
  par: ({ layout }) => (layout === 'phone' ? [['scroll', 'down'], ['scroll', 'down'], ['click', "I'm coming"]] : [['click', "I'm coming"]]),
}, {
  id: 'try-finances-purchase', app: 'Finances', as: 'treasurer', layouts: ['desktop'], priority: 3,
  goal: 'Yesterday you paid $96.50 for renting a trailer, with the team\'s money. Nobody had asked for it first. Write it into the books, under travel.',
  async check(db) {
    const p = await db.one(`select * from finance_purchases where amount = 96.5 order by created_at desc limit 1`);
    if (!p) return { result: 'wrong', why: 'Nothing for $96.50 is in the books.' };
    if (!/trailer/i.test(p.description)) return { result: 'partly', why: 'It does not say what it was for.' };
    if (p.category !== 'Travel') return { result: 'partly', why: `It is under "${p.category || 'nothing'}", not under Travel.` };
    return p.purchased_on === '2026-11-09' ? { result: 'done' } : { result: 'partly', why: `The day is ${p.purchased_on || 'missing'}, not yesterday.` };
  },
  par: [['click', 'Finances'], ['click', 'Add a purchase'], ['type', 'What was bought', 'Trailer rental'], ['type', 'Cost', '96.50'], ['type', 'Date', '2026-11-09'], ['type', 'Category', 'Travel'], ['click', 'Add it']],
}, {
  id: 'try-inventory-take', app: 'Inventory', as: 'member', layouts: ['laptop', 'phone'], priority: 3,
  goal: 'You just took 2 rolls of the brown Kapton tape out of the cabinet for the battery pack. Make sure the count of what is left is right.',
  async check(db, w) {
    const { left } = await db.one('select coalesce(sum(qty), 0)::float as left from inventory_stock where item_id = $1', [w.things.parts['Kapton tape 1 inch'].id]);
    return left === 5 ? { result: 'done' } : { result: 'wrong', why: `The site says ${left} are left; it should be 5.` };
  },
  par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Apps']] : []), ['click', 'Inventory'], ['type', 'Find something', 'kapton'], ['click', '− Used 1'], ['click', '− Used 1']],
}, {
  id: 'try-account-name', app: 'My account', as: 'newMember', layouts: ['laptop', 'phone'], priority: 3,
  goal: 'Everybody calls you Zee, not Zara. You want the others on the team to see your name as Zee Zielinski.',
  async check(db, w) {
    const { full_name: name } = await db.one('select full_name from profiles where id = $1', [w.me.id]);
    return name === 'Zee Zielinski' ? { result: 'done' } : { result: 'wrong', why: `The name is ${name}.` };
  },
  par: ({ layout }) => [...(layout === 'phone' ? [['click', 'Me']] : [['click', 'Zara Zielinski'], ['click', 'My account']]), ['type', 'Name', 'Zee Zielinski'], ['click', 'Save']],
}];
