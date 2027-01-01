---
name: database-change
description: Write a migration for one.solar safely, from the draft to permission tests for every role and a plain-words summary. Use whenever a table, column, database function, permission or read rule must be added or changed.
---

# Change the database

Follow [supabase/CLAUDE.md](../../../supabase/CLAUDE.md): it has the rules. This is the order to work in.

1. **Do you need it?** Look in `docs/reference/schema/`. A column, a setting or a function may already do it.
2. **Don't pick a number.** Name the file `draft_short_name.sql`; `npm run migration` gives it the next free number, and
   again just before the release, after merging main.
3. **Start from the current version** of any function you replace: `npm run function <name>` prints it. Write yours out whole, and
   compare it with that one, line by line, before going on.
4. **Keep the live pages working.** The migration runs when the pull request merges, about 15 minutes before the new pages
   are live. So: add the new thing now; move the pages over; remove the old thing in a later pull request, once nothing uses it.
5. **Write who may do what, first,** as a table: guest, member, lead, the role it's for, Admin, a former member, and signed
   out; for each, see and change. Unsure about a cell? Ask the person.
6. **Test every cell of that table,** the refusals above all, in `tests/<feature>.test.mjs`. For money or stock, also test doing
   it twice, and two people at once from out-of-date pages.
7. **Register it and update the reference** (steps 4 to 6 of supabase/CLAUDE.md).
8. **Ask the `permissions-reviewer` agent** to look at it, and settle what it finds.
9. **Tell the person in plain words** before it merges: what it adds or changes, what happens to data that is already there,
   who can now see or do something they couldn't, and how to undo it. If it deletes or rewrites data, or changes permissions,
   money or members' data, wait for their yes. If it deletes or rewrites data, also have them run the nightly backup first
   ([docs/RECOVERY.md](../../../docs/RECOVERY.md)).

Never run it on the live database yourself. If it goes wrong after merging, the fix is a new migration.
