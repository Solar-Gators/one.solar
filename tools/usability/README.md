# First-time users: the usability test

Inexpensive AI testers use one.solar the way somebody does who has never seen it: they get a goal in everyday words, a picture of the
screen, and hands. What they managed is read from the database afterwards, not from what they say. Nothing here touches the live site.

How to run it: [the skill](../../.claude/skills/usability-test/SKILL.md). This page says how the parts look, for whoever writes goals or changes a part.

| File | What it is |
| --- | --- |
| `world.mjs` | The made-up team, on Tuesday 10 November 2026 at 10:05 in the morning. Every tester starts from a fresh copy. |
| `goals.mjs`, `goals/*.mjs` | The goals: one file per app (`orders.mjs`, `workbench.mjs`, …), each a list. |
| `hands.mjs` | What a tester can do and see. The par scripts use the same hands. |
| `run.mjs` | `prepare`, `serve`, `par`, `check`, `measure`, `replay`, `report`, `baseline`. |
| `screen.mjs`, `faults.mjs` | What can be seen on the screen now; what is too small, nameless or hard to read. |
| `results.mjs` | Counting, signs, comparison with the last run, the report. |
| `prompt.md`, `people.mjs` | What a tester is told, and what kind of person they are. |
| `only-hands.mjs` | Stands before a tester's tools: only the hands and their pictures go through. |
| `baseline.json` | The last accepted result, to compare with. Made-up data only. |

## A goal

```js
export default [{
  id: 'orders-money-back',            // small letters, digits, hyphens; never changes, the comparison uses it
  app: 'Orders',                      // a name from APPS in goals.mjs
  as: 'member',                       // who they are: a key of PEOPLE in world.mjs, or 'nobody' (signed out)
  layouts: ['laptop', 'phone'],       // laptop 1280 x 800, desktop 1440 x 900, phone 390 x 844
  priority: 1,                        // 1 = in every run, 2 = when there is time, 3 = now and then
  goal: 'You paid $42 for zip ties yourself yesterday, at the hardware shop, and want the money back. You have a photo of the receipt.',
  persona: 'You are in a hurry between two classes.',   // optional: a sentence added to the persona

  // Optional. Changes this tester's copy before they start; what it returns is `w.start` in the checks.
  async prepare(db, w) { return { had: (await db.one('select count(*)::int as n from requests')).n }; },

  // Optional: where the tester's page opens, when that isn't the home screen (after `prepare`; a link they were sent, a code they scanned).
  // start: async (db, w) => '/events/#/events',
  // Optional: the goal is to find something out. The tester is told to end with the answer; the checks read it in w.said.
  // asks: true,

  // Did it work? Reads the database when they have stopped.
  async check(db, w) {
    const r = await db.one(`select * from requests where created_by = $1 and already_paid order by created_at desc limit 1`, [w.me.id]);
    if (!r) return { result: 'wrong', why: 'No request for money back was made.' };
    if (r.status === 'Draft') return { result: 'partly', why: 'It is still a draft: nobody will see it.' };
    return { result: 'done' };
  },

  // Optional: something that must not have happened. Words = it did (the result is then "wrong"); null = fine.
  async mustNot(db, w) { return null; },

  // The fewest steps of somebody who knows the site. Same words as a tester's commands. Proves that the goal can be reached.
  par: ({ layout }) => [['click', 'Orders'], ['click', 'New request'], ['type', 'Vendor', 'Hardware shop'], ['file', 'receipt.jpg']],
}];
```

- **The goal is in the person's own words.** Never use a word that is on a button, a menu or a page's title there, and never say where
  to look. "You want your money back", not "Make a purchase request".
- Everything they need to type must be in the goal (amounts, names, dates), so the check can look for it.
- `check` says `done`, `partly` (on the way, but the person would be wrong to think it is finished) or `wrong`; the last two with a
  `why` in plain words. Be as strict as real life: a wrong date is wrong, another title is fine.
- On the untouched copy (after `prepare`) `check` must not say `done`: `run.mjs par` tests that too.

**`db`** (the same in `prepare`, `check`, `mustNot`):
`db.q(sql, params)` → rows, `db.one(sql, params)` → the first row or undefined, both as the database's owner, so nothing is hidden.
`db.by('lead', 'pm_comment', …args)` calls a database function as that person, with its arguments in order (only in `prepare`).
Tables and functions: [docs/reference/schema](../../docs/reference/schema/README.md). `date` columns come as `'2026-11-10'`.

**`w`**: `w.me` (the person: `id`, `name`, `email`, `sub`, `division`, `roles`), `w.people.<key>` (the same for everybody), `w.things` (below),
`w.today` = `'2026-11-10'`, `w.start` (what `prepare` returned), `w.said` (their words at the end, `''` if none), `w.seen` (the addresses they
opened, in order). `now()` in the database is the pretend day, too.

## Steps in a par script
Steps point at things by their **visible words**: `'New'` finds the control that says exactly that, else one that starts with it, else one
that contains it. With several: `'New#2'` is the second from the top. A box is found by the words of its label.

