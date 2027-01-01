# Solar Evals: file map and traps

Usage: [docs/solar-evals.md](../docs/solar-evals.md). Database: [evals.md](../docs/reference/schema/evals.md).

- `index.html` is the whole app: about 750 lines of styles, then one 3,000-line script. Don't read it whole. Its parts start
  with a `/* =====` comment and a title in capitals: `grep -nA1 "^/\* =====" evals/index.html` lists them (WHO IS SIGNED IN,
  EVAL TYPES, RUBRICS, ROUTES, ASSIGNMENTS, SUMMARY, THE PAGES, EVALUATIONS, QUESTIONNAIRES, SETUP, CLICKS, START).
- `summary.js`: the averages, without a page (tested by `tests/evalSummary.test.mjs`).
- `pictures.js`: your own self-eval's card, an evaluator's queue, your own scores as a picture, and
  the letter an opened evaluation is shown as (`letterHTML`) and the short top while somebody writes it (`writingTopHTML`), without a page (tested by
  `tests/evalPictures.test.mjs` and the spec of the same name). The card is given nothing about an evaluation its person may not read yet.
- It has its own top bar set-up and helpers. From `orders/js/` it takes only the database connection (`supabase.js`) and keeping
  your place (`keepPlace.js`); the rest comes from `shared/`.

## Traps
- **Evals are the most private thing on the site.** Who may read one is decided by row-level security from the eval's own
  copy of its type's settings (`evals.type_settings`). Never widen it, and never show a name or an answer in an error, a
  log or a notification. Test what each role is refused.
- **An evaluation about the reader** follows its type's row for the person evaluated, whatever their roles (`eval_closed`, 174). A function
  that reads `evals` past the read rules (`security definer`) has to ask `eval_closed(e)` itself.
- **Settings are copied onto each eval** when it starts. Changing a type doesn't change evals already going until someone
  presses "Apply to evals in progress".
- **Rubrics and questionnaires have versions.** A finished eval keeps the version it was written with.
- **Saving a moment after typing:** remember the eval it was typed on (`st = evalState` when typing, never when the timer fires),
  and go through `saveAll()` before anything closes or reloads the eval. A save that fails keeps the text and says so.
- **Buttons work through one click handler** (the CLICKS part) and `data-` attributes, not handlers on each button.
- **Who evaluates whom** comes from the chart (`eval_chart`, positions). `eval_assignments` holds the exceptions for one
  person, which win over the chart. A type uses the chart only if its switch is on.
