/**
 * Inbox → Updates: everything about one thing is one row, with who did it and what happened in a few words (views/osInbox.js draws it).
 *
 *   updateRows(items)   items: my_updates().items, newest first → [{ ids, title, who, strong, soft, mark, due, at, unread, all, … }]
 *
 * A line's `thing` (167) says who did it and which record it is about. Without it (an older database, or something that isn't one
 * record) the line keeps the database's own title and note. The newest news is what the row says; a reminder about a date only when
 * there is nothing else, because its date is on the row already.
 */
const named = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The database's sentence, about "it": 'Lee Lead changed Due Date on BAT-12.' → 'Lee changed Due Date.' */
function aboutIt(r) {
  const { who = '', id = '', name = '' } = r.thing;
  let s = String(r.note || '').trim();
  if (who && s.startsWith(who)) s = named(who) + s.slice(who.length);
  if (id) {
    s = s.split(`${id} "${name}"`).join('it').replace(new RegExp(`(^|[\\s("])${id.replace(/[^\w-]/g, '')}(?![\\w-])`, 'g'), '$1it').replace(/ on it(?=[.,:]|$)/, '');
  }
  return capital(s);
}
/** What came after "commented on BAT-12: ". */
const spoken = (r) => (r.app === 'projects' ? String(r.note || '').replace(/^[^:]*:\s*/, '') : String(r.note || ''));

const ORDER = {
  Received: (f, t) => ['It has arrived.', ''], Ordered: (f, t) => [f ? `${f} ordered it` : 'It was ordered', t.vendor ? `from ${t.vendor}` : ''],
  Approved: (f, t) => [f ? `${f} approved it` : 'It was approved', t.why], Rejected: (f, t) => [f ? `${f} rejected it` : 'It was rejected', t.why],
  Cancelled: (f, t) => [f ? `${f} cancelled it` : 'It was cancelled', t.why], Back: (f, t) => [f ? `${f} put it back` : 'It was put back', t.status ? `It's ${t.status} now` : ''],
};
/** [what happened, the rest of it in gray] */
function wordsOf(r) {
  const t = r.thing, f = named(t.who), some = f || 'Someone';
  if (t.did && ORDER[t.did]) return ORDER[t.did](f, t);
  switch (r.kind) {
    case 'comment': return [`${some}:`, `"${spoken(r)}"`];
    case 'mentioned': return [`${some} mentioned you:`, `"${spoken(r)}"`];
    case 'assigned': return [f ? `${f} gave it to you` : 'It was given to you', ''];
    case 'status': {
      const to = /to "([^"]+)"\.(?: "([\s\S]*)")?$/.exec(r.note || '');
      return to ? [`${f || 'A rule'} moved it to ${to[1]}`, to[2] || ''] : [aboutIt(r), ''];
    }
    case 'due': return ['', t.waits ? plural(t.waits, 'other waits on it', 'others wait on it') : t.status || aboutIt(r)];
    case 'cancelled': return [f ? `${f} cancelled it` : "It's cancelled", r.note];
    case 'moved': return [f ? `${f} moved it` : 'It moved', r.note];
    case 'asked': return [`${some} asks if you're coming`, ''];
    case 'part_here': return [`${r.part.what} ${r.part.several ? 'are' : 'is'} here${r.part.amount || r.part.place ? ':' : ''}`, [r.part.amount, r.part.place && `in ${r.part.place}`].filter(Boolean).join(', ')];
    case 'paid_back': return [r.title, ''];
    case 'follow_up': return ["You're the lead now", String(r.note || '').replace(t.who || '\0', f)];
    default: return [aboutIt(r).replace(/holding up it\b/, 'holding it up'), ''];
  }
}
/** The small icon on a face, or the one alone when nobody did it (look.js kindTile). */
const markOf = (r) => (r.thing?.did === 'Ordered' ? 'purchase' : r.kind === 'part_here' ? 'part' : null);

function plain(r) {
  const t = r.thing || {};
  if (!t.name || (r.app === 'projects' && r.kind === 'item')) return { ...r, who: t.who || '', strong: '', soft: r.note || '', mark: null };   // several at once, or not about one record
  const [strong, soft] = wordsOf(r);
  return { ...r, title: t.name, who: t.who || '', strong, soft: soft || '', mark: markOf(r), due: t.due || null, single: true };
}

export function updateRows(items) {
  const rows = [], byHref = new Map();
  for (const x of items.map(plain)) {
    const had = x.single && byHref.get(x.href);
    if (had) { had.push(x); continue; }
    const all = [x];
    rows.push(all);
    if (x.single) byHref.set(x.href, all);
  }
  return rows.map((all) => {
    const says = [...all].sort((a, b) => (a.kind === 'due') - (b.kind === 'due') || b.unread - a.unread)[0];   // (the sort keeps the newest first)
    return { ...says, ids: all.flatMap((x) => x.ids || [x.id]), all, at: all[0].at, unread: all.some((x) => x.unread) };
  });
}
