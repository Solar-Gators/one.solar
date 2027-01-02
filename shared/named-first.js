/**
 * Ctrl/⌘ + K: what was found, group by group. A group with something called exactly what was typed comes first ("Nadia Park": the
 * person, before a work item that mentions them), then the ones with the typed words in a name, then what only has them inside.
 * groups: [[name, rows], …], rows with a title; otherwise they stay in the order they came in.
 */
export function namedFirst(groups, typed) {
  const plain = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const q = plain(typed), words = q.split(' ');
  const level = (rows) => Math.max(0, ...rows.map((r) => { const t = plain(r.title); return t === q ? 2 : words.every((w) => t.includes(w)) ? 1 : 0; }));
  return q ? groups.map((g) => [g, level(g[1])]).sort((a, b) => b[1] - a[1]).map(([g]) => g) : groups;
}
