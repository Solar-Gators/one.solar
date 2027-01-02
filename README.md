# one.solar

Every Solar Gators team app, in one place and one repo: **https://one.ufsolargators.org/**

**New maintainer?** Start with [your first hour](#new-maintainer-your-first-hour). **Taking over the accounts?** [docs/HANDOVER.md](docs/HANDOVER.md).
Every other question: [docs/README.md](docs/README.md).

| App | Address | Folder | Guide |
| --- | --- | --- | --- |
| Home screen | `/` | `index.html`, [`hub/`](hub) | below |
| Orders | `/orders/` | [`orders/`](orders) | [docs/orders.md](docs/orders.md) |
| Finances | `/finances/` | [`finances/`](finances) | [docs/orders.md](docs/orders.md#finances-treasurer) |
| Sponsors | `/sponsors/` | [`sponsors/`](sponsors) | [docs/orders.md](docs/orders.md#sponsors-business-coordinator) |
| Admin (people, permissions, settings) | `/admin/` | [`admin/`](admin) | [docs/orders.md](docs/orders.md#admin) |
| Inventory | `/inventory/` | [`inventory/`](inventory) | [docs/inventory.md](docs/inventory.md) |
| Workbench, formerly Projects | `/projects/` | [`projects/`](projects) | [docs/projects.md](docs/projects.md) |
| PLM Vault | `/vault/` | [`vault/`](vault) | [docs/vault.md](docs/vault.md) |
| Events (attendance) | `/events/` | [`events/`](events) | [docs/events.md](docs/events.md) |
| Alumni hub (SGAA) | `/sgaa/` | [`sgaa/`](sgaa) | [docs/sgaa.md](docs/sgaa.md) |
| Solar Evals | `/evals/` | [`evals/`](evals) | [docs/solar-evals.md](docs/solar-evals.md) |
| GatorWire | `/gatorwire/` | [`gatorwire/`](gatorwire) | [docs/gatorwire.md](docs/gatorwire.md) |
| CE Scope Map | `/scope-map/` | [`scope-map/`](scope-map) | [docs/scope-map.md](docs/scope-map.md) |
| Solar Gators website | https://ufsolargators.org/ | (its own repo, Advertisement-Website) | a card on the home screen |

Orders, Finances, Sponsors, Inventory, Workbench (the engineering work tracker; its address and code are still `projects`), Events and Admin are separate apps (each its own address, top bar and menu) built from the same
code in `orders/js/`: each app's `index.html` says which it is (`<body data-app="finances">`), and
[`orders/js/appMode.js`](orders/js/appMode.js) decides which pages belong where. A link to another app's page
(e.g. an old `orders/#/sponsors/…` email link) opens it in that app. Admin is grouped by where a setting applies: **one.solar** (every app: people, positions and permissions, the season,
logo, banner, notifications, home screen), and **Orders** (the request form, approvals, lists). The other apps
keep their own settings inside each app; Admin's front page lists them all.

Orders, Finances, Sponsors, Inventory, Workbench, Events, Admin, Solar Evals and the alumni hub share one Supabase database ([`supabase/`](supabase)). For setting it up,
running it locally, database updates and how the code fits together, see **[docs/MAINTAINING.md](docs/MAINTAINING.md)**.

The old addresses (`/Orders-Form/…`, `/Custom-Apps/…`) still work: those repos now only send people here.

## New maintainer: your first hour

You don't need to be a programmer. Day to day the site runs itself; you add people, ship a change now and then (usually written
with an AI assistant), or fix something. You need a computer and a GitHub account in the `Solar-Gators` organization.

**Three words you'll meet.** *Repository*: the folder with all the code, on GitHub. *Supabase*: the company that runs our
database and sign-ins. *Migration*: a numbered file that changes the database; it runs once, by itself, when it reaches `main`.

### 1. Run a practice copy
1. Install [Git](https://git-scm.com/) and [Node.js 22](https://nodejs.org/). Then, in a terminal:
   ```bash
   git clone https://github.com/Solar-Gators/one.solar
   cd one.solar
   npm install
   npm run dev:fake
   ```
2. Open http://localhost:5173/ and **create an account** with any made-up @ufl.edu address. No email is sent. You start as a
   Guest, who sees almost nothing.
3. Make yourself an Admin: press F12, open **Console**, paste this with your made-up address, and reload the page.
   ```js
   await fakeSql("insert into profile_roles select id, 'admin' from profiles where email = 'you@ufl.edu' on conflict do nothing")
   ```

Every page says "Practice" at the top and can't reach the real database, so try anything. `await fakeReset()` in the console
starts again; Ctrl + C in the terminal stops the site. **`npm run dev`, without `:fake`, uses the real database.**

### 2. Change a word on a page
**Look in Admin first.** The banner, the sign-in message, the Help page, the line under a page's title, status names, form questions and home
cards are changed on the site, without code. For anything else:
1. Find the words: `git grep -n "Nothing is waiting on you"`. Pages are in `orders/js/views/`, `hub/`, `evals/` and `sgaa/`.
2. Change the text between the quotes. Leave the quotes and anything like `${...}` alone. Reload the practice copy and look.
3. If a file in `tests/` has the old words too, change them there.
4. Send it in, then open the link it prints, press **Create pull request** and **Enable auto-merge**:
   ```bash
   git switch -c fix-wording
   git add -A
   git commit -m "Clearer wording on the home screen"
   git push -u origin fix-wording
   ```

### 3. Add a question to the order form
No code: **Orders → Settings → Request form → + Add field**, choose its kind, **Save form**. The Excel export follows. **History**
at the top of the page puts the old form back.

### How a change goes live

```
your branch → pull request → "Tests" run → auto-merge into main
   → Supabase runs any new database migration at once
   → the tests run again (unless the pull request tested exactly these files), then the site is published: 2 to 15 minutes after the merge
```

`main` only accepts pull requests whose **Tests** pass; if they fail, nothing changes anywhere. What's live now:
https://one.ufsolargators.org/version.json shows the commit.

### Making changes with an AI assistant ("vibecoding")

Most changes to one.solar were written with [Claude Code](https://claude.com/claude-code). You describe what you
want; it reads the code, makes the change, runs the tests and opens the pull request. You stay the reviewer.

**Set up once**, after the practice copy above:
1. Install the [GitHub CLI](https://cli.github.com/) (`winget install GitHub.cli` on Windows), then `gh auth login`.
2. Install Claude Code: the Claude desktop app (Code tab), or `npm install -g @anthropic-ai/claude-code` and run `claude`.
3. In the `one.solar` folder, `npx playwright install chromium` (the browser the tests use).

**The rules the AI follows** are in [`CLAUDE.md`](CLAUDE.md), with a short `CLAUDE.md` in the folders that need their own
(database, tests, Workbench, Inventory, Events, Solar Evals). Claude Code reads them automatically, along with
the ways of working in `.claude/skills/` and the limits in `.claude/settings.json`: no secrets in
the repo, never edit a migration that already ran, never run SQL on the live database itself, tests must pass,
changes go through a PR. Keep that file up to date when you learn something the hard way.

**A good session looks like this:**
1. Say what you want in plain words, the way a member would: *"On the Sponsors board, let me filter by who's the
   lead"*, *"The Treasurer wants a 'Waiting on quote' step"*. Mention who uses it and why.
2. Ask it to **show you** before shipping: *"Run it in fake mode and take a screenshot"*, or open
   the practice copy yourself.
3. *"Run the tests for what you changed."* GitHub runs all of them on the pull request.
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
| Someone can't see a page or a record | [docs/MAINTAINING.md → "I can't see it"](docs/MAINTAINING.md#i-cant-see-it-how-to-find-out-why) |
| Someone deleted something by mistake | Sidebar → **Recently deleted** (90 days); a form or setting: **History** on its Admin page |
| Errors people hit | Admin → one.solar → **Diagnostics** |
| Yellow "Database update needed" banner | A migration didn't run: Supabase → Settings → Integrations → GitHub shows why ([docs/MAINTAINING.md → Database updates](docs/MAINTAINING.md#database-updates)) |
| Messages not going out | Admin → one.solar → Notifications (log + "Send waiting messages now"); then [docs/MAINTAINING.md → notifications](docs/MAINTAINING.md#email-teams--push-notifications) |
| The whole site says it can't reach the database | Supabase pauses free projects after a week without use: Supabase dashboard → **Restore project** |
| A change broke the site | Undo it ([docs/RELEASING.md](docs/RELEASING.md#reverting-a-front-end-change)) |
| Data is actually lost | [docs/RECOVERY.md](docs/RECOVERY.md) |
| An account, or the only person who could open it, is gone | [docs/HANDOVER.md](docs/HANDOVER.md#if-an-account-is-lost) |

## One account, one look
- **One sign-in.** Every app is on the same site, so signing in on one signs you in to all of them.
  Signing in, creating an account and resetting a password all happen on one page, `/sign-in/`, which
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
  app, start something ("New request", "Add an inventory item", "Budget", "Request form"…, only what you're allowed to do), or
  find a person, a request (by number or title), inventory item, sponsor, project, work item or event. The search is one
  database function, `search_everything` (migration 066; people since 096), that runs as you, so it only finds what you could open.
  [`shared/command-palette.js`](shared/command-palette.js), mounted by `mountAppSwitcher({ supabase })`; the Orders
  family's actions are in [`orders/js/commands.js`](orders/js/commands.js) (`registerCommands([...])`). In
  Workbench the same search lists Workbench first: `putFirst()`, from `orders/js/views/projects/command.js`.
- **Toasts.** "Saved", "Request submitted", "Deleted · Undo": one short notice at the bottom of the screen in every
  app ([`shared/toast.js`](shared/toast.js), `toast(message, 'ok' | 'bad', { undo })`; Orders' `setFlash` shows one
  on the next page). Deleting a sponsor card, a purchase or a funding source happens at once, with **Undo** on the
  toast (it restores from Recently deleted, 047) instead of an "are you sure?" box.
- **One list toolbar.** Lists have the same bar: on the left quick buttons, the count and the filters in use as chips (× takes
  one off), on the right search and one **View ▾** button with the rest ([`orders/js/listBar.js`](orders/js/listBar.js)). It is on Orders → Requests and Archive,
  Finances → Purchases, Sponsors and Events → All events (Projects keeps its own filter bar with saved views). Most
  lists remember their filters in this browser; Inventory → Items keeps them in the address, so a filtered list can be shared.
- **Peek.** Wherever a request or a part stands in a list, in every app, Today and the Inbox too, a click on it opens it in a panel beside the list
  ([`orders/js/peek.js`](orders/js/peek.js)): ↑ / ↓ go to the previous / next row, Esc closes, "Open full page" goes to
  it. Ctrl / ⌘ / Shift-click and phones still open the full page. People, events, sponsors and evaluations open their own page.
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
messages that failed to send in the last two weeks (migration 113). It shows your requests sent back for changes and your drafts, plus the Orders queues your
role works (to approve, to order, on the way). It also shows Sponsors follow-ups due on cards you lead or watch,
Solar Evals you're writing, your Workbench work due within a week or overdue, approvals you can decide, and events
in the next two weeks you haven't answered. What changed on things you follow, @mentions, evaluations shared with you, cancelled events, and orders rejected, cancelled or arrived are in Inbox → Updates
(`my_updates()`, migration 101); they aren't counted on the bell. Each line opens the thing itself. One database function, `my_inbox()`,
runs as you, so it only lists what you can open. With nothing waiting it says so in one line. To add a source, add a
block to `my_inbox` in a new migration (tests: `tests/inbox.test.mjs`, `tests/e2e/inbox.spec.mjs`).

**For everyone.** ☆ on a card makes it a favourite: favourites go to the top (kept in that browser). With seven or
more cards there's a search box (**/** jumps to it, **Enter** opens the first match; **Ctrl + K** searches everything).

**Admin → Home screen** (admins with **Customize lists & appearance**) opens it ready to change, with no code:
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

## Publishing
How a change is tested, published, checked and undone: **[docs/RELEASING.md](docs/RELEASING.md)**. Everything committed here is
public; spreadsheets are kept out by `.gitignore`.
