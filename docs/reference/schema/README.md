# Database reference

What the database looks like now, one page per app. Generated from every file in `supabase/migrations/` by `npm run schema`;
`npm test` fails if it is out of date. Don't edit these pages.

| Page | Tables | Functions |
| --- | --- | --- |
| [People's own AI](ai.md) | 5 | 1003 |
| [PLM Vault](vault.md) | 4 | 26 |
| [GatorWire](gatorwire.md) | 4 | 38 |
| [CE Scope Map](scope.md) | 2 | 31 |
| [Workbench](workbench.md) | 41 | 194 |
| [Events](events.md) | 22 | 113 |
| [Solar Evals](evals.md) | 14 | 84 |
| [Inventory](inventory.md) | 17 | 61 |
| [Alumni hub](alumni.md) | 9 | 61 |
| [Sponsors](sponsors.md) | 4 | 34 |
| [Finances](finances.md) | 9 | 79 |
| [People, roles and settings](people.md) | 17 | 142 |
| [Orders](orders.md) | 21 | 137 |
| [Shared by every app](shared.md) | 18 | 148 |

**How to read a page**
- **Columns:** `name type`; `!` = always filled in; `pk` = the key; `→ table` = points at a row there.
- **Read:** the row-level security rule: which rows a signed-in person can load. Nobody writes to a table directly.
- **Functions:** arguments are sent with a `p_` in front (`p_id`), left out here. `097:120` = the current version is in migration 097, line 120.
  Older versions in earlier files no longer count.
- **needs** lists the permissions named in the function itself (`Space role: edit` = an ability of the person's role in that Space). A helper it calls may check more, so read the function before relying on it.

Looking for one name? `grep -rn "name" docs/reference/schema/` finds it in one step.
