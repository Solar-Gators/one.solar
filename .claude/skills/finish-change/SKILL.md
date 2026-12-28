---
name: finish-change
description: Finish a change to one.solar with evidence, by running the right tests, looking at the real pages, updating the documents and writing the pull request. Use before saying something is done, fixed or ready, and before opening or merging a pull request.
---

# Finish a change

"Done" means each check has a command that was run and a result that was read, after the last edit. "Should work" isn't done.

1. **Read your own change** (`git diff`). Take out anything that wasn't asked for. Did a test change? It may only be stricter,
   or changed because the behaviour was meant to change, and the pull request says which.
2. **Run the tests** for what you touched: the table in [tests/CLAUDE.md](../../../tests/CLAUDE.md). For a bug, show that its test
   fails without the fix and passes with it.
3. **Look at the pages** if anything visible changed: fake mode, on a laptop and at 375 px, light and dark, as each kind of
   person it affects, with an empty page and with a lot on it. No errors in the console.
4. **Get a second look** from someone who didn't write it: `/code-review`, and the `permissions-reviewer` agent if who can see
   or change something, money, or members' data is involved. Check each finding before acting on it.
5. **Update the documents:** the app's page in `docs/`, its `CLAUDE.md` if a file or a trap is new, `docs/decisions/` if a lasting
   choice was made, and the spec's status.
6. **Open the pull request** (when the person has asked for one). First see what else is waiting: small approved changes go
   together, a database update goes alone ("How changes ship" in CLAUDE.md). With the evidence:

   | Acceptance check | How it was checked | Result |
   | --- | --- | --- |
   | a member can't see another person's draft | `node tests/run-all.mjs db` | 1 of 1 files passed |

   Then: screenshots of what changed, any migration in plain words, what was approved and by whom, how to undo it, and what
   **wasn't** checked.
7. **Merge** with `gh pr merge --auto --merge` if the person has agreed to the change (see "Ask the person first" in CLAUDE.md).
   If a check fails, find the cause and fix it. Never loosen the check.
8. **After it merges, stay until it is live.** `gh run list --workflow deploy.yml --limit 1`, then `gh run watch <id> --exit-status`
   (2 to 25 minutes). Red: the database may be ahead of the site, so finish it now:
   [docs/RELEASING.md → When a release gets stuck](../../../docs/RELEASING.md#when-a-release-gets-stuck). Green: after a
   migration, Admin → one.solar → Diagnostics shows its number (ask the person to look). Then tell them what is live and
   what they should try.
