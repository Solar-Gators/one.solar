# Inventory: file map and traps

Usage: [docs/inventory.md](../../../../docs/inventory.md). Database:
[inventory.md](../../../../docs/reference/schema/inventory.md). Look: [ui-standards.md](../../../../docs/design/ui-standards.md).

| File | What it is |
| --- | --- |
| `shelf.js` | The first page: what we have, − and +. For someone in the shop with a phone; keep it simple |
| `arrive.js`, `place.js`, `itemDialog.js` | "It arrived"; "Where does it go?"; the short Add / Edit item form, opened from every page (`new.js` for `#/inventory/items/new`) |
| `firstCount.js`, `presetList.js` | Count a shelf; making one of last time's items |
| `tools.js` | The list of detailed pages below |
| `items.js`, `item.js`, `itemForm.js`, `location.js` | The catalog; one item; its full form ("More details" when adding); one place |
| `receive.js`, `restock.js` | Receiving orders line by line; low stock → a draft request in Orders |
| `counts.js`, `activity.js`, `history.js`, `reports.js`, `seasonDates.js`, `exporting.js` | Cycle counts; every change with Undo; usage; downloads |
| `labels.js`, `scan.js` | QR labels |
| `setup.js` | Settings and spreadsheet import |
| `kit.js` | Shared: loaded data, the quick-action dialogs, `can` |

No page, tested in Node, in `orders/js/inventory/`: `core.js`, `simple.js`, `importer.js`, `presets.js`, `qr.js`, `reports.js`,
`pace.js` (one item's last 30 days), `shelfCount.js` (what Count a shelf lists), `places.js` (the drawn places on the first page).
`api.js` there holds every read and database call (`inv.…`).

## Traps
- **Stock changes only through a function**, which keeps `inventory_stock` and the permanent history in step. An undo is a
  new entry; nothing is edited or removed.
- **Every stock change carries an operation id** made by the page, so a retry can't count twice. Make it once per action,
  not once per attempt.
- **Pack sizes:** Orders counts what was bought (2 boxes), Inventory counts single units (200 bolts). Receiving multiplies.
- **Ordering never adds stock.** Only receiving does, and only for an Ordered or Received request.
- Two ways to receive an order exist (`arrive.js` and `receive.js`): change both.
- Divisions and subsystems are the team's own (`org_…`), shared with other apps.
