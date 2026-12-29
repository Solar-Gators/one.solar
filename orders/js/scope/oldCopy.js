/**
 * The old CE Scope Map page kept people's edits in their own browser only, or in a file. A Chief Engineer or Admin who made
 * some can still get at them: this reads that copy and says what differs from the map now. Nothing is taken over by itself.
 * No page code here: tests/scopeMap.test.mjs uses it.
 */
import { toneOf } from '../../../shared/look.js';
import { CES } from './shape.js';

export const OLD_KEY = 'sg-respmap-data-v2';
const text = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const ces = (v) => (Array.isArray(v) ? CES.filter((c) => v.includes(c)) : []);

/** { savedAt, topics: [{ id, body }], divisions: [{ id, body }] }, or null when it isn't such a copy. */
export function readOld(raw) {
  let d = null;
  try { d = raw && raw.length < 5_000_000 ? JSON.parse(raw) : null; } catch { /* not a copy */ }
  if (!Array.isArray(d?.items)) return null;
  const topics = d.items.filter((t) => t && typeof t === 'object' && text(t.name, 80)).slice(0, 300).map((t) => {
    const owner = t.primaryCE === 'shared' || CES.includes(t.primaryCE) ? t.primaryCE : '';
    const does = Object.fromEntries(CES.map((c) => [`does.${c}`, (Array.isArray(t.responsibilities?.[c]) ? t.responsibilities[c] : []).map((x) => text(x, 500)).filter(Boolean).slice(0, 40)]));
    return { id: text(t.id, 60), body: { name: text(t.name, 80), short: text(t.shortName, 30), owner, helps: owner === 'shared' ? [] : ces(t.supportingCEs).filter((c) => c !== owner),
      region: text(t.region, 60).replace('all-domains', 'all'), about: text(t.description, 4000), ...does, notes: text(t.notes, 4000), confirm: text(t.flag, 4000) } };
  });
  const divisions = (Array.isArray(d.ces) ? d.ces : []).filter((c) => CES.includes(c?.id))
    .map((c) => ({ id: c.id, body: { color: toneOf(c.color) ? c.color : '', tagline: text(c.tagline, 200), mission: text(c.mission, 4000) } }));
  return { savedAt: text(d.savedAt, 40), topics, divisions };
}

const same = (a, b) => JSON.stringify(Array.isArray(a) ? a : a || '') === JSON.stringify(Array.isArray(a) && !b ? [] : b || '');
/** What the copy says differently: [{ kind, id (null: not on the map), name, set }]. What it doesn't say (an empty owner) isn't a difference. */
export function differs(old, records) {
  const body = (kind, id) => records.find((r) => r.kind === kind && r.id === id)?.body;
  const part = (kind, x) => {
    const now = body(kind, x.id);
    const set = Object.fromEntries(Object.entries(x.body).filter(([k, v]) => (!['owner', 'region', 'color'].includes(k) || v) && !same(v, now?.[k])));
    return { kind, id: now ? x.id : null, name: x.body.name || now?.name || '', set };
  };
  return [...old.divisions.map((x) => part('division', x)).filter((x) => x.id), ...old.topics.map((x) => part('topic', x))].filter((x) => Object.keys(x.set).length);
}
