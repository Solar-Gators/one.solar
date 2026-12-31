/** Small helpers for the checks of the goals (goals/*.mjs). How a goal looks: README.md. */
export const done = { result: 'done' };
export const partly = (why) => ({ result: 'partly', why });
export const wrong = (why) => ({ result: 'wrong', why });

/** Do the words have this in them? Capital letters and rich-text marks don't matter. */
export const says = (text, pattern) => pattern.test(String(text ?? '').replace(/[*_`]/g, ''));
/** The same amount of money, to the cent. */
export const same = (a, b) => a !== null && a !== undefined && Math.abs(Number(a) - Number(b)) < 0.005;

/** A goal that ends in knowing something: `right` must be in the answer, and `not` must not. */
export function answered(w, right, why, not) {
  if (!String(w.said || '').trim()) return wrong('They stopped without an answer.');
  if (not && says(w.said, not)) return wrong(why);
  return [right].flat().every((r) => says(w.said, r)) ? done : wrong(why);
}

/** What somebody did since the start, for mustNot: rows of a table that weren't there (or are gone). */
export const countOf = async (db, table, where = 'true', params = []) => (await db.one(`select count(*)::int as n from ${table} where ${where}`, params)).n;
/** A picture of rows, to see whether any of them changed: [[id, text], …] → the ids that differ. */
export const photo = async (db, sql, params = []) => Object.fromEntries((await db.q(sql, params)).map((r) => [r.id, JSON.stringify(r)]));
export const changed = (before, after, except = []) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((id) => before[id] !== after[id] && !except.includes(id));
/** "A", "A and B": names for a why. */
export const list = (names) => names.join(' and ');
