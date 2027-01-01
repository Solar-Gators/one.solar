# Tests: what to run, and how they work

- `*.test.mjs`: Node, no network. Database tests start from a whole database in memory (PGlite): `freshDb()`
  gives each a copy of one that is made once a day and after every change to a migration. `npm test` runs all of them
  (2 to 4 minutes); `node tests/run-all.mjs events rpc` runs the files with those words in their names.
- `e2e/*.spec.mjs`: a real browser on the fake backend. `npx playwright test tests/e2e/events.spec.mjs`. All of them take
  about an hour on one computer: run what you touched and let GitHub run the rest (on 10 machines, two at a time). One Playwright command at a time per folder.
- In the browser tests each browser's Postgres runs beside the dev server (`tools/fake-databases.mjs`), so opening a page is cheap: half a
  second. With `npm run dev:fake` it runs in the page.
- `npm run test:like-github -- phone projects`: the same browser tests with wider letters and a slower processor, like
  GitHub's computers. Worth it before a pull request that changes how a page looks or saves.

A new `*.test.mjs` or `*.spec.mjs` file is picked up by itself.

| Changed | Run |
| --- | --- |
| Any `.js`, `.html` or `.css` | `node tests/run-all.mjs syntax site structure` |
| A migration | `node tests/run-all.mjs migration rpc schemaDocs tableProtection teamDate` and the app's row |
| Shared look (`shared/`, `orders/css/`) or the top bar | `smoke`, `layouts`, `phone`, `lists` specs |
| The shared parts (`shared/look.js`) | `node tests/run-all.mjs look site`; `neededBy`, `divisions`, `smoke` specs |
| Orders, approvals | `node tests/run-all.mjs db bugFixes`; `workflows`, `lists` specs |
| Finances, budgets | `node tests/run-all.mjs ledger finance budget`; `finances` spec |
| Sponsors | `node tests/run-all.mjs sponsor`; `workflows` spec |
| Workbench | `node tests/run-all.mjs project spaces workbench leadGroups`; `projects` spec (2 minutes), `phone` spec |
| Inventory | `node tests/run-all.mjs inventory`; `inventory` spec |
| Events | `node tests/run-all.mjs events scheduling invite`; `events`, `scheduling`, `inviteLinks` specs |
| Solar Evals | `node tests/run-all.mjs eval`; the `eval…` specs |
| Alumni page, offers to help (`sgaa/`: `show.js`, `offers.js`, `idea.js`, `picture.js`) | `node tests/run-all.mjs sgaa alumni notify`; `sgaa`, `alumniAsk`, `sponsorPage` specs |
| CE Scope Map (`orders/js/views/scope/`, `orders/js/scope/`) | `node tests/run-all.mjs scopeMap site`; `scopeMap` spec |
| What an AI can do (`ai_…`, `aix_…` functions) | `node tests/run-all.mjs ai rpc` (with `tools/ai-bench`: does an AI still find it, in as few calls?) |
| GatorWire (`tools/gatorwire/`, then `npm run gatorwire`) | `node tests/run-all.mjs site gatorwire`; `gatorwire`, `gatorwireRuns`, `gatorwireTeam` specs |
| People, roles, Admin | `node tests/run-all.mjs db people`; `smoke`, `onboarding` specs |
| Comments, mentions, watching, Inbox, links between apps | `node tests/run-all.mjs comments mentions watch inbox link` |
| Notification emails | `node tests/run-all.mjs notify` |
| The usability test (`tools/usability/`) | `node tests/run-all.mjs usability devServer fakeDatabases`; `usabilityEyes` spec; `node tools/usability/run.mjs par --app=…` |
| Workflows in `.github/`, or how tests are run | `node tests/run-all.mjs workflows` |
| Guides (`docs/`, any `CLAUDE.md`), or `.claude/` | `node tests/run-all.mjs guides assistant` |

## Writing one
- **A Node test first.** Rules, sums, permissions and texts are checked in seconds there. A browser test is for a way of clicking that
  no test goes through yet; add the step to one that already sets up the same thing. Every release waits for the browser
  tests, so together they have a limit (`workflows.test.mjs`).
- Database: copy the top of `watch.test.mjs` (`freshDb`, `as(uid, fn)`, `person(email, name, roles)`). Test what each
  role is **refused**, not only what works.
- Browser: `e2e/helpers.mjs` has `watch` (fails on any console error or call to the real Supabase), `open`, `signUp`,
  `signOut` and `answer` (clicks yes or no on a one.solar question); `window.fakeSql('…')` runs SQL in the page's own database.
- Never let the speed of the computer decide: wait for the thing itself (`expect`, `expect.poll`), not so many milliseconds. For
  the rest `helpers.mjs` has `pause` (the page's own clock), `still`, `atOnce` (double clicks), `undoStays` and `toTop` (before a "⋯" menu).
- `e2e/workbenchSpace.mjs` makes a Workbench Space with late, blocked and waiting work, steps and a picture, and takes its pictures (`shots`).
- `watch(page)` first in every browser test: it collects errors and keeps other sites (weather, letters, code libraries) from
  failing the test. A test that answers for another site itself names it: `watch(page, { leave: ['stub.example.test'] })`, then `page.route()`.
  Use `page.route()` only where a test needs it: it stops every file of the page on its way, which doubles the time a page takes.
- Say why in the test's name. Wait for something on the page rather than for a number of seconds.
- `projects.spec.mjs` is one long story: each step needs the ones before it, so it can't be run by picking one test.
