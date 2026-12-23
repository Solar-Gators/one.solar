---
name: plan-feature
description: Turn a rough idea for one.solar into a short spec the person approves before any code is written. Use for a new feature, or a change that touches several pages, the database, or more than one app. Not for a typo, an obvious bug, or a small change that was asked for exactly.
---

# Plan a feature

The result is one page in `docs/specs/` and a clear yes. Write no feature code before that.

## 1. Find out what already exists
Read the app's `CLAUDE.md` and its page in `docs/reference/schema/`, and look in `docs/decisions/`. Search the other apps for
the same idea: one.solar often has the part already (pickers, comments, watching, lists, links between records). Reusing one
beats a new one.

## 2. Ask what you can't find out
One question at a time, in plain words, with your suggested answer first. Usually these matter:
- Who uses it, when, and what do they do today instead?
- Who may see it, and who may change it?
- What should happen when it goes wrong, or is empty?
- What is the smallest version that would already help?

Don't ask about things the code answers, or that have an obvious default: choose, and say so in the spec. Stop asking when the
answers no longer change the plan.

## 3. Write the spec
Copy [template.md](template.md) to `docs/specs/YYYY-MM-short-name.md`. Keep it to one page. It is public: no names of members or
sponsors, amounts, or keys. Every acceptance check says how it will be checked, by a command or by what to look at.

## 4. Stop
Show the person the goal, the acceptance checks, and anything they might not expect: new permissions, a database change, what
it won't do. Ask for approval and wait. Silence isn't a yes.

## After the yes
- Something visible changes: `ui-proposal` next.
- The database changes: `database-change`.
- Work through the tasks one at a time, each with its test. If the same problem survives three attempts, stop and tell the
  person what you tried.
- `finish-change` at the end.
