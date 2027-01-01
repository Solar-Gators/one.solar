# Releasing and reverting one.solar

**This covers the website only:** HTML, CSS and JavaScript. Database updates are separate; see [MAINTAINING.md → Database updates](MAINTAINING.md#database-updates).

**Live site:** https://one.ufsolargators.org/ (Orders at `/orders/`). Old `solar-gators.github.io/one.solar/…`
links redirect there. Publishing has gone through the tested deploy below since 2026-11-14.

## How a change reaches the live site

```
pull request ──► Tests ──► merge ──► Deploy site: tests* ──► build ──► deploy ──► live 2 to 15 minutes later
                   │         │                       │
      red = can't merge      │            red = nothing is published; the site stays on the last good version
                             └─► new files in supabase/migrations/ run on the live database at once
```

\* Skipped when the pull request tested exactly the same files on exactly the same `main`: then the site is live in about 2 minutes.

`main` is protected by a ruleset: every change goes through a pull request, and **Tests** must pass before it can merge.
No approval from a second person is needed, so the tests are what protects the site: never weaken one to get a change in.

**The two workflows** (`.github/workflows/`):
- **`ci.yml` ("CI")** runs on every pull request (once: a branch is tested through its pull request, not on each push as well; a newer push stops the older run).
  - It runs as parallel jobs: `npm test` on one machine, and the browser tests shared between 10 machines by how long each file takes (`node tests/run-browser.mjs 1/10` … `10/10`), two at a time on each. Every machine finishes, also when another one failed, so one run shows everything that is wrong.
  - `npm run test:times` refreshes those times (`tests/browser-times.json`) from GitHub's logs. Do it about once a month, or when one machine finishes long after the others.
  - The last job, **"Tests"**, is the check pull requests wait for. It fails unless every part passed. It runs even when a part failed, because a skipped required check counts as passed on GitHub.
  - The browser tests start each new browser from a ready-made database: with `--fake`, `tools/dev-server.mjs` runs the stub and every migration once and serves the result at `/__fake/snapshot.tar.gz`, instead of each browser running all the migrations itself. In the tests each browser's database also runs beside that server, not inside the page (`tools/fake-databases.mjs`, `PRACTICE_DB=server` in `playwright.config.mjs`): starting Postgres again on every page load was most of the time of every test. `practiceMode.spec.mjs` has one test with the database in the page, as in `npm run dev:fake`.
  - `npm ci` installs exactly what `package-lock.json` lists.
  - `npm test`:
    - every script parses, and uses no name it neither imports nor makes (`tests/names.test.mjs`);
    - only the site gets published, and none of its links are broken;
    - CDN libraries name exact versions;
    - the workflows keep these rules;
    - unit tests;
    - the database security and workflow tests.
  - `npm run test:smoke` (`tests/e2e/`): every app opens in Chromium on the fake backend with no JavaScript errors (Content-Security-Policy violations count as errors), signed out and as an Admin; the app switcher and tabs work; and the everyday workflows: submit → approve → order → Finances, a Finances purchase, a sponsor card, Recently deleted, an eval draft, and what a Guest or a new member sees.
  - **Nothing cut off (`tests/e2e/fits*.spec.mjs`):** GitHub runs the short version: the main pages, and every page that was once cut off, at a width where it was.
    **Every night** GitHub runs the full one (`nightly.yml`): every page, window, menu and kind of person, from 1920 to 375 px. No release waits for it; when it fails, fix it the next day.
    Only for a change to many layouts at once, run it before the release: Actions → **Nightly layout check** → Run workflow, on your branch. On your computer it takes half an hour or more: `$env:FITS = 'full'; npx playwright test fits` in PowerShell, `FITS=full npx playwright test fits` elsewhere.
    `SHOTS=folder` also saves pictures (`PICS=folder` for fitsFinances), and `DARK=1` runs fitsPeople in dark with the side bar folded. A new fix goes in the short list (`SHORT`) of its file, at the width where it was wrong.
- **`deploy.yml` ("Deploy site")** runs on every push to `main`. It runs the same tests first; **if they fail, nothing is built or published.**
  - **Tested already?** When a pull request's tests all pass, CI leaves a note: an empty artifact whose name is the fingerprint of every file plus the commit on `main` it was tested on. The deploy skips the tests only if it finds that note for the merge it is publishing, from a passed run of our own `ci.yml` for that very commit (`tools/already-tested.mjs`). If `main` moved on in between, the note is over 3 days old, GitHub doesn't answer, or the deploy was started by hand, every test runs.
  - **Build:** `tools/build-site.mjs` copies only the site: the home page, one folder per app, `hub/` and `shared/` (the list is `SITE_PATHS` in that file). It adds `version.json` (the commit) so you can tell what's live. It also writes each page's list of its own files into that page's `<head>` (`tools/page-files.mjs`), so a browser fetches them together instead of finding them one round after another; the repo's pages stay without it.
  - **Not published:** `docs/`, `supabase/`, `tools/`, `tests/`, `README.md` and the package files. They stay readable on GitHub.
  - **Deploy:** publishes to GitHub Pages, only once the switch below is done.
  - **Is it live?** asks the live site for this commit for up to 10 minutes, then opens the main pages (`tools/check-live.mjs`; `npm run live` does the same from your computer).
  - **This release needs someone** shows up only when something failed, and says what to do.

**After a deploy, open pages notice:** `shared/version-check.js` compares the page's commit with `version.json` (on load and when a tab regains focus), and shows "one.solar was updated. Reload." If the database is already newer but the new pages aren't there yet, it says "An update of one.solar is on its way" and looks again every 2 minutes, because reloading wouldn't help yet. If the database is behind the page (a migration not run yet) the banner says so instead. Each page's code is fetched when it is opened (`orders/js/pageCode.js`), so an open tab also checks right then: if a newer version is live it asks to reload instead of mixing old and new files. A page that is opened right after a release gets only new files too: for 10 minutes after a browser first sees a new version, `sw.js` asks again for every page, script and style. Where that can't work (a first visit, a private window), the loading message says it was updated and its Reload fetches the files again (`shared/theme.js`; test: `tests/e2e/fresh.spec.mjs`).

## One-time setup (a repo admin, in GitHub): done 2026-11-14

Kept for reference, or for setting up a copy of the site.

1. **Merge this change.** Wait for the first green **CI** run on the pull request.
2. **Add the switch:** Settings → Secrets and variables → Actions → **Variables** tab → New repository variable.
   - Name: `PAGES_FROM_ACTIONS`
   - Value: `true`
3. **Change the source:** Settings → Pages → Build and deployment → **Source: GitHub Actions**.
4. **Publish once:** Actions → **Deploy site** → **Run workflow** (branch `main`, leave the box unticked). When it's green, check `https://one.ufsolargators.org/version.json`: the `sha` should be the latest commit on `main`.
5. **Prove the gate (do this once):**
   - Actions → **Deploy site** → **Run workflow** → tick **"Fail the tests on purpose"**.
   - Expected: **test** fails, **build** and **deploy** show as *skipped*, and `version.json` doesn't change.
6. **Protect `main` (on):** Settings → Rules → Rulesets → New branch ruleset.
   - Target: the default branch.
   - Turn on **Require a pull request before merging** with 0 required approvals (one developer can merge their own).
   - Turn on **Require status checks to pass** and add the check **Tests** (it appears after the first CI run).
   - Turn on **Block force pushes** and **Restrict deletions**.
   - Leave yourself in the bypass list only if you accept using it for emergencies.
7. **Check the environment:** Settings → Environments → `github-pages`. Its deployment branches should allow only `main`. GitHub sets this when you choose "GitHub Actions"; confirm it.

Direct pushes to `main` are refused: push a branch, open a pull request, and merge it when **Tests** is green.

**Custom domain** (`one.ufsolargators.org`): a `CNAME` record at Cloudflare pointing to `solar-gators.github.io`, set to **DNS only** (grey cloud; the proxy stops GitHub issuing the certificate). Settings → Pages → Custom domain, with **Enforce HTTPS** ticked. If the domain changes, also update Supabase → Authentication → URL Configuration and Admin → one.solar → Notifications → Website address.

## Releasing a change
**Plan it first.** Each release costs a full test run and a deploy, and a release that starts while another is still running only waits.
- Small, unrelated, approved changes go together: about 5 at most, one commit each, so it stays clear which one did what.
- A database update, or anything risky (permissions, money, sign-in), goes on its own.
- A pull request that builds on another waits until the first one is live. Otherwise the same code is tested again and again.
- Merge when the deploy before it is green. Then the pull request is still up to date with `main`, and its tests needn't run again.

1. Run `npm test`.
2. Run `npm run test:smoke`. (Run `npx playwright install chromium` once on a new computer.)
3. Push a branch, open a pull request, and merge it when **Tests** is green (`gh pr merge --auto` merges it by itself then).
4. **Deploy site** runs: tests (unless the pull request tested exactly these files), build, deploy: 2 to 15 minutes.
5. **Check it's live:**
   - Actions → Deploy site → the run is green, and the **deploy** job shows the page URL. A red **test** job means nothing was published: open it, expand the failed step, and fix the test or the code.
   - `https://one.ufsolargators.org/version.json` shows the commit.
   - Admin → one.solar → **Diagnostics**: no new errors from the new version in the next hour or so.
   - GitHub Pages lets browsers keep files for up to 10 minutes. Use **Ctrl+Shift+R** (**Cmd+Shift+R** on a Mac) to see the change at once.
6. **Smoke checklist** (about 5 minutes, on a computer and on a phone):
   1. Signed out: the home screen and the sign-in page load.
   2. Sign in. The home screen shows your apps. Orders Home and Requests open, and one request opens.
   3. As a lead: Queue, Finances, Sponsors and People open.
   4. Solar Evals opens and lists evals.
   5. GatorWire and the CE Scope Map open.
   6. The ⊞ app switcher jumps between apps.
   7. Sign out from one app signs you out of the others.
7. A database update in the pull request runs by itself when it merges, before the new pages are live. So it must also work with the pages that are live now (see MAINTAINING.md → Database updates).

## When a release gets stuck
A new database update runs at the merge, so a deploy that stops leaves the database ahead of the site. **Whoever merged it (or the assistant that did) stays until the live check is green**; GitHub also emails the person whose merge it was.
1. Open the red run: Actions → **Deploy site**, or `gh run list --workflow deploy.yml --limit 1`, then `gh run view <id> --log-failed`.
2. **A fault that has nothing to do with the change** (a connection that dropped): Re-run failed jobs. Write the cause down; twice the same one is a bug to fix.
3. **A real fault:** fix it in a new pull request right away, or revert the merge (below; keep its migration file).
4. **"Is it live?" is red but deploy is green:** look at [GitHub's status page](https://www.githubstatus.com/), then `npm run live` again. Still the old version: re-run the deploy job.
5. Done when `npm run live` says the commit is live.

## Reverting a front-end change

**Normal (15 to 30 minutes: the tests run on the pull request, and again before publishing if `main` moved on):**

```bash
git revert <commit>
```

Push that on a branch and merge its pull request (or press **Revert** on the merged pull request on GitHub). It goes through the same tests and deploy. A revert puts back the website only: a migration that ran stays, so undo one with a new, higher-numbered migration.
If the pull request had a migration in it, keep that file when you revert: the **Tests** check refuses to delete it.

**Emergency, when the tests themselves are broken or GitHub is slow:**
- Actions → **Deploy site** → open the last green run from before the bad change → **Re-run all jobs**. That re-tests and re-publishes that older commit. GitHub allows this for 30 days after the run. Then revert the bad commit properly as above, so the next deploy doesn't bring it back.
- Afterwards, ask people to reload (**Ctrl+Shift+R**). Pages caching can keep the bad files for up to 10 minutes.

## Going back to the old publishing setup
1. Settings → Pages → Source: **Deploy from a branch**, branch `main`, folder `/ (root)`.
2. Settings → Secrets and variables → Actions → Variables: delete `PAGES_FROM_ACTIONS`, or set it to `false`, so the deploy job stays skipped.

The site then publishes the whole repository on every push to `main`, exactly as before. The CI workflow can stay; it only reports. To also allow direct pushes again, turn off the ruleset (Settings → Rules → Rulesets).

## Content-Security-Policy (what pages may load)
Every app page carries a `<meta http-equiv="Content-Security-Policy">` written by `tools/csp.mjs` (S-6). It allows scripts only from this site and cdn.jsdelivr.net, and connections only to this site and our Supabase project, so an injected script can't send data elsewhere. Images may come from any https site (logos and attachment previews can be links).
- **Adding something from a new site** (a font, a script, an API): change `cspFor()` in `tools/csp.mjs`, run `node tools/csp.mjs`, and commit the updated pages. `npm test` fails if a page's policy is missing or out of date; `npm run test:smoke` fails if a page hits something the policy blocks.
- **A new app** made with `tools/new-app.mjs` gets the policy automatically; add its page to `PAGES` in `tools/csp.mjs`.
- **New Supabase project:** the policy is built from `shared/config.js`; run `node tools/csp.mjs` after changing the URL there.
- GatorWire has its own, stricter policy, which `npm run gatorwire` writes.

## Upgrading a library loaded from a CDN
- `orders/js/supabase.js` (2.119.0: the connection of every app but Solar Evals), `evals/index.html` (2.45.4) and `orders/js/excel.js` pin exact versions. `npm test` refuses `@2`-style ranges.
- To upgrade, change one file's version in its own pull request. Run `npm run test:smoke`, which includes a check that the pinned supabase-js works with our client options. Then do the smoke checklist on a deploy preview or right after merging.
- Prefer versions at least two weeks old.
