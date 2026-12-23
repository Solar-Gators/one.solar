---
name: ui-proposal
description: Show what a visual or layout change to one.solar would look like, and get approval for each change before touching the pages. Use whenever a change would alter how a page looks, is laid out, or is worked with, and the person didn't ask for exactly that.
---

# Propose a visual change

Nothing in the pages changes until the person says yes to that change.

1. **Show what it is now.** Run fake mode (`npm run dev:fake`), open the page with enough made-up data to look real, and take
   a screenshot. Say what is wrong with it for the person using it, not in design words.
2. **Look at how others do it.** For the same problem: Linear, Attio, Vercel (Geist), Railway, Raycast and Jira. Say what they
   do and where one.solar should differ. If you didn't check one, say so rather than guessing.
3. **Draw it** with one.solar's own parts and colours ([docs/design/ui-standards.md](../../../docs/design/ui-standards.md)), so it
   can be built as drawn. Include a phone, dark mode, and the empty page if they differ. A picture or a small page, not a
   description.
4. **Number the changes.** Each one can be approved or refused alone. For each: what changes, why, which pages it touches, how
   noticeable it is. Put the one you recommend first.
5. **Stop and ask** which numbers they approve. Approving one isn't approving the others, and approving one page isn't
   approving the same thing elsewhere.

**Then build only the approved numbers.** Noticed something else on the way? Add it to a list to propose; don't include it. In
the pull request, list each approved change next to a screenshot of the real page, and say who approved it and when.

If a shared style changes, look at every app that uses it before calling it done.
