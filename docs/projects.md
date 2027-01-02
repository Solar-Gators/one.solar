# Workbench

Plan and track the team's work: Spaces, work items, boards, backlogs, timelines with dependencies, calendars,
dashboards, linked documents and rules. Address: **`/projects/`**. Needs the database update
[`supabase/migrations/051_projects.sql`](../supabase/migrations/051_projects.sql); until it's applied, every page
says "Workbench isn't set up yet" and nothing else changes.

Every subsystem works in a **Space**. A **Project** is a kind of work: a big piece with items under it (it was called Epic
until 178). In the code and the database a Space still has its first name, project (`pm_projects`, `#/projects`).

How a Space works is **configuration, edited in the pages**: its kinds of work, its workflow, its fields, its
forms, its boards, its roles and its rules. Nothing about a particular Space is in the code, so a Space lead
can set up a completely new kind of Space without a developer.

## Using it

| Page | What it's for |
| --- | --- |
| **My work** | The 3D car, with every Space you can see listed beside it: click a subsystem on the car, or its name, to open its Space (see The car below). Then **Next up for you**: the one thing to do now, who is waiting for it, its next step, and Start, Done or Stuck. It is what is late and holds someone up, then what is late, then what is due soonest; never something that is blocked or waits for other work, an epic or a milestone. Under it the rest: *Keep going*, then *Can't start yet* with what each one waits for. What's waiting for your approval is above them. **Select** shows tick boxes to change several. On a phone the list of Spaces is under your work. "Copy what I finished" gives a plain list for a self-evaluation or report. |
| **Spaces** | Every Space you can see, by division, in the division's color (chosen on the CE Scope Map) and with its subsystem's icon. A card says what is open, late, blocked and free to take (work without an owner), when the next milestone is, its lead, and its newest update. **New Space** starts from a template; **Start a new car cycle** plans the next car (see Car cycles). |
| **A Space** | Its tabs, in this order on every screen: Board (where a Space always opens), Timeline, Calendar, List, Files, Overview, and the gear for Settings. Old addresses (`…/summary`, `…/backlog`, `…/docs`, `settings/details`) still open the right page. |
| **Overview** | On top a ring with the share done, the newest update and the last 12 as marks (press them to read them). Then three numbers that open what they count: late, waiting on something, free to take; one that is nought isn't shown. Then what's coming up, people (who runs it, the lead first, each with their role or what else makes them run it, in the same words as Settings → People: `orders/js/projects/whoRuns.js`), orders this season, and what changed lately. |
| **List** | A searchable, sortable table, a page at a time. Choose columns (custom fields too), filter, save it as a view, change several items at once, download a CSV. View → *Show archived items* (092) lists what was archived, newest first, with Restore for leads and anyone who can archive. |
| **Board** | A kanban. Columns are a saved mapping of statuses (several statuses can share a column, each column can have a limit); **Group by** puts the cards in rows. Drag a card, or press **Move** on it. **+ Owner** on a card gives it to someone. A card says what it waits on across its top (amber: another item, red: blocked), has a red edge when it's late, and leads with the first picture of its description or files (off for a board: "⋯" → Columns & cards). A Space with nothing in it yet shows one button instead, *+ Add the first item*, on its Board and its List. A request to a builder also says what is asked for, who asked and who builds it. |
| **List → Backlog** | Unfinished work with what to do first at the top: drag (or the arrows / "Move to…" on the row you point at) to reorder, estimate and assign in place. Sprints are optional (Settings → Tabs and planning); a Space that uses them has this as a **Backlog** tab of its own. |
| **Timeline** | A Gantt chart like the team's roadmap slides: drag to plan (with Undo), click for details, draw dependencies, present or export. The forecast, baseline, critical path and what-ifs are under Plan. |
| **Calendar** | Due dates, milestones and Space events, by month, week or agenda, each with its owner's face (a dashed "?" when nobody has it, a check when finished). It opens on five weeks from this one; the arrows go to real months. What is late from before is one line on top. Starts show with *Show scheduled work*. Drag an item to another day to change when it's due. |
| **Files** | The recent files in the Space's SharePoint channel folder (Admin → SharePoint channels), a search, and *Open channel folder*; under them the links to its documents anywhere (Teams / SharePoint / OneDrive / GitHub / CAD…), with **Add a link** in the top bar. |
| **Settings** (the gear) | One page with a list at the side. *Everyday:* About, People, Dates. *How work is set up:* Kinds of work, Statuses, Automatic rules, Who may do what, Templates, Tabs and planning, Archive or delete. Each part has its own Save, and you see only the parts you may change. |
| **Boards / Timeline / Calendar** (top menu) | The same views across every Space you can see, for the car cycle chosen at the top. The Timeline has levels: Car → CE division → subsystem → Space → work (see below). |
| **Kinds of work** | The team's one list of kinds of work (Design Task, Calc, Design Review…): the same name, icon and color in every Space. Leads change it. |
| **Dashboards** | A board of widgets you can add, remove, reorder and save (for yourself, or shared with the team). It opens with what's late, blocked, free to take, being worked on and done, then *Who needs help*: each Space with how much is done and bars for late, blocked and free, by CE division, the latest first. Every number and bar opens the list of items it counts, with **← Back to Dashboards** (`#/projects/list?show=overdue&subsystem=…`, so the link can be sent); **On schedule?** (one answer for the car and one per Space, from the milestones: behind, at risk, on track); **Workload** (one square for each open thing a person has: late, due in the next 7 days, later, no date; the hours by week show under it where people estimate); **Weekly review** comes first, and its button copies it as text. An item opens beside each of them. *Edit widgets* is under ⋯. |
| **Templates** | Reusable Space set-ups: make a Space from one, save a Space as one, apply one to a running Space, export / import. |
| **Inbox → Updates** (`inbox/`) | Notices about items you own, collaborate on or watch, with @mentions from every app, evaluations you can now read, events that were cancelled (105), roles handed over to you (110), your orders, sponsors you now lead, orders your items wait on that aren't coming (113), and parts that came for work of yours: what, how many, and where it is once it was put into Inventory (195). If the item was stuck, **I can go on** takes that away. A comment or a mention is answered right there: Enter sends the answer to the same item, order, part or event. Many items given to you or changed in one go are one line that lists them. What you're told about is chosen in My account. Everything about one thing is one row, with the face of who did it (nobody for a reminder about a date), and beside it how far that thing is (`orders/js/updateRows.js`, 167). |

**Getting back here.** "Workbench" at the top left, and in the side menu, open the front page from anywhere in it. In a narrow window or on
a phone, "‹ Workbench" stands above a page's name and "‹ Battery Pack" above an item's. Those links and the browser's Back return to where
you were on the page (`orders/js/wayBack.js`).

**Your own group.** Each subsystem you're in has a row under My work in the side menu, on every page: it opens that subsystem's Space. From
four on there are two rows and "2 more"; the Space you're in always has a row. No row for a subsystem whose Space is archived or not
yours to see. What you change yourself shows at once; what somebody else changes, within half an hour (`shared/my-groups.js`).

