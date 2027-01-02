# GatorWire

**https://one.ufsolargators.org/gatorwire/** · [`gatorwire/index.html`](../gatorwire/index.html)

Turns a draw.io wiring diagram into a full wiring spec: every connector, conductor, and splice defined in one place.

## Work on the car with the team
Sign in to one.solar and open GatorWire: the current car is there. No token, no file to pick.

- **Everyone on the team can look** at every car, click around and export. Guests, former members and people who are signed out can't see the team's wiring.
- **Changing it needs access.** The Chief Engineers and leads of the Electrical and Powertrain divisions have it for as long as they hold that role, and so do Admins. They can give it to anyone on the team, and take it away: click the button at the top right (**Saved**), then **Who can edit**. Access covers every car, and ends when someone leaves the team.
- **Without access** the page is for looking: details are plain text and the controls for changing things aren't there. **Asking:** click anything on the drawing, then **Ask for access** under its details; the Chief Engineers and leads get it in their Inbox, with **Allow** and **Not now**, and the answer comes to yours. After a "not now" you can ask again three days later.
- **It saves by itself** a few seconds after a change. The button says who saved last. What a teammate saves shows on your screen within about half a minute. If you both changed the same thing, GatorWire asks which to keep. While you're typing in a box, it waits with a teammate's changes until you leave the box.
- **Not saved?** The button says so, your changes stay in this browser, and it keeps trying, also the next time you open the page.
- **You signed out** in another tab: the car goes from the screen and from this browser. Changes that weren't saved yet wait under your name in this browser, and are saved when you open GatorWire again.

**The name at the top left** switches between cars, and **On my own**. Chief Engineers, leads and Admins also find there:
- **Start a new car:** empty, or a copy of another car with its drawing, connectors and part details. In a copy, every wire length becomes *To be decided* (untick it to keep them) and the old length goes in the wire's notes; **Parts & wires** then lists what's left to measure.
- **Bring in a file:** a file from **Save file** becomes a car. GatorWire reads it back afterwards and says whether everything matches the file.

Behind the button at the top right: **Older versions** (every save of the last week, then one a day for 90 days, then one a week; one with a name is always kept; **Bring back** makes an old one the newest, and loses nothing; what an AI changed for you is always a version of its own), **Rename**, and **Lock** (nobody can change that car until it's unlocked: for a car that's finished).

An Admin chooses which divisions look after the wiring: **Who can edit** → **Choose the divisions**.

**Ask your own AI.** If you connected one ([Connecting your own AI](ai-access.md)), it can answer things like *what is on pin 4 of the bulkhead plug* or *which wires go to the battery box*. With access to change the wiring, it can also fill in details and add or remove wires, connectors and pins for you. It never writes over a teammate's change, and **Older versions** brings back what it changed.

## Workflow
1. **Upload a drawing:** bring in a `.drawio` wiring diagram. GatorWire finds every shape and asks which are components and which are just zones.
2. **Point at anything on the diagram** to see what it is, what it joins and what's still missing. **Click it** and its whole run lights up while the rest fades, with a panel beside the drawing for its runs, wires and details. Click empty space or press Escape to close it. In the panel:
   - a **connector or splice** shows where each pin goes, from the item at one end to the item at the other, with every wire on the way. If several runs go through it, a list beside the heading shows them one at a time. Type, part number and the rest are folded under **Details**. An end that isn't connected yet says so.
   - an **item** shows everything it's connected to. **Open the list** has it pin by pin.
   - **Open pins and wires** shows the board: every pin, and which wire goes where. A wire never passes over a box it isn't connected to, and pointing at one brings its whole run forward.
   - a **wire** shows the item at each end.

   **Double click** (or double tap) a wire, item, connector or splice to go straight to its pins and wires; Enter does the same once one is picked. Going back leaves the drawing where it was.

   On the board, name pins and cavities, and lay wires two clicks at a time.
