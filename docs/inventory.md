# Inventory

What the shop has, where it is, who used it and for what. Address: **`/inventory/`**. Needs the database update
[`supabase/migrations/050_inventory.sql`](../supabase/migrations/050_inventory.sql); until it's applied, every page says
"Inventory isn't set up yet" and nothing else changes.

## Using it

| Page | What it's for |
| --- | --- |
| **What we have** (the first page) | Everything on the shelves with big **Used 1** and **Add 1** buttons, **All gone**, **Edit**, and **+ Add item**. Each thing has its photo (or an icon for what it is) and a bar for how much is left, with a mark at the amount to keep; what is low or out says so and comes first, with **Order all** for everything that isn't on its way yet. **Undo** fixes a slip. It opens on Everything, and after that on the list you picked last (Everything, Chemicals or Running low). **All gone** shows when you point at a row (always on a phone). **⋯** has Scan a label, Receive part of an order, As a table, with codes (the Items page) and Download spreadsheet. Under the search, **the places in the shop** are drawn as what they are (a cabinet, a cage, drawers, a shelf, a bench, chosen from the place's name; a plain shelf when the name says nothing): a yellow box means something there is low, a dashed red one that something is out. Press one to see only what is in it, press it again (or Back) for everything. A shelf inside a cabinet counts as the cabinet; things with no place are under **No place yet**; with only one place there is no row. At the top: what **arrived but isn't on a shelf yet** (three, then **Show all**), and what is **still on the way**, folded to one line when there are more than three; open it for **Mark as received**. After what is low come the items with **batches to check** (expired, expiring, due for a test or not good). Each item is listed once. See [Made simple](#made-simple). |
| **Count a shelf** | On the Counts page. Pick the place; each says how many of its things are done. For each thing, press **Still 8** when it's still last time's number, or − / + (or type) when it changed. A counted one gets a tick, becomes one short line, and stays counted for 30 days; its number opens it again. Before the first count the list is last time's ([`presets.js`](../orders/js/inventory/presets.js)). The number stays hidden for expensive things ($100 or more each, or count class A) and when counts are blind, so nobody just agrees with it. **+ Something not on the list** adds anything else by name. |
| **Add item** | From any page: a short form with the name, how many and where. **More details** opens the full one with what was typed: part number, suppliers, lots, safety. |
| **Items** | The catalog: search by name, code, manufacturer or supplier part number; filter by category, location or state; download Excel; print labels. |
| **An item** | How much is left, with **Use some** and **Put back** (Receive, Move, Set aside, Release, Correct and Edit are under **⋯**; with none left, Receive comes first). Under it, how it went down in the last 30 days with a dashed line at the amount to keep, which subsystems used how much, and after three uses about how many days it lasts. Then safety information, where it is when that's more than one place, lots, and its history (with Undo). Details, label, suppliers, files and every change to its record fold away. A scanned label opens this page. |
| **A location** | What's in it and in the places inside it, with Use / Move on each line, and **Count this cabinet** (a count that isn't finished goes on). |
| **Receive** | Ordered Orders lines not all here yet. Receive part of a line (6 of 10 now, 4 later), into stock at a location, **straight to a subsystem** (used on arrival, never on a shelf), or as **not an inventory item** (a service, a one-off). Link a line to the catalog first; the only suggestion is an exact part-number match. "Receive something else" is for stock that didn't come through Orders. |
| **History** | Every stock change, filtered by item, location, kind and dates; Undo; Excel download. |
| **Counts** | What is due for a count. Start a count (a location and what's inside it, a category, a count class, or only what's due), type what's on the shelf, add anything found, submit, apply. |
| **Reports** | What was used, by CE division → subsystem, item, person, purpose and month, for a date range; and about what everything on the shelves is worth; Excel download. A pie shows each subsystem's share. Click a subsystem, person, purpose or month for the uses behind it. |
| **Settings** | Locations, categories, settings (with a link to Divisions & subsystems), and importing a spreadsheet. |
| **Scan** | Scan a QR label with the camera (browsers with the built-in barcode reader, e.g. Chrome on Android) or type an item code or location code. Any phone camera app also opens a label directly. |

**What it's for.** Every use, put-back and direct-to-subsystem receipt says which **CE division** (and, if it's for
one, which **subsystem**) it was for, or **General shop**. It starts with the division or subsystem
somebody picked last, else with their own on the team. Boxes that must be filled in have a star. Each use counts once
in the reports: in its subsystem, as "whole division", or as General shop. Renaming a division or subsystem keeps
history right (each entry keeps the name it had); moving a subsystem to another division keeps earlier use with
the division it was recorded under. The list is edited in **Admin → Divisions & subsystems**
("Copy from Solar Evals" fills it from the CE tracks the first time).

**History is permanent.** Nothing is edited or deleted: Undo adds an entry that puts stock back. You can undo your
own use / put-back / move / receipt for a day; inventory managers can undo anything once. Undoing an Orders receipt
un-marks the line as arrived. If Inventory had marked the order Received (the last item came in there), the order goes back
to Ordered. If a person had marked it Received in Orders, it stays that way: use **Undo received** on the request.

