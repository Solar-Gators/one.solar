# Events

Attendance for the team's events outside normal meetings: town halls, testing days, workdays, outreach. Leads
create an event and say who's invited; on the day, members check in by scanning a QR code; the team gets the
attendance list and stats by division and subsystem, instead of a spreadsheet. Address: **`/events/`**. Needs the
database update [`supabase/migrations/064_events.sql`](../supabase/migrations/064_events.sql); until it's applied,
every page says "Events isn't set up yet".

Events is not connected to Solar Evals, and nothing in it weighs attendance: the team decides what the numbers mean.

## Using it

| Page | Who | What it's for |
| --- | --- | --- |
| **My schedule** | every member | A **Check in now** card while check-in is open. **Your next three weeks**, this one from its Monday (on a phone the next seven days): filled is going, dashed is not answered, crossed out is can't make it; press a day to open what's on it, or to pick when there are several. It isn't there when the three weeks are empty; anything cancelled is only in the lists, and polls have no day yet. **Are you coming?**: every question that waits for you in one card, soonest first: events, with **Going / Maybe / Can't make it** (a reason is optional and only the hosts see it), polls, shifts to confirm and shifts offered to you. It's gone once everything is answered. Then what you answered, with **Change**, and your shifts, with clashes flagged; **Open sign-ups**; what you're running; and this semester: how many events you came to, a square for each, and **Show the list** (shifts counted apart). At the top: **All events**, and **Add to my calendar** in the **⋯** menu. |
| **An event** | anyone invited | Its day as a page of a calendar, the time, the place, who's hosting, who's invited, the notes (in **Are you coming?** while that's asked), your RSVP and whether you checked in, and the names of the others who are going. |
| **An event → Attendance** | its hosts, and leads with *See attendance* | Until two hours before the start: who hasn't answered, **Remind**, and everyone's answer as one bar with their faces. From then on, or once check-in is open: the numbers (invited, RSVPs, came, walk-ins, late, excused, missed, turnout) and the list. Hosts check someone in by hand, **Undo** a check-in (with Undo on the notice), mark late / on time, and **Excuse** someone (with a note). What a host finds at the top follows the event: **Edit** until its day; from that day (midnight, or six hours before the start for one just after midnight), or as soon as check-in is open or somebody is in, **Check-in code**, with the box to check people in by hand; once it's over, **Plan it again**, and the box is behind **+ Somebody missing? Add them**. The rest is always in **⋯**. |
| **An event → Log** | the same | Every change: created, edited, check-in opened / closed, who checked in (scanned or by hand, and by whom), undone, excused. |
| **Check-in screen** | hosts | Full screen for a projector or a laptop at the door: a QR code that changes every 30 seconds, the same code in big letters to type, a countdown, how many are in and the last few names. **Close check-in** when everyone's in. |
| **Team dates** | the E-board, Admins, and whoever has the role of a date | See [Team dates](#team-dates-201). |
| **All** | leads | Tabs: **Events** (every event you can see, by category: upcoming ones by week, with everyone's answers as a bar for whoever may see them; past ones as a table with who came), **Find a time** (polls) and **Shift schedules**. |
| **Stats** | *See attendance* | **People**, **Events** and **Divisions & subsystems** (below). **Count** picks Events (the default), Shifts, or both. |
| **Settings** | *Create events* | The categories (Town hall, Testing day, Workday, Outreach, Social, Other; add, rename, recolor, choose the picture, retire; green, amber, orange and red aren't offered, because they say how something is going), saved sets of sign-in questions, and **lists of people** (e.g. trained machinists) a shift role can be limited to. |
| **Find a time** | *Create events* to make one; anyone asked answers | See [Finding a time and shift schedules](#finding-a-time-and-shift-schedules-075). |
| **Shift schedules** | *Create events* to make one; anyone asked signs up | The same. |

### Team dates (201)

What the team does every year, and the role that does it: **+ New date** asks what, who does it (a role, not a person), the kind, the day
(it may stay empty), how many days before it shows in their Inbox, how it's done, whether it comes back every year, and **Show to everyone
on the team** (off to begin with).

- **Who sees one:** the E-board and Admins (*Change every team date*) and whoever has its role. Everyone on the team only when it's shown
  to everyone. Without one to see there is no Team dates in the menu. Races and reviews of the Workbench timeline are listed too, for
  whoever sees them there; they are changed there.
- **Who changes one:** the E-board and Admins every one, a role's holder those of their role (*Keep the dates of this role*). Both are
  permissions in Admin → Roles. Who has the role sees it and can mark it done either way.
- **The Inbox** has it from that many days before until it's **marked done**. Nobody has the role: the E-board and the Admins get it. A role
  handed over takes its dates along, and the new holder sees them in the update that says so.
- **Late:** one message the morning after, to the same people (`event_date_late`; words and ways in Admin → Notifications, each person's own
  choice in My account). Marked done, moved, deleted or handed over before it goes: it doesn't go.
- **A new season** moves the dates that are over by a year and asks the E-board to check the days; how the years before went stays on
  the date. Putting the season back puts the dates back.

### Making an event

**+ New event** (top bar): title, category, start (and optional end), where, notes. Then:

- **Who's invited:** a lead's own subsystem comes first, with how many people that is, and is chosen to begin with; for everybody
  else it's everyone on the team. The button says how many: **Create event for 25 people**. Or any mix of **divisions** (everyone in them), **subsystems**, **positions**
  (e.g. every Chief Engineer) and **people**. Divisions and subsystems are the ones in Admin → Divisions &
  subsystems, and who's in which is People. The invite list is worked out
  when you save, and it keeps following the team until the event starts (a new member of Battery is invited to
  Battery's upcoming events). After the event it's frozen, so past stats don't change when people move.
  People who RSVP'd, checked in or were excused stay on it even if the invite changes.
- **Message the people invited:** sends an invitation to the people newly invited by this save, by email, and on Teams if an
  Admin ticked it (when notifications are on; Admin → Notifications → *Event invitations* has a tick for each). Invitations always
  show in My schedule.
- **Teams meeting link** (optional): paste the link of a meeting made in Teams (**Copy link** there). Only Microsoft's own
  meeting addresses are accepted. See [Joining on Teams](#joining-on-teams).
- **Hosts:** the host (you, unless you pick someone) and co-hosts. Hosts and co-hosts can edit the event and run
  check-in; Admins can run any event.
- **Options:** ask people to RSVP; let members who weren't invited check in (they're marked **walk-in**); count
  check-ins as **late** after a number of minutes from the start; **Remind people an hour before** (off unless it's
  ticked): see [Emails and reminders](#emails-and-reminders).
- **Sign-in questions:** asked when someone checks in. Text, yes / no (a tick box), pick one, or a number; each can
  be required. **Add a saved set**, or **Save these questions as a set** for next time.

**The end follows the start:** change the start and the end moves by as much; on a new event it's filled in an hour later. It can be
changed or cleared.

**Moving an event:** when you change the day, time or place of an event that isn't over, the form offers **Tell the 24 people
invited**, already ticked. Everyone still expected (not the excused, nor who said they can't come) gets one line in Inbox →
Updates and, if they take invitations by email or Teams, a message, with the old and the new time. Untick it and nobody is told. Answers
stay as they are.

**Repeat → Every week** (a new event or a duplicate): pick the last day and untick the dates to skip; at most 26. Each date
becomes an ordinary event, all of them or none. **Message the people invited** sends each person one message with all the dates.
Changing one later doesn't change the others.

**Copy link** (⋯ menu; on a phone, the phone's own share window) gives the event's address. Only people who can already see the
event can open it; to let others in, use [Anyone with the link](#anyone-with-the-link-076).

**Duplicate** (in an event's **⋯**; **Plan it again** once it's over) opens the form with the same set-up a week later. **Cancel the event** (⋯ menu) keeps
it and its attendance but marks it cancelled for everyone; **Bring it back** undoes that. **Delete** removes it and
everything about it.

If your sign-in expires or the page reloads while you're filling in this form, **Find a time** or a shift schedule's, sign in again in the same tab: what you
filled in is back, with **Throw it away** at the top. It stays in that browser tab only (12 hours at most) and goes when
you save, leave without saving or sign out, or when someone else signs in.

### Joining on Teams

An event or a shift with a Teams link shows **Join on Teams** as a large button from 15 minutes before the start until the
end, on its page and on My schedule. Before that, the place says "or join on Teams" with a plain link; after it, or when it's
cancelled, there's nothing to click. The place stays what it was. A shift's link is set in **Change this shift**.

Exactly the people who can see the event can see its link. The check proves that it's a Teams meeting, not whose: anyone who
has the link can pass it on, so keep the meeting's lobby on.

### What to do differently next time

Once an event is over, its page asks its host, co-hosts and Admins **What should we do differently next time?** One box;
they can change or clear it later. When someone plans an event, the last answers (at most three) are at the top of the
form with the event each came from: first from events with the same title (numbers and dates in the title don't count),
then from the same category. **Duplicate** shows them straight away; a new event shows them as the title and category are
filled in. If nobody wrote anything, nothing shows.

Whoever can see an event can read its answer, and nobody else: the form only shows answers from events the person may
see. Cancelled events and shifts aren't asked. Writing one is in the event's log.

### What we agreed

The card **What we agreed** is on an event's page for its hosts from two hours before the start, and stays there afterwards. Pick **Work**
or **Decision**, type, pick who and by when, press Enter; the next line is ready.

- **Work** is a Workbench item at once, in the Space of the group that is invited, and its owner is told as always. If the group has no
  Space of its own where the host may add items, or more than one, the line has a box to pick it. Workbench's own rules decide who may add
  items and give them to others. Undo puts the item in the archive. What is listed here isn't repeated under Related.
- **A decision** stays on the event. Hosts press it to change or remove it. Search finds it under **Decisions**.
- **Still open from November 2:** the agreed work that isn't done, from the newest earlier meeting that has some. It is the same meeting
  if it has the same title (numbers and dates don't count) and the same divisions and subsystems are invited.

Whoever can see the event reads the card, and sees the work of the Spaces they can open. With nothing in it, only hosts see it.
Events → Settings → a category → **On its events** says whether its events have it. Shifts don't.

### Jobs for this day

On a **Workday**, until it's over, the host presses **Add a job**, types to find open work, ticks it and presses Save: what nobody has is
first, the invited group's before the rest. Only items the host may change are listed. The × takes one off again. Everyone invited sees
the jobs of Spaces they can open, with who has each. Which categories have them is in Events → Settings, like What we agreed.

After checking in, somebody with no work of their own sees **Jobs for today** under the green tick: up to five of these that nobody has,
with **I'll take it** (with Undo). If nothing was picked, or all of it is taken, up to three free jobs of their own subsystem, by the
same rule as My work. Only where they may take work on; with nothing to offer, it's just the tick.

### Checking in

1. The host presses **Open check-in and show the code**, and puts it on a screen. (More than two hours before the start it asks
   first.) If it's still open once the event is over, the event and My schedule say so to the host, with **Close it**; it never closes
   by itself, and the event is no longer under **Check in now**.
2. Members scan the QR code with their phone's camera. It opens one.solar's check-in page for that event (they sign
   in first if they aren't). They answer the questions and tap **I'm here**.
3. No phone camera? In one.solar → Events, the event shows **I'm here** while check-in is open; it asks for the code
   on the screen.
4. Under the green tick, people with open Workbench items see **What are you working on today?** Tapping an item starts it
   (with Undo). They are already checked in by then, the answer isn't kept, and **Not now** closes it
   (`orders/js/workingOn.js`). People without any see [Jobs for today](#jobs-for-this-day).

The code changes every 30 seconds and an old one stops working after about a minute, so a photo of the screen sent
to someone who isn't there won't check them in later. Check-in only works while it's open. A late scan just asks for
the code that's on the screen now. Hosts can always check someone in by hand, even after closing check-in.

Late is worked out from the start time and the event's "late after" minutes (a host can change it per person).

**Checking in by hand** takes several people at once: pick them, then **Check in 6**. One Undo takes them all back. If it
doesn't work for someone, it says who and why, and they stay picked. Once an event that counts people as late is over, it asks
whether they were **On time** or **Late**. Checked in after the event, their time is the start of the event, since nobody
knows the real one.

### The list

On an event's Attendance tab: **Everyone / Came / Late / Not here / Excused / Walk-ins**, find a name, click a
column to sort, **Columns** to choose what's shown (name, division / subsystem, position, status, RSVP and its note,
check-in time, how, walk-in, why excused, email, and each sign-in question's answer), **Saved views** to keep a
set-up under a name, and **CSV** / **Excel** to download exactly what's shown (before the event's day these are all behind one **⋯**). **Excuse everyone** excuses all the people
invited who haven't checked in, with one reason and one Undo; with a filter or a name typed it's **Excuse these 5**. Columns, sort and saved views are
remembered in this browser.

While people can still answer, **No answer yet** lists the people invited who haven't. **Copy names** and **Copy emails** copy
whoever the list shows. Whoever runs the event also has **Remind 9 people** until it starts, at the top of the page: each gets a line in their
Inbox and, if they take invitations by email or Teams, a message. Once a day for each event.

### Answering in the Inbox

"Are you coming?" in the Inbox has **Going**, **Maybe** and **Can't** (with a reason, if they like). The line goes once
it's answered; Undo brings it back.

### Who else is going

The page of an event you're invited to opens with its day, when, where and what kind, then the one question: **Are you coming?** Until you
answer, that card is the highlighted one; after that it says what you answered, and pressing another answer changes it. Once check-in is open, its button is there.

Under it, people invited to an event see the names of the others who answered **Going**, until it's over (the first 12 faces, then "+28"). Only that: not who said Maybe or
Can't, no reasons, not who hasn't answered, and not who came. Whoever isn't on its list sees no names; someone with
its link is on the list once they've joined. Someone a host excused isn't shown. Hosts and leads with *See attendance* still see every answer.
The same names are on Home, in **Your week** (167): seven squares with a mark for an event and a ring for something of yours that is due, then your events of the next two weeks with **Going** and **Can't**. An event you can answer there isn't also a line in Home's Waiting on you; the Inbox still has it.

### Stats

Filters (remembered in this browser): semester (Spring = January–April, Summer = May–July, Fall = August–December),
from / to dates, categories, division, subsystem, position, and whether **"Can't" counts as excused** (on by
default). Every table sorts by any column and downloads as CSV or Excel (**⋯** at the top, with **Copy link**). The page shows what answers "who comes?": each person as
one bar (on time, late, excused, missed, with the numbers in it), their rate and the last time. The rest is behind **Columns**,
remembered in this browser. The files always have every column.

- **Over time** (above the people): the events for 20 people or more that are over, in order, as columns: how many were invited and
  how many of them came, with the best and the lowest named. Smaller events are left out, and it says so. Click one to open it.
  The filters count here too: with a division chosen it shows that division's people.
- **People:** invited, came (walk-ins included), late, walk-ins, excused, missed, **rate**, last time they came, and
  how many of each category they came to. Click a name for every event they were invited to.
- **Events:** invited, said going, came, walk-ins, late, excused, **turnout**, and came / invited by division. The
  numbers above the table give the average turnout of what's shown: filter to one category to compare its events.
- **Divisions & subsystems:** people, average rate, and how many are at or above / below a **threshold** you set
  (only a filter: nothing happens to anyone below it). Someone in two divisions counts in both. Each division has its
  subsystems under it (**Filter → By** shows only one of the two). Click a name or a count for its people. Above
  the table, a line per division shows the average rate month by month; a point opens that month's events.
- **Copy link** (and the address bar) keeps the tab and its filters, so a link shows someone else the same table, of
  what they may see.

What counts: events that have started and weren't cancelled. An event still going on counts for people who already
checked in; the others count once it's over.

- **Rate** = events they came to that they were invited to ÷ (events they were invited to − ones they were excused
  from). Walk-ins don't raise it (they're shown on their own).
- **Turnout** = invited people who came ÷ everyone invited.
- **Excused** = a host excused them, or (unless turned off) they answered "Can't".
- **Missed** = invited, not excused, didn't check in, and the event is over.

### Who can do what

| Permission | Lets you | Given by default to |
| --- | --- | --- |
| *(any member)* | See events you're invited to and who else is going, RSVP, check in, see your own attendance | everyone accepted onto the team |
| **Create events** (`events.create`) | Create events, host them, edit the categories and question sets | Subsystem Lead, Chief Engineer, E-board, Admin |
| **See attendance** (`events.attendance`) | See every event, every attendance list and the stats; excuse people | Subsystem Lead, Chief Engineer, E-board, Admin |

Admin → Roles & permissions changes who has them. Titles like President carry no permissions; the E-board
they are part of does. Running an event (editing it, check-in, hand check-in, undo) is for its host, its co-hosts and Admins. Guests
and former members can't use Events.

## Finding a time and shift schedules (075)

Three things stay separate: **availability** (when someone says they could come), **a commitment** (a place on a
shift), and **attendance** (checking in). Saying you're free never puts you on a shift, and being on a shift isn't
attendance until you check in. Nothing here feeds Solar Evals.

### Find a time

**+ New → Find a time**: a title, the days (click or drag on the calendar, or "Weekdays" for the next few weeks),
the hours, the steps (15 / 30 / 60 min), the meeting's length, an optional deadline, who's asked (the same picker as
events), who **must attend**, and options: allow **Maybe (if needed)**, show everyone's **names** to the people asked
(off by default: they see counts only), email them, co-organizers.

People answer by **dragging over the grid** (Free or Maybe brush; start on a painted slot to clear it; arrows and
Space on a keyboard). It saves as they go. Times are always Eastern (the team's time); someone whose browser is in
another zone gets a note. The organizers see the heatmap (filter by division, subsystem or must-attend), who hasn't
answered, and the **best times**: anyone who must attend first, then the most free, then the most maybe.
**Make it an event** opens the event form filled in (title, people, time); saving it closes the poll and tells the
people asked.

### Shift schedules

**+ New → Shift schedule**: title, notes, who's asked, and how people get on shifts:

| Mode | What happens |
| --- | --- |
| **They sign up** | Members pick shifts on the sign-up sheet. A full role has a waitlist; the first in line gets a place that opens (and is told). |
| **I assign** | Organizers put people on shifts; they confirm (or say they can't). |
| **Ask availability, I assign** | People say which shifts they can do (a shift poll); organizers assign, seeing who's free first. |
| **Ask availability, suggest** | The same, and **Suggest** fills the gaps fairly (only free and eligible people; hardest shifts first; fewest hours first; never double-booked). Suggestions are visible only to organizers until **Send out**. |

Rules: approve sign-ups, assignments need confirming, waitlist, swaps, no double-booking, sign-up opens / closes,
cancel cut-off (hours before; after that, ask an organizer or give the shift away), at least / at most shifts each,
late after N minutes, and sign-in questions. A schedule starts as a **draft** (organizers only) and is **published**
to the people asked; **Close sign-up** (in **⋯**) stops new sign-ups.

Shifts: **+ Add shifts** makes them from a repeat (once / daily / weekly on chosen days, every 1–4, from–until,
start time and length, optionally split into shorter shifts, skipping the team's breaks from Workbench key dates)
with a preview of how many; **Once** adds just one, with a start, an end, notes and a Teams link. Each shift has **roles** (Helper, Machinist, Driver…) with at
least / at most, and who may take them (anyone asked, a list, a division, a subsystem or a position). Repeats keep
wall-clock time, start and end (6 pm stays 6 pm, and 10 pm to 6 am still ends at 6 am, when the clocks change). Changing a repeat changes all its shifts still to come (their times only if you change its start, length or split),
or only from a date on; a shift changed by itself leaves the repeat. People on a shift that moves are asked to
confirm again; on one that's cancelled, they're told.

Organizers work on **Coverage**: gaps first (or next 7 days, all, past), a bar per role, people as chips (click one
to move, take off, approve), **+ assign** (tick several at once, as many as there are places left; people free for it first, with their hours so far and clashes),
sign-ups to approve (one at a time, or **Approve all 12**), and the repeats. **Sign-up sheet** is what members see. **People** shows shifts, hours and
who's below the minimum. **Log** has every change. ⋯ → **Copy to new dates** or **Save as a template** (offered
when making a new schedule).

Members: **Sign up** / **Join waitlist**, **Cancel**, **Give it to someone** (anyone, or a person; you stay on it
until it's taken), and **Take it** on shifts up for grabs.

**Each shift is an event underneath** (`ev_events.kind = 'shift'`): the people on it are its invite list, so the
check-in screen, hand check-in, late, excused, walk-ins and the attendance list all work as for events. A shift's
page links back to its schedule; it's changed and cancelled from there. Stats count events only unless **Count** says
Shifts or both.

### Anyone with the link (076)

Who's invited (an event) or asked (a poll or schedule) can be **Anyone on the team with the link** instead of naming
divisions, subsystems, positions or people. Nobody gets a message. After saving, the organizers see an **Invite link**
box on the page: **Copy link**, and **New link** (the old link stops working; people who already joined stay).
Whoever on the team opens it (signing in first if needed) is added, and from then on it's as if they'd been invited:
RSVP and check-in, answering the poll, the sign-up sheet. Guests (accounts not accepted yet) can't join. The link
doesn't let anyone in to a cancelled or finished event, a closed poll, or a schedule that's a draft (until published)
or closed. Switching the invite to something else turns the link off but keeps who joined ("N who joined by link").
Making an event from a poll brings the people who joined the poll along. A shift poll has no link of its own: share
the schedule's.

### In your own calendar

**Add to calendar** on an event that isn't over, **Add to my calendar** on My schedule (tick what to add) and **Add my
shifts to my calendar** on a sign-up sheet save a standard calendar file (`.ics`) made in the page. Outlook, Apple and
Google calendars open it. One event can also be opened in **Google Calendar** filled in; that link gives Google the
event's title, time, place and address here. Notes are never included. A Teams
link is in the file, but not in the Google link.

- It's a copy: **later changes don't follow**. Each event keeps the same id, so adding a newer file updates it in
  calendars that follow the standard. The Google link makes a second copy each time.
- Midnight to midnight (or 11:59 PM), Eastern, goes in as whole days. An event with no end goes in for one hour, and
  says so. My schedule leaves out events you said no to, waitlist places and anything cancelled; a "maybe", or a shift
  you haven't confirmed, is marked tentative.

### Emails and reminders

**Event reminders** (`event_reminder`): when the host ticked **Remind people an hour before**, everyone invited who isn't
excused and hasn't said they can't come gets one message within the hour before the start, with the Teams link. By email and
Teams, whichever they have on in My account, where they can turn just this one off; Admin → Notifications turns it off for the
team or changes the wording. If the event is cancelled, moved or deleted before the message goes out, it isn't sent; an event
moved to later is announced again at its new time. Without
[`supabase/ops/cron_events.sql`](../supabase/ops/cron_events.sql) and `cron_send_notifications.sql` it only goes out when
someone happens to have one.solar open, so it can be late or not go out at all. It's never sent once the event has started.

**Shifts** (`event_schedule`) and **Availability polls** (`event_poll`, apart since 189, each with its own ticks and words): a poll or schedule that opens, a reminder a day
before a poll's deadline (to those who haven't answered) and a day before a shift, being put on / moved / taken off
a shift, a cancelled or moved shift, a waitlist place, a shift offered to you, and (to organizers) sign-ups to
approve and "can't make it". Admin → Notifications turns it off or changes the wording. The timed ones run when
someone opens Events (at most every 15 minutes); [`supabase/ops/cron_events.sql`](../supabase/ops/cron_events.sql)
optionally runs them every 15 minutes from the database.

**On Teams** (`187_events_on_teams.sql`): event invitations (also moved, cancelled, back on, *Are you coming?*) and shifts and
polls can go out on Teams as well as by email. It's off until an Admin ticks **Teams** for *Event invitations*, *Shifts* or
*Availability polls* in Admin → Notifications; then each person can turn it off for themselves in My account. The card has the
day, time and place under each other and a button that opens it. Messages about events go to Teams twenty in five minutes
([why](MAINTAINING.md#2b-teams-and-optionally-email-with-power-automate)), so an invitation to 60 people takes about ten
minutes there; the emails all go at once. One that stopped being true while it waited isn't sent.

## How it's built

- **Database** (`064_events.sql`): `ev_categories`, `ev_events` (the invite and sign-in questions are JSON on the
  event), `ev_invitees` (worked out from the invite; holds "excused"), `ev_rsvps`, `ev_attendance` (time, how, by whom,
  late, walk-in, answers), `ev_log`, `ev_templates` (question sets), and `ev_secrets` (each event's check-in secret,
  readable by nobody). Row-level security: members read their own invitations, RSVPs and check-ins and the events
  they're invited to; hosts read their events'; *See attendance* reads everything. Every change goes through a
  function (`ev_save_event`, `ev_rsvp`, `ev_set_checkin`, `ev_checkin_code`, `ev_check_in`, `ev_host_check_in`,
  `ev_remove_attendance` / `ev_restore_attendance`, `ev_set_late`, `ev_set_excused`, `ev_save_category`,
  `ev_save_template`, `ev_delete_event`, `ev_sync`) that checks who's asking and logs the change.
- **The code:** six hex characters from `md5(secret : 30-second window)`. `ev_checkin_code` gives it to hosts while
  check-in is open; `ev_check_in` accepts this window's code and the two before it (about a minute to scan and sign in).
- **Pages:** [`events/index.html`](../events/index.html) is the app's shell (the same code as Orders; see
  `orders/js/appMode.js`), with pages in [`orders/js/views/events/`](../orders/js/views/events), data access in
  [`orders/js/events/api.js`](../orders/js/events/api.js), and the pure logic (standing, wording, CSV, stats) in
  [`core.js`](../orders/js/events/core.js) and [`stats.js`](../orders/js/events/stats.js). The stats are worked out
  in the browser from what the person may read. Styles: [`orders/css/events.css`](../orders/css/events.css).
- **Invitations:** `event_invite` rows in the notification outbox, sent by `send-notifications` like the other
  apps' messages (the template is editable in Admin → Notifications). Cancelling an event, or putting it back on, tells
  everyone invited the same way (103), unless it's already over; the reason given is included.
- **Easier events** (`157_easier_events.sql`): `ev_save_event` takes `tell_moved` and says how many were `told`; `ev_ask_again`
  reminds (`ev_events.rsvp_asked_at` keeps it to once a day); `ev_save_repeat` saves the same event at several times. All send
  `event_invite` messages and `os_notices` lines (`event_moved`, `event_ask`), which `my_notice_updates` shows only while they're true.
- **Team dates** (`200_team_dates.sql`): `ev_team_dates` with `ev_team_date_years` for the years before. `ev_team_dates()` reads, `ev_save_team_date`,
  `ev_start_team_dates`, `ev_team_date_done` and `ev_delete_team_date` change; `evx_dates_new_season` runs on the season's own row, `ev_dates_inbox`
  is a part of `my_inbox`, and `evx_late_dates` a part of `ev_run_scheduled`. Who may see one is the table's read rule.
- **Who else is going** (`166_whos_going.sql`): `ev_going(event)` gives the names of the others whose answer is `yes`, to someone in
  `ev_invitees`. Who may read `ev_rsvps` didn't change.
- **What we agreed and Jobs for this day** (`meeting_work.sql`): `ev_decisions`, and `pm_refs.what` = `agreed` or `job` on the link between an item and the event.
  `ev_work(event)` gives the page everything at once; `ev_agree_work` makes the item with `pm_create_item` and links it, both or neither;
  `ev_event_work` puts an item on a list or takes it off; `ev_save_decision`, `ev_delete_decision`. `ev_free_jobs` is what is offered after
  check-in. `ev_categories.agreed` and `.jobs` are the settings.
  Which meeting is "last time" is `evx_series_key`, the same rule as `seriesKey` in `lessons.js`: change one, change the other.
- **Scheduling** (`075_scheduling.sql`): `ev_polls`, `ev_poll_invitees`, `ev_availability` (one row per person and
  poll; `marks` is `{ "YYYY-MM-DD": "0120…" }`, one character per slot: 0 not free, 1 free, 2 maybe; a shift poll is
  `{ shiftId: "1" }`); `ev_schedules`, `ev_schedule_invitees`, `ev_series` (the repeat rule as JSON, plus skipped
  dates), `ev_shift_roles`, `ev_commitments` (proposed / requested / pending / confirmed / waitlisted / declined /
  cancelled; requested, pending and confirmed hold a place), `ev_swaps`, `ev_lists` / `ev_list_members`, and
  `ev_schedule_state`. Shifts are `ev_events` rows with `kind = 'shift'`. The last place can't be taken twice: a sign-up
  locks its role row (`for update`) and counts inside the lock, and a unique index allows one active place per person
  per shift. Results hide names unless the person organizes the poll, has *See attendance*, or the poll shows names.
  Pure logic in [`slots.js`](../orders/js/events/slots.js) (grid, heatmap, best times, time zones) and
  [`shifts.js`](../orders/js/events/shifts.js) (coverage, repeats, eligibility, suggestions); pages
  [`poll.js`](../orders/js/views/events/poll.js) and [`schedule.js`](../orders/js/views/events/schedule.js).
- **Teams links and reminders** (`153_teams_meetings.sql`): `ev_events.teams_link` (checked by `evx_is_teams_link`; the same
  rule is in [`teams.js`](../orders/js/events/teams.js) and in `send-notifications`) and `ev_events.remind_hour`.
  `evx_remind_hour()` runs every time Events' timed work is started and queues the messages; `ev_reminders` remembers who was
  told about which start time. The log of messages never holds the link: `claim_notifications` adds it for the sender only,
  and drops a reminder that stopped being true.
- **Invite links** (`076_invite_links.sql`): the invite JSON gains `"link": true` and `"joined": [ids]`. `joined` is
  only ever set by the database (`ev_join_link`); saving keeps the stored list whatever the browser sends
  (`evx_keep_joined`). The secret is in `ev_links` (one per event / poll / schedule, readable by nobody); organizers
  get it from `ev_invite_link(kind, id, new)`. The link is `events/#/events/join/<secret>`
  ([`linkbox.js`](../orders/js/views/events/linkbox.js)).

## Tests

- [`tests/events.test.mjs`](../tests/events.test.mjs): the database (permissions, invitations from divisions /
  subsystems / positions / people, who sees what, RSVPs, the check-in code, questions and answers, walk-ins, late,
  hand check-in, undo, excused, the log, syncing invite lists, cancelling, categories, question sets, emails).
- [`tests/eventsModules.test.mjs`](../tests/eventsModules.test.mjs): standing, wording, CSV and every stat.
- [`tests/easierEvents.test.mjs`](../tests/easierEvents.test.mjs) and [`tests/e2e/easierEvents.spec.mjs`](../tests/e2e/easierEvents.spec.mjs):
  telling people an event moved, reminding, checking in several people and afterwards, every week, and answering in the Inbox.
- [`tests/e2e/runningEvents.spec.mjs`](../tests/e2e/runningEvents.spec.mjs): the end that follows the start, one button for check-in and
  its screen, check-in left open, Copy link, several people on a shift at once, Approve all, and poll and schedule forms coming back.
- [`tests/whosGoing.test.mjs`](../tests/whosGoing.test.mjs): who sees the names of the people going, and that nothing else comes along.
- [`tests/e2e/lookEvents.spec.mjs`](../tests/e2e/lookEvents.spec.mjs): the card that asks, the host's page before the event, All events by week, and
  what a member and someone who isn't invited see of the answers.
- [`tests/eventLessons.test.mjs`](../tests/eventLessons.test.mjs) and [`tests/e2e/eventLessons.spec.mjs`](../tests/e2e/eventLessons.spec.mjs):
  what to do differently next time (who writes and reads it, which answers a new event shows).
- [`tests/meetingWork.test.mjs`](../tests/meetingWork.test.mjs) and [`tests/e2e/meetingWork.spec.mjs`](../tests/e2e/meetingWork.spec.mjs):
  what we agreed: who writes and reads it, that hosting gives nobody more in a Space, last time's open work, the jobs of a workday, Search and a person's AI.
- [`tests/eventCalendar.test.mjs`](../tests/eventCalendar.test.mjs): the calendar file (clock changes, whole days, ids,
  escaping, long lines) and the Google link.
- [`tests/teamsMeetings.test.mjs`](../tests/teamsMeetings.test.mjs) and
  [`tests/e2e/teamsMeetings.spec.mjs`](../tests/e2e/teamsMeetings.spec.mjs): Teams links (which addresses count, who sees them,
  when the button shows) and the reminder an hour before (who gets it, clock changes, cancelled and moved events).
- [`tests/e2e/events.spec.mjs`](../tests/e2e/events.spec.mjs): a lead makes an event, a member RSVPs and scans in,
  an old code is refused, the lead's list (answers, hand check-in, Undo, filters, CSV, log) and the stats.
- [`tests/scheduling.test.mjs`](../tests/scheduling.test.mjs): polls (answers, privacy of names, deadlines, deciding),
  schedules (draft / published, sign-up, waitlist and promotion, the last place, cut-off, limits, approval,
  assignments, suggestions, moves, swaps), repeats (daylight saving, splits, every other week, "this and later",
  skips), copies and templates, conflicts, people who leave, reminders, search and links. The tests run on a single
  connection, so true concurrency isn't tested; the test checks the lock is there.
- [`tests/eventsModules.test.mjs`](../tests/eventsModules.test.mjs) also covers slots, best times, time zones, role
  fill, repeats, eligibility and suggestions; [`tests/e2e/scheduling.spec.mjs`](../tests/e2e/scheduling.spec.mjs)
  clicks through a poll (answered by dragging, made into an event) and a schedule (sign-up, swap, coverage).
- [`tests/inviteLinks.test.mjs`](../tests/inviteLinks.test.mjs): invite links for events, polls and schedules (only
  organizers get the link, guests can't join, the browser can't set who joined, new link, link off, closed / draft /
  cancelled); [`tests/e2e/inviteLinks.spec.mjs`](../tests/e2e/inviteLinks.spec.mjs) clicks through one.

## Deploying

1. Open a PR. CI runs every test; with auto-merge on, it merges when "Tests" pass.
2. Supabase's GitHub integration applies `064_events.sql` when it reaches `main`, and redeploys `send-notifications`
   (it gained the wording for invitation emails). If the integration is off, run the SQL in the SQL editor and
   redeploy the function. It's one transaction: all or nothing.
3. Check: the "database needs an update" banner is gone for Admins; `/events/` opens; the home screen shows the
   Events card.
4. Invitations go out only when a host ticks "Message the people invited" and notifications are on. Admin →
   Notifications → *Event invitations* turns them off, or changes their wording.

No new secrets, buckets or GitHub settings. Scheduling (075) deploys the same way: the migration applies on merge
and `send-notifications` redeploys (it gained `event_schedule`). Optionally run
[`supabase/ops/cron_events.sql`](../supabase/ops/cron_events.sql) once so reminders go out on quiet days too.
Invite links (076) apply on merge as well; nothing to run by hand.

## Rolling back

- **The pages:** revert the PR. Everything else keeps working; the Events pages disappear.
- **Hide it but keep the data:** in Admin → Roles & permissions, untick the Events permissions (members still see
  their own invitations), or hide the card in Admin → Home screen.
- **The database:** only on a database with no event data worth keeping: drop the `ev_*` tables and the `ev_*` /
  `evx_*` functions; delete the `events.*` permissions and their role grants; delete 064 from the migration ledger
  (041); set `SCHEMA_VERSION` (`shared/version.js`) back to 63. Test it on a copy first.
- **Scheduling only:** reverting the PR hides polls and schedules; shifts stay as events with `kind = 'shift'` and keep
  their attendance. Undoing 075 itself is a hand-written script (drop its tables and functions, put back 064's
  versions of the functions it replaced); don't, unless the data isn't worth keeping.

## Known limits

- Events themselves don't repeat: use **Duplicate** (a week later). Shift schedules have repeats.
- A calendar entry is a copy: later changes don't follow it. No subscribed calendar, and no Teams export.
- Times are Eastern for everyone (with a note for anyone whose browser is elsewhere).
- A repeat makes at most 200 shifts at a time.
- Saved views, list columns and stats filters are kept per browser, not shared between leads.
- Only team members check in (no guests or visitors). Someone without a phone is checked in by a host.
- The check-in screen needs to stay open (it fetches each new code); a host's laptop going to sleep stops it.
