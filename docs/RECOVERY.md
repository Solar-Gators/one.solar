# Backups and recovery

How one.solar's data is backed up, and how to get it back. Read this **before** you need it, and run the
drill (below) once a semester.

## Before reaching for a backup

Most accidents can be undone on the site, without a backup:
- **A sponsor card or a Finances record** (custom sheet, sheet row, purchase, funding source) deleted by mistake: **Recently deleted** at the bottom of Sponsors or Finances, for 90 days. It comes back with its history, watchers and files (047).
- **A request** deleted by the Treasurer: its History; **settings**: the **History** link on each Admin page.
- **Someone who left:** they were *deactivated*, not deleted; Admin → Users → Former members → **Reactivate** (044).
- **A role change:** Admin → Users → Role changes shows who changed what (042).

## What has to be saved

| What | Where it lives | In a database dump? |
|---|---|---|
| Requests, finances, sponsors, evals, people, settings | Supabase database, `public` schema | Yes |
| Accounts (logins, passwords) | Supabase database, `auth` schema | Yes (data) |
| The sign-up trigger, the attachments bucket and its rules | `auth` / `storage` schemas (added by our migrations) | **No**: run `supabase/restore/post_restore.sql` |
| Attached files (receipts, quotes, photos) | Supabase Storage, bucket `attachments` | **No**: copied separately |
| The website | This GitHub repo | n/a (redeploy from git) |
| Edge Function secrets (Power Automate URL, email keys, `CRON_SECRET`) | Supabase → Edge Functions → Secrets | **No**: keep them in the team's password manager |
| The notification schedule and its secret | `cron` schema and Supabase Vault | **No**: re-run `supabase/ops/cron_send_notifications.sql` |

Supabase's free plan keeps **no** automatic backups. Ours run every night (below), and you can start one by
hand before a risky database update.

## Nightly backup

It runs every night in the **private** repository [`Solar-Gators/one.solar-ops`](https://github.com/Solar-Gators/one.solar-ops)
(since 2026-12-22): it handles the database password and members' data, so it must never move into this public one.
That repository's README lists its three secrets. The passphrase is also in the team's password manager: without it no
backup can be opened.

- **What it makes:** one encrypted `one.solar-<date>.tar.gz.gpg` a night, kept 7 days, under Actions → Nightly backup →
  a run → **Artifacts**. Inside are `roles.sql`, `schema.sql`, `data.sql` and a folder for each file store
  (`attachments/`, `sgaa/`, and any added later).
- **What it checks:** the main tables are in the dump, every attached file was copied, and the encrypted file opens again.
  It doesn't load the real data into a database: only the drill below proves that.
- **Look once a week** that the last 7 nights are green. GitHub emails the person who last edited the schedule when one fails.
- **Right before a risky update:** Actions → Nightly backup → **Run workflow**, and wait for it to go green.
- **After changing `backup.sh` or the Supabase CLI version:** run **Self-test** there. It backs up and restores made-up data.
- **Without GitHub:** `backup.sh` runs on any Mac, Linux or WSL computer with the Supabase CLI (the version named in the
  workflow), `gpg`, and the values from the workflow's `env:` block. Keep the result somewhere private, never in a git repo.

## Restoring

Restore into a **new** Supabase project first (staging or a scratch project), check it, and only then
point the site at it, or restore over production if that's the decision.

1. **Decrypt** the backup: `gpg -d one.solar-<date>.tar.gz.gpg > backup.tar.gz`, then `tar -xzf backup.tar.gz`.
2. **Create the project** (or pick the scratch one) and get its connection string.
3. **Load the dump** (one transaction: all or nothing):
   ```bash
   psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command 'SET session_replication_role = replica' --file data.sql --dbname "$NEW_DB_URL"
   ```
4. **Run `supabase/restore/post_restore.sql`** in the new project's SQL Editor. It re-creates the sign-up
   trigger and the attachments bucket and rules. Its last line should show `signup_trigger = true` and
   `attachment_rules = 3`.
5. **Copy the files back**: `supabase link --project-ref <new ref>`, then, for each store's folder in the backup
   (`attachments/`, `sgaa/`), `supabase storage cp -r attachments ss:///attachments --experimental` (run it from
   the folder that holds them). These commands have changed between CLI versions: check `--help` if one is refused.
6. **Check the database matches the repo**: in the SQL Editor run
   `select version, name, status from schema_migrations order by version desc limit 3;`. The newest
   row should be the newest file in `supabase/migrations/`. If the project was restored from before a
   migration, run the missing ones in order.
7. **Settings that aren't data**, in the new project:
   - Authentication → URL Configuration: the Site URL and redirect URLs (see `docs/MAINTAINING.md`).
   - Authentication → Email templates and SMTP, if they were customized.
   - Edge Functions: deploy them and re-enter their secrets from the password manager.
8. **Point the site at it** (only if it replaces production): update `SUPABASE_URL` and the anon key in
   `shared/config.js`, then release as usual (`docs/RELEASING.md`).
9. **Smoke test** with a real account: sign in, open a request with an attachment, open Finances and an
   eval, and sign up a test account (it should arrive as a Guest).

## The drill (once a semester)

Restore last night's backup into a scratch project, following "Restoring" steps 1–6 and 9. Write it down
below. A backup nobody has restored is only a hope.

| Date | Backup from | Who | Time taken | Problems found |
|---|---|---|---|---|
| | | | | |