**Lots and safety.** Items marked "Track lots" (epoxies, resins, adhesives, chemicals, cells) ask for a lot, expiry
and retest date on receipt; expired, damaged or suspect lots can't be used or released until fixed. Hazardous items
show their hazard classes, SDS link and storage notes. This complements UF's official hazardous-material inventory
and safety procedures; it doesn't replace them.

### Made simple

The first page is for someone in the shop with a phone and no time. It uses the same database functions as the detailed
pages, so history, undo and permissions work the same ([`simple.js`](../orders/js/inventory/simple.js) has the rules):

- **Used 1** takes from the lot that expires soonest (never an expired or set-aside one). A started container goes first: 8.5 → 8 → 7.
  It's recorded as used for General shop, and the message says so: **Change** there counts it for a division or subsystem
  instead (an undo and a new use in the history), or use an item's own page. Closing that window without saving changes nothing:
  the message comes back, goes on counting, and its **Undo** is for all of them.
- **Find something** also finds what isn't on a shelf yet: "On order (SG-050). Is it here?", or that it came and wasn't put
  away, with **Open the order**. Any form of a word will do ("spacers" for "spacer"), in any order. The title of the request counts
  too; when only that fits, it stands beside the number.
- **Add 1** goes to the item's usual place. It asks for a place only if it has never had one, and for an expiry date only on
  items tracked by lot.
- **Where does it go?** shows the places as buttons, plus a few ready-made ones (`READY_PLACES` in
  [`place.js`](../orders/js/views/inventory/place.js)) and **Other…** to type one. Making a new place needs "Manage inventory".
- **Edit** changes the name, amount, place, category and low level in one form ("Manage inventory"); a different amount is
  recorded as a correction, a different place as a move. Removing an item archives it, so its history stays.
- **Low** means at the item's "reorder at" level (the mark on its bar; tap the bar, or **Set a low level**, to change it, with "Manage inventory"), or running
  out within 21 days (Setup → Settings changes the 21) at the rate it was used over the last 90 (needs at least 3 uses over 2 weeks).
- **Mark as received** (here, and on every ordered request in Orders: Home, Requests, Queue and its own page) puts the whole order into inventory and marks it Received. Something sold in packs is counted by the pack size saved with its supplier part number (2 packs of 100 add 200), and the window says so.
  When only some lines were marked as here in Orders, only those are ticked (**All of it is here** ticks all).
  A line matches an item by its link, the same part number, or exactly the same name; anything else becomes a new item, or
  "Don't keep track of this". If someone without "Receive & move stock" marks an order arrived in Orders, it shows here for
  two weeks as "Arrived, but not in inventory yet".

### Who can do what

| Permission | Lets you | Given by default to |
| --- | --- | --- |
| `inventory.view` See Inventory | look at everything in Inventory | every role except Guest / Alumni |
| `inventory.use` Use parts | take parts out and put them back | every role except Guest / Alumni |
| `inventory.receive` Receive & move stock | receive (Orders deliveries and by hand), move, set aside, add items | CE, Treasurer, Inventory manager, Admin |
| `inventory.count` Count stock | run counts and apply small differences | CE, Inventory manager, Admin |
| `inventory.manage` Manage inventory | edit items, locations, settings, import; correct stock; release set-aside stock; approve big count differences; undo anything | Inventory manager, Admin |

