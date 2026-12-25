# PLM Vault

Where each subsystem's design files are: CAD in SolidWorks PDM, boards in Altium 365, parts lists and documents in Teams.
It works like a folder window. Address: **`/vault/`**. Needs [`128_plm_vault.sql`](../supabase/migrations/128_plm_vault.sql).

The files stay where they are. The Vault keeps a name, a link or a PDM path, and optionally a number, a revision and a
state (Working, In review, Released), all typed by a person. It starts empty.

## Who can do what

| Who | Can |
| --- | --- |
| Everyone accepted on the team | See every folder, search, open links, copy PDM paths, set their own view |
| A subsystem's leads | Everything in that subsystem: projects, folders, files, phases, order, remove and put back |
| Chief Engineers | The same for every subsystem in their division |
| Admins | The same everywhere |

Subsystems come from Admin → Divisions & people; cars come from Workbench.

## Setting up a subsystem

1. Open the subsystem and press **New project**. Pick suggested folders and phases, type your own, start with none, or copy
   another project's folders and phases (its files aren't copied).
2. Open a folder and press **Add → File**: find it in Teams, paste a link, or paste its PDM path.
3. **⋯** or right-click on anything: rename, move, reorder, remove. **Undo** shows after removing, and **⋯ → Recently
   removed** puts things back later.

**My view** changes only what you see: details, list or icons, size, columns, sorting, grouping, and the side lists. Drag the
edges of columns and of the folder list. Pinned folders stay at the top left. It's saved with your account.

The **Model** button is for the 3D model of the car, which isn't there yet.
