# PLM Vault

Where each subsystem's design files are: CAD in SolidWorks PDM, boards in Altium 365, parts lists and documents in Teams.
It works like a folder window. Address: **`/vault/`**. Needs [`129_plm_vault.sql`](../supabase/migrations/129_plm_vault.sql).

The files stay where they are. The Vault keeps a name, a link or a PDM path, and optionally a number, a revision and a
state (Working, In review, Released), all typed by a person. It starts empty.

## Who can do what

**On hold since 2026-12-27, so it's hidden for everyone, Admins too:** no card, menu entry, search command or line in
Admin → AI. Nothing in it was deleted. An Admin who types the address can still open it; everyone else is refused by the
database. To show it to Admins again: `access: ['site.admin']` in `hub/apps.js`. To open it to the team: a new migration that makes `vaultx_in()` just `is_member()`, and `access: 'signedIn'` for the Vault in `hub/apps.js`.
The table below is how it works after that.

| Who | Can |
| --- | --- |
| Everyone accepted on the team | See every folder, search, open links, copy PDM paths, set their own view |
| A subsystem's leads | Everything in that subsystem: projects, folders, files, phases, order, remove and put back |
| Chief Engineers | The same for every subsystem in their division |
| Admins | The same everywhere |

Subsystems come from Admin → Divisions & people; cars come from Workbench.

## Setting up a subsystem

The Vault starts with an empty folder for each division, and in it one for each of its subsystems. They follow Admin → Divisions &
people, so a new subsystem has its folder at once. A division's folder shows all of the
division on the car. On the car, a subsystem opens the folder with its name until a lead chooses another.

1. Open the subsystem and press **New project**. Pick suggested folders and phases, type your own, start with none, or copy
   another project's folders and phases (its files aren't copied).
2. Open a folder and press **Add → File**: find it in Teams, paste a link, or paste its PDM path.
3. **⋯** or right-click on anything: rename, move, reorder, remove. **Undo** shows after removing, and **⋯ → Recently
   removed** puts things back later.

**My view** changes only what you see: details, list or icons, size, columns, sorting, grouping, and the side lists. Drag the
edges of columns and of the folder list. Pinned folders stay at the top left. It's saved with your account.

## What the rest of one.solar has about it

Under a subsystem's projects, **Battery Pack on one.solar** lists its open work, this season's orders, parts it used from stock, dates,
Teams files and people, and for people who can see Finances, its budget. Each line says what needs attention; click it to see the first few,
and click one of those to open it in its own app. A division shows its subsystems together. Which lines are open is remembered, and **My view** hides the whole part.

Nothing is copied or typed again: it's read when you look ([`131_subsystem_around.sql`](../supabase/migrations/131_subsystem_around.sql)), as
you, so you only see what those apps already show you. It follows the subsystem on each request (or its budget line; an order that only names the division is listed after those, as "For all of Powertrain"), the subsystem's own Space, Admin → Divisions & people,
and the Teams channel matched to it in Admin. Orders and work name a subsystem, not a Vault project, so a project's page links up to its subsystem.

## The 3D model

An Admin adds a `.glb` file (20 MB at most) with **⋯ → Add the 3D model**, one per car. It's kept privately. The newest one
of the current car is also the first thing on Workbench, for everyone on the team (140). The Vault then opens on it; **Model** and **Files** switch, and each person's choice is remembered.

Click any part of a subsystem, or its name in the list, to pick the whole subsystem, see its parts and **Open** its folder (or double-click it). A dot in the list
means it has one. Leads choose which project, folder or subsystem it opens. If the file has motions,
rest the mouse on something to open it, then on what's inside to open that. It closes when you leave. A click shows the
subsystem by itself and opens its folder beside it; click one of its projects there to go into that, then one part. With something alone a click only goes further in; the names under it (**Whole car** first) go back. Pointing at a name in the list shows it through the rest of the car. **Open** (top right) keeps things open,
which is how it works on a phone; **My view** turns opening by pointing off. ⋯ beside a name says more about it. **Hide it** takes an assembly out of the way.

**Sky** (top right) sets the light: *Gainesville now* follows the real sun, and the cloud and rain the National Weather Service
reports at Gainesville's airport (read by the browser: no name, account or cookie is sent, but like any site it sees the IP address); or pick Sunny, Rain, Night or Plain. The
car stands on a race track, drawn by formula (`orders/js/car/world.js`), so there are no pictures to load. The
panels glow with the sun, and the lamps come on in the dark and the rain, and the track's floodlights in the dark. The file says which shapes do that by the name of their
material: `Lamp white`, `Lamp red`, `Lamp amber` and `Solar cells …`. A subsystem shown alone always has the plain light.

For a big subsystem, its leads can tick **Pick its projects one by one** (after choosing what it opens); then a click picks a
project. Which part is whose comes from the file: a part's `area` (division, subsystem, project) if it has one, otherwise the
assembly around it. An empty `area` is for parts no one picks, like wiring. `housing` marks a box that belongs to one subsystem and
holds others' parts (the front and rear box: Battery Pack's, with Electrical's parts inside). A box is picked by itself, and then
shown as glass so what's in it can be picked; and a subsystem with parts in it is shown with the box as glass and the car faint around it. Links go by name, so a newer model keeps them as long as those names stay the same.
