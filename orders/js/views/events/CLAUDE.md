# Events: file map and traps

Usage and how it's built: [docs/events.md](../../../../docs/events.md). Database:
[events.md](../../../../docs/reference/schema/events.md). Look: [ui-standards.md](../../../../docs/design/ui-standards.md).

| File | What it is |
| --- | --- |
| `home.js`, `list.js` | My schedule; all events |
| `weeks.js` | My schedule's next three weeks: how each day is drawn and pressed (which day holds what: `events/weeks.js`) |
| `row.js` | What an event looks like in a list and at the top of its page: calendar page, kind, time, place |
| `event.js`, `form.js`, `checkin.js` | One event and its attendance list; making one; the rotating QR code |
| `poll.js` | "Find a time" |
| `schedule.js` | Shift schedules |
| `stats.js` | Who came to what |
| `dates.js` | Team dates: the list, the first list, the days of a new season, one date (also in the panel); which row goes where: `events/dates.js` |
| `setup.js` | Categories, saved questions, lists of people |
| `linkbox.js` | "Anyone on the team with the link" |
| `lessons.js` | "What should we do differently next time?": the box on a past event, the last answers in the form |
| `agreed.js`, `dayRows.js` | "What we agreed": work and decisions typed in a meeting; how a line of work looks on an event |
| `jobs.js` | "Jobs for this day" on a workday, and "Jobs for today" after check-in |
| `calendar.js` | "Add to calendar": the pop-up |
| `join.js` | "Join on Teams": the button and link, and the form's box (153) |
| `people.js`, `pickers.js` | Picking people (`peoplePicker`, `personSelect`), and who's invited: use these in any form |
| `kept.js` | What was typed in a form, back after a reload |
| `kit.js` | Shared: the team, categories; dialogs come from Workbench's `kit.js` |

No page, tested in Node, in `orders/js/events/`: `core.js`, `stats.js`, `slots.js` (poll grid, time zones), `shifts.js`
(coverage, repeats, suggestions), `ics.js` (calendar file), `teams.js` (which Teams addresses count, when Join shows),
`lessons.js` (which past answers to show), `weeks.js` (the next three weeks), `pictures.js` (a category's picture). `api.js` there holds every read and database call (`ev.…`).

## Traps
- **A shift is an event** (`ev_events.kind = 'shift'`). Anything that lists events has to decide whether shifts belong.
- **Times** are stored as moments. Polls and schedules each have their own time zone (`tz`); use the helpers in `slots.js`,
  and test around the clock change.
- **Who's invited** is a rule (divisions, positions, people) worked out into `ev_invitees`. `ev_sync` brings the lists up to date when
  Events opens (at most every 5 minutes), so someone who just joined a division may not be on one yet.
- **Secrets** (`ev_secrets`, `ev_links`) are readable by nobody. Never add them to a policy or a result.
- **The last place on a shift** is protected by a row lock in the database, not by the page.
