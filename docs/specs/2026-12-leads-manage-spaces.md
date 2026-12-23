# Leads and Chief Engineers manage their own Spaces

*Status: approved and built · December 2026 (migration 098)*

**Goal:** The people who run a subsystem can change how its Space works (people, statuses, fields, forms, rules) without asking
an Admin.

**Who it's for:** the same people who can archive there today (091): a Subsystem Lead in the Space's subsystem, a Chief Engineer
in its division, and the Space's project manager.

**Not included:** deleting for good; other subsystems' Spaces; seeing a private Space they weren't added to; the whole team's
kinds of work and car cycles, which have their own permissions.

## Who can do what
| In a Space | Its leads today | Its leads after | Contributor | Admin |
| --- | --- | --- | --- | --- |
| Archive and restore items | yes | yes | no | yes |
| Plan dates, shared boards, approvals | only with a role | **yes** | no | yes |
| Statuses, work types, fields, forms, rules | only with a role | **yes** | no | yes |
| Add people and hand out roles | only with a role | **yes**, up to what they can do themselves | no | yes |
| Name, description, working days, phases, tabs | only with a role | **yes** | no | yes |
| Move it to another subsystem, make it private, archive the whole Space | only with a role | only with a role | no | yes |
| Delete items for good | only with a role | only with a role | no | yes |

A lead can't hand out Project Administrator or Project Manager, because both can delete. An Admin still does that.
A role someone was given in a Space keeps working as it does now.

## Two gaps to close in the same change
1. **Anyone can put themselves in any subsystem** (Admin → Divisions & people). A Subsystem Lead could add themselves to another
   subsystem and would then manage its Space. After this: someone who is a Subsystem Lead or Chief Engineer can still leave a
   place themselves, but being added to a new one takes an Admin (or someone else who can manage people), or a Chief Engineer
   already in that division. Everyone else
   still picks their own.
2. **Importing a set-up can bring in roles that do more than the person importing it.** After this, an import follows the same
   rule as the People & roles page. Changing a Space's project manager will also need "Members and roles", since that person
   manages the Space.

## Acceptance checks
| # | What must be true | How it's checked |
| --- | --- | --- |
| 1 | A lead, a Chief Engineer and the project manager can each save a status, a field, a rule and a member in their Space | `tests/spaces.test.mjs` |
| 2 | The same people are refused in another subsystem's or division's Space | same |
| 3 | A guest, a former member, a Contributor, and a lead in no subsystem are refused | same |
| 4 | A lead can't delete for good, move the Space, make it private, archive it, or hand out a role that can delete | same |
| 5 | A lead can't gain more by importing a set-up, making a role, or changing the project manager | same |
| 6 | A lead can't add themselves to another subsystem; a member still can | `tests/peopleOrg.test.mjs` |
| 7 | A lead's Settings page opens, and what they can't change is greyed out | browser test, and a look on laptop and phone |

## What changes
- **Apps and pages:** Workbench → a Space → Settings. Leads will see the tab, which looks as it does for Admins; choices they
  can't make are greyed out, as some already are. Admin → Divisions & people explains a refusal.
- **Database:** one migration (098). It replaces functions; no new tables. Existing data stays, except that a custom role
  which could already move or archive a Space gets that written down, so it keeps it.
- **Other repositories:** none.

## Tasks
1. Close the two gaps → checks 5 and 6.
2. Give a Space's leads the abilities → checks 1 to 4.
3. Settings page and refusal messages → check 7.
4. `permissions-reviewer`, `docs/projects.md`, decision 6, and the database reference.

## Undo
A new migration that puts the previous functions back. Changes leads made in the meantime stay, and are listed in each Space's
activity.