**Comments:** Enter posts, Shift+Enter starts a new line (`orders/js/enterPosts.js`, the same in every app's Activity). On a
touch keyboard Enter is a new line and the button posts.

**An open item stays open.** Whatever someone does on an item (a comment, a field, a file, undo), it stays where it is, in
the panel beside a board or list and on its own page: same place, same focus, and half-typed words elsewhere on it are kept
(`peek.js`, `keepTyping.js`, `holdPlace` in `item.js`). The board behind the panel draws itself again after each save. Esc
closes what's open in the item first, then leaves the box being written in, and only then closes the panel. Deleting closes
it, says so and offers Undo; a copy is offered with *Open it*.

### The car (migration 140)

The first page opens on the team's 3D model on the track, if an Admin has added one in the PLM Vault (`docs/vault.md`). The picture fills
the window down to a strip where My work begins. Across the track is a garage for each division of the car, with its name over the door.
Point at a garage and its whole division lights up on the car. Click it (or Tab to its name and press Enter) and its subsystems are listed
under the name: pointing at one lights up its parts, clicking it opens its Space. Clicking a part of the car does too. Panels open while
the mouse is on them, except where the computer is set to show less movement. **All Spaces** in the corner has every Space as an ordinary link.

To zoom: the + and − buttons, two fingers, or Ctrl and the wheel. The wheel alone scrolls the page. **Whole picture** goes back.

- The garages come from Admin → Divisions & subsystems: a division gets one as soon as one of its subsystems has parts on the car. All its
  subsystems are named, so a new one (say, Strategy under Electrical) shows up by itself, and is a link once it has a Space.
- A Space with no division, and one for inspection (VDR) or 3D printing outside those divisions, has a small bay beside them. There is
  room for four; with more, the fourth is **Other Spaces**, a list of the rest. VDR and the Build Space keep theirs.
- The Build Space is known by its key, `MAKE` (`MAKE` in `views/projects/car.js`), which can't change, so it may be renamed. Its garage is a
  workshop with 3D printers. Until there is a Space with that key, or for someone who can't see it, there is no garage.
- What's inside a garage is only decoration, guessed from the names (`kindOf` in `orders/js/car/pit.js`). The garages are worked out in a worker (`pit-worker.js`) and appear a moment after the car. The names are
  painted by `pit-signs.js`; `views/projects/car.js` lays real buttons over them for the keyboard, and makes the lists.
- The sky is Gainesville's now, by the clock and the airport's public weather station. The small button in the corner changes the hour
  or the weather for that person only, until they leave. The world itself is `orders/js/car/outside/`; its pictures of plants, road and
  grass are our own drawings (`tools/car-pictures.js`). A computer without a graphics chip gets a plain sky and ground (`flat.js`).

- Whose a part is: what a lead chose in the Vault, by the subsystem's id; otherwise the subsystem with the same name.
- "No Space you can open" means it has none, or one this person may not see. The page can't tell which.
- The model (about 4 MB) and the 3D library load after the page, only while the car is in sight. Without a model, or in a browser that
  can't draw it, the list is there by itself. The browser keeps the file (`shared/car-file.js`), so it's downloaded once per person and
  computer: a new model replaces it, and signing out or someone else signing in removes it.
- Everyone accepted on the team can read that one file and which subsystem its parts belong to (`pm_car_model`). The rest of the Vault stays
  as it was. **The file holds the names of its own parts and assemblies**, so don't add one with a name the team shouldn't see.

### A line on Home for each group you lead

Above **Waiting on you**: "Battery Pack: 1 to review, 2 late, 3 free to take". Each number opens the Space's List with that button on, and both
count with the same conditions (`orders/js/projects/quickWork.js`) for the car the Space opens on. Zero isn't shown, and a group with nothing has
no line. It is there for whoever was given the subsystem to lead (`person_org.leads`) or is named as its Space's lead, for the groups in
their own side menu; being Chief Engineer of its division or an Admin isn't enough. Nobody else's Home asks anything (`hub/leadGroups.js`). Someone who
starts or stops leading sees it within half an hour, like the side menu.

### Keeping an item up to date in one press (migration 151)

- **An item starts by itself** when its owner ticks a step or adds a file while it is still To Do. A notice says so, with **Undo**, and the
  item's history says why. It never goes to Done, never goes back, and a comment doesn't count. A move that needs a field, a comment or an
  approval, or that the person can't make, doesn't happen, and after Undo it doesn't happen to that item again. Requests in a making Space
  are left to their builders.
- **Today → Waiting on you:** the first card is the one to start on: late and holding someone up, then late, then due soonest, never something
  blocked (`shared/waiting.js`, the same order as the Inbox). Your own items have **Start**, **Done** and **Stuck** (what is it waiting on, and who can help?): the likely one
  shows, the others are under **⋯**, with Undo on the row until you
  leave the page. **Checking in to an event** asks what you're working on. Both use the same code (`orders/js/easyMoves.js`) and the workflow's
  own rules: Start goes to the first "in progress" status the item can go to and Done to the first "done" one; if you can't make that move there is
  no button, and a move that needs a comment or an approval asks for it.
- **Stuck can ask one person (migration 195):** under the reason, **Who can help?** offers whoever leads the group first. That person finds the
  question under **Waiting on you** and answers there. The answer is a comment on the item, and any comment of theirs there counts as one. Then
  the one who is stuck is asked if they can go on. Nobody else sees the question in their Inbox, there is no reminder, and it goes away when the
  item goes on, is finished or is archived (`pm_help_asks`, `pm_ask_help`). A lead's line on Home also counts what is stuck.
- **The stand-up writes the Space's update:** after the last person, whoever may post updates gets one written from the items (finished and
  started since the last update, stuck, late, nobody has). Nothing is posted without **Post**.
- **My work** says who is waiting for an item of yours, and offers someone with nothing three jobs nobody has: from their subsystem, then
  their division, not late, blocked or waiting.
- Database: `pm_easy_moves` (what can be done), `pm_quick_move`, `pm_start_by_itself`, `pm_undo_move`; `pm_last_moves` keeps what Undo needs.

### Lists, numbers and Space updates (migration 101)

- **Quick buttons above Board, Calendar and List:** Mine, Due this week (the next 7 days), Late, Blocked, No owner and In review,
  each with how many items it finds by itself. They add up (Mine and Late: my late items); press one again to turn it off, or *Show everything*.
  Over every Space there is one more in front: your own subsystem. The choice is the same on all three, is kept in the address
  (`…/list?quick=mine+late`, so it can be sent) and in a saved view (`config.quick`); leaving the Space turns it off.
  "No owner" also counts items whose owner has left the team, and leaves out Projects. An address with one on shows all it finds, whatever
  saved view the List opens with.
- **In review** follows the Space's workflow, never a status's name (`reviewSteps` in `orders/js/projects/quickWork.js`): the last step before
  done when more than one step is under way; where a workflow asks for approval, the step that approval leads out of; and always whatever had
  its approval asked. A process (3D prints) has none, and a Space without such a step has no button.
  The older `…/list?show=overdue` addresses still work.
- **Under each title:** its Orders requests with where they are now, and how many files are linked. Orders you can't open
  aren't shown.
