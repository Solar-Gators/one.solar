# CE Scope Map

Who owns what on the car, and what happens where Chief Engineers meet: 53 topics in four circles, one for each division.
Address: **`/scope-map/`**. Needs [`162_scope_map.sql`](../supabase/migrations/162_scope_map.sql).

The words came from the old page, unchanged. They are **not checked yet**, and the page says so, with **Check topics** as its button, until a Chief Engineer or an Admin
has marked every topic as checked.

## Who can do what

| Who | Can |
| --- | --- |
| Everyone accepted on the team | Look, search, print |
| Chief Engineers, for as long as they hold the role, and Admins | Change any topic, rule or division, move labels, mark topics as checked, Undo |
| Guests, alumni, signed-out visitors, a person's AI | Nothing |

The database checks this, not only the page. It isn't secret, but it isn't meant to be found by everyone either: its card and
menu entry show to whoever Admin → Home screen says. The search (**Ctrl + K**) finds its topics, and **Admin → Divisions & subsystems**
has a line that leads to it, only for the people who can change it: Chief Engineers and Admins.

## Using it

- **Map**, **List** (first on a phone), **Where two meet** (the rule for each place where circles overlap) and **Changes**.
- Press a topic to open it beside the map: who owns it, who helps, who does what, and its subsystems with their Spaces.
- **Who does what** names the owner and whoever is ticked under **Who helps** (all four for a topic they own together). Untick a division
  and what was written for it is kept, but shown nowhere: not on the map, in the search, on paper or to anybody's AI. The form says so
  and shows the kept text; tick the division again and it's back. An AI reads what is kept only for people who can change the map.
- **/** goes to the search, **Esc** closes a topic. **⋯ → Print or save as PDF** has the map first, then every topic in words.
- **⋯ → Move labels on the map**: drag a label, or use the arrow keys (with Shift: bigger steps). Dropped in other circles, the topic
  belongs to that place; its owner stays. **Tidy up all labels** puts them back in neat rows.

## Changes

- Each change stays under **Changes** with who made it, when, and the words before and after. **Undo** takes back only that
  one. If the same part was changed again since, it asks first.
- When someone changes a topic, the other Chief Engineers on it are told in their Inbox under Updates. Moving labels and
  marking as checked tell nobody.
- Two people can edit one topic at once: different parts are both kept. When it's the same part, the second person sees both and chooses.
- Changing the words of a topic takes its “checked” mark off.

## Names

The names of the divisions, their subsystems and their Chief Engineers come from Admin → Divisions & people. Which division a
circle stands for: press the circle's name, then **Edit**.

## Colors

A circle has one of the site's six tones, the ones Finances uses, and its division has that color on every page. A Chief Engineer or
Admin picks it under the circle's name, **Edit**. Green, red and orange aren't among them: they mean paid, late and the next step.
The database refuses any other color too ([165](../supabase/migrations/165_division_look.sql)). See [look.md](look.md).

## Copies from the old page

The old page saved changes only in the browser they were made in. When a Chief Engineer or Admin opens the map in such a
browser, a line at the top offers to compare that copy with the map, topic by topic. Nothing is taken over by itself.

## The code

`orders/js/views/scope/` (`scopeMap.js` the page, `panel.js` the panel and its forms) · `orders/js/scope/` (`shape.js` the
circles, whose jobs are shown (`doing`; in the database `aix_scope_doing`, 181) and where labels fit, `oldCopy.js`, `api.js`) · `orders/css/scope.css` · tables `scope_records` and `scope_history`. Tests:
`tests/scopeMap.test.mjs`, `tests/e2e/scopeMap.spec.mjs`.