3. **Add connectors and splices** anywhere along a run, then place them on the drawing when prompted. **Edit drawing** opens Draw.io in the page whenever the diagram itself needs changing.
4. **Export finalised:** one read-only `.html` of the finished diagram. It opens in any browser, still shows what every wire joins, and can't be edited.

**From anywhere in one.solar:** the search (**Ctrl + K**) finds a wire, connector, splice, item or box of the current car by name ("CAN H", "battery cable") and opens GatorWire at it, for everyone on the team. In the menu it's **Wiring (GatorWire)**, and the Spaces of the subsystems called Low Voltage and Battery Pack have a link to it.

**Find a part, pin or wire** (in the toolbar) goes straight to it on the drawing. Everything about files, exports and **Clear all** is under **File**; on a phone, that and **Edit drawing** are under **•••**.

**How this works**, beside the zoom buttons, is the legend: the kinds of boxes and the line colors that are on the open drawing, as they look there. The words for a color come from the legend drawn on the drawing (a text box with a colored bar and words on each line), or else from the project's color rules. The read-only page has it too.

**Edit legend** in that card is for whoever can edit the wiring: change the words, hide a row, change the order, add a row, or go **Back to the automatic legend**. It belongs to that car, and only the changes are kept, so something new on the drawing still turns up by itself. A color without a name says so there; people who can only look don't see it.

**With the keyboard:** Tab reaches the drawing, the arrow keys go from box to box, Enter opens one and Escape goes back to it. In **Parts & wires**, opening a row puts the cursor in its first empty box, and Enter in the last box goes on to the next row.

## Which part, which gauge, how long
The panel on the right holds the details of whatever you clicked, and saves as you go (**Undo** is at the bottom, or Ctrl Z):
- **Wires:** gauge, color, length (type `350`, `35 cm`, `1.2 m` or `14 in`), wire type, harness, printed label, notes. The gauge you used last is one click away. Pick several wires by their numbers to set them all at once.
- **Connectors:** type, number of pins, pins or sockets, maker, part number, link, notes. **Items and splices:** part name, maker, part number, link, notes.
- Nothing to type yet? **…** beside a box says *To be decided*, *Not known* or *Doesn't apply*.

