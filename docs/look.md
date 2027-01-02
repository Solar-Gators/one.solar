# The parts pages are drawn with

One file of functions, [`shared/look.js`](../shared/look.js), and one block of styles, the last in
[`shared/onesolar.css`](../shared/onesolar.css). They work in every app, light and dark. No page makes its own version. Each function gives
back HTML and makes the text passed in safe; a part named `…Html` goes in as it is.

| What | Call |
| --- | --- |
| **Date**: "5 days late", "Today", "In 3 days" (amber), "In 6 days", "Jan 14" | `dateChip(date, { done, what: 'Due' })`. `done`: finished, so only the date |
| The same without the chip | `dateWords(date, { done })` → `{ text, tone: 'late' / 'soon' / '' }`; `daysTo(date)`; `teamToday()` |
| **A day as a page of a calendar**, before an event | `calendarTile(date, { size: 'sm' / 'md' / 'lg' })`. Screen readers hear the whole date |
| **An app's emoji**, before its name | `appTitle('events', 'My schedule')` inside the `<h1>` of a page that is in the app's menu; `appIcon(id)` (or `appIcon(card)`) in a list of apps; `appEmoji(id)` for only the character. All in `shared/icons.js`. A record, a form or a message keeps its plain title |
| **What comes first** (Home, My work, Inbox) | `rows.sort(firstUp((r) => ({ due, holds, blocked })))` |
| **Kind**: an icon in a tinted square | `kindTile('request', { size: 'sm' / 'md' / 'lg', name })`. `name: ''` where the words stand beside it |
| A Workbench kind of work | `kindTile(workKind(type), { name: type.name })` |
| **A company** (vendor, sponsor, funding source): its logo or icon, else two letters on white | `vendorTile('Volt Hut', { size, name })`. `name: ''` where the name stands beside it. Logos come from [`shared/logos.js`](../shared/logos.js), on every page of the Orders code; Home keeps letters |
| The same **in a list or a line, with its name** | `companyName(name)`, or `companyName(name, linkHtml)`. `tests/logoPlaces.test.mjs` fails when a page writes a vendor, sponsor or funding source without one, and lists the places left out and why |
| **Names to pick from while typing**, with their logo | `suggestNames(input, { kinds: ['vendor'] })` in `orders/js/suggestNames.js` |
| **Status in a list** | `statusPill({ name, color, category, fill })`. In Workbench: `statusChip(status)`, which knows the fill |
| The shape alone, and how full each step is | `statusShape(fill, { size, name })`, or `statusMark(status)` for a Workbench status; `stepFills(steps)` |
| **The way something goes**, on its page | `stepPath(steps, nowId, { look: 'under' / 'line', label })`. A step: `{ id, name, category, subHtml, press, stopped }` |
| The same as a thin line, in a row | `track(done, of, { back, name })` |
| **Ring**, "2 of 4" | `ring(2, 4, { size, inside, what: 'steps' })` |
| **Bar** of several parts | `bar([{ n: 5, name: 'going', look: 'main' / 'soft' / 'wait' / 'rest' }])` |
| **Numbers with a label each**, instead of in a sentence | `figures([{ label, value, note, barHtml, lead: true }, …])`; `lead`: the one that matters most, the largest, first. `small: true` under a page's own large number |
| **The small card where you point** | `pointAt(['40% spent', '$7,250 free'], { side, color })` gives the attributes for any element ([`shared/point-card.js`](../shared/point-card.js)): mouse, Tab, touch and Escape work by themselves. `bar(parts, { point: true })` has one with its parts. Only what isn't on the page already |
| **What a request does to its budget** | `budgetBar(b, amount)`, and `budgetLeft(b, amount)` in a row, in `orders/js/budgetBar.js`. Only for people who may see Finances |
| **How much is left** | `levelBar(have, keep, { unit })`. Says Low or Out, and nothing when there is enough; `state` and `word` where the page has its own rule |
| **Face** | `face(name, { size: 'sm' / 'md' / 'lg' / 'xl', alone })`. `alone: false` where the name stands beside it |
| Nobody has it | `noOwner({ may })`, inside the button that chooses someone |
| **The one thing to do now** | `nextCard({ why, title, href, tileHtml, chipHtml, factsHtml, actionsHtml })` |
| **Something didn't load** | `loadError(err, 'your roles')` in `orders/js/tryAgain.js`, with Try again; `softReads()` in `orders/js/ui.js` for a page that opens without it. `errorBox` is only for saving |
| **Nothing here yet** | `emptyPage({ drawing: 'board' / 'box', icon, title, text, actionHtml, moreHtml })` |
| **Division**: its color | `loadDivisionColors(supabase)` once, then `divisionDot(id)`, or `data-division="<id>"` and `var(--ink)` in CSS (`.os-division-edge`) |
| The tone of a division, for a picture (0: none) | `await loadDivisionColors(supabase)`, then `divisionTone(idOrName)` gives 1 to 6: `var(--tone-4)`, or `.pie-4` in Finances |
| **Space**, wherever one is listed: its icon and name | In Workbench `spaceLink(b, space)`, or `spaceName(b, space)` inside another link (kit.js); in a form `spaceField`. In another app `await spaceNames(spaces)` (orders/js/spaceNames.js). Not on the Space's own pages, in a sentence or in an email |
| **Subsystem**: its icon in its division's color | `subsystemTile(subsystem, { size })`; `subsystemIcon(subsystem)` for the name alone |

