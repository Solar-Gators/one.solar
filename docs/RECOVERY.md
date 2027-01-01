# Backups and recovery

How one.solar's data is backed up, and how to get it back. Read this **before** you need it, and run the
drill (below) once a semester.

## Before reaching for a backup

Most accidents can be undone on the site, without a backup:
- **A sponsor card, Finances record, Workbench item, event, evaluation or draft request** deleted by mistake: sidebar → **Recently deleted**, for 90 days.
  It comes back as it was. Each person sees only what they may put back: if it isn't there, ask an Admin to look.
- **Settings**, forms and permissions: the **History** link on each Admin page.
- **Someone who left:** they were *deactivated*, not deleted; People → Former members → **Reactivate** (044).
- **A role change:** People → ⋯ → Role changes shows who changed what (042).

## What has to be saved

| What | Where it lives | In a database dump? |
|---|---|---|
| Requests, finances, sponsors, evals, people, settings | Supabase database, `public` schema | Yes |
| Accounts (logins, passwords) | Supabase database, `auth` schema | Yes (data) |
| The sign-up trigger, the attachments bucket and its rules | `auth` / `storage` schemas (added by our migrations) | **No**: run `supabase/restore/post_restore.sql` |
| Attached files (receipts, quotes, photos) | Supabase Storage, bucket `attachments` | **No**: copied separately |
| The website | This GitHub repo | n/a (redeploy from git) |
| Edge Function secrets (Power Automate URL, email keys, `CRON_SECRET`) | Supabase → Edge Functions → Secrets | **No**: keep them in the team's password manager |
| The notification schedule and its secret | `cron` schema and Supabase Vault | **No**: step 8 of [Restoring](#restoring) |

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

## Get back one thing from yesterday

**Don't restore over the live database for one lost thing: everything the team did since would be lost.**
1. Write down what is missing, and when it was last right.
2. `one.solar-ops` → Actions → **Nightly backup** → the last green run **before** the mistake → **Artifacts** → download it.
   Backups are kept 7 days, so download it now even if the rest waits.
3. Restore it into a new, empty Supabase project ([Restoring](#restoring), steps 1 to 4).
4. Find the record there, and enter it again on the live site by hand.
5. Delete that project and the downloaded files: they hold members' data.

## Restoring

Restore into a **new** Supabase project first (staging or a scratch project), check it, and only then
point the site at it, or restore over production if that's the decision.

The steps need `gpg`, `psql` and the Supabase CLI. On Windows, use WSL (Ubuntu): `sudo apt install gnupg postgresql-client`,
then the [Supabase CLI](https://supabase.com/docs/guides/cli). Allow an afternoon the first time.

1. **Decrypt** the backup: `gpg -d one.solar-<date>.tar.gz.gpg > backup.tar.gz`, then `tar -xzf backup.tar.gz`.
2. **Create the project** (or pick the scratch one) and get its connection string.
3. **Load the dump** (one transaction: all or nothing):
   ```bash
   psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command 'SET session_replication_role = replica' --file data.sql --dbname "$NEW_DB_URL"
   ```
4. **Run `supabase/restore/post_restore.sql`** in the new project's SQL Editor. It re-creates the sign-up
   trigger and the attachments bucket and rules. Its last line should show `signup_trigger = true`,
   `email_sync_trigger = true`, `attachment_rules = 3` and `sgaa_rules = 3`.
   **Only a test copy?** Run `delete from push_devices; delete from push_keys;` now, before its sender is deployed or its schedule turned on:
   the backup has everybody's phones and computers, and push notifications need no secret, so the copy could message them for real.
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
8. **Point the site at it** (only if it replaces the live project):
   - **Website:** change `SUPABASE_URL` and the key in `shared/config.js`, then run `node tools/csp.mjs`, which writes the new
     address into the pages. Without it they refuse to talk to the new database. `sgaa/index.html` isn't on that tool's list:
     change the address in its `Content-Security-Policy` line by hand. Release as usual ([RELEASING.md](RELEASING.md)).
   - **Schedules:** in `supabase/ops/cron_send_notifications.sql`, change the project address after `url :=` (it's the old
     one) and follow the steps at its top. Run `cron_events.sql` and `cron_projects.sql` too, if the team used them.
   - **Automatic database updates:** disconnect GitHub in the old project, then follow
     [MAINTAINING.md → Automatic](MAINTAINING.md#automatic-once-set-up-below) in the new one. Otherwise the next change goes to the old database.
   - **Backups:** in `one.solar-ops`, change the secret `SUPABASE_DB_URL` and the `SUPABASE_PROJECT_REF` line in
     `nightly-backup.yml`, then run a backup.
   - **SharePoint files:** `sharepoint-sync` must be told the new address too (**CONFIRM**: where it keeps it).
9. **Smoke test** with a real account: sign in, open a request with an attachment, open Finances and an
   eval, and sign up a test account (it should arrive as a Guest).

## The drill (once a semester)

Restore last night's backup into a scratch project, following "Restoring" steps 1–6 and 9. Write it down
below. A backup nobody has restored is only a hope.

| Date | Backup from | Who | Time taken | Problems found |
|---|---|---|---|---|
| | | | | |
