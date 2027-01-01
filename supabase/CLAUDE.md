# Database: rules for changing it

What exists now: [docs/reference/schema/](../docs/reference/schema/README.md) (tables, read rules, and where each function's
current version is). Don't piece it together from `migrations/`: that's the history, and most functions were replaced later.

## A new migration
1. `migrations/draft_short_name.sql` (lowercase, underscores), without a number: `npm run migration` gives it one.
2. First statement `select public.migration_begin(NNN);`, last `select public.migration_done(NNN, 'draft_short_name.sql');`.
3. No `begin` / `commit`, and nothing that can't run in a transaction (`create index concurrently`, `vacuum`). Write it so
   it can be run again after a failure (`create or replace`, `if not exists`, `on conflict do nothing`).
4. `npm run migration`: gives it the next free number and fills in every list and the reference. Never write a number in
   those lists by hand. **Run it again just before the release, after merging main:** if the number was taken meanwhile,
   yours moves on, and it says which other lines to look at. A clash in `orders/js/migrations.js` or `shared/version.js`
   while merging: take either side, then run it.
5. Changed the file again? `npm run schema`. Added or changed a function the site calls? Also `node tests/rpc.test.mjs --update`, and read that diff.
6. Add `tests/<feature>.test.mjs`, then run `node tests/run-all.mjs migration rpc schemaDocs tableProtection teamDate <feature>`.

It runs on the live database the moment the pull request merges, before the new pages are live. So the pages people have
open now must keep working: add first, remove in a later migration.

## Tables
- `enable row level security`, a read policy, and `revoke` the rest: nobody writes to a table directly. New tables are
  open to everyone by default in Supabase, so forgetting this is a leak. `tests/tableProtection.test.mjs` catches it.
- In a read rule, put `(select …)` around a check that doesn't use the row: `using ((select has_permission('x')))`. Without it the
  check runs again for every row, and long lists get slow. `tests/fastReads.test.mjs` catches it.
- A new table's name must match an app in `APPS` in `tools/schema-docs.mjs`.

## Functions
- `security definer`, `set search_path = public, pg_temp`, and check the permission first (`has_permission('…')`, or the
  app's own check: `pmx_need`, `inv_require`, `evx_require_…`, `sgaa_require`).
- `revoke execute … from public, anon`, then `grant execute … to authenticated`. A helper the site never calls:
  `revoke … from public, anon, authenticated`.
- **Copy the current version before replacing one:** `npm run function <name>` prints it, with its grants. Starting from an
  older copy silently undoes later fixes, and for what the reference marks "changed later" no file has the current text.
- **Write a function out whole.** No search and replace inside it (`replace(pg_get_functiondef(…))`): then nobody finds its text.
- **Today is `os_today()`**, and the day something happened is `os_day(created_at)`: never `current_date` or `::date` on a
  moment (in the evening the database is already on tomorrow). `tests/teamDate.test.mjs` checks it.
- **A new argument means a new function name.** Supabase finds functions by name and argument names; two versions of one
  name make every call fail (PGRST203).
- Error codes the pages understand: `OS409` someone else changed it first, `OS410` already imported, `OS412` already
  exists, `OS422` not enough in stock, `OS428` something required is missing.

## Emails and Teams
`functions/send-notifications/index.ts` sends what's in `notification_outbox`; tested by `tests/notify.test.mjs`. It is
redeployed at the merge.

More, including doing it by hand: [docs/MAINTAINING.md → Database updates](../docs/MAINTAINING.md#database-updates).
