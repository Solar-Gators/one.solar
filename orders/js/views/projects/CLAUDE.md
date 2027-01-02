# Workbench: file map and traps

People see "Workbench" and "Spaces"; the code, addresses (`/projects/`) and database (`pm_*`) still say projects. A Space
is a row in `pm_projects`, normally one per subsystem. How a Space works (kinds of work, statuses, fields, forms, rules)
is data edited in the pages, never code.

Usage: [docs/projects.md](../../../../docs/projects.md) (long: read only the section you need). Database:
[workbench.md](../../../../docs/reference/schema/workbench.md). Look: [ui-standards.md](../../../../docs/design/ui-standards.md).

## Pages
| File | What it is |
| --- | --- |
| `myWork.js`, `car.js` | My work: the first page; the 3D car, its divisions' garages and the Spaces at its top (the model itself: `orders/js/car/`, shared with PLM Vault) |
| `projects.js`, `project.js`, `overview.js` | The list of Spaces; one Space's top and tabs, which hands each tab a `scope`; its Overview |
| `item.js`, `itemFiles.js` | One item's page; its "Files & links" card (one box for links, folder paths, files and photos) |
| `list.js`, `board.js`, `backlog.js`, `calendar.js` | The same items, four ways (`backlog.js` is List → Backlog) |
| `request.js` | A request to a builder (Build): the card at the top of its page, with its picture, its steps, where it is and what to press |
| `card.js` | One card on a board, also a request to a builder's; what a board reads once for all its cards (names of what they wait on, pictures) |
| `itemTop.js` | The top of an item's page: who, when, steps, then the workflow as a path with one orange next move, and what's in the way; also "What it depends on" as a picture |
| `spaceWords.js` | The line under a Space's name: what somebody wrote always, the ready-made sentence on a person's first visit |
| `emptySpace.js` | What a Space's Board and List show before it has its first item |
| `quickFilters.js` | Mine, Due this week, Late, Blocked, No owner, In review: the buttons above Board, Calendar and List (what each counts: `orders/js/projects/quickWork.js`) |
| `timeline.js` | The Gantt chart. 120 KB in one function: search its `// ----` headings (spans, rows, bars, labels, toolbar, Present). `beside.js`: its bar stays in view beside an open item; `whatIf.js`: dates only tried out; `whichSpace.js`: the Space a new item there is for |
| `dashboards.js`, `needsHelp.js`, `squares.js` | Widgets, Workload, Weekly review; the numbers on top and "Who needs help" (which Space); one square for each thing a person has |
| `docs.js`, `spFiles.js` | Linked documents; SharePoint files |
| `settings.js`, `workflowEditor.js`, `templates.js`, `kinds.js` | A Space's settings; its workflows; reusable set-ups; the team's kinds of work |
| `access.js` | Asking for access to a Space (159) |
| `cycles.js` | Car cycles and the car switcher |
| `onSchedule.js` | Dashboards → On schedule?: the page (the rule is in `orders/js/projects/onSchedule.js`) |
| `updates.js`, `alumni.js` | Space updates (On track / At risk / Off track); "Share with alumni…" on an item, for leads (163; the page itself is `sgaa/`) |

## Shared by every page: use these, don't write another
| File | What it gives |
| --- | --- |
| `kit.js` | `loadBase`, `loadConfig`, `can(b, projectId, ability)`, `header`, `formDialog`, `itemTable`, `workBar` (the row above a board or list), `filterBar` (the Timeline's), `peopleField`, `openMenu`, `attempt`. Search its `// ----` headings |
| `pick.js` | `openPicker` and the pickers for people, status and dates |
| `newItem.js` | New item, wherever it opens: the form with the Space on top, which can be changed |
| `kindTiles.js` | New item: the kinds as tiles, "Friday" and "In a week" (a request Space keeps its list of processes) |
| `inline.js` (through `kit.js` → `ie()`) | Change a field where it shows, save, Undo |
| `pictureAsk.js` | The "Paste a picture of the part here" line under a Build request's description (164) |
| `quick.js`, `select.js`, `saved.js`, `command.js` | Add with a title; several at once; saved views; what search lists first, and shortcuts |

No database and no page, tested in Node, in `orders/js/projects/`: `core.js` (abilities, field types, wording),
`schedule.js` (forecast), `links.js`, `formula.js`, `quickWork.js` (what the quick buttons and Home's line for a lead count; which step is the review; the current car), `flow.js` (a workflow's drawing: where steps and arrows go, what changing one does), `checklist.js` (saves ticks and steps one at a time), `bulkUndo.js` (what Undo puts back after changing several), `whoRuns.js` (why somebody runs a Space, in words), `stopWatching.js` (stop watching one or several, and Undo). `api.js` there holds every read and database call (`pm.…`).

## Traps
- **After a save** call `invalidate(projectId)`, or the page keeps showing the old set-up.
- **Permission** is the person's level *in that Space* (159: sees, works here, runs it): `can(b, item.project_id, 'edit')`. A save goes through `attempt()` or `refused(err)`, which offer *Ask for access*. `auth.can('projects.…')` is only
  for team-wide things. The database checks again with `pmx_need`.
- **In-place edits** save one field without a version check; the full edit form sends the version and handles `OS409`.
- **Never save a whole list from what the page last saw**: quick clicks and other people undo each other. One call per change, as
  the checklist does.
- **A status change is a move** through the workflow (`pm_transition` / `runMove`), never a field edit: it may need fields,
  a comment or an approval.
- **New built-in field?** It needs `BUILTIN_FIELDS` in `core.js`, `fieldInput` and `readFields` in `kit.js`, `inline.js` if it
  can be changed in place, and `pm_create_item` / `pm_update_item` in the database.
- **Database messages say "project"**; `friendly()` turns them into "Space". Show errors through it.
- `pm_visible()` decides what a person can read. Reuse it in every new policy.
- An item's address is `#/projects/item/BAT-24`. Lists open it in the side panel (`orders/js/peek.js`), so `item.js` draws
  inside a panel too: look things up in the `el` it is given, not in `document`.
