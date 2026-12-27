# GatorWire

**https://one.ufsolargators.org/gatorwire/** · [`gatorwire/index.html`](../gatorwire/index.html)

Turns a draw.io wiring diagram into a full wiring spec: every connector, conductor, and splice defined in one place.

## Work on Car 5 with the team
The Car 5 project lives in **[Solar-Gators/Gator-Wire](https://github.com/Solar-Gators/Gator-Wire)**, and everyone edits it at the same time.

1. **Make a token, once.** Follow the steps in the [Gator-Wire README](https://github.com/Solar-Gators/Gator-Wire#getting-started). It takes about five minutes.
2. **Connect.** Open GatorWire, click **In this browser · Share** at the top right, paste your token, and click **Connect**.
3. **Work.** Your edits save on their own, and teammates' changes show up within about half a minute. If two people change the same thing, the app asks which version to keep.

Without a token you can still connect and look at Car 5, but you can't save.

## Workflow
1. **Upload drawing:** bring in a `.drawio` wiring diagram. GatorWire finds every shape and asks which are components and which are just zones.
2. **Point at anything on the diagram** to see what it is, what it joins and what's still missing. **Click it** and its whole run lights up while the rest fades, with a panel beside the drawing for its runs, wires and details. Click empty space or press Escape to close it. In the panel:
   - a **connector or splice** shows the whole run, from the item at one end to the item at the other, with everything on the way in between. If several runs go through it, buttons at the top show them one at a time. An end that isn't connected yet says so.
   - an **item** shows everything it's connected to. **Open the list** has it pin by pin.
   - **Open pins and wires** shows the board: every pin, and which wire goes where. A wire never passes over a box it isn't connected to, and pointing at one brings its whole run forward.
   - a **wire** shows the item at each end.

   On the board, name pins and cavities, and lay wires two clicks at a time.
3. **Add connectors and splices** anywhere along a run, then place them on the drawing when prompted. **Edit drawing** opens Draw.io in the page whenever the diagram itself needs changing.
4. **Export finalised:** one read-only `.html` of the finished diagram. It opens in any browser, still shows what every wire joins, and can't be edited.

**Find a part, pin or wire** (in the toolbar) goes straight to it on the drawing. Everything about files, exports and **Clear all** is under **File**.

## Which part, which gauge, how long
The panel on the right holds the details of whatever you clicked, and saves as you go (**Undo** is at the bottom, or Ctrl Z):
- **Wires:** gauge, colour, length (type `350`, `35 cm`, `1.2 m` or `14 in`), wire type, harness, printed label, notes. The gauge you used last is one click away. Pick several wires by their numbers to set them all at once.
- **Connectors:** type, number of pins, pins or sockets, maker, part number, link, notes. **Items and splices:** part name, maker, part number, link, notes.
- Nothing to type yet? **…** beside a box says *To be decided*, *Not known* or *Doesn't apply*.

**Parts & wires** (in the toolbar, with a count of what's unfinished) lists everything that's missing something. Tick several rows to set the same thing on all of them. **File → Export** has the wire list, the connector pinouts and a parts list as `.csv`, and the read-only page shows the details too.

If you and a teammate fill in different details of the same wire at the same time, both are kept. GatorWire only asks when you both changed the same one.

## Working on your own
Skip the **Share** button and GatorWire works entirely offline, with no account and nothing uploaded. **Save file** writes one `.json` holding the data, the drawing, and its picture, and **Open file** picks it back up on any computer. This is useful for trying things out without touching the team's project.

### Where the details are kept in a project file
Nearly all of them use places the format already had: `overrides` (`gauge`, `color`, `wire_spec`, `family`, `cavity_count`, `gender`, `manufacturer`, `mpn`), `length_mm` (always millimetres), `wire_label`, `harness_id` and `notes`. Two are new and optional: `part_name` and `link`. The version number is still 1: older files open unchanged, and an older GatorWire keeps the new two when it saves.

## Updating GatorWire
`gatorwire/index.html` is a built, single-file app, and only the build exists: its readable source isn't on GitHub (Custom-Apps holds a build too). So new things are written as plain files in [`tools/gatorwire/`](../tools/gatorwire) and joined to the build. Never edit `gatorwire/` by hand; change a file in `tools/gatorwire/`, then run `npm run gatorwire`.

To put in a new build:

1. Replace `gatorwire/index.html` with the new build.
2. Run `npm ci`, then `npm run gatorwire` (from the repo folder), then commit everything it changed in `gatorwire/`.

`npm run gatorwire` ([`tools/gatorwire-onesolar.mjs`](../tools/gatorwire-onesolar.mjs)) makes the build fit one.solar, and it's safe to run more than once:
- **Picking the shared file:** the Share dialog lists every `.json` file in the repository (with its size) to pick from, plus **A new file…** to start a separate project, instead of a box where you had to type the exact file name. **↻ Refresh** looks again. Private repositories are listed once you paste your token. (Code: [`tools/gatorwire/file-picker.js`](../tools/gatorwire/file-picker.js).)
- **The Share button** (top right) is a real button with plainer words: **Share with the team** (orange, not shared yet), **View only · add a token to edit** (shared, no token), **Shared · up to date**, and so on. Click it to share, add your token or check for changes.
- **The one.solar look:** the one.solar top bar (logo back to the home screen, and the shared Light / Dark switch) above GatorWire's toolbar, from [`gatorwire/onesolar-skin.css`](../gatorwire/onesolar-skin.css) and [`onesolar-skin.js`](../gatorwire/onesolar-skin.js). GatorWire's dark colours are already one.solar's; `gatorwire/onesolar-light.css` is generated with the light version of every colour the build writes into its styles.
- **Runs, details, the board and the toolbar:** [`runs.js`](../tools/gatorwire/runs.js) follows the wires, [`facts.js`](../tools/gatorwire/facts.js) reads and writes the details and makes the exports, [`panel.js`](../tools/gatorwire/panel.js) and `panel.css` are what you see, [`lanes.js`](../tools/gatorwire/lanes.js) and `board.js` lay out the board, `drawing.js` lights up runs, `toolbar.js` has the File button and the search box. They're copied to `gatorwire/addon/`, and [`hooks.mjs`](../tools/gatorwire/hooks.mjs) changes about 40 short pieces of the build to call them. Tests: `node tests/run-all.mjs gatorwire` and `tests/e2e/gatorwireRuns.spec.mjs`.
- **Safe drawings:** a project file could hide code in its drawing, so drawings are cleaned with [DOMPurify](https://github.com/cure53/DOMPurify) before they're shown, printed or exported, and the page's Content-Security-Policy runs only GatorWire's own script. (Code: [`clean-drawing.js`](../tools/gatorwire/clean-drawing.js), [`csp.mjs`](../tools/csp.mjs).) To update DOMPurify: `npm install -D --save-exact dompurify@latest`, then `npm run gatorwire`.

The build is minified, so the tool finds the parts it changes by what the code looks like. If a future build is very different, it stops and says what it couldn't find. If the original source turns up, the longer-term fix is to move all of this into it.
