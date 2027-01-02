# Maintaining one.solar

This guide is for whoever maintains the site: setting it up from scratch, running it locally, applying database updates, and understanding the code. Most of it is about Orders, the biggest app and the owner of the database. For what each app does and how the team uses it, see the [README](../README.md), [Orders](orders.md) and [Solar Evals](solar-evals.md).

**Stack**
- **Website:** plain HTML/CSS/JavaScript on **GitHub Pages**. No server; the deploy only copies the site's files after the tests pass (see [RELEASING.md](RELEASING.md)).
- **Accounts + database:** [Supabase](https://supabase.com) (free tier). It handles sign-in, stores the data, and enforces every permission.
- **Live site:** https://one.ufsolargators.org/ (Orders at `/orders/`). The old `solar-gators.github.io/one.solar/` addresses redirect there.
- **Changing the site:** open a pull request; it can merge once its **Tests** check passes. The **Deploy site** workflow then runs every test again (unless the pull request tested exactly the same files) and publishes, 2 to 15 minutes after the merge; a failing test publishes nothing. See [RELEASING.md](RELEASING.md) (including how to revert).
- **When something breaks for someone:** Admin → one.solar → **Diagnostics** (needs **Run one.solar: notifications & diagnostics**, 077) lists errors pages hit and **Report a problem** messages (046), whether the website and database versions match, and failed notifications.
- **Deleted by mistake:** [RECOVERY.md](RECOVERY.md#before-reaching-for-a-backup).

**Permissions** live in the database (`permissions` and `role_permissions` tables), not in code:
- **Changing what a role can do:** use **Admin → one.solar → Roles & permissions** on the site. The Table Editor works too.
- **Lockout protection:** the database refuses any change (to a role or to the grid) that would leave nobody with `users.manage`. The Admin role always keeps `roles.edit`, and the last Admin can't drop the Admin role or be removed.
- **Admin is special (035):** only Admins can give or take the Admin role, change an Admin's roles, or remove an Admin. Everyone else with `users.manage` can do the rest.
- **Someone who left (044):** People → **Edit** → **Deactivate…** (an Admin also has it under **⋯** on the person's own page) makes them a **Former member**: their roles go (recorded in `role_changes`), they see none of the team's data (evals included), they can't sign in (unless an Admin turns on *Former members can sign in* under Team & season), and everything they did keeps their name. Right after, one window shows everything they still hold: Workbench items, Spaces they lead, Build Space requests they're making and the lists of builders they're on, sponsors and promises, orders, evaluations and events (150). Pick a person for each group, or for one line; it's saved in one go, with an Undo, and each person is told in their Inbox. If nothing is left, the message says so and no window opens. It's also on their page in People (**Hand over their work…**), and the leaver can do their part first in My account (**What you still hold**). You only see and move what you may move anyway; for the rest it says how many there are and who can. **Reactivate** brings them back. Only an Admin can **Delete permanently…** an account, and only a former member's or a guest's (type their email to confirm); their eval notes are kept and their saved eval questions are archived. Deleted accounts are kept in `removed_people`; if the same email signs up again, people managers see a flag until someone clicks **Let them back in**. Only an Admin can **Delete permanently…** an account, and only a former member's or a guest's (type their email to confirm). That deletes the login and what was only theirs (settings, private views, Alumni page details, their place in past seasons' team lists); the row in `profiles` stays with just the name (`deleted_at`, 142), so everything they did keeps it. Boards they shared go to someone who can manage them. Deleting a user in Supabase itself does the same. Deleted accounts are also in `removed_people`; if the same email signs up again, people managers see a flag until someone clicks **Let them back in**.
- **Roles (042):** only an Admin changes their own roles, or gives or takes Admin, CE, Treasurer or any role that can manage people, edit roles or change the workflow. Others who manage people can give or take only roles whose abilities they have themselves. Every change is in `role_changes` (People → ⋯ → Role changes).
- **Accepting people (043):** only Admin, CE and E-board can ("Accept new people"), and only once the person has confirmed their email. **Not on the team…** on the home screen turns someone away. Only an Admin changes the allowed sign-up email domains.
- **Solar Evals is set up on its own page (036):** kinds of eval, groups, forms and questionnaires are rows in the database edited in Solar Evals → Setup / Forms / Questionnaires (`evals.types`, `evals.templates`). Each eval keeps a copy of its type's settings (`evals.type_settings`), and the row security reads that copy, so changing a type never changes who can see an eval already written until someone clicks **Apply to evals in progress**.
- **Roles:** a person can hold several roles (`profile_roles` table); their permissions combine. Everyone on the team can do what **Member** can, whatever other roles they have (096; `has_permission` in the database, `auth.js` on the page), so giving someone a role never takes Inventory or Workbench away. Built-in roles are Member, Chief Engineer, Treasurer and Admin. More can be created on the site.
- **E-board (200):** nobody is given it. Whoever has a position with the tick **Part of the E-board** (Admin → Roles & permissions; `roles.in_eboard`) has the role `eboard` too, and the database adds and takes away that row by itself (`eboard_follows`; `profile_roles.auto`). Permissions, event invites and evaluation rules use it like any role; a Chief Engineer's place on the E-board gives nothing about evaluations (`role_gives`); where a person's roles are listed, only the position shows (`shared/positions.js`, `roles_of`). Somebody who had it by hand without such a position keeps it until it's taken off in People → Edit; the E-board's line in Admin names them.
- **What each permission allows** is written next to it in **Admin → one.solar → Roles & permissions**.
- **Settings history:** every version of `app_settings` (general, form, lists, appearance) and of the permission grid is kept in `settings_history`. Leads restore versions from the **History** link at the top of each Admin page.

## Setup (one time, about 15 minutes)

### 1. Create the Supabase project
1. Sign up at https://supabase.com. Create a **team organization** (e.g. "UF Solar Gators") so the project isn't tied to one student's personal account, then invite the other leads.
2. **New project** → any name → pick a strong database password and save it somewhere safe.
3. Open **SQL Editor → New query**. Run every file in [`supabase/migrations/`](../supabase/migrations) **in order**. Together they create every table, permission, and security rule. To do it in a few pastes instead of one per file, `node tools/bundle-migrations.mjs 1 40` writes several into one file (then 41 onwards, in batches). After that, set up [automatic updates](#automatic-once-set-up-below).

### 2. Configure sign-in
In Supabase, go to **Authentication**:
- **URL Configuration**
  - **Site URL:** the site's address, e.g. `https://one.ufsolargators.org/`
  - **Redirect URLs:** add `https://one.ufsolargators.org/**` and `http://localhost:5173/**` (for local testing). Keep the old `https://solar-gators.github.io/one.solar/**` for a while after a domain change, for emails sent before it.
- **Emails.** This one matters. Supabase's built-in email service only delivers to members of your Supabase organization, and only a few messages per hour. Pick one:
  - **Recommended:** set up custom SMTP (**Authentication → Emails → SMTP Settings**) with a free provider such as Resend or Brevo. Confirmation and password-reset emails will then work for everyone. Its **Sender name** is the name these emails come from (e.g. `one.solar`).
  - **Quick start:** turn off **Confirm email** (**Authentication → Sign In / Providers → Email**). People can sign up and use the site immediately. Only @ufl.edu addresses are accepted, and new accounts are Guests: they can't see or do anything until someone accepts them. Password-reset emails still need SMTP.
- **Email templates** (**Authentication → Emails → Templates**). UF's Outlook opens every link in an email to scan it, which uses up Supabase's standard one-time links before the person clicks ("That email link has expired or was already used"). Change the link in three templates so it opens the site, and the link is only used when the person presses the button there (scanners don't press buttons; the link then also works on any device):
  - **Reset Password:** `<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery">Reset password</a>`
  - **Confirm signup:** `<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Confirm your email</a>`
  - **Change Email Address:** `<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email_change">Confirm your new email</a>` (My account → Email address; alumni switch off their UF address, migration 052)
  - `{{ .RedirectTo }}` is the page the person asked from (normally the sign-in page, `https://one.ufsolargators.org/sign-in/`; older emails point at `…/orders/`, which still works), so it has to be allowed under Redirect URLs above. The site handles both link styles, so emails sent before the change still work.
  - These emails (confirm, reset, change email) are sent by Supabase through **Emails → SMTP Settings**, not by one.solar's notification sender, so they never appear in Admin → one.solar → Notifications' log. To see whether one went out, open **Logs → Auth** and click the person's `/signup` line (`user_confirmation_requested`, status 200 = handed to the SMTP server). After signing up, people see **Check your email** (it can take a few minutes; check Junk and Outlook's Other tab) with **Send it again** (once a minute, Supabase's limit), and signing in before confirming offers the same button. Someone stuck on "Email not confirmed yet" on the home screen's waiting list can get a new one with **Resend email** there; only the newest link works. A personal Gmail as the SMTP server often lands in UF Junk; a transactional email service with an address on the team's domain delivers better.
- **Secure email change** (**Authentication → Sign In / Providers → Email**): turn it **off**. When it's on, changing an email needs a link clicked in the old inbox too, and a graduate whose UF address is already turned off could never finish switching. Off, only the new address has to confirm.

### 3. Connect the website
Open **Project Settings → API** (or the **Connect** button). Copy the **Project URL** and the **anon / publishable** key into [`shared/config.js`](../shared/config.js). Every app reads them from there.

The anon key is meant to be public. Never paste the `service_role` / secret key anywhere in this repo.

### 4. Make yourself the first Admin
Open the site (locally or on GitHub Pages), click **Create an account**, and sign up. Then run this in Supabase's **SQL Editor**:

```sql
insert into public.profile_roles (user_id, role)
select id, 'admin' from public.profiles where email = 'you@ufl.edu'
on conflict do nothing;
```

Refresh the page. From now on, roles are assigned in **People** (**Edit** on a line).

### 5. Publish on GitHub Pages
Push this folder to a GitHub repository, then follow [RELEASING.md → One-time setup](RELEASING.md#one-time-setup-a-repo-admin-in-github-done-2026-11-14): Pages source **GitHub Actions** and the `PAGES_FROM_ACTIONS` variable. Only the website's own files are published, after the tests pass.

> The repository itself is public. `.gitignore` keeps spreadsheets and `data/` out of it, so real order sheets never reach GitHub.

## Running locally

Install and start it as in [README → Run a practice copy](../README.md#1-run-a-practice-copy). It needs Node.js 22 (the version in `.nvmrc`, which GitHub uses too), only for the local server and tests; the site itself has no dependencies.

- **`npm run workbench:practice "C:\path\to\car.glb"`**: Workbench with a made-up team and its work at http://localhost:5233/projects/, and a switch at the top to be a member, a lead, an Admin or a guest. The path is the 3D car for the first page; it's read from there, never copied (leave it out for a page without the car).
- **`npm run dev:fake`** (fake mode, the practice copy): every page uses an in-browser Postgres ([PGlite](https://pglite.dev)) running the same migrations, so permissions behave the same. Data stays in your browser, no emails are sent, and signing up logs you in at once. `/?fake=admin` shows the home screen with made-up cards for one position (the others are listed in `hub/fake.js`).
- To click through the site as somebody else, with a made-up team of 60 and a year of their work: `npm run clearer:practice`, then <http://localhost:5236/>. The switch at the top is Member, Lead, Treasurer, Admin or Guest. The first start makes the team (about two minutes). It can't reach the real database, and every start is the same team again.
- **`npm run dev`** uses the **real** database, the one in `shared/config.js`.

### Tests

```bash
npm test
```

`npm test` runs every `*.test.mjs` file in `tests/`, a few at a time. A new file is picked up by itself. `node tests/run-all.mjs events` runs only the files with "events" in their name. `npm run test:import` checks spreadsheet column recognition against the real headers of the 2024-25, 2025-26, and 2026-27 sheets. `npm run test:db` runs only the files that build the database: every file in `supabase/migrations/` in PGlite and checks the security rules as different users, e.g. "a Member can't approve", "a Chief Engineer can't mark ordered", "you can't edit someone else's draft", and "non-UF emails can't sign up". Run it after any database change. `tests/tableProtection.test.mjs` fails if any table lacks row-level security or can be written to directly. `tests/everyRole.test.mjs` tries every function as somebody outside the team, and the newer ones as every role: if it fails for something you added, add the missing check, or put it on its list with the reason. `tests/notify.test.mjs` checks how notification messages are written (placeholders, email HTML, the Teams card). `tests/site.test.mjs` checks what GitHub Pages publishes (only the site, no broken local links, exact CDN versions) and `tests/workflows.test.mjs` checks that the GitHub Actions workflows only deploy after the tests pass.

```bash
npx playwright install chromium   # once per computer
npm run test:smoke
```

`npm run test:smoke` (`tests/e2e/`) opens every app in Chromium on the fake backend, signed out and as an Admin, and fails on any JavaScript error or any request to the real Supabase. GitHub runs all of this on every pull request and before every deploy: see [RELEASING.md](RELEASING.md).

## How it works

```
index.html               one.solar home screen (hub/: its script, card list and styles)
shared/                  What every app shares:
  onesolar.css           colours (light + dark), sizes (type, corners, control heights), status colours, top bar,
                         account menu, buttons, forms, cards, tables, alerts
  nav-more.js            top bar links stay on one line: what doesn't fit goes into "More ▾"
  main-action.js         one orange button: a page's main button (data-main) goes in the top bar
  more-menu.js           the "⋯" menu in page headers and at the end of rows
  app-switcher.js        ⊞ next to the logo: every app; mounts the command palette
  remembered-apps.js     what the home screen last showed, for the other apps
  command-palette.js     Ctrl/⌘ + K: what you visited last, pages, apps, actions, search_everything (066) and gw_search results by kind, and a line when the words name an app this person can't open
  theme.js               light / dark before the page draws
  onesolar.js            site root + links between apps, sign-in link, Light / Dark setting
  account-menu.js        the account menu at the top right, and the app's name at the top left (a link to its first page)
  config.js              Supabase URL + anon key            ← set during setup
  assets/                Solar Gators logo (light + dark), favicon
orders/                  Orders; its js/ and css/ also run Finances, Sponsors and Admin
  index.html             Page shell + navigation
  css/styles.css         Orders' own styling (on top of shared/onesolar.css)
  js/
    appMode.js           which app this page is (Orders / Finances / Sponsors / Admin) and which pages belong to each
    site-config.js       re-exports shared/config.js
    supabase.js          Supabase client
    auth.js              Current user, role, permissions; sign in/up/out
    api.js               All data reads + actions (views never call Supabase directly)
    router.js            Hash routes (#/new, #/requests, …); sign-in gate; page permissions
    pageCode.js          Fetches a page's file when that page is opened, not on the first visit
    access.js            Which permissions open Admin's pages, Inventory and Workbench (menus and router; no imports)
    main.js              Startup: settings, account menu, nav visibility
    excel.js             Builds the .xlsx in the browser (column list = export template)
    ui.js                Statuses, formatting, badges, shared table helpers
    formFields.js        Form field definitions, inputs, and display (used by form, detail, export)
    sheetImport.js       Reads old Excel order sheets (archive + this-season import)
    workflow.js          Approval rules + budgets (who approves, what's left)
    recordPage.js        One order for a record's page; in one column the facts come before the activity
    budgetBar.js         What a request leaves in its budget, as a bar
    views/               One file per page (login, account, admin, requests, …)
finances/, sponsors/, admin/, inventory/, projects/, events/   index.html only: the same code as Orders, as its own app
account/, help/, sign-in/   index.html only: My account, Help and the one sign-in page, for every app (same code)
connect-ai/              Where Supabase sends someone whose AI wants to connect; opens the page in My account (docs/ai-access.md)
manifest.webmanifest, sw.js   Installing one.solar as an app (covers every app, opens the home screen)
evals/index.html         Solar Evals (one page: evaluations, forms, questionnaires, setup)
gatorwire/index.html     GatorWire (a built file: upload new builds here)
scope-map/index.html     CE Scope Map: the same code as Orders, as its own app
supabase/migrations/     Database changes, in order: tables, security, permissions, workflow (all apps)
supabase/functions/send-notifications/index.ts   Sends queued email / Teams messages
tests/*.test.mjs         Unit and database tests, one file per feature (run-all.mjs runs them all)
tests/e2e/               Browser tests on the fake backend
tools/dev-server.mjs     Local static server for every app (+ --fake)
tools/fake-supabase.js   Fake backend for every app in local development
```

**Security model.** The website is public, so the database protects itself:
- **Reading:** people accepted onto the team can read requests (other people's drafts only if they approve or order), items, approvals, profiles and settings; the other apps have their own rules. Guests can read only their own account and the public settings. Signed-out visitors can read only those settings (team name, allowed email domains, logo, home screen), and what the alumni hub makes public.
- **Writing:** nobody can write to a table directly. Every change goes through a database function (`save_request`, `review_request`, `mark_ordered`, `mark_received`, `set_user_role`, `update_settings`, `update_my_profile`). Each function checks the caller's permission and the request's current status.
- **The website's role:** it only hides buttons people can't use. Even a modified copy of the site can't bypass these rules.

**Data** (Supabase tables):
- `requests`
- `request_items`
- `approvals`: every decision, with who made it and when
- `order_information`: order and delivery details
- `profiles`: name and email, one per account; `profile_roles`: the roles each person has
- `roles` and `role_permissions`
- `app_settings`: one JSON document per group of settings (`general`, `form`, `appearance`…)
- everything else, for every app: [reference/schema/](reference/schema/README.md)

Request IDs (`SG-001`, …) come from a database sequence, and the prefix is set in Settings. Totals are always calculated, never stored.

**Excel export.** On **Requests → Download Excel → Download .xlsx**, the browser builds the file: one row per item, with request, approval, order, and delivery info repeated on each row. The header is bold, filtered, and frozen, and prices and dates are formatted. The columns follow the form fields: every shown request field, then every shown item field, then the approval, order, and delivery columns. Renaming or adding a field in **Orders → Settings → Request form** changes the export too.

## "I can't see it": how to find out why

Ask for the **address** of the page and what they expected to see. Go down this list and stop at the first yes.

| Check | Where | Fix |
| --- | --- | --- |
| **Guest?** They see "Almost in!" | People | **Accept.** If their email isn't confirmed yet: **Resend email**, in the waiting list on the home screen |
| **Former member?** | People → On the team ▾ → Former members | **Reactivate** |
| **Two accounts?** (UF and personal email) | Search their name in People | Use the one with their history |
| **Role doesn't allow it?** | Their roles in People, then the grid in Roles & permissions | Give them a role, or change what the role can do (for everyone who has it) |
| **A filter, or last season?** Often it's this | The chips above the list; lists remember filters | × on the chip, or look in the Archive |
| **Only the home card is missing?** | Home → ✎ Edit home screen → the card | Choose who sees it. The page itself may open from its address |

Then, by app:
- **Orders:** a draft is seen only by its author and by people who approve or order.
- **Workbench:** a private Space is only for the people added to it. **Can see but not change?** They usually haven't picked their
  subsystem: My account → Division & subsystems. Being in it is what lets them work in its Space.
- **Events:** people see events they're invited to. Someone who just joined or changed subsystem is added the next time anyone opens
  Events: ask them to open it, then reload.
- **Finances and Sponsors:** Members can't open them, on purpose.
- **Solar Evals:** each kind of eval says who sees it and when. An Admin can read all of them to check.

If it loads but shows an error, Admin → one.solar → **Diagnostics** has the message, page and person. Never "fix" visibility in
a page's code: the database decides, and the page only hides what someone can't use.

## Database updates

New features sometimes need a database change. These live in `supabase/migrations/` as numbered files. When one is added, leads see a yellow **"Database update needed"** banner naming the file until it's applied.

### Automatic (once set up below)
Supabase's GitHub integration (Supabase → **Settings → Integrations → GitHub**, repository `Solar-Gators/one.solar`, **Deploy to production** on, branch `main`) runs every new file in `supabase/migrations/` when it reaches `main`, and redeploys the functions listed in `supabase/config.toml` (with **Verify JWT** off for both, `send-notifications` and `ai`). It keeps its own list of what ran, in `supabase_migrations.schema_migrations`; our ledger (`schema_migrations`, below) still records and guards every file too.
- **Put database changes through a pull request**, so the tests (which build the whole database from the migrations) pass *before* it reaches `main`. The database changes as soon as the pull request merges; the website follows about 15 minutes later, when its tests have passed again. So the pages that are live now must keep working with the new database.
- **Back up first** (see [RECOVERY.md](RECOVERY.md)) before merging anything that changes or removes data.
- After merging: Supabase → **Settings → Integrations → GitHub** (or the commit's checks on GitHub) shows the run; the "Database update needed" banner goes away; `select * from schema_migrations order by version desc limit 3;` shows the new file.
- **If it fails:** nothing from that file is kept (each file is one transaction). Fix it in a new commit and merge again. Never edit a file that already ran: add the next number instead.
- Files must be named `NNN_name.sql` (lowercase, underscores), must not contain their own `begin`/`commit`, and nothing that can't run in a transaction (`create index concurrently`, `vacuum`). `tests/migrations.test.mjs` checks this, and `supabase/config.toml`.
- `supabase/config.toml` has no `[auth]`/`[api]`/`[db]`/`[remotes]` sections on purpose, so the integration never changes sign-in settings (Site URL, redirects, SMTP). Keep it that way.

**Setting it up (once):** run `supabase/ops/record_migration_history.sql` in the SQL Editor (it copies what already ran from our ledger into Supabase's history, so nothing is run twice; every row should say `matches`), then turn on **Deploy to production**. Turning it on before that would make it try to run 001 onwards again.

### By hand (before it's set up, or if it's turned off)
1. **Back up first** (see [RECOVERY.md](RECOVERY.md)), at least before anything that changes or removes data.
2. Open the file on GitHub and copy its contents.
3. In Supabase, go to **SQL Editor → New query**, paste, and click **Run**.
   - **Several at once:** `node tools/bundle-migrations.mjs 49 52` writes `supabase/bundles/049-052.sql`. Paste that and run it once; it's all or nothing (if any file fails, none are applied).
4. Check it was recorded: `select * from schema_migrations order by version desc limit 3;`
5. **Then** merge the website change that needs it. The website must never need something the database doesn't have yet.
6. With automatic migrations set up, a file run by hand must also be added to Supabase's history (run `supabase/ops/record_migration_history.sql` again), or the integration will try to run it again on the next push (it's refused by our ledger, and that deploy shows as failed).

**Where the live database is:** Admin → one.solar → **Diagnostics** shows the live database's number next to the one the website needs. Or run `select max(version) from schema_migrations;` in the SQL Editor. The next new migration is one more than the last file in `supabase/migrations/`.

**The ledger (from 041).** `schema_migrations` lists every migration. 001–040 are marked `baseline`: they were run by hand before the ledger existed and are *not individually verified*; `schema_baseline` records how the database compared with the repo when the ledger started. From 041 on, each file records itself as its **last** statement. Postgres runs the whole file as one transaction, so if anything fails, nothing is kept and nothing is recorded: fix the problem and run the same file again. Running a file twice, or skipping one, is refused with a message saying which to run.

### Before 041 (done on the live database; for a copy restored from before then)
The check ignores line endings (a file pasted from Windows stores CRLF in function source, and that's not a difference).
1. Run [`supabase/checks/040_baseline_check.sql`](../supabase/checks/040_baseline_check.sql) in the SQL editor. It's read-only.
2. **No rows**: run 041.
3. **Rows with `blocks_041 = true`** (a table, column, function, policy or trigger differs from migrations 001–040): usually a migration file was changed after it was run, or something was edited in the dashboard. Fix it by re-running the current definition from the latest migration that defines that object (search `supabase/migrations/` for its name), then run the check again. Only if the team decides a difference is correct, set `v_accept_differences := true` and write why in `v_note` near the top of 041; 041 records that in `schema_baseline`.
4. **Rows with `blocks_041 = false`** are grants (who may call or read what). They don't block 041, but review them: anything `anon` can call or any non-SELECT table grant is worth a look. 041 always refuses if a table has row-level security off or if `anon`/`authenticated` can write a table directly.

### Writing a migration
- **Never edit a migration that may have been run** (001 onwards, once merged). Add a new file, `draft_name.sql`; `npm run migration` gives it the next free number. Run that again just before the release, after merging `main`.
- Start with `select public.migration_begin(NNN);` and end with `select public.migration_done(NNN, 'draft_name.sql');`: the command fills in the number, there and in the app's lists (`orders/js/migrations.js`, `SCHEMA_VERSION` in `shared/version.js`). `npm test` checks all of it.
- Write it so it can simply be run again after a failure (`create or replace`, `if not exists`, `on conflict do nothing`).
- Don't remove or rename anything the live website still uses in the same release: add first, remove in a later migration.
- Run `npm run schema` and commit the pages it updates in `docs/reference/schema/`.
- The short checklist is in [supabase/CLAUDE.md](../supabase/CLAUDE.md).

### Changing a database function
Supabase's API finds a function by **name and the names of the arguments sent**. Postgres treats `f(a, b)` and `f(a, b, c)` as *two* functions, and `create or replace` with a new argument list **adds a second one**, after which every call fails (PGRST203). So:
1. **Same arguments, new body:** `create or replace` is fine.
2. **A new optional input:** put it inside an existing `jsonb` argument if the function already reads keys from one (e.g. `p_fields ? 'expected_updated_at'`).
3. Otherwise **a new function with a new name** (e.g. `…_checked`), keeping the old one for pages people still have open; remove the old one in a later migration.
4. **A different result** (new columns): `drop function` + `create function` + the grants again, in the same file.

`npm test` (`tests/rpc.test.mjs`) fails if a callable function gets a second version, if any callable signature changes without updating `tests/rpc-signatures.json` (`node tests/rpc.test.mjs --update`), or if any call in the website names a missing argument or function. It also fails if signed-in accounts can call a function that nothing on the site uses: Supabase lets every account run every new function, so close a helper with `revoke execute on function … from public, anon, authenticated;` in the migration that makes it (094 did this for the older ones).

## Email, Teams & push notifications

How it works: every workflow step (submit, approve, order, …) writes messages into the `notification_outbox` table in the same database transaction, so nothing is lost. The **send-notifications** Edge Function delivers them. The website calls it right after each action, and **Admin → one.solar → Notifications → Send waiting messages now** does too. The log on that page shows each message.

When a message doesn't go out:
- **It is tried again** after 5 minutes, 30 minutes, 2 hours and 12 hours, then marked failed. This needs the schedule in step 3 below. A test message is tried once.
- **More than a day late, it isn't sent by itself.** It is marked failed, and an Admin decides. Once the problem is fixed, **Retry all failed** says how many it will send and asks first. It takes everything up to a week old, except messages that were in the log before this was added, that are no longer true ("was cancelled" for a request that was put back, a Workbench item given to someone else, an evaluation meeting that moved), that may have arrived, or whose person left the team. **Retry** on one message sends it whatever its age, and asks first in those three cases. A message more than 2 hours late says so at the top, with the time it was meant to arrive.
- **Nothing is sent twice by itself.** If the connection breaks while a message is going out, nobody knows whether it arrived. It is marked "may have arrived" and waits for an Admin.
- **After a year,** a message's address and text are cleared from the log, and so are the email addresses of deleted people (`removed_people`, `role_changes`, their `evals` and the kept copies of deleted ones), the sender's address on alumni page messages (`sgaa_messages.from_email`) and which browser an error report came from (`client_errors.ua`). Sponsor contacts and comments on work items stay. `person_details_expire()` does it, with the Workbench's timed work (`pm_run_scheduled()`): when someone opens the Workbench, or by `supabase/ops/cron_projects.sql`. It touches exactly the columns listed above it in migrations 142 and 155, never anything people wrote.
- **Admins are told:** messages given up on are counted under **Waiting on you**, and the log keeps them in sight for 30 days with the reason.
- **"Scheduled messages have stopped" in an Admin's Inbox:** the 5-minute schedule hasn't come by for a day. Go through the checks in *Schedule the sender* below (step 3): is the schedule still on, and does it get 200? The line goes away by itself at the next run.
- **"The SharePoint list has stopped":** nothing came from SharePoint for two weeks, though everything is looked through again each week. Open the run history of the flow in Power Automate (often a sign-in that ran out), then the Actions of the private sync repository. It too goes away by itself.
- Both say nothing until they ran once. The days are in **Admin → one.solar → Notifications**; 0 is never.
- **"Handed to Teams" isn't "arrived".** The flow says yes first and posts afterwards. If people say Teams is quiet, send yourself a test, look in Teams, then look at the flow's run history in Power Automate.

Nothing is sent until an Admin turns it on in **Admin → one.solar → Notifications**. You need the Edge Function plus **at least one** way to send:
- **Email via Gmail** (simplest, reliable): a team Gmail account sends the emails.
- **Power Automate** (for Teams, and it can also send the emails from Outlook): one flow receives every message and either posts it to the person in Teams or emails it.

### 1. Deploy the Edge Function (once)
1. Supabase → **Edge Functions → Deploy a new function → Via Editor**.
2. Name it exactly `send-notifications`.
3. Replace the sample code with the contents of `supabase/functions/send-notifications/index.ts` and click **Deploy**.
4. **Turn "Verify JWT" off** for this function (its details page). The function checks callers itself (S-7): only someone signed in who is on the team, or the scheduled job with `CRON_SECRET`, can make it send; everything else gets 401. With "Verify JWT" on, the scheduled job can't call it. Deploy the new code **before** turning it off.
5. Later updates go live by themselves: when a merge changes this file, the GitHub integration deploys it, after the database update (see *Automatic* above). **By hand** only if the integration is off or its run failed: open the function → **Code**, paste the new file, and deploy again.
   **After migration 015 (Sponsors board), redeploy it once.** Older versions send "Sponsor card updated" messages with blanks like {sponsor} in them.
   **After migration 163, redeploy it once:** older versions don't know the emails about offers to help on the Alumni page.
   **After migration 052 (alumni hub), redeploy it once.** Older versions send alumni messages without the Reply-To, so a contact's reply would go to the team's sending address instead of the alum.

(With the Supabase CLI instead: `supabase functions deploy send-notifications`.)

#### Going live: messages that fail are tried again later
**This update's number: 124** (the file `supabase/migrations/…_message_retries.sql`). If it gets another number when it's merged, change it on this line only; "the number" below means this one.

1. **Before merging, check that the 5-minute schedule works.** The later tries depend on it. In the SQL Editor:
   - `select status, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'send-notifications') order by start_time desc limit 5;` shows five runs, 5 minutes apart. "succeeded" only means the call was started.
   - `select status_code, timed_out, error_msg, created from net._http_response order by created desc limit 5;` shows the answers (kept for 6 hours). **200** is good. **401** means the secret in the schedule isn't the function's `CRON_SECRET`.
   - An error that `cron.job_run_details`, `cron.job` or `net._http_response` does not exist means pg_cron or pg_net is off: the schedule was never set up. No rows from the first query means the same. For all of these, and for 401, do *Schedule the sender* below first.
2. **Merge.** Supabase updates the database, then deploys the sender. Nothing to paste.
3. **Wait for the database:** `select max(version) from schema_migrations;` shows the number (or a higher one).
4. **Check the sender:** Edge Functions → send-notifications → **Code** contains `surelyNotSent`.
5. **Wait for the website**, about 15 minutes after the merge. The new page is there when **Recent messages** says "tried again after 5 minutes, 30 minutes, 2 hours and 12 hours". Until then the test buttons already work, but the old page answers "1 message sent." for both. That is fine, not a failure.
6. **Send the two tests** (Admin → one.solar → Notifications). The new page answers "1 email sent." and "1 message handed to Teams." Check that both arrive.

If it goes differently:
- **After 15 minutes the number isn't there:** don't paste the sender. Open the run (Supabase → **Settings → Integrations → GitHub**, or the commit's checks) and read the error.
- **The number is there, but the code has no `surelyNotSent`:** paste `supabase/functions/send-notifications/index.ts`, **Deploy**, and leave "Verify JWT" off.
- **"Deploy to production" is off:** *before* merging, run the migration file in the SQL Editor, then paste and deploy the sender. Then merge and go on with step 5. If you turn the integration on later, run `supabase/ops/record_migration_history.sql` first.

The sender must never be newer than the database: a dropped connection would then stop the whole run, and a message could arrive twice. The other way round is safe: the old sender works with the new database, and nothing is lost. A run that is cut off can still send one message twice, as before, and late messages don't say they're late yet.

### 2a. Email with Gmail
1. Make a team Gmail account, e.g. `solargators.orders@gmail.com`. Don't use a personal one; it has to outlive your time on the team.
2. Turn on **2-Step Verification** for it, then create an **App password** at https://myaccount.google.com/apppasswords.
3. Supabase → **Edge Functions → Secrets**, add:
   - `SMTP_USER` = the Gmail address
   - `SMTP_PASS` = the 16-letter app password
   - optional `SMTP_FROM_NAME` = the sender name people see, e.g. `one.solar`. Leave it unset for `one.solar · <team name>`.

Gmail allows about 500 emails a day, far more than the team needs. Other providers work too: also set `SMTP_HOST` and `SMTP_PORT` (use port 465; Supabase blocks 25 and 587).

### 2b. Teams (and optionally email) with Power Automate
The flow runs under the UF account of whoever builds it, so build it with a lead's account and [hand it over](HANDOVER.md#handing-over) before they leave.

1. Go to https://make.powerautomate.com and sign in with your UF account.
2. **Create → Instant cloud flow**, name it "Orders notifications", and choose the trigger **When a Teams webhook request is received**. Set **Who can trigger the flow** to **Anyone**.
3. Add a **Condition**: `triggerBody()?['channel']` *is equal to* `teams`.
4. Under **True**, add **Microsoft Teams → Post card in a chat or channel**:
   - Post as: **Flow bot** · Post in: **Chat with Flow bot**
   - Recipient: expression `triggerBody()?['recipient']`
   - Adaptive Card: expression `triggerBody()?['card']`
5. Under **False** (email; only if you are *not* using Gmail), add **Office 365 Outlook → Send an email (V2)**:
   - To: `triggerBody()?['recipient']` · Subject: `triggerBody()?['subject']`
   - Body: switch the editor to code view (`</>`) and use `triggerBody()?['html']`
   - The emails then come from the flow owner's UF mailbox. If the team has a shared mailbox, use **Send an email from a shared mailbox** instead.
   - Under **Show advanced options**, set **Reply To** to `triggerBody()?['replyTo']`. It's empty for everything except alumni hub messages, where it's the alum's address, so a contact's reply goes to them.
6. **Save**, open the trigger again, and copy its URL.
7. Supabase → **Edge Functions → Secrets**, add `FLOW_URL` = that URL. Treat it like a password: anyone with it can make the bot post.

If both are set, email goes through Gmail and Teams through the flow. If only `FLOW_URL` is set, both go through the flow.

**Never choose "Post in: Channel".** The flow receives messages meant for one person, including evaluations and rejected orders, and a channel would show them to everyone in it. If UF's tenant doesn't offer the trigger, or says it needs a premium license, use email only.

**How many at once.** Microsoft lets the bot post 25 messages in 5 minutes ("Post as: Flow bot" on
[its page](https://learn.microsoft.com/en-us/connectors/teams/)), and the flow says yes before it posts, so a message too many could
be lost unseen. Messages about events (invitations, shifts, polls, reminders) therefore go to Teams only while fewer than 20 Teams
messages of any kind went out in the last 5 minutes; the others wait for the sender's next run (`claim_notifications`, 187). That
needs the schedule in step 3. Every other message goes out at once, as before.

### 2c. Push notifications

They need no account, no key to copy and no secret: the sender makes its signing key the first time it runs and keeps it in the database (`push_keys`, which no person and no AI can read). It's part of the encrypted nightly backup, so a restored site keeps its devices, and a restored **test copy** could message them: [RECOVERY.md → Restoring](RECOVERY.md#restoring), step 4, says what to empty first.

**After the update that brings them (189)** there is nothing to do: the GitHub integration runs the database update and deploys the sender by itself (*Automatic* above). Only if it's off or its run failed: put the new `index.ts` in by hand, as in step 1. Until the new sender is there, email and Teams go on as before, and nobody is asked. Someone who presses **Turn on** in those minutes is told that it turns on by itself a little later: the key comes with the sender's first run.

**They are on for the team from the start** (if **Send notifications** is on), with requests to approve, event reminders and shifts ticked. Nobody gets one until they press **Turn on** for a phone or computer of their own; they are asked once, when it helps.

**Try it on your own devices:**
1. On each phone or computer you want to try: open **My account**, scroll to **Notifications**, and press **Turn on**. On an iPhone or iPad first put one.solar on the Home Screen (the page shows how, with pictures) and do it in there.
2. **Admin → one.solar → Notifications → Try it → Push.** Every device of yours gets "It works". Tap it: My account opens.
3. Lock the phone and send another one, to see what shows on a locked screen.

To stop all of them, turn **Push notifications** off in Admin → Notifications and **Save**. What was waiting isn't sent, and only Admins still see it in My account and can test it. People keep their devices for when it's turned on again.

- **What may be in one:** each kind has its own short list of words, shown under its text in **Edit message**. Amounts, reasons, comments and anything about an evaluation can't be added. About an item in a Space only some people may open, it's always "You have an update in Workbench".
- **Where it may go:** only to the push services of Apple, Google, Mozilla and Microsoft, over https. A device that says it's gone is removed by itself, and so is one where its person hasn't opened one.solar for 60 days; My account offers it again there.
- **In the log** each device is a line: "Push", with the device's name. "sent" means the push service took it.
- **Replacing the key** (only if the database was seen by someone who shouldn't have): empty `push_keys` in the SQL Editor (`delete from push_keys;`) and leave `push_devices`. The sender makes a new key, and it reaches nobody until people open one.solar once on each of their devices (a day or more after they last did). Tell them. `push_devices` stays: a device that isn't in it any more has to be turned on again.

### 3. Turn it on
1. **Admin → one.solar → Notifications**: tick **Send notifications**, check the website address, choose email / Teams / push per event, and **Save**.
2. Click **Send me a test email** and **Send me a test Teams message**. Setup problems (missing secret, wrong password, flow error) show right there and in **Recent messages**.

3. **Schedule the sender (recommended; needed for the alumni hub):** "Needs your approval" messages wait (30 minutes by default, Admin → one.solar → Notifications) so a CE approving their own order doesn't notify the others; the schedule is what sends the ones still waiting, and it retries failed messages. Alumni can't start the sender themselves (only team members can), so their messages to contacts go out on this schedule, within 5 minutes.
   1. Supabase → **Integrations**: turn on **pg_cron** and **pg_net**.
   2. Make a long random secret (`openssl rand -hex 32`) and add it as **CRON_SECRET** in Edge Functions → Secrets.
   3. Open [`supabase/ops/cron_send_notifications.sql`](../supabase/ops/cron_send_notifications.sql), put the same secret where it says, run it in the SQL Editor, and clear it from the editor. The secret is stored in Supabase Vault, not in the schedule or the repo.
   4. Check: `select * from cron.job_run_details order by start_time desc limit 5;` shows runs every 5 minutes, and `select status_code, created from net._http_response order by created desc limit 5;` shows 200 (401: the two secrets differ).

Two more schedules are optional: `supabase/ops/cron_events.sql` and `supabase/ops/cron_projects.sql` send Events and Workbench reminders on days nobody opens those apps. `select jobname, schedule, active from cron.job;` lists the ones that are on.
