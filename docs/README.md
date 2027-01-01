# Which document answers what

| Question | Read |
| --- | --- |
| I'm the new maintainer. Where do I start? | [README → Your first hour](../README.md#new-maintainer-your-first-hour) |
| Which accounts are there, how do we hand them over, and what if one is lost? | [HANDOVER.md](HANDOVER.md) |
| Someone says "I can't see it" | [MAINTAINING.md → "I can't see it"](MAINTAINING.md#i-cant-see-it-how-to-find-out-why) |
| How do I set up a new copy from scratch, and how is the code laid out? | [MAINTAINING.md](MAINTAINING.md) |
| How does a change reach the live site? How do I undo one? | [RELEASING.md](RELEASING.md) |
| Something was lost or broken. Where are the backups? | [RECOVERY.md](RECOVERY.md) |
| How do emails, Teams messages and push notifications work? | [MAINTAINING.md → Email, Teams & push](MAINTAINING.md#email-teams--push-notifications) |
| Which parts should a page be built from? | [design/ui-standards.md](design/ui-standards.md) |
| How do I draw a date, a status, a face, a kind of thing, the one highlighted card? | [look.md](look.md) |
| What is in the database, and where is this function? | [reference/schema/](reference/schema/README.md) (generated) |
| Why is it done this way? | [decisions/](decisions/README.md) |
| How do I change the database safely? | [supabase/CLAUDE.md](../supabase/CLAUDE.md) |
| How do people connect their own AI? (Admins only at first, off until turned on) | [ai-access.md](ai-access.md) |
| What was agreed for a larger feature? | [specs/](specs/README.md) |
| Which tests do I run? | [tests/CLAUDE.md](../tests/CLAUDE.md) |
| Can somebody who never saw the site use it? (AI testers with everyday goals) | [tools/usability/README.md](../tools/usability/README.md) |
| How do records in two apps link to each other? | [integrations.md](integrations.md) |

**One page per app:** [Orders, Finances, Sponsors, Admin](orders.md) · [Workbench](projects.md) · [Inventory](inventory.md) ·
[PLM Vault](vault.md) · [Events](events.md) · [Solar Evals](solar-evals.md) · [Alumni hub](sgaa.md) · [GatorWire](gatorwire.md) ·
[CE Scope Map](scope-map.md)

**Before changing an app's code**, read the short `CLAUDE.md` in its folder. It is written for AI assistants, but it's the
quickest way in for a person too: [Workbench](../orders/js/views/projects/CLAUDE.md) ·
[Inventory](../orders/js/views/inventory/CLAUDE.md) · [PLM Vault](../orders/js/views/vault/CLAUDE.md) · [Events](../orders/js/views/events/CLAUDE.md) ·
[Solar Evals](../evals/CLAUDE.md)

Each fact lives in one place; the others link to it. `node tests/run-all.mjs guides` checks the links and file names.
