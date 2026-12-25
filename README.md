# one.solar

Every Solar Gators team app, in one place and one repo: **https://one.ufsolargators.org/**

**New admin?** Start with [Handing over one.solar](#handing-over-onesolar-read-this-if-youre-the-new-admin).

| App | Address | Folder | Guide |
| --- | --- | --- | --- |
| Home screen | `/` | `index.html`, [`hub/`](hub) | below |
| Orders | `/orders/` | [`orders/`](orders) | [docs/orders.md](docs/orders.md) |
| Finances | `/finances/` | [`finances/`](finances) | [docs/orders.md](docs/orders.md#finances-treasurer) |
| Sponsors | `/sponsors/` | [`sponsors/`](sponsors) | [docs/orders.md](docs/orders.md#sponsors-business-coordinator) |
| Admin (people, permissions, settings) | `/admin/` | [`admin/`](admin) | [docs/orders.md](docs/orders.md#admin) |
| Inventory (needs migration 050) | `/inventory/` | [`inventory/`](inventory) | [docs/inventory.md](docs/inventory.md) |
| Workbench, formerly Projects (needs migration 051) | `/projects/` | [`projects/`](projects) | [docs/projects.md](docs/projects.md) |
| Events (attendance, needs migration 064) | `/events/` | [`events/`](events) | [docs/events.md](docs/events.md) |
| Alumni hub (SGAA, needs migration 052) | `/sgaa/` | [`sgaa/`](sgaa) | [docs/sgaa.md](docs/sgaa.md) |
| Solar Evals | `/evals/` | [`evals/`](evals) | [docs/solar-evals.md](docs/solar-evals.md) |
| GatorWire | `/gatorwire/` | [`gatorwire/`](gatorwire) | [docs/gatorwire.md](docs/gatorwire.md) |
| CE Scope Map | `/scope-map/` | [`scope-map/`](scope-map) | an editable four-way Venn diagram of Chief Engineer responsibilities |
| Solar Gators website | https://ufsolargators.org/ | (its own repo, Advertisement-Website) | a card on the home screen |

Orders, Finances, Sponsors, Inventory, Workbench (the engineering work tracker; its address and code are still `projects`), Events and Admin are separate apps (each its own address, top bar and menu) built from the same
code in `orders/js/`: each app's `index.html` says which it is (`<body data-app="finances">`), and
[`orders/js/appMode.js`](orders/js/appMode.js) decides which pages belong where. A link to another app's page
(e.g. an old `orders/#/sponsors/…` email link) opens it in that app. Admin is grouped by where a setting applies: **one.solar** (every app: people, positions and permissions, the season,
logo, banner, notifications, home screen), **Orders** (the request form, approvals, lists), and **Other apps** (where
Sponsors, Finances and Solar Evals keep their own settings, inside each app).

Orders, Finances, Sponsors, Inventory, Workbench, Events, Admin, Solar Evals and the alumni hub share one Supabase database ([`supabase/`](supabase)). For setting it up,
running it locally, database updates and how the code fits together, see **[docs/MAINTAINING.md](docs/MAINTAINING.md)**.

The old addresses (`/Orders-Form/…`, `/Custom-Apps/…`) still work: those repos now only send people here.

## One account, one look
- **One sign-in.** Every app is on the same site, so signing in on one signs you in to all of them.
  Signing in, creating an account and resetting a password all happen on the Orders sign-in page, which
  then goes back to the app you came from.
- **One look.** [`shared/onesolar.css`](shared/onesolar.css) has the colours (light and dark), the top bar, the
  account menu, buttons, form controls, cards, tables and alerts. Every app loads it first, then its own styles.
  Change a colour there and every app follows. Sizes are tokens too: six type sizes (`--fs-xs` … `--fs-xl`),
  corners (`--r-sm`, `--r`, `--r-lg`), control heights (`--h-control`, 32px; 38px on phones) and status colours
  (`--st-info-bg`, `--st-danger-fg`…). Use them instead of new pixel values, so the apps stay alike.
  Shared patterns: a page header is the title, one muted line and actions on the right (no coloured banner);
  number tiles are one bordered strip (`.fin-tiles`, `.sp-stats`, Evals `.kpis`); view switches are a segmented
  control (`.segmented`, Projects `.pm-subtabs`; Finances keeps underline tabs, `.fin-tabs`); an empty state is
  `.empty` (a quiet box, or just a line inside a card); table rows use `--row-hover` / `--row-selected`.
  Admin pages list their group's pages in a column on the left (`adminSideNav` in `orders/js/ui.js`).
- **One Light / Dark setting.** The account menu's **Appearance** (Auto / Light / Dark) applies to every app.
- **The top bar.** Solar Gators logo, **one.solar** (back to the home screen), the app's name and its tabs on the
  left, and the account menu on the right: your name and position, My account & notifications, Appearance and
  Sign out. GatorWire is a built file: `npm run gatorwire` adds the one.solar top bar and light colours to each new build
  (see [docs/gatorwire.md](docs/gatorwire.md)).

- **The app switcher.** ⊞ next to the logo opens a grid of every app you can use, with a search box, so you can jump
  between apps without going home. It lists the cards the home screen last showed you (admins' links and order
  included). [`shared/app-switcher.js`](shared/app-switcher.js); one line per app: `mountAppSwitcher()`.
- **The command palette.** **Ctrl + K** / **⌘ K** in every app (and on the home screen): type to go to any page or
  app, start something ("New request", "Add an inventory item", "Admin: Users"…, only what you're allowed to do), or
  find a person, a request (by number or title), inventory item, sponsor, project, work item or event. The search is one
  database function, `search_everything` (migration 066; people since 096), that runs as you, so it only finds what you could open.
  [`shared/command-palette.js`](shared/command-palette.js), mounted by `mountAppSwitcher({ supabase })`; the Orders
  family's actions are in [`orders/js/commands.js`](orders/js/commands.js) (`registerCommands([...])`). Projects keeps
  its own Ctrl + K bar, which ends with "Search all of one.solar".
- **Toasts.** "Saved", "Request submitted", "Deleted · Undo": one short notice at the bottom of the screen in every
  app ([`shared/toast.js`](shared/toast.js), `toast(message, 'ok' | 'bad', { undo })`; Orders' `setFlash` shows one
  on the next page). Deleting a sponsor card, a purchase or a funding source happens at once, with **Undo** on the
  toast (it restores from Recently deleted, 047) instead of an "are you sure?" box.
- **One list toolbar.** Lists have the same bar: search, one **Filter ▾** menu, the filters in use as chips (× takes
  one off), and the count on the right ([`orders/js/listBar.js`](orders/js/listBar.js)). It is on Orders → Requests and Archive,
  Finances → Purchases, Sponsors and Events → All events (Projects keeps its own filter bar with saved views). Most
  lists remember their filters in this browser; Inventory → Items keeps them in the address, so a filtered list can be shared.
- **Peek.** On Orders → Requests, the Queue (To approve, To order) and Inventory → Items, a click on a row opens it in a panel beside the list
  ([`orders/js/peek.js`](orders/js/peek.js)): ↑ / ↓ go to the previous / next row, Esc closes, "Open full page" goes to
  it. Ctrl / ⌘ / Shift-click, Enter on a picked row, and phones still open the full page.
- **"How this works".** Pages lead with one short line; longer explanations sit behind a **ⓘ How this works** line
  that opens on click and remembers, in this browser, whether it was left open ([`shared/help.js`](shared/help.js),
  `howItWorks(html, { id })`; in the Orders family `about(html)` from `ui.js`). Nothing is removed, just folded.
- **Settings in the same place.** Each app's own settings are its last tab, called **Settings**, shown only to people
  who can change them: Inventory, Events and Solar Evals have it in their tabs, Orders' Settings tab opens Admin →
  Orders, and Sponsors has **⋯ → Settings…**. Team-wide settings stay in Admin.
- **Keyboard shortcuts**, the same in every app: **C** new (the page's button marked `data-shortcut="create"`),
  **/** search this page, **J** / **K** move through a list's rows and **Enter** opens one, **?** lists them
  ([`orders/js/shortcuts.js`](orders/js/shortcuts.js); Projects has these and more).


### Adding an app
```bash
npm run new-app -- "Parts Library" --icon=🧰 --section=tools --blurb="Every part we stock."
```
This makes `parts-library/index.html` already in the one.solar look (top bar, Light / Dark, app switcher, one.solar
sign-in with the person's name and position) and adds its card to [`hub/apps.js`](hub/apps.js). Build the app in
its `<main>`. Options: `--public` (card shown to everyone), `--no-accounts` (no sign-in, like GatorWire).

Doing it by hand: copy the top bar from any app (`.topbar` › `.brand` with `.brand-app`, then a `<nav class="nav">`
for tabs and `<div class="topbar-end" id="account">`), load `../shared/theme.js` and `../shared/onesolar.css`, call
`renderAccount(…)` and `mountAppSwitcher()`, and add an entry to `hub/apps.js`. Use the shared classes (`.container`,
`.card`, `.btn`, `.btn-primary`, `.btn-sm`, `.field`, `.table`, `.badge`, `.alert-info`…) and colour tokens
(`var(--surface)`, `var(--border)`, `var(--orange)`, `var(--muted)`…) instead of hex colours, so dark mode comes for free.

## The home screen
Cards grouped under headings (**Team apps**, **Engineering tools**, **Links**), from [`hub/apps.js`](hub/apps.js).
Signed in, it shows the apps your position can use: Sponsors needs **See / Edit sponsors**, Finances needs
**See / Edit Finances**, and the Queue shortcut needs **Review** or **Order** requests. Hiding a card is only for
tidiness: each app's database rules decide who sees what, and anyone can type an app's address.

**Waiting on you** (migration 067), above the apps for everyone on the team: one list of what needs you in every
app, the urgent ones first. For people who can accept new members it starts with who wants to join the team, once
they've confirmed their email (migration 102). People who run the site also get one line for problem reports nobody resolved and
messages that failed to send in the last two weeks (migration 111). It shows your requests sent back for changes and your drafts, plus the Orders queues your
role works (to approve, to order, awaiting delivery). It also shows Sponsors follow-ups due on cards you lead or watch,
Solar Evals you're writing, your Workbench work due within a week or overdue, approvals you can decide, and events
in the next two weeks you haven't answered. What changed on things you follow, @mentions, evaluations shared with you, cancelled events, and orders rejected, cancelled or arrived are in Inbox → Updates
(`my_updates()`, migration 101); they aren't counted on the bell. Each line opens the thing itself. One database function, `my_inbox()`,
runs as you, so it only lists what you can open. With nothing waiting it says so in one line. To add a source, add a
block to `my_inbox` in a new migration (tests: `tests/inbox.test.mjs`, `tests/e2e/inbox.spec.mjs`).

**For everyone.** ☆ on a card makes it a favourite: favourites go to the top (kept in that browser). With seven or
more cards there's a search box (**/** jumps to it, **Enter** opens the first match; **Ctrl + K** searches everything).

**✎ Edit home screen** (admins with **Customize lists & appearance**), with no code:
- **+ Add a link**: a card for any other site (`https://…`), a shared drive folder, or a new app's folder (`parts/`),
  with its own name, icon, description and section.
- **Move cards**: drag them, within or between sections, or use ↑ ↓ on each card.
- **Sections**: add, rename, reorder (↑ ↓), and remove empty ones.
- **✎ Edit** a card: rename it, change its description or icon, move it to another section, and choose who sees it:
  **Default** (the rule in `hub/apps.js`), **Everyone, even signed out**, **Anyone signed in**, **Only these
  positions…**, or **Hidden from everyone**. **Back to default** undoes your changes to a built-in card.

**Save changes** applies it for everyone. It's stored in the database's settings "onesolar" (migration
`029_onesolar.sql`, no new migration needed): only what differs from `hub/apps.js`, so later changes to that file
still show through.

## Running it locally
```bash
npm install
npm run dev:fake
```
Open http://localhost:5173/. `dev:fake` needs no database: Orders runs every migration in an in-browser Postgres,
and the home screen and Solar Evals use stand-ins (`/?fake`, `/?fake=admin`, `/evals/?fake`). `npm run dev` uses the
real database. `npm test` runs the database, notification and import tests, and checks what gets published;
`npm run test:smoke` opens every app in a browser (run `npx playwright install chromium` once first).

## Publishing
Merging to `main` (through a pull request; it merges itself when **Tests** pass) runs the tests and then publishes the site with the **Deploy site** workflow: nothing is
published if a test fails. Setup, releasing, checking what's live and reverting: **[docs/RELEASING.md](docs/RELEASING.md)**.
Since 2026-11-14 Pages publishes through that tested deploy (Source: **GitHub Actions**), at **https://one.ufsolargators.org/**.
Everything committed here is public; spreadsheets are kept out by `.gitignore`.

The custom domain `one.ufsolargators.org` is set in **Settings → Pages → Custom domain**, with a CNAME DNS record
pointing at `solar-gators.github.io`. The apps link to each other with relative paths, so they all move together.
Then add the new address to Supabase → Authentication → URL Configuration, and update Admin → one.solar → Notifications →
Website address.

## Handing over one.solar (read this if you're the new admin)

You don't need to be a programmer to run this. Day to day it runs itself; you step in to add people, ship a change
(usually written with an AI assistant), or fix something. This section is the map. The details are in `docs/`.

### What you're taking over

| Piece | What it does | Where it lives |
| --- | --- | --- |
| The website | Every app's pages | This repo, published by GitHub Pages at https://one.ufsolargators.org/ |
| The database | Requests, finances, sponsors, evals, people, sign-ins, attached files | Supabase (organization "UF Solar Gators", project "Orders Form", free plan) |
| Database updates | New tables and functions for new features | `supabase/migrations/`, run automatically by Supabase when they reach `main` |
| Notifications | Email / Teams messages | The `send-notifications` Edge Function, run every 5 minutes by a scheduled job (`cron`) |
| The address | `one.ufsolargators.org` | A CNAME DNS record (Cloudflare, for `ufsolargators.org`) pointing at `solar-gators.github.io` |
| Backups | A nightly copy of the database | The **private** repo [one.solar-ops](https://github.com/Solar-Gators/one.solar-ops) ([docs/RECOVERY.md](docs/RECOVERY.md)) |

### The handover checklist (old admin and new admin, together)

Do this before the old admin graduates: several pieces are tied to one person's accounts and break quietly once
that account goes away.

1. **one.solar:** Admin → one.solar → **Users**: give the new admin the **Admin** role (and "Manage people").
2. **Supabase:** Organization settings → **Team** → invite them as **Owner** (not just Developer), so they can change
   settings, run SQL and restore the project if it's paused.
3. **GitHub:** the `Solar-Gators` organization → this repo → Settings → **Collaborators and teams** → give them
   **Admin**. Admin is what lets them change settings, and push straight to `main` past the rules when needed.
4. **Supabase ↔ GitHub link:** it was authorised with the old admin's GitHub account. The new admin opens
   Supabase → Settings → **Integrations → GitHub**, disconnects and reconnects it as themselves (repo
   `Solar-Gators/one.solar`, working directory `.`, **Deploy to production** on, branch `main`).
5. **Secrets → the team's password manager** (never in this repo, never in chat):
   the Supabase database password, `CRON_SECRET`, the backup encryption passphrase, the team Gmail's password
   and app password (if email is set up), and the Power Automate `FLOW_URL` (if Teams is set up).
6. **Power Automate flow** (Teams messages): flow → **Share** → add the new admin as co-owner. It runs under the
   builder's UF account and dies with it.
7. **DNS:** make sure the new admin (or the team's web lead) can log in to Cloudflare for `ufsolargators.org`.
8. **Backup repo:** give them access to the private backup repository and check the last nightly run is green.
9. **AI assistant:** they set up Claude Code (or another assistant) as below. Nothing is tied to the old admin's account.
10. **Then** the yearly steps (new season, roles, approval rules naming people who left):
    [docs/MAINTAINING.md → Yearly handover checklist](docs/MAINTAINING.md#yearly-handover-checklist).
11. Last: the old admin removes their own Admin role in one.solar (and leaves the Supabase org / repo, or is
    downgraded), once the new admin has confirmed every step above works.

### How a change goes live

```
your branch → pull request → "Tests" run (about 5 min) → auto-merge into main
   → GitHub Pages republishes the site (about 2 min)
   → Supabase runs any new database migration and redeploys send-notifications
```

- `main` is protected: changes come through a pull request, and it only merges when **Tests** pass. Tick
  **Enable auto-merge** on the PR and it merges itself. If Tests fail, nothing changes anywhere.
- Check what's live: https://one.ufsolargators.org/version.json shows the commit. If the website and database are
  out of step, leads see a yellow banner saying which update is missing.
- Undo a bad change: [docs/RELEASING.md → Reverting](docs/RELEASING.md#reverting-a-front-end-change).

### Making changes with an AI assistant ("vibecoding")

Most changes to one.solar were written with [Claude Code](https://claude.com/claude-code). You describe what you
want; it reads the code, makes the change, runs the tests and opens the pull request. You stay the reviewer.

**Set up once (Windows, Mac or Linux):**
1. Install [Git](https://git-scm.com/), [Node.js 22](https://nodejs.org/), and the [GitHub CLI](https://cli.github.com/)
   (`winget install GitHub.cli` on Windows), then `gh auth login`.
2. Install Claude Code: the Claude desktop app (Code tab), or `npm install -g @anthropic-ai/claude-code` and run `claude`.
3. Get the code and the tools:
   ```bash
   gh repo clone Solar-Gators/one.solar
   cd one.solar
   npm install
   npx playwright install chromium
   ```
4. Try it: `npm run dev:fake`, then open http://localhost:5173/. Fake mode runs the whole site with a pretend
   database inside your browser. Nothing touches the real data, so try anything.

**The rules the AI follows** are in [`CLAUDE.md`](CLAUDE.md), with a short `CLAUDE.md` in the folders that need their own
(database, tests, Workbench, Inventory, Events, Solar Evals). Claude Code reads them automatically, along with
the ways of working in `.claude/skills/` and the limits in `.claude/settings.json`: no secrets in
the repo, never edit a migration that already ran, never run SQL on the live database itself, tests must pass,
changes go through a PR. Keep that file up to date when you learn something the hard way.

**A good session looks like this:**
1. Say what you want in plain words, the way a member would: *"On the Sponsors board, let me filter by who's the
   lead"*, *"The Treasurer wants a 'Waiting on quote' step"*. Mention who uses it and why.
2. Ask it to **show you** before shipping: *"Run it in fake mode and take a screenshot"*, or open
   http://localhost:5173/ yourself.
3. *"Run `npm test` and `npm run test:smoke`."* Both must pass.
4. *"Open a PR with auto-merge."*
5. **If there's a database migration** (a new file in `supabase/migrations/`): read what it does in plain words
   (ask the AI to explain it), and make sure there's a recent backup. It runs on the live database the moment
   the PR merges.

**Watch out for:**
- Anything asking you to paste a secret key, password or `CRON_SECRET` into the code or the chat: don't.
  Secrets go in Supabase (Edge Functions → Secrets, or Vault) and the password manager.
- Big "rewrite everything" changes. Ask for small steps, one PR each; they're easier to check and to undo.
- A change that makes tests pass by deleting or loosening tests. Ask why.
- Real people's data in examples, screenshots or committed files. The repo is **public**.

### When something goes wrong

| What you see | Where to look |
| --- | --- |
| Someone deleted something by mistake | **Recently deleted** at the bottom of Finances / Sponsors (90 days), or the request's History |
| Errors people hit | Admin → one.solar → **Diagnostics** |
| Yellow "Database update needed" banner | A migration didn't run: Supabase → Integrations → GitHub shows why ([docs/MAINTAINING.md → Database updates](docs/MAINTAINING.md#database-updates)) |
| Messages not going out | Admin → one.solar → Notifications (log + "Send waiting messages now"); then [docs/MAINTAINING.md → notifications](docs/MAINTAINING.md#email--teams-notifications) |
| The whole site says it can't reach the database | Supabase pauses free projects after a week without use: Supabase dashboard → **Restore project** |
| A change broke the site | Revert it ([docs/RELEASING.md](docs/RELEASING.md#reverting-a-front-end-change)) |
| Data is actually lost | [docs/RECOVERY.md](docs/RECOVERY.md) |