| Step | What it does |
| --- | --- |
| `['click', 'New']` | Clicks (or taps). |
| `['type', 'Title', 'Bus bars']` | Clicks into the box, empties it, types. Dates as `'2026-11-14'`, times as `'18:30'`. `['type', 'more words']` types where the cursor is. |
| `['choose', 'Priority', 'High']` | Picks from a drop-down list of the browser's own. A list the site draws itself is clicked. |
| `['key', 'Enter']` | Also `Escape`, `Tab`, `ArrowDown`, `Control+k`, … |
| `['scroll', 'down']` | Most of a screen: `down`, `up`, `left`, `right`; `['scroll', 'down', 'words']` scrolls the list those words are in. |
| `['hover', 'words']` | Rests the mouse on it. |
| `['drag', 'words', 'other words']` | Drags one thing onto another. |
| `['file', 'receipt.jpg']` | Answers the computer's "choose a file" window. There are `receipt.jpg`, `photo.jpg`, `drawing.pdf`, `parts.csv` and `bracket.stl`. |
| `['answer', 'yes']` | Answers a question of the browser itself (rare). |
| `['back']`, `['tab', '1']`, `['wait', '2']`, `['look']` | The browser's back button; another tab; seconds; only look. |
| `['say', 'words']` | The last one, for a goal with `asks`: the answer. |

Things have to be on the screen: scroll to them first, as a person would. `look`, `wait` and `say` aren't counted.
Try one: `node tools/usability/run.mjs par orders-money-back` (`--layout phone`; `--show` prints what the hands see after each step;
`--stop 4` stops after four steps). It says `done`, or which step couldn't be done and what was on the screen.

## The team
`node tools/usability/world.mjs` prints everybody. All addresses end in `@practice.ufl.edu`.

| Key | Who |
| --- | --- |
| `member` | Nadia Nakamura, Battery Pack: orders in every state, work of her own (late, coming), a shift, always came to events |
| `newMember` | Zara Zielinski, Battery Pack: accepted yesterday, has one piece of work, nothing else |
| `member2` … `member12` | ordinary members of other subsystems (`member5` is on Battery Pack too) |
| `lead`, `leadChassis`, `leadArray`, `leadTelemetry`, `leadShell` | subsystem leads |
| `ce` (Powertrain and Electrical orders), `ceMech` (Aerostructures and Vehicle Dynamics orders) | Chief Engineers |
| `treasurer`, `president`, `sponsors` (Business Coordinator), `shopkeeper` (inventory manager), `admin` | one each |
| `guest`, `guest2` | signed up, wait to be let in |
| `alum` (approved), `alum2` (waits), `former` (left the team, can't be `as`) | not on the team |

**`w.things`**, by name (they are in `world.mjs`, search for the name there):
- `orders['Bus bar copper']` → `{ id, number, who, sub, total, status }`. Submitted: `Bus bar copper` (member), `Array test leads`, `Seat foam`, `Parking for test
  day` (paid by member10). Approved: `Wheel bearings`, `Pit display screen`. Ordered: `Brake lines`, `Cell spacers` (member). One of two things here:
  `Battery box hinges and latches` (member). Sent back: `Crimp tool` (member), `Coolant fittings`. Draft: `Spare fuses` (member). Turned down: `Folding
  table for the pit`. Paid back: `Ice and water for test day`. Called off: `Jack stands`. Plus 44 older ones with a number behind their name.
- `items['Draw the bus bars']` → `{ id, key, space, owner }`: Battery Pack has `Build pack number 2` with work under it (`Draw the bus bars` late with steps, `Weld modules 5 to 8`,
  `Test the fuse box at full load` blocked, `Weigh the finished pack` nobody's), `Clean up the welding corner` (nobody's), `Order spare cell holders` (newMember). Others: `Cut the floor
  tubes`, `Seat mounts`, `Array wiring, left side`, `Test the pit display`, `Sand the nose mold`, and about 55 small ones.
- `spaces['Battery Pack']` → `{ id, key, name }`, one per subsystem. `subsystems[name]`, `divisions[name]` → id.
- `events['Battery workday 3']` → `{ id, who, starts }`: coming `General meeting, November` (Thursday), `Battery workday 3` (Saturday), `Pizza night`, `Test day before
  Thanksgiving`; past, with who came: `General meeting, September`, `… October`, `Battery workday 1` and `2`, `First drive of the old car`.
- `poll` → `{ id, title, dates }` (the lead asks Battery Pack when; member hasn't answered). `shifts` → `{ id, title, list: { 'Monday evening': { event, role } } }`
  (Wednesday evening is full and member has it; Friday afternoon has one place left; Monday and Tuesday evening are empty).
- `parts['Kapton tape 1 inch']` → `{ id, place, qty }`; `places['Cabinet B: electrical']` → id. Below the limit: `Nickel strip 0.2 mm, 5 m roll`, `Epoxy resin, quart`, `Nitrile gloves, box`. None left: `14 AWG silicone wire, black`.
- `budgets` (by name, dollars), `funds` (`Student Government`, …) → id, `trip` (`Fall test trip`, on now).
- `sponsors['Osprey Energy']` → `{ id, stage, amount }` (follow-up is three days late); `Magnolia Plastics` has a promise that is late.
- `evals.member5.self` (sent, waits for `ce`), `evals.member3.review` (begun by `ce`), `evals.member2.self` (a draft).
- `needs['Battery cells']`, `needs['Somebody who knows brakes']`, `reunion` (alumni), `wiring` → `{ id, name }` (GatorWire).
- The CE Scope Map has the topics that come with the database (`select id, body ->> 'name' from scope_records where kind = 'topic'`).

Need something that isn't there? Add it in the goal's `prepare`. Add it to `world.mjs` only when several goals want it.
