/**
 * Undo for a change to several Workbench items: what to put back, worked out from three looks at them (before the change, right
 * after it, and when Undo is pressed). No page and no database: tests/bulkUndo.test.mjs. An item someone changed in between is
 * left as it is, and named.
 */
const same = (a, z) => JSON.stringify(a ?? null) === JSON.stringify(z ?? null);

/**
 * `keys`: the fields the change set. Returns { groups: [{ ids, patch }], labels: [{ id, version, labels }], skipped: [key] }:
 * items that had the same values go back together; labels one item at a time.
 */
export function planUndo(keys, before, after, now) {
  const [was, then] = [before, now].map((rows) => new Map(rows.map((r) => [r.id, r])));
  const groups = new Map(), labels = [], skipped = [];
  for (const a of after) {
    const b = was.get(a.id), n = then.get(a.id);
    const back = keys.filter((k) => b && !same(b[k], a[k]));
    if (!back.length) continue;   // the change left this one as it was
    if (!n || n.version !== a.version) { skipped.push(a.key); continue; }
    if (back.includes('labels')) labels.push({ id: a.id, version: a.version, labels: b.labels });
    const patch = Object.fromEntries(back.filter((k) => k !== 'labels').map((k) => [k, b[k] ?? null]));
    if (!Object.keys(patch).length) continue;
    const key = JSON.stringify(patch);
    if (!groups.has(key)) groups.set(key, { ids: [], patch });
    groups.get(key).ids.push(a.id);
  }
  return { groups: [...groups.values()], labels, skipped };
}

/**
 * The same for archiving, which takes what is under an item with it. `picked`: the items that were archived; the rows are those and
 * everything under them. Returns { restore, archive, skipped }: `archive` is what was archived before already, under one of them.
 */
export function planUnarchive(picked, before, after, now) {
  const [was, right, then] = [before, after, now].map((rows) => new Map(rows.map((r) => [r.id, r])));
  const above = (r) => { const up = []; for (let q = was.get(r.parent_id); q && !up.includes(q); q = was.get(q.parent_id)) up.push(q); return up; };
  const restore = [], skipped = [];
  for (const id of picked) {
    const b = was.get(id), a = right.get(id), n = then.get(id);
    if (!b || b.archived_at || !a?.archived_at || above(b).some((q) => picked.includes(q.id) && !q.archived_at)) continue;   // it comes back with the one above it
    if (n?.archived_at && n.version === a.version) restore.push(id); else skipped.push(b.key);
  }
  const archive = before.filter((r) => r.archived_at && above(r).some((q) => restore.includes(q.id)) && !above(r).some((q) => q.archived_at)).map((r) => r.id);
  return { restore, archive, skipped };
}