A new role, **Inventory manager**, has all five. Change any of this in Admin → Roles & permissions. The database
checks every change (the buttons only hide what you can't do).

### Reserved for projects (061)

When a Projects item links a part and says how many it needs, that many are **reserved** while the item is open (not done, not archived). The part's page shows **Reserved for projects**: the total, what's free after it (or how much more than available), and which items, with links (items in private projects show only as "a private project"). Reserving takes nothing out of stock.

**Using them for the item (122)** does, and lowers what's still reserved: either **Use** beside the part on the work item, or **Use** here with **For which work item?** filled in (items that still need the part are offered first; picking one also answers "What's it for?"). The item then shows "Used 4 of 10". Undo puts the stock and the need back. It takes the same permission as before (`inventory.use`), plus being able to see the item, and to edit it if the part isn't linked to it yet. The first page's quick **Used 1** button doesn't ask for a work item. If someone else used some since the page opened, nothing is taken: the person is told what's still needed and the box is corrected. What was used is worked out from the history (`inventory_work_uses` says which item a use was for), never stored as a number.

## How it's built

- **Pages:** [`inventory/index.html`](../inventory/index.html) (`<body data-app="inventory">`) loads the shared
  `orders/js/main.js`; routes are in [`router.js`](../orders/js/router.js) (`#/inventory/…`). Views are in
  [`orders/js/views/inventory/`](../orders/js/views/inventory); pure logic (tested in Node) in
  [`orders/js/inventory/`](../orders/js/inventory): `core.js` (units, states, links, lots), `importer.js`
  (CSV/Excel import checks), `reports.js` (rollups), `qr.js` (QR SVGs with the vendored, MIT-licensed
  [`shared/vendor/qrcode-generator.mjs`](../shared/vendor/qrcode-generator.mjs)), `api.js` (every read and RPC).
  Styles: [`orders/css/inventory.css`](../orders/css/inventory.css).
- **Database (050):** tables `inventory_*` and `org_divisions` / `org_subsystems`; row-level security lets anyone with
  an Inventory permission read; **every change is a `security definer` function** that checks permissions, locks
  the item row, keeps stock (`inventory_stock`, never negative) and history (`inventory_movements`, permanent) together.
- **Each stock change has an operation id** made by the page; sending it twice (a retry after a lost reply) does
  nothing the second time and returns the first result.
- **Counts** remember, per line, the stock when it was counted; applying corrects by (counted − that), so parts
  taken out during the count aren't lost. **✓ Same** beside a box fills in the expected number for that one line,
  as if it was typed; it isn't there on a blind count, and there is no button for all lines. A line whose stock changed after it was counted has to be recounted.
- **Orders:** ordering never adds stock. Only Ordered or Received requests can be received. A line is "arrived" in
  Orders once Inventory has received all of it; the request becomes Received when every line has arrived. Orders
  can't delete a line or lower its quantity below what Inventory has received (trigger `inv_guard_order_line`).
  Receipts show in the request's history ("Received in Inventory") and in a panel on the request page.
- **Errors the pages handle:** `OS409` stock changed since the page looked, `OS410` this file was imported before,
  `OS412` looks like an item already in the catalog, `OS422` not that much there (or still to come).

### What 050 changes outside Inventory

- New permissions `inventory.*`, the role `inventory_manager`, default grants, and a permissions snapshot (Admin → History).
- `request_items.arrived_via_inventory` (new column), the trigger `inv_guard_order_line` on `request_items`, and
  `'inventory'` added to `request_events_kind_check`.
- `app_settings` row `inventory` (count frequency, approval thresholds, expiry warning, blind counts).

## Tests

- `node tests/inventory.test.mjs`: the database (permissions, stock rules, idempotency, undo, lots, Orders
  integration, counts, import, reports, access by role).
- `node tests/inventorySimple.test.mjs`: the rules behind the first page; `node tests/inventoryPlaces.test.mjs`: its row of places.
- `node tests/inventoryModules.test.mjs`: the pure modules, including a QR encode → decode round trip.
- `npx playwright test tests/e2e/inventory.spec.mjs`: the whole flow in a browser on the fake backend.
- All are part of `npm test` / `npm run test:smoke`.

## Deploying

1. Open a PR with the branch. CI runs every test; with auto-merge on, it merges when "Tests" pass.
2. Supabase's GitHub integration applies `050_inventory.sql` when it reaches `main` (it's the next file after 049).
   Or run it yourself in the SQL editor if the integration is off. It's one transaction: all or nothing.
3. Check: the yellow "database needs an update" banner is gone for Admins; open `/inventory/`; the home screen shows the Inventory card
   to people with an Inventory permission.
4. First setup (an inventory manager or Admin): **Admin → Divisions & subsystems** (or "copy the CE tracks from Solar Evals" there),
   **Locations** (shop → cabinets → shelves/bins), **Categories**, then add items or **Import a spreadsheet**, then
   print labels (Items → Print labels, Settings → Locations → Print all labels).
5. Give people the **Inventory manager** role in People if someone other than Admins runs the shop.

Nothing else needs configuring: no new secrets, Edge Functions, buckets or GitHub settings.

## Rolling back

- **The pages:** revert the PR. The database keeps working for Orders; the Inventory pages disappear.
- **Hide Inventory but keep the data:** in Admin → Roles & permissions, untick the Inventory permissions for the roles
  that shouldn't have it. The home-screen card, the pages and the database functions then refuse those roles.
- **The database:** don't drop it unless you're sure; history is permanent on purpose. If you must undo 050 on a
  database with no inventory data, drop in this order: the trigger `inv_guard_order_line` on `request_items`, the
  `inventory_*` and `org_*` tables and `inv_*` / `inventory_*` / `org_*` functions, the column
  `request_items.arrived_via_inventory`, the `inventory.*` permissions and role grants, the `inventory_manager` role, the
  `inventory` app setting; put `request_events_kind_check` back without `'inventory'` (delete any `request_events`
  rows of kind `inventory` first); and delete 050 from the migration ledger (041). Then set `SCHEMA_VERSION` (`shared/version.js`) back
  to 49. Test it on a copy first.

## Known limits

- Concurrency is enforced by row locks and the never-negative constraint; the fake backend is single-connection, so
  the tests check the locks and constraint rather than racing two sessions.
- Costs in reports are estimates (the item's unit cost, or the Orders price per unit when received from an order).
- Scanning inside one.solar needs a browser with `BarcodeDetector` (Chrome on Android, recent Chromium); elsewhere
  use the phone's camera app, or type the code.
- Labels print from the browser (plain paper or label sheets, then cut); there's no label-printer driver.
