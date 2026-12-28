# PLM Vault: file map and traps

Usage: [docs/vault.md](../../../../docs/vault.md). Database: [vault.md](../../../../docs/reference/schema/vault.md).

| File | What it is |
| --- | --- |
| `vault.js` | The one page: folder list, table / list / icons, a file's details, My view |
| `dialogs.js` | New project, folders, a file, phases, move, Recently removed |

In `orders/js/vault/`: `core.js` (no page: tree, sorting, search, file types; tested in Node) `around.js` (what the other apps have about a subsystem, 131) and `api.js` (every database call). Look: `orders/css/vault.css`.

The 3D car is in `orders/js/car/`, shared with Workbench's first page: `model.js` (three.js from the CDN, loaded only when it's opened; its
`plain` option is Workbench's), `areas.js` (which parts are clicked as one), `sky.js` (the light) and `world.js` (the track, here only). Workbench's own: `outside/` (sky, weather and land, the same interface as `world.js`; `flat.js` stands in without a graphics chip), `look.js` (what the car is made of), `pit.js` and `pit-*.js` (the garages; `pit-make.js` runs in a worker).

## Traps
- **The model file is never in this repo** (the repo is public). It's in the private bucket `vault-models`; an Admin adds it.
- **Nothing is filled in for anyone.** Folder and phase names in `dialogs.js` are suggestions a lead picks.
- **Files never come here,** only names, links and PDM paths. Don't add uploads without asking.
- Two kinds of change: the shared folders (leads and above, through functions) and **My view** (each person's own, `vault_prefs`).
- The router draws the page off screen first: nothing has a size until the next frame.
- MBOM and EBOM mean mechanical and electrical parts list here.
