/**
 * "What should we do differently next time?" (111): which past answers to show when an event is planned. Pure: no DOM,
 * no database (tests/eventLessons.test.mjs).
 */

/** "Test day 3" and "Test Day #4 (Nov 21)" are the same event held again: numbers, months and punctuation don't count. */
export const seriesKey = (title) => String(title || '').toLowerCase()
  .replace(/\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b\.?(?=\s*\d)/g, ' ')
  .replace(/[\d\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * The answers to show for an event being planned: the newest from the same event held before (the same title), then
 * from the same category. rows: past events with an answer. except: the event being edited.
 */
export function lessonsFor({ title, category_id: category }, rows, { except = null, limit = 3 } = {}) {
  const key = seriesKey(title);
  const list = rows.filter((r) => r.lesson && r.id !== except).sort((a, z) => (a.starts_at < z.starts_at ? 1 : -1));
  const same = list.filter((r) => key && seriesKey(r.title) === key);
  const like = list.filter((r) => category && r.category_id === category && !same.includes(r));
  return [...same, ...like].slice(0, limit);
}