**Parts & wires** (in the toolbar, with a count of what's unfinished) lists everything that's missing something. Tick several rows to set the same thing on all of them. **File → Export** has the wire list, the connector pinouts and a parts list as `.csv`, and the read-only page shows the details too.

If you and a teammate fill in different details of the same wire at the same time, both are kept. GatorWire only asks when you both changed the same one.

## Working on your own
Choose **On my own** at the top left, or don't sign in: then GatorWire works in this browser only, with no account and nothing uploaded. Opening a file while a car is open does the same; it never replaces the team's project. **Save file** writes one `.json` holding the data, the drawing, and its picture, and **Open file** picks it back up on any computer. This is useful for trying things out without touching the team's project.

### Where the details are kept in a project file
Nearly all of them use places the format already had: `overrides` (`gauge`, `color`, `wire_spec`, `family`, `cavity_count`, `gender`, `manufacturer`, `mpn`), `length_mm` (always millimetres), `wire_label`, `harness_id` and `notes`. Two are new and optional: `part_name` and `link`. So is `project.legend`, what people changed about the legend ([`legend.js`](../tools/gatorwire/legend.js)). The version number is still 1: older files open unchanged, and an older GatorWire keeps the new ones when it saves.

## Where the wiring is kept
In one.solar's database, in tables only its own functions can read or write ([migration 134](../supabase/migrations/134_team_wiring.sql), [reference](reference/schema/gatorwire.md)). A save says which version it replaces; if somebody saved in between, it's refused, and GatorWire merges and tries again. One person's saves within ten minutes are one line in the history, unless many things disappeared. A big car is about 400 KB, kept compressed at about 55 KB a version; 40 named versions, 3 MB for one project and 40 cars are the most it takes. It's in the nightly backup with everything else. Why it moved from GitHub: [decision 16](decisions/016-wiring-in-the-database.md).

**While one.solar is being updated** the page can be a few minutes ahead of the database. It then says so, shows this browser's own copy, and offers the team's cars once they're there. An old GitHub token is deleted from the browser as soon as the new page is working; changes that were never sent are offered as a file.

**Try it as different people:** `npm run gatorwire:practice`, then open http://localhost:5232/gatorwire/. A made-up car and a switch between a lead, someone who can't edit and someone with access; nothing there is real.

## Updating GatorWire
`gatorwire/index.html` is a built, single-file app, and only the build exists: its readable source isn't on GitHub (Custom-Apps holds a build too). So new things are written as plain files in [`tools/gatorwire/`](../tools/gatorwire) and joined to the build. Never edit `gatorwire/` by hand; change a file in `tools/gatorwire/`, then run `npm run gatorwire`.

To put in a new build:

1. Replace `gatorwire/index.html` with the new build.
2. Run `npm ci`, then `npm run gatorwire` (from the repo folder), then commit everything it changed in `gatorwire/`.

`npm run gatorwire` ([`tools/gatorwire-onesolar.mjs`](../tools/gatorwire-onesolar.mjs)) makes the build fit one.solar, and it's safe to run more than once:
- **The team's wiring:** [`team.js`](../tools/gatorwire/team.js) opens, saves and merges, [`team-windows.js`](../tools/gatorwire/team-windows.js) and `team.css` are the windows, and [`team-hooks.mjs`](../tools/gatorwire/team-hooks.mjs) takes the build's own GitHub sharing out and joins these in. "Can this person change it?" has one answer for the whole page: `GatorWireTeam.may()` (`useMay()` in a component, `:root[data-gw-edit="no"]` in a style). It only decides what's shown; the database decides what's allowed. Tests: `node tests/run-all.mjs gatorwire` and `tests/e2e/gatorwireTeam.spec.mjs`.
- **The one.solar look:** the one.solar top bar (logo back to the home screen, and the shared Light / Dark switch) above GatorWire's toolbar, from [`gatorwire/onesolar-skin.css`](../gatorwire/onesolar-skin.css) and [`onesolar-skin.js`](../gatorwire/onesolar-skin.js). GatorWire's dark colours are already one.solar's; `gatorwire/onesolar-light.css` is generated with the light version of every colour the build writes into its styles.
- **Runs, details, the board and the toolbar:** [`runs.js`](../tools/gatorwire/runs.js) follows the wires, [`facts.js`](../tools/gatorwire/facts.js) reads and writes the details and makes the exports, [`panel.js`](../tools/gatorwire/panel.js) and `panel.css` are what you see, [`lanes.js`](../tools/gatorwire/lanes.js) and `board.js` lay out the board, `drawing.js` lights up runs, `toolbar.js` has the File button and the search box, `how.js` and `legend.js` are "How this works", and `wire-click.js` tells a click on a line or a box from a double click. They're copied to `gatorwire/addon/`, and [`hooks.mjs`](../tools/gatorwire/hooks.mjs) changes about 40 short pieces of the build to call them. Tests: `node tests/run-all.mjs gatorwire` and `tests/e2e/gatorwireRuns.spec.mjs`.
- **Safe drawings:** a project file could hide code in its drawing, so drawings are cleaned with [DOMPurify](https://github.com/cure53/DOMPurify) before they're shown, printed or exported, and the page's Content-Security-Policy runs only GatorWire's own script. (Code: [`clean-drawing.js`](../tools/gatorwire/clean-drawing.js), [`csp.mjs`](../tools/csp.mjs).) To update DOMPurify: `npm install -D --save-exact dompurify@latest`, then `npm run gatorwire`.

The build is minified, so the tool finds the parts it changes by what the code looks like. If a future build is very different, it stops and says what it couldn't find. If the original source turns up, the longer-term fix is to move all of this into it.