## Rules
- **An app may have one picture of its own**, at the top of its first page: the car, the money flowing, the weeks, the shelves. It is made from the app's real data and
  you can press it. It is never only decoration, adds no color outside the palette, and never pushes the highlighted card off the first screen (1280×720 and 375×812). Everything
  below it (dates, statuses, buttons, lists) is shared, and so are the menu and the page's frame. An app that is simply a list needs no picture. No app has a color of its own.
- **Every app has its emoji**, the one on its home screen card (`icon` in `hub/apps.js`, or what an admin picked in Admin → Home screen), in the menu, beside its page titles, in search and wherever
  apps are listed. The name always stands beside it. Places that are not apps (Inbox, Today, My work, Help, Recently deleted) have a line icon; People has 🧑‍🤝‍🧑.
- **One orange button on a page.** Whatever has `data-next` holds it (`nextCard`, the top card of a Workbench item), at most once and only while there is something to do. Put `.btn-primary` in it: the
  top bar's button, Comment and every other orange button on the page turn white by themselves, and back when the card is gone. A highlighted card without an orange button (the three answers under "Are you coming?") leaves the
  top bar's button orange: white is only for when something orange is really on the page.
- **One list behind the top bar's button** (`CREATE` in `shared/frame.js`): every entry has an icon, a name and one line saying what it's for. An app with two or more things this person
  may make gets "+ New ▾" by itself; you only add the entry.
- **Silent when fine.** No "Good", "Medium", "Upcoming" or "0%". Red is late, blocked or out; amber is soon, waiting or low; green is finished.
- **Never color alone:** the word, icon or shape says it too.
- **One palette.** Groups of things (divisions, budget categories, event stats) use `--tone-1` to `--tone-6`; `--tone-0` is for the rest. Each
  has a dark partner. None is green or red, because those mean something (the owner chose UF orange and a yellow, 2026-12-29). They color a dot, an edge or an area; words stay dark
  or light ink, since the yellow can't be read as text; a yellow line on white has a thin darker edge (Events, People), but not a slice, a bar or a square (Finances).
- **A division's color** is chosen on the CE Scope Map, from those six. No page says which division has which. A division without one is
  slate. It is a dot, a thin edge or an icon's tint next to the name, or its part of a chart; never a button, a date or a status.
- **A path's steps** can be pressed only where the person may make that move now (`press`). The page decides that, and the click is on
  `[data-step]`; the database checks again. More than six steps show the one before, this one and the one after, with "step 3 of 9".
- **A new icon** goes in [`shared/icons.js`](../shared/icons.js); an icon a subsystem can have also goes in `SUBSYSTEM_ICONS`.
