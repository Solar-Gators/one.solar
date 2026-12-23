# 13. Pull requests merge when the checks pass

*December 2026*

**Why:** One person maintains the site. A second approval by the same person repeats a decision already made.

**What it means**
- `main` takes only pull requests, and only when **Tests** passes. No second person has to approve.
- So the tests are the protection: they may be added to, never weakened to get a change in.
- The person still agrees first to visual changes, deleting data, and changes to permissions, money or members' data.
