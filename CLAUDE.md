# one.solar: rules for AI coding assistants

Claude Code reads this at the start of every session, and reads the `CLAUDE.md` in a folder when it works there. Other
assistants (Cursor, Copilot, Codex…) can be pointed at both. For people: README.md → "New maintainer".

## What this is
- A static site (plain ES modules, no build step) on GitHub Pages: https://one.ufsolargators.org/
- One Supabase project (Postgres, Auth, Storage, two Edge Functions). Reads go through row-level security; every write is
  a database function that checks permissions itself. The pages only hide what a person can't use.

## Where things are
| App | Code | Guide |
| --- | --- | --- |
| Orders, Finances, Sponsors, Admin, People, Inbox | `orders/js/` (`views/`, `api.js`) | [docs/orders.md](docs/orders.md) |
| Workbench ("Projects" in code and addresses) | `orders/js/views/projects/`, `orders/js/projects/` | [its CLAUDE.md](orders/js/views/projects/CLAUDE.md) |
| Inventory | `orders/js/views/inventory/`, `orders/js/inventory/` | [its CLAUDE.md](orders/js/views/inventory/CLAUDE.md) |
| CE Scope Map | `orders/js/views/scope/`, `orders/js/scope/` | [docs/scope-map.md](docs/scope-map.md) |
| PLM Vault | `orders/js/views/vault/`, `orders/js/vault/` | [its CLAUDE.md](orders/js/views/vault/CLAUDE.md) |
| Events | `orders/js/views/events/`, `orders/js/events/` | [its CLAUDE.md](orders/js/views/events/CLAUDE.md) |
| Solar Evals | `evals/` | [its CLAUDE.md](evals/CLAUDE.md) |
| Alumni hub (SGAA) | `sgaa/` | [docs/sgaa.md](docs/sgaa.md) |
| Home screen, top bar, search, colours | `index.html`, `hub/`, `shared/` | [docs/design/ui-standards.md](docs/design/ui-standards.md) |
| Database | `supabase/migrations/` | [its CLAUDE.md](supabase/CLAUDE.md), [docs/reference/schema/](docs/reference/schema/README.md) |
| Tests | `tests/` | [its CLAUDE.md](tests/CLAUDE.md) |

Each app's `index.html` sets `data-app`; `orders/js/appMode.js` and `router.js` decide which page shows. Every other
document: [docs/README.md](docs/README.md).

**Read less.** For a table or database function, open its page in `docs/reference/schema/`: it names the migration and
line with the current version (`npm run function <name>` prints it), so don't search the migrations. Every view file starts with a comment saying what it does.
Search the big files (`timeline.js`, `kit.js`, `finances.js`, `admin.js`, `evals/index.html`) instead of reading them whole.

## How to work
Project skills, in the order they come up: `plan-feature` (an idea → an approved spec), `ui-proposal` (before a visual change),
`database-change`, `finish-change` (before saying "done"). The `permissions-reviewer` agent checks who can see or change what.
`usability-test`: AI testers who never saw the site try everyday goals on a made-up team, before a bigger release.
A typo or an obvious bug goes straight to the fix, then `finish-change`. Why things are the way they are:
[docs/decisions/](docs/decisions/README.md).

## Never
- Put a secret in the repo: the Supabase service_role / `sb_secret_` key, the database password, `CRON_SECRET`, SMTP
  passwords, the Power Automate `FLOW_URL`. (The publishable key in `shared/config.js` is public and fine.) The repo is
  public: everything committed is visible to anyone.
- Commit spreadsheets, `data/`, exports or anyone's personal data (they're in `.gitignore`; keep it that way).
- Edit or renumber a migration that has already run (a hook and a test refuse it). Add a new, higher-numbered file.
- Run SQL against the live database, or change Supabase / GitHub settings, yourself. Write the SQL or the steps, and the
  person runs or clicks them.
- Weaken or skip a test to make it pass, or add `continue-on-error`. The tests are what protects the live site.
- Hand-edit a generated file: `gatorwire/`, `docs/reference/schema/`, `supabase/checks/040_baseline_check.sql`.
- Put real passwords anywhere; test accounts only ever exist in fake mode (`npm run dev:fake`).

## Ask the person first
- Any change to how a page looks or works that they didn't ask for. Show it (a mockup or screenshots) and wait.
- Deleting data, or changing who may see or do something, how money is counted, or what members' data is shown.
- Before a migration merges: say in plain words what it does, and point at the file.

## How changes ship
- Branch, pull request, then `gh pr merge --auto --merge` once the person has agreed to the change: it merges itself when
  **Tests** passes. `main` accepts nothing else. Commit or push only when asked.
- **Fewer, calmer releases.** Every release takes about half an hour of tests and publishing. Put small, unrelated, approved
  changes together in one pull request (about 5 at most, one commit each, so one can be taken back). A database update or a
  risky change goes on its own.
- Don't open a pull request that builds on another one until the first is live, and don't merge while a release is running.
- At the merge, Supabase runs any new migration on the live database and redeploys the functions in
  `supabase/config.toml`. The site follows 2 minutes later if the pull request tested exactly those
  files, otherwise about 15, after the tests pass again.

## Before saying something is done
- Run the tests for what you touched ([tests/CLAUDE.md](tests/CLAUDE.md)); GitHub runs all of them.
- For anything visible: `npm run dev:fake`, open it, look at it in light, dark and phone width, and read the console.
- `git add` new site files (or `git add -N`), or the site check won't see them.
- Changed a page's `<head>` or the Supabase address? `node tools/csp.mjs`. Changed behaviour? Update its page in `docs/`.

## Style
- Plain words in the pages, written for students who aren't programmers. The brand is "one.solar" (lowercase).
- Pages are drawn with shared parts; an app may have one picture of its own at the top, made from its real data, and a mark: [docs/look.md](docs/look.md).
- Match the code around you; small, readable functions; comments explain why.
