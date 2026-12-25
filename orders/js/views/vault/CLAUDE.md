# PLM Vault: file map and traps

Usage: [docs/vault.md](../../../../docs/vault.md). Database: [vault.md](../../../../docs/reference/schema/vault.md).

| File | What it is |
| --- | --- |
| `vault.js` | The one page: folder list, table / list / icons, a file's details, My view |
| `dialogs.js` | New project, folders, a file, phases, move, Recently removed |

In `orders/js/vault/`: `core.js` (no page: tree, sorting, search, file types; tested in Node) and `api.js` (every database call). Look: `orders/css/vault.css`.

## Traps
- **Nothing is filled in for anyone.** Folder and phase names in `dialogs.js` are suggestions a lead picks.
- **Files never come here,** only names, links and PDM paths. Don't add uploads without asking.
- Two kinds of change: the shared folders (leads and above, through functions) and **My view** (each person's own, `vault_prefs`).
- The router draws the page off screen first: nothing has a size until the next frame.
- MBOM and EBOM mean mechanical and electrical parts list here.