- **Space updates:** On track, At risk or Off track with a few words, at the top of a Space's Overview and on its card in
  Spaces (point at it to see when it's from). Everyone who can see the Space reads them; people who can change its settings post them. Older ones are kept.
  After 14 days without one the card says "Update missing" to the people who can post one (**⋯ → When "Update missing" shows…** on Spaces changes the 14); nobody gets a message about it.

### An item

Title, kind, status, priority, owner (the one accountable person), collaborators, reporter, watchers, CE division and
subsystem, start and due dates, estimate, progress, what "done" means, a checklist, items under it, dependencies,
linked documents, links to Orders requests and Inventory items, comments with `@First Last` mentions, and its full
history. Every item has a readable name (`BAT-24`) that never changes unless it moves to another Space (then its
old name still opens it).

**The top card** (`itemTop.js`) says who has the item, when it's due, how far the checklist is and a priority that isn't Medium; then
where it stands: the workflow as a path (steps you may move it to can be pressed), with the usual next move as the page's one orange
button, and what holds it up or waits for it. The arrow beside the button lists every move. All of them go through the same moves as before
(`runMove`), so fields a move asks for, comments and approvals work the same. An item that waits for another one has no orange button.

**What it depends on** is a picture: what comes first, this item, what comes after. With more than two on a side, the one that
decides shows (not finished, due last before it or soonest after it), and the rest are behind *n more*.

**Activity** is one line down the side, drawn the same in every app (`orders/js/activity.js`): faces with what people said,
small icons for what changed. The ten newest changes show; a button shows the older ones.

**Finished and accepted are two things.** An item is finished when its status is in the *Done* category. Someone
whose role may approve can then **review and accept** it; reopening it clears both.

**The checklist** saves each tick, new step and removal on its own (127), so you can tick as fast as you like and two people can
work through the same list; the other person's changes show after your next one. Without a connection it says so, keeps your
changes and saves them once there is one again, as long as one.solar stays open.

**Descriptions and comments** have a small toolbar (bold, italic, heading, lists, link). They're kept as plain text with marks: `**bold**`, `- lists`, `# headings`,
`[text](https://link)`. Everything typed is escaped first; nothing typed is ever run.

You can keep typing while something else on the item saves. A description, comment or long field you were writing when
your sign-in expired is back once you sign in again in the same tab (`orders/js/keepTyping.js`, `shared/drafts.js`: kept in
that tab only, 12 hours at most, gone when you save, throw it away or sign out). A new box that people write in only needs
`data-typing="<name>"`.

### Working fast (the same everywhere)

- **Change things where they show.** Click a status, owner, due or start date, priority, estimate or progress (in
  List, on a Board card, in the Backlog, in My work, on an item's page, in the panel beside a list), pick, and it's
  saved. The page shows the new value at once; the save happens behind it. A notice offers **Undo**. If the change
  is refused, the old value comes back and the notice says why in plain words. Status is a workflow move, so a move
  that needs fields, a comment or an approval still asks first. On an item's page the **title** renames in place
  (click it) and **What's expected** has its own **Edit**.
- **The same pickers everywhere.** Type to filter; you come first in the people list, then the people you picked
  lately; dates have one-click choices (today, tomorrow, Friday, next Monday, in a week, in two weeks) or any day.
- **+ New item**, the orange button in the top bar (and **C**), adds to the Space you're in and leaves you on the same
  page; on the Timeline over every Space it starts in the one you've zoomed into, and anywhere else it asks which Space.
  The form names the Space on top and can change it; where you can't add items it offers to ask for it. On Spaces it's **+ New space**, for people who may start one. The arrow beside
  it makes everything else (a purchase request, an event…). On a phone, the + at the bottom has New item first. Someone
  who can't add to a Space gets the plain **+ Create** menu, with a line saying who to ask.
- **Add with just a title.** "+ Add…" at the bottom of a list, a board column, a sprint, the backlog, the timeline,
  an item's "Items under this one", and at the top of My work (pick the Space). Enter adds it; where you typed
  decides the rest (that column's status, that sprint, that parent). **Shift+Enter** or **More…** opens the full
  form with the title in it. Undo takes it away (it's archived).
- **Sensible starting values.** A new item is yours (owner: you) and in the Space's subsystem, or yours from
  People when the Space has none. Change either right away.
- **Several at once.** Tick the box on rows or cards (Shift-click ticks a range; X ticks the one under the mouse)
  in List, Board, Backlog, Timeline or My work. A bar at the bottom changes their status, owner, due date, priority,
  more (start date, labels, sprint) or archives them. Anything that couldn't change is named, with why. Esc clears.
  **Undo** on the notice gives each item back what it had, and leaves (and names) any that someone changed since; status changes
  can't be undone together. The rule is in `orders/js/projects/bulkUndo.js`.
- **Stop watching several items:** tick them (or "Select all" at the top of a table, which takes the rows that are shown) and press
  *Stop watching*, with one Undo for all. It shows once a ticked item is one you watch, and only changes what you watch yourself, so
  it also works on items you may not change. On My work → Watching each row has the button too. You still get messages about items you
  own or help with. The rules are in `orders/js/projects/stopWatching.js`. For finished ones: List, all statuses, filter *I'm watching*.
- **Finding another item** (**+ Dependency**, **Link a record**): a word also finds its other forms ("welding" finds *Weld modules 5 to 8*), under
  what has the word itself. **Enter** takes the first one.
- **Search** (**Ctrl+K**, ⌘K on a Mac) is the same everywhere. In Workbench its Spaces, items (by name or `BAT-12`), pages and
  "New item" come first, then everything else in one.solar. Items you opened lately are listed before you type.
- **Keyboard shortcuts** (press **?** for the list): **C** new item, **/** search, **J / K** next / previous row,
  **Enter** open; on the row under the mouse **S** status, **A** owner, **D** due date, **P** priority, **E**
  estimate; **G** then **M**y work, **P**rojects, **I**nbox, **B**oards, **T**imeline, **C**alendar, a**L**l work,
  **D**ashboards, **K**inds of work. They don't fire while you're typing.
- **You always see what's happening:** a thin bar at the top while a page loads, a spinner on a value while it saves,
  and a notice when it's done (or why it wasn't).

### Who can do what

Two layers:

1. **one.solar permissions** (Admin → Roles & permissions): `projects.view` *See Workbench* (every team role),
   `projects.create` *Create Spaces* (Chief Engineers, E-board, Admins), `projects.kinds` *Edit kinds of work
   (whole team)* (Subsystem Leads, Chief Engineers, E-board, Admins; 063), `projects.manage` *Manage all Spaces*
   (Admins: everything in every Space, including private ones). Without *See Workbench* a person sees nothing,
   whatever Space role they have.
2. **A level in each Space** (159). There are four, they are the same in every Space, and most people never need adding:

| Level | Who has it | What it gives |
|---|---|---|
| Can see and comment | everyone on the team (in a private Space: only the people added) | look at everything, comment |
| Works here | people in the Space's subsystem, and anyone added by name | add, change, move and assign work, plan, link files |
| Runs it | the Space lead, the Subsystem Lead who leads its subsystem (115), Chief Engineers in its division, and anyone added by name | also settings, statuses, fields, rules, boards, archiving items, approving, and who works here |
| Builder | only in the Build Space: a list for each process | review a request, start it, say it's ready |

Admins can do everything. Only an Admin moves, hides or archives a Space, or deletes an item for good. **A Space is never deleted**: it
belongs to its subsystem, so when that is moved or its work changes, an Admin archives it (Settings → Archive).

**Moving an item to another Space** takes it away from the people in the first one, so it needs the same as archiving it: running the
Space it leaves. Whoever created the item may move it too, while they work there; being its owner isn't enough, because anyone who
works there can make themselves the owner. In the Space it goes to, being able to add items is enough.

Settings → People is one list of who has access and why. The rest of the team can see a Space, or work in it too (Build: send requests).
A move can be limited to people who work here, whoever runs the Space, or builders. In the database each level is a row in `pm_roles`
(`viewer`, `contributor`, `manager`, and `requester` and `builder` in Build); nobody edits those rows, and a set-up from before the levels
is turned into them when it is brought in.

**Asking for access (159).** Whatever someone can't do offers *Ask for access*: a value on an item, a save that was refused, the button at
the top of the Space, a Space's or item's address they can't open. The Space's lead, the people added to run it and its Subsystem Leads get
it in their Inbox (with none of those, its Chief Engineers; with none of those, the Admins) and answer *Allow* or *Not now* there or in
Settings → People. The answer is in the asker's Inbox. After a *Not now* the same thing can be asked again after three days. Asking about
a private Space says the same whether it exists or not.

Because leading a subsystem gives this, Subsystem Leads and Chief Engineers can't add themselves to another division or subsystem: an
Admin or a Chief Engineer in that division does it.

**Mentions everywhere (093).** Typing `@` in any Workbench text box (a comment, the comment asked for when moving
an item, the description, *Done means*, a long-text field, the new-item form) opens a short list of people that
narrows as you keep typing the name (↑ ↓, then Enter or Tab; Esc leaves the text alone); the person goes in as
`@First Last`. The database finds the names when the text is saved (`pmx_mentioned`, triggers on
`pm_items` and `pm_comments`) and tells only the people newly mentioned, who can see the item, as *mentioned*
(Inbox, and email if they get those). Saving the same text again tells nobody; `@Ana Li` isn't also `@Ana`.

The database checks every change and every read: hiding a button is never the protection.

## Setting a Space up (no code)

**Work types** (Settings → Kinds of work): name, icon, color, level (0 is the top, a Project), which types it can go
under, its workflow, whether it's a milestone, and what new items of that type start with.

**Kinds of work for the whole team** (Workbench → Kinds of work, 063). Kinds like Design Task, Calc or Design Review
are one list for the team, so a kind looks the same in every Space and the team timeline reads as one picture.
- Leads (*Edit kinds of work*: Subsystem Leads, Chief Engineers, E-board) and Admins add, rename, recolor or retire
  them, on that page or with **+ New kind** in a timeline's legend. Everyone else sees the list.
- A new kind goes into every Space at once, on that Space's main workflow (the one most of its kinds use). A
  Space made later gets every kind too.
- Renaming or recoloring changes it everywhere. Retiring hides it in every Space (items keep it); putting it back
  shows it again, except where a Space had hidden it itself.
- In a Space, a team kind is marked **Team**: its name, icon and color come from the list, but the Space still
  picks its workflow, what it goes under and its starting values, and can **hide** it if it doesn't use it.
- A Space can still have kinds of its own. One with the same name as a team kind *is* that kind.

**Workflows** (Settings → Statuses): a drawing. Statuses are steps in their columns (*To do / In progress / Done*), arrows are the
allowed moves. New items start in the first step.
- **Click** a step or an arrow and its settings open below the drawing. **Drag** a step to put it elsewhere. Drag the **orange dot** on
  a step to any part of another step to draw an arrow, and either end of a picked arrow to move it. **Delete** or Backspace removes what
  is picked; Undo (Ctrl+Z) takes back any change. All of it also works by tapping or with the keyboard: Tab to a step or arrow, Enter to
  change it, ← → to move a step, *Allow a move to…* to draw an arrow, *From* and *To* to move one.
- **How items move:** *Any order* (no arrows), *Step by step* (the next one, or back one) or *My own* (only the arrows drawn). Drawing or
  removing an arrow in the first two switches to *My own*, and says so. A step can also be reached *from any step*.
- **An arrow** has the words on its button, an explanation, who can press it (a level, 156), what it needs first (fields, a comment, an
  approval, optionally not the owner's own, a condition) and what happens after.
- **+ New workflow** starts from one of a few ready ones or a copy of another. **Try it** moves a pretend item through it as each kind of person.
- Under the drawing it says which steps nothing leads to, and which can't be left. Up to 40 steps and 300 arrows.

Saving shows a preview first. A step that still has items in it can only be removed by saying which step those items go to; each moved
item gets a line in its history. Every saved version is kept, and an earlier one can be loaded back into the editor and saved as a new
version. Different kinds of work can use different workflows; moving a kind to another workflow asks what each status in use becomes.
Where steps and arrows go, and what changing one does to the rest, is in `orders/js/projects/flow.js`.

Statuses only ever change through a move. The board, the list, My work and the item page all make the same call, so
a move the workflow doesn't have, or that the person's role may not make, is refused everywhere, including for
someone calling the database directly.

**Fields** (Settings → Kinds of work → All fields): short / long / formatted text, whole number, number, date, date and time, checkbox,
dropdown (one or several choices), person, people, link, tags, duration, money, and calculated. Each has help text, a
starting value, limits (minimum, maximum, length, pattern), and can be limited to some work types. Values are checked
by the database, kind by kind. Every field can be a list column, a filter, a board swimlane or card detail, and
required on a form or a move.

**Calculated fields** use a small arithmetic language: numbers, text in quotes, field keys, `+ - * / %`,
comparisons, `and or not`, `a ? b : c`, and `min max round abs ceil floor if coalesce days_between today len`. It
is worked out in the page by its own parser (never `eval`, never SQL), shown on the item and in lists, and not stored,
so a calculated field can't be filtered on.

**Forms** (Settings → Kinds of work → a type's *Form & fields*): for each work type (or the whole Space) and each of *creating*, *editing*, *the
item's page* and *making a particular move*: which fields, in which sections and order, and which are required, with a
live preview. A type without its own form uses the Space's; without that, the standard one.

**Boards and views**: on any List, Board or Dashboard, "Save as…" keeps the current filter, columns and layout:
just for you, for everyone in the Space (needs *Shared boards and views*), for the whole team (cross-Space;
needs *Create Spaces*), or for people you pick. A shared view never shows anyone an item they couldn't otherwise
see.

**Filters** are built from conditions (field, comparison, value) joined by *all of* / *any of*, with groups. They are
a checked model that the database turns into its own query; no text from a filter is ever run as SQL. Since 069 a
condition can also check **Everything under it is done**, the **Parent's status**, and **Status history** (has it ever
been in a status: now, or any earlier move to or from it). The same conditions work in views, rules and workflow moves,
so a move can wait until all sub-items are done or the parent reaches a status. Saving a workflow warns about a
status no chain of moves leads to.

**Rules** (Settings → Automatic rules): *when* (an item is created, changed, changes status, gets a new owner, is commented on,
everything it was waiting on is finished, a milestone is reached, is due soon, is overdue, or on a schedule) → *if*
(conditions) → *then* (send a notice, comment, move it to a status, assign, set a field, add a label, add a watcher,
create an item, move its parent once everything under it is done). **Starter rules** (069) open the rule dialog
filled in for this Space: close the parent when everything under it is done, assign it to whoever starts it, tell
everyone on it 3 days before it's due, and recurring work (a new item every week; any schedule and item can be set).
Nothing is saved until Save. "Try it" shows which items match without doing anything. Every run is logged with its result. A rule
that fails is logged and never stops what the person was doing; rules can set each other off at most three deep; a
rule that runs 60 times in a minute is paused; a timed rule runs once per item per date.

**Templates** (top menu → More, and Settings → *Templates*): the whole set-up as one checked document. *New Space* (⋯ on its card) starts from one. *Use in a Space…* brings chosen parts into a running Space after a preview of exactly what would be
added or updated; it matches by name, never removes anything and never touches existing items. Templates can be
exported and imported as a file; an imported file is tried on a scratch Space that is thrown away, and refused whole
if any part is wrong. Four come built in: *Simple board*, *Engineering design*, *Manufacturing* and *Build (3D prints)*.

**Build, a making Space** (148): people ask for a part and its builders make it. Start one with *New space* → *Build (3D prints)*; its name
and key start as Build and MAKE.
- **Requesters** are everyone on the team. **Builders** are a list per process, under *Settings → Processes and builders*: someone
  can build one process and not another. Only that list and the people who manage the Space make builder moves.
- A builder is leaving? **Hand over their work…** (150) lists the processes they build and the requests they are making. A request only
  goes to a builder of its process or somebody who manages the Space; handing over the list too makes the next person one.
- The steps: Requested → Reviewing → In progress → Ready to pickup → Done, or Not made. Whoever reviews or starts a request owns it.
  Going back and *Can't make it* need a reason; *Ready to pickup* needs the good pieces and where they are. Both are in the requester's notice.
- A request's page opens with one card (`request.js`): its picture, the steps, one line that says who is making it or where it is, and the moves
  this person may make. The next step is orange only for the person it waits for: the requester when it's ready, else its builder. What was asked is
  in chips there; a priority, "Done means", a checklist and the rest are under *Show everything*. The place is the words of *Ready to pickup*.
- The Build board has no *+ Add an item* under its columns: a request needs its form (*New request*). Its cards are the board's own (`card.js`).
- *What we ask for* holds a process's questions: their order, required / optional / not asked, and the hint under each, with the real form
  beside it. A **file** question takes the file types ticked for it (STL, 3MF, STEP, DXF, PDF, pictures, other). Requests already sent keep
  their answers: a question that has some can be taken off the form, not deleted.
- **Pictures** go in the description (164): pasted or dropped anywhere on the form, one lands there, where the cursor was. Under the
  description a line says *Paste a picture of the part here*, and shows a tick once there is one. *What we ask for* has one choice for it, *A
  picture in it*: required, optional or not asked. Required means the request can't be sent without one; the database checks it too
  (`pmx_picture_need`, kept as `picture` on the description in the form's layout).
- Requests from before 164 had a *Pictures* question of their own. They keep every picture, caption, size and order on their page; it only
  takes no new ones. A form's choice started as what its Pictures question said.
- **Files** are the item's attachments, with the same storage, 10 MB limit and access; `field_key` says which question they answer. They
  upload once the request exists, so a closed form leaves nothing behind; one that fails keeps *Try again*.
- *Add a process* makes a kind of work on the same workflow, with a copy of another's questions. Changing one never changes the other.
- How it works: the Space has a role with the key `builder` (`pm_roles.key`). That is what makes it a making Space, whatever it's called: only
  the template gives that key, and the role can't be deleted. A move limited to it asks `pm_builders` for the item's kind of work instead
  of the person's role. Such a Space doesn't get the team's kinds of work.

**Smaller set-up and everyday helpers (draft, with 069):**
- *Work types → Form & fields* opens that type's form with the Space's unused fields beside it. Click a field to add
  it to the last section, or use *New field* to make one there (it's ticked for that type). Nothing is kept until
  *Save this form*. The full Forms page and the All fields list are still there for bulk work.
- *Settings → Tabs and planning* hides tabs the Space doesn't use (a hidden tab still opens from a link), and turns the button to GatorWire on or off (until then, Low Voltage and Battery Pack have it). *Settings → Dates → Phases* are
  named date ranges (Design, Build, Test) shaded on the timeline; they never move items.
- An item's *+ Link a record* picks the kind of record inside one dialog (only the kinds your role can link). Events and
  sponsors list the items linked to them under *Related*.
- Calendar: *No date yet* (a button, for the month and week) opens the open items without a date; drag one onto a day or use *Pick a date*.
- Board: a parent chip on cards (click to show only that parent's items), a right-click or ⋯ menu (move, assign,
  copy link, add a related item, archive), and *Stand-up* (under View), which walks the board one person at a time with a 2-minute
  clock (arrow keys move on, Esc ends it).
- List and Backlog: the **+** on a row adds an item under it, right there.

**More Jira-style helpers (draft, with 069):**
- *Ready-made searches* at the top of the List's view picker: My open items, Reported by me, Everything open, Done,
  Changed in the last 7 days, Finished in the last 14 days, Worked on by me (last 30 days), Recently viewed. They can't
  be changed or deleted; *Save as…* keeps a copy to change.
- Board card menu: *Change parent…* (only open items of a kind it can go under) and *Flag as blocked…* / *Clear the
  blocked flag* (the same Blocked flag and reason as on the item).
- *+ Link a record*: type a record's number (an exact match comes first, so Enter links it), or paste a one.solar link
  to an order, part, event, sponsor or item and it jumps to that record. On *Related item*, with nothing typed, it
  lists the items you opened lately.
- Dropdown choices can have colors (Settings → Kinds of work → All fields → the field → a color per choice). They show as colored tags on
  cards, lists and items. Applying a template doesn't carry the colors yet.
- My work: *Worked on* (items you changed, moved or commented on in the last 30 days) and *Recently viewed*.
- Changing 5 or more items at once (the bar at the bottom) first shows every item, what it is now and what it will
  be, and which ones won't change and why. Nothing changes until *Change N*.
- Starter rule *Close the items under it when it's done* (rule action *Move the open items under it*). An item under
  it whose workflow has no such move, or whose move needs a field that's empty, is left as it is and counted in the
  rule's log.
- Item page: pin fields to the top of the side panel (📌, on every item, for you) and *Hide empty fields*. Both are
  kept on this device only. *⋯ → Copy this item* makes a new item with the same kind, fields, owner, priority,
  labels and description, and optionally its checklist, parent and dates. Comments, history, files and links aren't
  copied.
- *Files* on an item: the same files & links as Orders and Sponsors (PDF, images, Office files, zip; 10 MB each; or a
  link). Anyone who can see the item sees them; whoever can edit the item adds and removes them. Adding and removing
  shows in the item's history.

## Car cycles

A car cycle (Car 7, Car 8…) has a name, start and end dates, and one of them is the **current
car**. Every Space belongs to one; Spaces made before there were car cycles count as the current car's.

- **The switcher** at the top of Workbench, the team Timeline, Boards, Calendar, All work and Dashboards shows one
  car, **Both** (this car and the next on one time axis, each its own group) or **Everything**. A Space
  always opens on the current car. Another choice lasts while you stay in that Space (its tabs, its items, a reload);
  meanwhile a line under the tabs says which car you're looking at, and has the way back. With only one car cycle there's nothing to switch.
- **Start a new car cycle** (Projects): name, dates, whether it's the current car now, and which of this car's
  Spaces to start from. Each one ticked is copied with its set-up (kinds, workflows, fields, forms, boards, rules),
  division, subsystem, manager and visibility, but **no items**, under a new key (BAT → BAT8). The old car is
  untouched.
- New Spaces go into the car you're looking at. **Edit** next to a car's name changes its dates, makes it the
  current car, or archives it (its Spaces stay).

## The timeline and the scheduling engine

**Levels (every Space).** The team timeline groups Spaces under Car (when two cars are shown) → CE division →
subsystem, each a row with one summary bar and how many of its items are late. It **opens on your subsystem** (your
main one in People), else your division. The breadcrumbs above the chart (Everything › Electrical › Battery) zoom out
or back in; click a level's name to show only it. **Level** in the toolbar folds the rows to Divisions, Subsystems,
Spaces or Work; what's folded open or shut is remembered. A subsystem with one Space shows just the Space, a
Space with one item (and nothing under it) is one row ("Battery Pack › Cell Selection"; Rows can turn this off),
and a Space with nothing in it yet still shows (so next car's Spaces can be planned). Level rows are thinner
than rows of work, and each division has a colored edge.

**Reading the chart.** Each **car cycle** in view is a light band behind the chart, named in the header where it
starts (one without an end date runs until the next one starts). **Summary bars** (a level, a Space, or an item's
work underneath) show their dates beside them, how far along the work under them is (done counts as 100%) and turn
red when any of it is late. An item that has its own dates *and* work under it is an **outlined bar**; a bracket under
it appears only when that work runs outside its dates. A bar past its due date and not done has a **red end**. Month
lines are darker than week lines, and year lines darker still. The row under the mouse is highlighted on both sides,
and the card where you point at a bar has its dates, status, owner, progress, how late it is and what it waits on. When today is off
the screen, a red tag at the edge says how far away it is; click it to go there.

**The timeline (062): simple by default.** It looks like the team's roadmap slides: months over season weeks
(01, 02, … counted from the latest **Season start** team date; calendar dates if there isn't one), a "Work package"
column, rounded bars colored by the **kind of work**, and, from two kinds up, a legend underneath. Click a legend entry to pick out
that kind; click it again to show everything. Everything else is off until someone turns it on, and each person's
choices are remembered per Space on their own device.

- **Move things by dragging.** Drag a bar to move it, or its ends to change the start or due date (whole days when
  days are wide enough, whole weeks when zoomed out; a tag shows the new dates as you go). It **saves straight away**, with an
  **Undo** at the bottom of the screen. The arrow keys move a selected bar too (Shift for a week).
- **Click a bar or a name** (or press Enter on it): the item opens beside the chart, as on a board (`peek.js`). Its bar stays
  in view left of the panel and the chart goes back where it was after (`beside.js`). In **What-if** the panel shows the tried
  dates and changes only those (`whatIf.js`); nothing is saved until "Apply".
- **Draw dependencies:** hover a bar and drag the dot at its end onto the bar that has to wait for it (finish →
  start). Click an arrow to remove it. The other kinds, and gaps, are on the item's page.
- **⋯ on a row:** Open, Add under it, Set dates, Put under the row above, Take out a level.
- **Draw dates:** an item without dates gets a shaded row; drag across it (or click for a week) to give it dates.
  **Filter → Only undated** lists just those (and what they're under).
- **Rename in place:** double-click a title. **Reorder and nest:** drag a row by its ⋮⋮ handle onto another row (the
  middle puts it under; the top or bottom edge puts it before or after; greyed out where the work types don't allow
  it). **Collapse all / Expand all** in the column header. Drag the column's edge to make it wider.
- Across Spaces, "+" on a Space's row makes a new item there with its kind, title and dates, and
  **New item** in the top bar starts in the Space you've zoomed into (the form can change it). These are ordinary items: List, Board, Backlog and Calendar show them too.

**One row above the chart:** on the left where you are (Everything › Powertrain › Battery Pack); on the right the period (*Whole season ▾*),
**Today**, **Filter**, **View ▾** (the level, Rows, Show and Plan) and **Present** (full screen, PNG, print).

- **The period:** its zoom has **− / +**, the presets **Days / Weeks / Months / Quarters / Year**, **Ctrl + scroll** (or a trackpad pinch)
  around the mouse, or the **−** and **+** keys. The headers follow: months over days, months over weeks, or years
  over months. Under it a span that fits the width: the whole season (everything shown), this car cycle (when it has dates), the next 3, 6
  or 12 months, or any from–to dates; it refits when the window changes size. "Whole season" fits the **work**,
  so a plan that starts months from now isn't squeezed by the empty time before it. **Today** scrolls back to today.
  The zoom is remembered per Space in this browser.
- **Color:** kind of work (default), status, subsystem, owner or priority. Kind colors are the work types' colors
  (Settings → Kinds of work).
- **Rows:** **Group by** what's under what (default), owner, kind of work, status, subsystem, or nothing (one list).
  **Order** inside a group: as planned, by start date, by end date, or what waits on what (an item comes after what it
  waits on). **Pack rows** puts things that don't overlap in time on one row, so the chart is shorter; the row's name
  lists them (click one for its panel). **Hide rows outside the fitted dates** (after choosing dates under Fit) leaves
  out what isn't in them; the legend says how many and shows them again.
- **Show:** dependency arrows, progress, labels on bars (and what they say: name, dates, both, owner or progress),
  dates on summary bars, item keys, owners, team dates, car cycles; compact or comfortable rows. A label that doesn't
  fit in its bar goes beside it, or before it near the right edge. Light or dark follows the site's own setting.
- **Filter:** the usual filters plus **Only undated**.
- **Plan:** **Forecast** (dashed outlines and "late" markers), **Critical path** (red), **What-if mode** (dragging
  only tries changes out until "Apply"), a **Baseline** to compare against (each row then shows its slip, and
  **Moved since the baseline** lists them), **Save a baseline**, saved what-ifs, **Reschedule to forecast…**, and
  **Team dates…** (competitions, design reviews, deadlines, breaks and the season start, for whoever can manage
  Workbench; they show as bands on every timeline and on the Calendar).
- **Present:** the chart as a clean slide (in the site's light or dark colors), with a title and subtitle you can type, **Download PNG**,
  **Print / PDF** (landscape) and **Full screen**.

Also shown when they apply: **Other Spaces**' dependencies as tags on the row ("ELEC-12 ▸" where that item finishes,
"◂ MECH-4" where it starts), and **Orders not placed in time**: an open item linked to an Orders request that isn't
Ordered or Received, starting within the Space's warning window (7 days unless changed under Overview → Orders &
budget) or already started, shows "order ⚠" on its row and a list under Schedule warnings. Its owner and the Space
lead get an inbox notification (and email, if Space updates email is on), at most every 3 days per item.

Three kinds of date are kept apart:

- **Target** dates (solid bars): what people typed. They never move on their own.
- **Forecast** (dashed outline): what the engine works out.
- **Baseline** (thin grey bar): the target dates as they were when someone pressed "Save a baseline".
- (**Actual**: when work really started and finished, recorded by the workflow.)

The engine ([`orders/js/projects/schedule.js`](../orders/js/projects/schedule.js), pure and tested in Node) assumes:

- Time is whole days. Work happens on the Space's working days (Settings → Dates; Monday to Friday unless
  changed), never on its days off. Across several Spaces the standard week is used.
- An item's length is the working days from its target start to its target due date. With one date or none: its
  estimate at 8 hours a day, at least one day. A milestone has no length.
- Finished items stay where they finished. Items in progress started when they actually started and can't finish
  before today. Items not started can't start before today, their target start, or what their dependencies allow.
- Dependencies ("this waits on that"): finish → start, start → start, finish → finish, start → finish, with a gap in
  working days (negative to overlap). They work across Spaces. A loop is refused when it's made.
- Slack is how many working days an item can slip without moving the last finish date. The **critical path** is
  the chain with none.

**Warnings** say when an item is forecast to finish after its due date, when it was meant to have started and hasn't,
and when its planned start is earlier than its dependencies allow (naming the item that's holding it up).

**What-if** (View → What-if mode): dragging or resizing a bar, "Set dates" on a row, or "Reschedule to forecast…" changes nothing. It shows
what the forecast finish becomes, which other items move, and how the warnings change. Then **Apply to the plan**
(one saved change with a note, in every item's history), **Keep as a what-if** (to come back to), or **Discard**.

## Documents (Smart Links)

A document is linked by pasting its address: in Teams or SharePoint, *Copy link*, then paste it under
*Files & links* on an item, or use *Add a link* in a Space's Files. one.solar reads the address to guess what it is (SharePoint / Teams / OneDrive, a file or
a folder, the kind of file, a title, a category) and stores the address, title and category. Clicking opens the
original in Microsoft 365.

- No Microsoft Graph, app registration or UF IT approval is involved. Nothing is downloaded, previewed or proxied.
- one.solar **can't tell whether a file exists or who can open it**, and never says it can. Who can open a file is
  still decided in Teams / SharePoint. The page suggests linking with "People with existing access", and points out
  a link that looks like an "anyone with the link" share.
- Only `https://` addresses are kept (checked in the page and by the database); anything else is refused.
- The same model holds GitHub, Onshape / GrabCAD, Google Drive and other one.solar apps (GatorWire, Orders…).
- `pm_resources.meta` is there for a later Graph sync (file ids, modified dates) without changing what's stored.

## Keeping information in an item (139)

- **Search finds what's written.** The search on lists and boards, Ctrl+K and the one.solar search look in titles and keys, and in
  descriptions, "done means", what an item is waiting on, text fields, comments, checklist steps, and the names of files, links and
  folder paths. A result says where: *In a comment: …hottest next to the main fuse*. `pm_find_text` does the looking and keeps to
  `pm_visible()`; removed comments aren't searched. Records linked from other apps aren't either (who may see them is decided per
  record). The AI connection's `search` uses the same function, so it finds the same things. It starts at two letters.
- **Pinned.** *Pin* under a comment (whoever may change the item) shows it under *Pinned* at the top of the item:
  `pm_comments.pinned_at`, `pm_pin_comment`. Your own comments can be changed where they are.
- **Files & links.** One box takes a link, a one.solar link (it becomes a linked record) or a folder path; files and photos are
  chosen, pasted, or dropped anywhere on the item. A folder path (`attachments.folder`, `pm_add_path`) is plain text with *Copy path*:
  the page never turns it into a link. Files, links and paths can be renamed (`pm_name_file`).
- **Pictures in texts** (161). A description, "done means", a comment, a formatted field and a Space's own texts take pictures: paste one,
  drop it, or press the picture button over the box. It's in the text where the cursor was, and uploads behind it: Save, and Enter in a
  comment, wait for it. Click it to size it by its corner, to *Describe* it (read aloud to people who can't see it) or to remove it; with the
  keyboard, Shift and an arrow choose it, Tab goes to its size and the arrows change that. Ctrl+Z takes any of it back. For the reader it's
  never wider than the page, and a click opens it big. *Add a photo* next to Comment, and a photo pasted or dropped beside the texts, still
  go in Files & links.
  - In the text it's a mark with an id and no address, `![what it shows](picture:<id> 320x213)` (`shared/rich-text.js`), so only our own
    stored pictures are ever loaded. Where a picture can't show it reads *[picture: what it shows]*: Inbox, emails, Teams, search, the
    Excel file, a person's AI (which gets its pictures back when it writes the text again: `os_pictures_back`).
  - The file is one of the item's attachments (`attachments.picture`), so whoever can open the item can open it, and nobody else. Whoever may
    comment may add one. A new item's pictures wait with its Space (`pm_project_id`) and move to the item when it's made. A copied item or
    a template keeps its pictures if the person copying could open them (`pmx_keep_pictures`). An SVG isn't taken; a photo over 1,600
    pixels, or a screenshot over 2,000, is made smaller first (`orders/js/textPictures.js`).
  - A description or "done means" that someone else changed while you were writing: saving shows what it says now and asks before it's replaced.
  - Nothing is deleted by itself. A day after a picture is in no text of its item any more, *Files & links* offers it to whoever may change
    the item, to remove for good (`pm_remove_picture`).
  - The other apps' texts take pictures too, kept another way: [docs/orders.md](orders.md#pictures-in-texts).
- **Stuck?** at the top right (in a request's ⋯ menu) is "blocked" with its reason; the reason shows on the card and in lists.
- **Empty cards** (checklist, related work, files) are in one "+ Add" list until there's something in them. *Watching* is at the side.
- **In review** (`reviewSteps`), whoever may approve there sees **Send back** and **Accept**: it finishes the item and accepts it as one
  (`pm_accept_done`), and Undo takes both back. Everybody else has the ordinary next move. "Finished" without an acceptance can still be accepted below it.
- Owner and due date are in the top card, on a phone too, not in *Details*.

## SharePoint files (index 087–090)

The private sync (Solar-Gators/sharepoint-sync) keeps an index of the team's SharePoint Documents library: names,
folders and links, never the files. With it:

- **In an item's Files & links.** A file with the item's key in its name (like `BP-42 holder BOM.xlsx`) is linked on its
  own (*Auto*). Others are linked with *Find a SharePoint file*: search the index (this Space's channel first, or all
  channels), or *Paste a SharePoint link*. Linked files are the item's SharePoint documents, so they also show in
  the Space's Files → Links; other links (GitHub, Onshape…) are listed above them in *Files & links*.
- **Preview, laptops only.** Picking a file shows SharePoint's own embedded view next to the list (Word, Excel and
  PowerPoint via `Doc.aspx?action=embedview`, PDFs via `embed.aspx`), signed in as the viewer, so SharePoint still
  decides who sees it. The page's CSP allows frames from `https://uflorida.sharepoint.com` only. On a phone the list
  opens files in SharePoint and says previews are on a laptop. CAD files have no preview.
- **A Space's Files tab.** The channel(s) mapped to its subsystem (or, for a division-wide Space, its division),
  newest first, with *Open channel folder*.
- **Admin → SharePoint channels** (site.admin): which subsystem or division each channel folder belongs to (new ones
  are guessed from their name and marked *Guessed*), and *Hidden* to keep a channel out of one.solar.
- Nothing is created, moved or edited in SharePoint from one.solar. Deleted files, and files a weekly re-scan no
  longer finds, drop out of the lists. When nothing came for two weeks, Admins get a line in the Inbox (199).

### A tidier layout (C1–C10)

- **Item page:** six cards. *What it depends on* (*Related work* without dependencies) holds its dependencies and the items under it;
  *Files & links* holds everything the item needs (see below). History is folded.
  Empty fields hide unless you can fill them in place (*Show N empty fields*).
- **List, Board, Backlog, Calendar:** one row: the quick buttons, search and **View**. Under View: *Show only* (owner, status, kind,
  priority, more conditions), the saved views, and *How it looks* (Group by, Sort by, Stand-up, columns, CSV, archived items). The button
  names what is on: "View: Monday check-in", "View: only mine, 2 filters". *Table / Backlog* is at the right end of the tabs
  (`orders/js/viewBar.js`). The Timeline keeps its own row.
- **Timeline:** a wide work
  column, titles on two lines, and phase and cycle names that stay in view while you scroll.
- **My work:** Watching (open items that aren't yours; up to 500, latest first), Worked on, Viewed and Finished share one card with tabs.
- **Menu:** Spaces, Boards, Timeline, Calendar, All work, Dashboards, and *More* (Kinds of work, Templates),
  so it fits on one line down to 1120px wide.
- **Help text:** one short line on the page; the longer explanation opens from the ⓘ next to the heading.

### Side by side with Jira (W1–W9, migration 071)

- **Items open over the view.** On List, Board, Backlog, Timeline and Calendar, clicking an item opens it in a
  panel on the right. Esc or × closes it, and ↑ / ↓ move to the previous or next item. While it's open the address
  ends in `?item=KEY`, so you can send that link. Ctrl/⌘-click and phones still open the full page.
- **List on a phone:** two lines an item: the title, then status, due date and owner. A small line in between shows only when
  the item is blocked, or has orders or files. **Filter** holds the saved view, person, status, sort and the rest; **Select**
  shows the tick boxes for changing several at once.
- **Board cards:** the title first, then the due date, parent and counts, then type + key, priority (only when not
  Medium) and owner. There's no status chip, since the column already shows it. Move a card by dragging it or with
  its **Move** button. Top-level items (Projects) aren't cards unless View → *Show the projects as cards too* is on; they show
  as the parent name on each card under them.
- **New item** is a short form: the kinds as tiles (five, the rest under *More*; the kinds every Space starts with say what they
  mean), the title, a description, then owner / priority / dates / parent in one row. *Friday* and *In a week* fill in the due date.
  Required fields come next, and optional ones go under *More fields*. *Create another* keeps the dialog open
  with the same kind and parent.
- **List as a tree** (in Backlog order): items sit indented under their parent when both are on the page. ▸ / ▾
  folds them, and this device remembers it. View → *Show as a flat list* turns it off; any other sort is flat.
- **Loading:** when a page takes more than a moment, grey placeholder rows (or board columns) show where things
  will appear.
- **Timeline → View → Status:** an item's status, or for an item with work under it, a bar of how much is done.
- **Switch Spaces** from the Space's name: recent Spaces first, and you stay on the same tab.
- **071** puts each field in the *Engineering design* template on its own work types. Spaces made before it keep
  their fields as they are; change them in Settings → Kinds of work → All fields.

## Other one.solar apps

Links to other apps go through the **link registry** (068): each kind of record is a row in `os_link_types`, and its
app says what matches a search and what each record is now. Adding an app needs no Workbench change; see
[integrations.md](integrations.md).

- **Orders**: link an item to a purchase request; the request's status is read live (so "not here yet" shows on the
  item). Workbench never changes a request. The Space's **Overview** shows everything its subsystem ordered this season (`pm_subsystem_spend`, 097). Folded under that, it adds up its linked requests (spent: ordered or received; committed: approved, not ordered yet; waiting for approval) and has the Space's own budget (**Set budget…**, for whoever can configure the Space), and the request's page in Orders lists the Workbench items it's linked to (migration 060).
- **Inventory**: link an item to an inventory item; what's available is read live for people who can see Inventory.
  **How many?** on a linked part (061) reserves that many while the item is open, and **Use** beside it (122)
  takes stock out for the item through Inventory's own function, lowering what's still reserved ("Used 4 of 10"): the
  item shows what's left after other open items' reservations ("short by 4" in red when there isn't enough), and the
  part's page in Inventory lists **Reserved for work**.
- **Order a part**: **Order 4** beside a part it is short of, or **Order a part** with the other links, opens New request
  for the item (`orders/#/new?item=KEY`, `&part=` for one part; `orders/js/orderForItem.js`). Its subsystem, due date and
  what is missing are filled in, with the supplier and price Inventory knows; without a part linked there is a blank line.
  Saving or sending it links the order to the item. Approval and limits are those of any request.
- **CE divisions and subsystems**: the same list Inventory uses (`org_divisions` / `org_subsystems`, edited in Admin →
  Divisions & subsystems). A Space has an owning division / subsystem and others taking part; new items take the
  Space's unless they say otherwise. Renaming keeps the link; history keeps the names of the time.
- **Solar Evals**: nothing is sent to it and nothing is scored. "Copy what I finished" on My work gives a member a
  plain list to paste into a self-evaluation if they want to.
- **Notifications**: Workbench has its own inbox. Email / Teams messages use the existing outbox as the event
  *Space updates*, **off until an Admin turns it on** in Admin → Notifications; failures show and can be retried
  there like any other message. Bulk edits never send email.

## How it's built

- **Pages:** [`projects/index.html`](../projects/index.html) (`<body data-app="projects">`) loads the shared
  `orders/js/main.js`; routes are in [`router.js`](../orders/js/router.js) (`#/projects/…`). Views are in
  [`orders/js/views/projects/`](../orders/js/views/projects); pure logic (tested in Node) in
  [`orders/js/projects/`](../orders/js/projects): `schedule.js`, `links.js`, `formula.js`, `checklist.js`, `core.js`, and `api.js`
  (every read and RPC). Styles: [`orders/css/projects.css`](../orders/css/projects.css).
- **One way of working, shared by every view:** `pick.js` (the pickers), `inline.js` (change a field in place, with
  Undo; the buttons come from `kit.js` → `ie()`), `select.js` (tick boxes and the bar for several at once),
  `quick.js` (add with a title) and `command.js` (Ctrl+K and the shortcuts). `cycles.js` is the car-cycle switcher and
  "Start a new car cycle"; `kinds.js` the Kinds of work page and its dialog (063). A view only says which fields to show;
  saving, Undo, errors and permissions are the same everywhere. Edits in place save with `pm_update_item` without a
  version check (one field at a time, so the last change wins); the edit form still refuses a stale save.
- **No new libraries.** SortableJS, Frappe Gantt and calendar libraries were considered. The board uses the same
  small native drag-and-drop as the Sponsors board (now shared: [`orders/js/kanbanDnd.js`](../orders/js/kanbanDnd.js)),
  and the timeline and calendar are drawn here, because they need things those libraries don't do (baselines,
  forecast next to target, four kinds of dependency, what-if) and the site has no build step or bundled dependencies.
- **Database (051):** tables `pm_*`. Reads go through row-level security on `pm_visible()` (the Spaces the reader
  can see, worked out once per query). **Every change is a `security definer` function** (`pm_…`) that checks the
  person's Space role, validates against the Space's configuration, and writes history in the same transaction.
  Functions starting `pmx_` are internal and can't be called from the website.
- **One set of items.** Boards, backlog, list, timeline, calendar and dashboards all read `pm_items`; nothing is
  copied per view.
- **Custom field values** live in `pm_items.custom` (JSON, indexed), checked against `pm_fields` on every save.
- **Edits carry a version**: saving from an out-of-date page is refused (`OS409`) instead of overwriting. Creating
  carries an operation id, so a retry makes one item. Item numbers come from the Space row under its lock.
- **Errors the pages handle:** `OS409` someone else changed it first, `OS412` that key is taken, `OS428` something is
  missing (the detail says what: fields for a form or move, or statuses to map).

### What 051 changes outside Workbench

- New permissions `projects.*` with default grants, and a permissions snapshot (Admin → History).
- `project_update` added to the notification settings (off).
- Nothing else: no existing table, function or policy is changed.

## Tests

- `node tests/projects.test.mjs`: the database (access and privacy by role, configuration, forms, hierarchy, the
  workflow engine, dependencies, search, saved views, templates, rules, notifications, documents and links, planning,
  the roll-up).
- `node tests/projectsModules.test.mjs`: the scheduling engine, Smart Links, formulas, shared helpers.
- `npx playwright test tests/e2e/projects.spec.mjs`: the whole acceptance scenario in a browser on the fake backend.
  `PM_SHOTS=1` also saves pictures of the main pages in `test-results/pm-shots/`.
- All are part of `npm test` / `npm run test:smoke`.

## Deploying

1. Open a PR with the branch. CI runs every test; with auto-merge on, it merges when "Tests" pass.
2. Supabase's GitHub integration applies `051_projects.sql` when it reaches `main` (it's the next file after 050) and
   redeploys `send-notifications` (it gained the wording for Space messages). Or run the SQL yourself in the SQL
   editor if the integration is off. It's one transaction: all or nothing.
3. Check: the yellow "database needs an update" banner is gone for Admins; `/projects/` opens; the home screen shows
   the Workbench card.
4. First use (anyone with *Create Spaces*): Workbench → **New Space**, pick a template, add people in Settings →
   People & roles. CE divisions and subsystems come from Admin → Divisions & subsystems.
5. Optional: **email / Teams** for Workbench: Admin → Notifications → turn *Space updates* on.
6. Optional: run [`supabase/ops/cron_projects.sql`](../supabase/ops/cron_projects.sql) once, so reminders and timed
   rules also run on days nobody opens Workbench. Without it they run when someone does (at most every 30 minutes).

Nothing else needs configuring: no new secrets, buckets or GitHub settings.

## Rolling back

- **The pages:** revert the PR. The database keeps working for everything else; the Workbench pages disappear.
- **Hide Workbench but keep the data:** in Admin → Roles & permissions, untick the Workbench permissions. The home-screen
  card, the pages and every database function then refuse those roles.
- **The database:** don't drop it unless you're sure. On a database with no Space data worth keeping: unschedule
  `projects-timed` if you set it up; drop the `pm_*` tables and the `pm_*` / `pmx_*` functions; delete the
  `projects.*` permissions and their role grants; remove `project_update` from the `notifications` setting; delete 051
  from the migration ledger (041); set `SCHEMA_VERSION` (`shared/version.js`) back to 50. Test it on a copy first.

## What it doesn't do (compared with Jira)

Said plainly, so nobody expects it:

- No query language to type (JQL): filters are built from conditions, with groups one level deep.
- No time tracking / work logs, story points, velocity or burndown charts, or release / version management. Sprints
  keep a summary of what was done and carried over.
- No per-item or per-field security inside a Space: if you can see a Space you can see all of its items and
  fields. (Private Spaces are the boundary.)
- Workflow moves have conditions, required fields, comments, approvals and follow-up actions, but not arbitrary
  validators or scripts; rules have no branching ("else") and can't call other systems (no webhooks).
- No live updates: a page shows what was there when it loaded and refuses a save made from stale data.
- Files can be attached to items (10 MB each, the shared files bucket), but documents from Teams or SharePoint are
  linked, not uploaded. Previews and "recent files" come from SharePoint itself and the index (see SharePoint files);
  one.solar still can't create or edit files in SharePoint.
- Calculated fields are display-only (not filterable or sortable in the database).
- The timeline schedules forward only, in whole days, with one calendar per Space; it has no resource levelling
  and no per-person calendars. Workload uses estimates and due dates, not hours actually spent.
- Dashboards have a fixed set of widget kinds; there are no custom charts.
- Email / Teams messages are one message per event (no digests).
- Boards drag with a mouse; on a phone (and with a keyboard) every card has a **Move** menu instead.

## Known limits

- The fake backend and PGlite have one connection, so the tests check what makes concurrent use safe (row locks,
  versions, operation ids, unique keys) rather than racing two sessions.
- A list, board, timeline or calendar loads at most 2,000–3,000 items at once and says so when there are more; lists
  page from the database.
- Recognising a link's kind is a guess from its address; the person can change the title and category.
